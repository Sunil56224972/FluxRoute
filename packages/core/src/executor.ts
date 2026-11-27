import { estimateTokens, type WorkflowAnalyzer } from './analyzer.js';
import { resolveProviderApiKey, type ModelCatalogService } from './catalog.js';
import type { FluxRouteDB } from './database.js';
import { redactSecrets, scanSensitiveContent } from './security.js';
import type {
  ExecutePromptRequest,
  ExecutePromptResponse,
  ProviderId,
  SyncedModelRecord,
} from './types.js';

interface RawProviderCallResult {
  outputText: string;
  inputTokens: number;
  outputTokens: number;
}

export class ProviderExecutor {
  private readonly db: FluxRouteDB;
  private readonly catalog: ModelCatalogService;
  private readonly analyzer: WorkflowAnalyzer;

  constructor(db: FluxRouteDB, catalog: ModelCatalogService, analyzer: WorkflowAnalyzer) {
    this.db = db;
    this.catalog = catalog;
    this.analyzer = analyzer;
  }

  private async callGoogleGemini(
    apiModelId: string,
    apiKey: string,
    prompt: string,
    systemInstruction?: string,
    maxOutputTokens = 2048,
    temperature = 0.2
  ): Promise<RawProviderCallResult> {
    const cleanModel = apiModelId.replace(/^google\//, '').replace(/:free$/, '');
    // Header-only auth: x-goog-api-key prevents API key leakage in URL error traces
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cleanModel)}:generateContent`;

    const body: Record<string, unknown> = {
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: {
        maxOutputTokens,
        temperature,
      },
    };
    if (systemInstruction) {
      body.systemInstruction = { parts: [{ text: systemInstruction }] };
    }

    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify(body),
    });

    const data = (await res.json()) as {
      error?: { message?: string };
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
    };

    if (!res.ok) {
      throw new Error(
        redactSecrets(`Gemini API HTTP ${res.status}: ${data.error?.message || 'Request failed'}`)
      );
    }

    const outputText =
      data.candidates?.[0]?.content?.parts
        ?.map((p) => p.text ?? '')
        .join('')
        .trim() ?? '';

    return {
      outputText,
      inputTokens:
        data.usageMetadata?.promptTokenCount ??
        estimateTokens(`${systemInstruction ?? ''}\n${prompt}`),
      outputTokens: data.usageMetadata?.candidatesTokenCount ?? estimateTokens(outputText),
    };
  }

  private async callAnthropicClaude(
    apiModelId: string,
    apiKey: string,
    prompt: string,
    systemInstruction?: string,
    maxOutputTokens = 2048,
    temperature = 0.2
  ): Promise<RawProviderCallResult> {
    const cleanModel = apiModelId.replace(/^anthropic\//, '');
    const body: Record<string, unknown> = {
      model: cleanModel,
      max_tokens: maxOutputTokens,
      temperature,
      messages: [{ role: 'user', content: prompt }],
    };
    if (systemInstruction) {
      body.system = systemInstruction;
    }

    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify(body),
    });

    const data = (await res.json()) as {
      error?: { message?: string };
      content?: Array<{ type?: string; text?: string }>;
      usage?: { input_tokens?: number; output_tokens?: number };
    };

    if (!res.ok) {
      throw new Error(
        redactSecrets(
          `Anthropic API HTTP ${res.status}: ${data.error?.message || 'Request failed'}`
        )
      );
    }

    const outputText =
      data.content
        ?.filter((c) => c.type === 'text')
        .map((c) => c.text ?? '')
        .join('')
        .trim() ?? '';

    return {
      outputText,
      inputTokens:
        data.usage?.input_tokens ?? estimateTokens(`${systemInstruction ?? ''}\n${prompt}`),
      outputTokens: data.usage?.output_tokens ?? estimateTokens(outputText),
    };
  }

  private async callOpenAiCompatible(params: {
    endpoint: string;
    apiKey: string;
    model: string;
    prompt: string;
    systemInstruction?: string;
    maxOutputTokens?: number;
    temperature?: number;
    extraHeaders?: Record<string, string>;
  }): Promise<RawProviderCallResult> {
    const messages: Array<{ role: string; content: string }> = [];
    if (params.systemInstruction) {
      messages.push({ role: 'system', content: params.systemInstruction });
    }
    messages.push({ role: 'user', content: params.prompt });

    const isReasoningModel = /^(openai\/)?(o1|o3|o4|gpt-5|gpt-6)/i.test(params.model);
    const body: Record<string, unknown> = {
      model: params.model,
      messages,
    };

    if (isReasoningModel) {
      body.max_completion_tokens = params.maxOutputTokens ?? 2048;
    } else {
      body.max_tokens = params.maxOutputTokens ?? 2048;
      body.temperature = params.temperature ?? 0.2;
    }

    const res = await fetch(params.endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${params.apiKey}`,
        ...(params.extraHeaders ?? {}),
      },
      body: JSON.stringify(body),
    });

    const data = (await res.json()) as {
      error?: { message?: string };
      choices?: Array<{ message?: { content?: string } }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };

    if (!res.ok) {
      throw new Error(
        redactSecrets(`API HTTP ${res.status}: ${data.error?.message || 'Request failed'}`)
      );
    }

    const outputText = data.choices?.[0]?.message?.content?.trim() ?? '';
    return {
      outputText,
      inputTokens:
        data.usage?.prompt_tokens ??
        estimateTokens(`${params.systemInstruction ?? ''}\n${params.prompt}`),
      outputTokens: data.usage?.completion_tokens ?? estimateTokens(outputText),
    };
  }

  private async callLocalOllama(
    baseUrl: string,
    model: string,
    prompt: string,
    systemInstruction?: string
  ): Promise<RawProviderCallResult> {
    const cleanModel = model.replace(/^ollama\//, '');
    const messages: Array<{ role: string; content: string }> = [];
    if (systemInstruction) {
      messages.push({ role: 'system', content: systemInstruction });
    }
    messages.push({ role: 'user', content: prompt });

    const res = await fetch(`${baseUrl.replace(/\/+$/, '')}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: cleanModel,
        messages,
        stream: false,
      }),
    });

    if (!res.ok) {
      throw new Error(`Ollama HTTP ${res.status}`);
    }

    const data = (await res.json()) as {
      message?: { content?: string };
      prompt_eval_count?: number;
      eval_count?: number;
    };

    const outputText = data.message?.content?.trim() ?? '';
    return {
      outputText,
      inputTokens:
        data.prompt_eval_count ?? estimateTokens(`${systemInstruction ?? ''}\n${prompt}`),
      outputTokens: data.eval_count ?? estimateTokens(outputText),
    };
  }

  private async executeSingleModel(
    model: SyncedModelRecord,
    fullPrompt: string,
    hasSecrets: boolean,
    systemInstruction?: string,
    maxOutputTokens?: number,
    temperature?: number
  ): Promise<{ result: RawProviderCallResult; executedViaProvider: ProviderId }> {
    const policy = this.db.getPolicy();

    if (model.isFreeCommunity && (!policy.allowFreeCommunityEndpoints || hasSecrets)) {
      throw new Error('Blocked routing to free community endpoint due to privacy/DLP policy.');
    }

    if (model.provider === 'ollama') {
      const result = await this.callLocalOllama(
        policy.ollamaBaseUrl || 'http://127.0.0.1:11434',
        model.apiModelId,
        fullPrompt,
        systemInstruction
      );
      return { result, executedViaProvider: 'ollama' };
    }

    const directKey = resolveProviderApiKey(this.db, model.provider).key;
    if (directKey && !model.isFreeCommunity) {
      if (model.provider === 'google') {
        const result = await this.callGoogleGemini(
          model.apiModelId,
          directKey,
          fullPrompt,
          systemInstruction,
          maxOutputTokens,
          temperature
        );
        return { result, executedViaProvider: 'google' };
      }
      if (model.provider === 'anthropic') {
        const result = await this.callAnthropicClaude(
          model.apiModelId,
          directKey,
          fullPrompt,
          systemInstruction,
          maxOutputTokens,
          temperature
        );
        return { result, executedViaProvider: 'anthropic' };
      }
      if (model.provider === 'openai') {
        const result = await this.callOpenAiCompatible({
          endpoint: 'https://api.openai.com/v1/chat/completions',
          apiKey: directKey,
          model: model.apiModelId.replace(/^openai\//, ''),
          prompt: fullPrompt,
          systemInstruction,
          maxOutputTokens,
          temperature,
        });
        return { result, executedViaProvider: 'openai' };
      }
      if (model.provider === 'deepseek') {
        const result = await this.callOpenAiCompatible({
          endpoint: 'https://api.deepseek.com/v1/chat/completions',
          apiKey: directKey,
          model: model.apiModelId.replace(/^deepseek\//, ''),
          prompt: fullPrompt,
          systemInstruction,
          maxOutputTokens,
          temperature,
        });
        return { result, executedViaProvider: 'deepseek' };
      }
      if (model.provider === 'xai') {
        const result = await this.callOpenAiCompatible({
          endpoint: 'https://api.x.ai/v1/chat/completions',
          apiKey: directKey,
          model: model.apiModelId.replace(/^x-ai\//, ''),
          prompt: fullPrompt,
          systemInstruction,
          maxOutputTokens,
          temperature,
        });
        return { result, executedViaProvider: 'xai' };
      }
      if (model.provider === 'groq') {
        const result = await this.callOpenAiCompatible({
          endpoint: 'https://api.groq.com/openai/v1/chat/completions',
          apiKey: directKey,
          model: model.apiModelId,
          prompt: fullPrompt,
          systemInstruction,
          maxOutputTokens,
          temperature,
        });
        return { result, executedViaProvider: 'groq' };
      }
    }

    const openRouterKey = resolveProviderApiKey(this.db, 'openrouter').key;
    if (openRouterKey) {
      const result = await this.callOpenAiCompatible({
        endpoint: 'https://openrouter.ai/api/v1/chat/completions',
        apiKey: openRouterKey,
        model: model.id,
        prompt: fullPrompt,
        systemInstruction,
        maxOutputTokens,
        temperature,
        extraHeaders: {
          'HTTP-Referer': 'https://fluxroute.local',
          'X-Title': 'FluxRoute Smart Model Router',
        },
      });
      return { result, executedViaProvider: 'openrouter' };
    }

    const customKey = resolveProviderApiKey(this.db, 'custom').key;
    if (policy.customOpenAiBaseUrl && customKey && !hasSecrets) {
      const endpoint = `${policy.customOpenAiBaseUrl.replace(/\/+$/, '')}/chat/completions`;
      const result = await this.callOpenAiCompatible({
        endpoint,
        apiKey: customKey,
        model: policy.customOpenAiModel || model.apiModelId,
        prompt: fullPrompt,
        systemInstruction,
        maxOutputTokens,
        temperature,
      });
      return { result, executedViaProvider: 'custom' };
    }

    throw new Error(
      `No API credentials configured for ${model.provider} (${model.id}). Add a key in the FluxRoute Security & Vault tab or environment variables, or start local Ollama.`
    );
  }

  public async routeAndExecute(req: ExecutePromptRequest): Promise<ExecutePromptResponse> {
    const startMs = Date.now();
    const policy = this.db.getPolicy();

    const fullPrompt = req.contextCapsule
      ? `## Context Handoff Capsule\n${req.contextCapsule}\n\n## Task\n${req.prompt}`
      : req.prompt;

    const dlpScan = scanSensitiveContent(`${req.systemInstruction ?? ''}\n${fullPrompt}`);

    const analysis = await this.analyzer.analyzeStep({
      conversationId: req.conversationId,
      activeModel: req.baselineModel || 'anthropic/claude-opus-4',
      promptOrStepText: req.prompt,
      useLiveClassifierIfAvailable: true,
    });

    const telemetry = this.db.getTelemetrySummary(this.catalog.getProviderHealthStatuses());
    if (policy.dailyBudgetUsd > 0 && telemetry.todaySpendUsd >= policy.dailyBudgetUsd) {
      return {
        success: false,
        provider: 'custom',
        modelUsed: 'none',
        outputText: '',
        inputTokens: 0,
        outputTokens: 0,
        actualCostUsd: 0,
        baselineCostUsd: 0,
        realizedSavingsUsd: 0,
        latencyMs: Date.now() - startMs,
        analysis,
        fallbackChainAttempted: [],
        error: `Daily budget cap reached ($${telemetry.todaySpendUsd.toFixed(4)} / $${policy.dailyBudgetUsd.toFixed(2)}).`,
      };
    }

    const chain: SyncedModelRecord[] = [];
    if (req.targetModelId) {
      const explicit = this.catalog.resolveModel(req.targetModelId);
      if (explicit) chain.push(explicit);
    }

    const candidatesPool = [
      ...(analysis.recommended ? [analysis.recommended] : []),
      ...analysis.alternatives,
    ];

    if (req.preferredProvider) {
      const matchingProvider = this.db
        .listSyncedModels(req.preferredProvider)
        .filter((m) => !m.isFreeCommunity && this.catalog.isModelApiExecutable(m));
      for (const m of matchingProvider.slice(0, 2)) {
        if (!chain.some((x) => x.id === m.id)) chain.push(m);
      }
    }

    for (const c of candidatesPool) {
      if (c.apiReady && !chain.some((x) => x.id === c.model.id)) {
        chain.push(c.model);
      }
    }

    if (chain.length === 0) {
      const allExecutable = this.db
        .listSyncedModels()
        .filter((m) => !m.isFreeCommunity && this.catalog.isModelApiExecutable(m));
      for (const m of allExecutable.slice(0, 3)) {
        chain.push(m);
      }
    }

    if (chain.length === 0) {
      return {
        success: false,
        provider: analysis.recommended?.model.provider ?? 'google',
        modelUsed: 'none',
        outputText: '',
        inputTokens: 0,
        outputTokens: 0,
        actualCostUsd: 0,
        baselineCostUsd: 0,
        realizedSavingsUsd: 0,
        latencyMs: Date.now() - startMs,
        analysis,
        fallbackChainAttempted: [],
        error:
          'No live LLM API keys or local Ollama models detected for direct execution. Add keys securely in the FluxRoute Vault UI or environment variables, or switch models manually in your IDE.',
      };
    }

    const attempted: string[] = [];
    const errors: string[] = [];

    for (const candidate of chain.slice(0, 4)) {
      attempted.push(candidate.id);
      try {
        const { result, executedViaProvider } = await this.executeSingleModel(
          candidate,
          fullPrompt,
          dlpScan.hasSecrets,
          req.systemInstruction,
          req.maxOutputTokens,
          req.temperature
        );

        const latencyMs = Date.now() - startMs;
        const actualCostUsd = Number(
          (
            (result.inputTokens / 1_000_000) * candidate.inputCostPer1M +
            (result.outputTokens / 1_000_000) * candidate.outputCostPer1M
          ).toFixed(6)
        );

        const baselineModel = analysis.activeModelResolved;
        const baselineCostUsd = baselineModel
          ? Number(
              (
                (result.inputTokens / 1_000_000) * baselineModel.inputCostPer1M +
                (result.outputTokens / 1_000_000) * baselineModel.outputCostPer1M
              ).toFixed(6)
            )
          : actualCostUsd;

        const realizedSavingsUsd = Number(Math.max(0, baselineCostUsd - actualCostUsd).toFixed(6));

        this.db.recordExecution({
          timestamp: new Date().toISOString(),
          conversationId: req.conversationId || 'direct-mcp',
          provider: executedViaProvider,
          modelId: candidate.id,
          baselineModelId: baselineModel?.id ?? (req.baselineModel || 'unknown'),
          phase: analysis.phase,
          inputTokens: result.inputTokens,
          outputTokens: result.outputTokens,
          actualCostUsd,
          baselineCostUsd,
          realizedSavingsUsd,
          latencyMs,
          status: 'success',
        });

        return {
          success: true,
          provider: executedViaProvider,
          modelUsed: candidate.id,
          outputText: result.outputText,
          inputTokens: result.inputTokens,
          outputTokens: result.outputTokens,
          actualCostUsd,
          baselineCostUsd,
          realizedSavingsUsd,
          latencyMs,
          analysis,
          fallbackChainAttempted: attempted,
        };
      } catch (err) {
        errors.push(
          redactSecrets(`${candidate.id}: ${err instanceof Error ? err.message : String(err)}`)
        );
      }
    }

    const latencyMs = Date.now() - startMs;
    const combinedError = redactSecrets(errors.join(' | '));
    this.db.recordExecution({
      timestamp: new Date().toISOString(),
      conversationId: req.conversationId || 'direct-mcp',
      provider: chain[0].provider,
      modelId: chain[0].id,
      baselineModelId: analysis.activeModelResolved?.id ?? (req.baselineModel || 'unknown'),
      phase: analysis.phase,
      inputTokens: 0,
      outputTokens: 0,
      actualCostUsd: 0,
      baselineCostUsd: 0,
      realizedSavingsUsd: 0,
      latencyMs,
      status: 'error',
      errorMessage: combinedError,
    });

    return {
      success: false,
      provider: chain[0].provider,
      modelUsed: chain[0].id,
      outputText: '',
      inputTokens: 0,
      outputTokens: 0,
      actualCostUsd: 0,
      baselineCostUsd: 0,
      realizedSavingsUsd: 0,
      latencyMs,
      analysis,
      fallbackChainAttempted: attempted,
      error: combinedError,
    };
  }
}
