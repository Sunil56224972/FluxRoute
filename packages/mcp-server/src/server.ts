import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
  FluxRouteDB,
  HandoffBuilder,
  ModelCatalogService,
  ProviderExecutor,
  RealTimeNotifier,
  WorkflowAnalyzer,
  redactSecrets,
  type ProviderId,
  type RoutingMode,
  type SyncedModelRecord,
  type WorkflowAnalysisResult,
} from '@fluxroute/core';
import { DASHBOARD_HTML } from './generated/dashboard-html.js';

export const DASHBOARD_RESOURCE_URI = 'ui://fluxroute/dashboard.html';

const DASHBOARD_TOOL_META = {
  ui: {
    resourceUri: DASHBOARD_RESOURCE_URI,
    visibility: ['model', 'app'],
  },
  'com.google.antigravity/ui': {
    entrypoints: [
      { type: 'aux_pane', title: 'FluxRoute Router' },
      { type: 'global', title: 'FluxRoute Router' },
    ],
  },
};

const APP_ONLY_META = {
  ui: {
    visibility: ['app'],
  },
};

function selectRepresentativeModels(all: SyncedModelRecord[]): SyncedModelRecord[] {
  const nonFree = all.filter((m) => !m.isFreeCommunity);
  const picks: SyncedModelRecord[] = [];
  const used = new Set<string>();

  const pickBest = (
    provider: ProviderId,
    predicate: (m: SyncedModelRecord) => boolean,
    sortDescPrice = false
  ) => {
    const pool = nonFree
      .filter((m) => m.provider === provider && m.supportsTools && predicate(m))
      .sort((a, b) =>
        sortDescPrice ? b.inputCostPer1M - a.inputCostPer1M : a.inputCostPer1M - b.inputCostPer1M
      );
    const chosen = pool[0];
    if (chosen && !used.has(chosen.id)) {
      picks.push(chosen);
      used.add(chosen.id);
    }
  };

  // Frontier + Economy representatives per major LLM family from live synced catalog
  pickBest('anthropic', (m) => m.apiModelId.includes('opus'), true);
  pickBest('anthropic', (m) => m.apiModelId.includes('sonnet'), true);
  pickBest('anthropic', (m) => m.apiModelId.includes('haiku'), false);
  pickBest(
    'google',
    (m) => m.apiModelId.includes('gemini') && (m.apiModelId.includes('pro') || m.apiModelId.includes('carbon')),
    true
  );
  pickBest(
    'google',
    (m) => m.apiModelId.includes('gemini') && m.apiModelId.includes('flash') && !m.apiModelId.includes('lite'),
    false
  );
  pickBest(
    'openai',
    (m) =>
      (m.tier === 'frontier_coding' || m.tier === 'frontier_reasoning') &&
      !m.apiModelId.includes('mini') &&
      !m.apiModelId.includes('nano'),
    true
  );
  pickBest(
    'openai',
    (m) => m.apiModelId.includes('mini') || m.apiModelId.includes('nano'),
    false
  );
  pickBest('deepseek', () => true, false);
  pickBest('xai', () => true, true);
  pickBest('ollama', () => true, false);

  for (const m of nonFree) {
    if (picks.length >= 12) break;
    if (!used.has(m.id)) {
      picks.push(m);
      used.add(m.id);
    }
  }
  return picks;
}

function buildDashboardPayload(
  db: FluxRouteDB,
  catalog: ModelCatalogService,
  lastAnalysis?: WorkflowAnalysisResult | null
): Record<string, unknown> {
  const providers = catalog.getProviderHealthStatuses();
  const telemetry = db.getTelemetrySummary(providers);
  const all = db.listSyncedModels();
  const sampleModels = selectRepresentativeModels(all);
  const catalogPreview = all.filter((m) => !m.isFreeCommunity).slice(0, 180);

  return {
    telemetry,
    sampleModels,
    catalogPreview,
    lastAnalysis: lastAnalysis ?? null,
  };
}

export function createFluxRouteMcpServer(explicitDataDir?: string): {
  server: McpServer;
  db: FluxRouteDB;
  catalog: ModelCatalogService;
} {
  const db = new FluxRouteDB(explicitDataDir);
  const catalog = new ModelCatalogService(db);
  const analyzer = new WorkflowAnalyzer(db, catalog);
  const executor = new ProviderExecutor(db, catalog, analyzer);
  const handoffBuilder = new HandoffBuilder();
  const notifier = new RealTimeNotifier();

  const server = new McpServer(
    {
      name: 'fluxroute-smart-model-router',
      version: '1.0.0',
    },
    {
      capabilities: {
        resources: {},
        tools: {},
      },
    }
  );

  // 1. Handcrafted MCP App UI Resource
  server.registerResource(
    'fluxroute-dashboard',
    DASHBOARD_RESOURCE_URI,
    {
      title: 'FluxRoute Live Model Router Console',
      description: 'Handcrafted real-time workflow model router console, vault, and SQLite ledger',
      mimeType: 'text/html;profile=mcp-app',
      _meta: {
        ui: {
          prefersBorder: false,
        },
      },
    },
    async () => ({
      contents: [
        {
          uri: DASHBOARD_RESOURCE_URI,
          mimeType: 'text/html;profile=mcp-app',
          text: DASHBOARD_HTML,
        },
      ],
    })
  );

  // 2. analyze_workflow_step
  server.registerTool(
    'analyze_workflow_step',
    {
      title: 'Analyze Workflow Step & Recommend Optimal LLM',
      description:
        'Evaluates a user prompt or mid-workflow step in real time against live model pricing & capabilities (Gemini, Claude, ChatGPT/OpenAI, OpenRouter, Ollama). Detects when to step down from expensive frontier models on routine phases or escalate on consecutive errors.',
      inputSchema: {
        promptOrStepText: z
          .string()
          .max(32_000)
          .describe('The user prompt or active mid-workflow step description to classify'),
        activeModel: z
          .string()
          .max(160)
          .optional()
          .describe('Currently active model ID or name (e.g. claude-opus-4-6, gemini-2.5-pro, gpt-4.1, flash)'),
        toolName: z.string().max(120).optional().describe('Optional tool about to execute'),
        recentErrors: z
          .number()
          .int()
          .min(0)
          .max(100)
          .optional()
          .describe('Number of consecutive tool/build/test failures in the current workflow'),
        estimatedContextTokens: z
          .number()
          .int()
          .min(0)
          .max(2_000_000)
          .optional()
          .describe('Approximate active conversation token footprint'),
        conversationId: z.string().max(160).optional(),
        triggerNotification: z
          .boolean()
          .optional()
          .describe('If true and a switch is recommended, fires a real-time OS desktop / webhook notification'),
      },
    },
    async (args) => {
      const analysis = await analyzer.analyzeStep({
        conversationId: args.conversationId,
        activeModel: args.activeModel,
        promptOrStepText: args.promptOrStepText,
        toolName: args.toolName,
        recentErrors: args.recentErrors,
        estimatedContextTokens: args.estimatedContextTokens,
        useLiveClassifierIfAvailable: true,
      });

      const policy = db.getPolicy();
      const recModel = analysis.recommended?.model;

      db.recordRoutingEvent({
        timestamp: analysis.timestamp,
        conversationId: args.conversationId || 'mcp-analyze',
        stepIdx: 0,
        hookEvent: 'mcp:analyze_workflow_step',
        phase: analysis.phase,
        complexityScore: analysis.complexityScore,
        direction: analysis.direction,
        activeModel: analysis.activeModelResolved?.id ?? analysis.activeModelRaw,
        recommendedModel: recModel?.id ?? 'none',
        estimatedInputTokens: analysis.estimatedInputTokens,
        estimatedOutputTokens: analysis.estimatedOutputTokens,
        activeCostUsd: analysis.activeStepCostUsd,
        recommendedCostUsd: analysis.recommended?.estimatedStepCostUsd ?? 0,
        potentialSavingsUsd: Math.max(0, analysis.netSavingsUsd),
        decisionOutcome: analysis.shouldSwitch ? 'recommended_switch' : 'stayed',
        reason: analysis.reason,
      });

      if (args.triggerNotification && analysis.shouldSwitch && recModel) {
        notifier.notify(
          {
            title:
              analysis.direction === 'downgrade_save'
                ? `FluxRoute · Switch to ${recModel.displayName}?`
                : `FluxRoute · Escalate to ${recModel.displayName}?`,
            body: analysis.reason,
            direction: analysis.direction,
            activeModel: analysis.activeModelResolved?.id ?? analysis.activeModelRaw,
            recommendedModel: recModel.id,
            savingsPercent: analysis.savingsPercent,
          },
          policy
        );
      }

      const summaryLines = [
        `### ${analysis.headline}`,
        `- **Detected Phase:** \`${analysis.phase}\` (Complexity: **${analysis.complexityScore}/100**, Confidence: ${Math.round(analysis.confidence * 100)}%, Method: \`${analysis.classifierMethod}\`)`,
        `- **Active Model:** \`${analysis.activeModelResolved?.displayName ?? analysis.activeModelRaw}\` (Est. step cost: \`$${analysis.activeStepCostUsd.toFixed(5)}\`)`,
        recModel
          ? `- **Recommended Model:** **\`${recModel.displayName}\`** (\`${recModel.id}\`, API Ready: \`${analysis.recommended?.apiReady}\`, Est. step cost: \`$${analysis.recommended?.estimatedStepCostUsd.toFixed(5)}\`, Savings: **${analysis.savingsPercent}%**)`
          : `- **Recommended Model:** None`,
        analysis.alternatives.length > 0
          ? `- **Cross-Provider Alternatives:** ${analysis.alternatives.map((a) => `\`${a.model.displayName}\` (${a.model.provider})`).join(', ')}`
          : '',
        analysis.securityWarning ? `- **Security / DLP Notice:** ${analysis.securityWarning}` : '',
        `- **Switch Action:** \`${analysis.direction}\` — ${redactSecrets(analysis.reason)}`,
      ].filter(Boolean);

      return {
        content: [{ type: 'text', text: summaryLines.join('\n') }],
        structuredContent: analysis as unknown as Record<string, unknown>,
      };
    }
  );

  // 3. route_and_execute
  server.registerTool(
    'route_and_execute',
    {
      title: 'Route & Execute Task on Optimal LLM',
      description:
        'Dynamically routes and executes a prompt or delegated mid-workflow sub-task on the optimal real LLM API (Google Gemini, Anthropic Claude, OpenAI/ChatGPT, OpenRouter, DeepSeek, xAI Grok, Groq, or Local Ollama), logging exact token usage and realized USD cost savings.',
      inputSchema: {
        prompt: z.string().max(120_000).describe('The task, code generation, or analysis prompt to execute'),
        systemInstruction: z.string().max(16_000).optional(),
        contextCapsule: z.string().max(32_000).optional(),
        preferredProvider: z
          .enum(['google', 'anthropic', 'openai', 'openrouter', 'ollama', 'xai', 'deepseek', 'groq'])
          .optional(),
        targetModelId: z.string().max(160).optional(),
        baselineModel: z.string().max(160).optional(),
        conversationId: z.string().max(160).optional(),
        maxOutputTokens: z.number().int().min(64).max(16384).optional(),
        temperature: z.number().min(0).max(1.5).optional(),
      },
    },
    async (args) => {
      const response = await executor.routeAndExecute({
        prompt: args.prompt,
        systemInstruction: args.systemInstruction,
        contextCapsule: args.contextCapsule,
        preferredProvider: args.preferredProvider as ProviderId | undefined,
        targetModelId: args.targetModelId,
        baselineModel: args.baselineModel,
        conversationId: args.conversationId,
        maxOutputTokens: args.maxOutputTokens,
        temperature: args.temperature,
      });

      if (!response.success) {
        return {
          isError: true,
          content: [
            {
              type: 'text',
              text: `FluxRoute Direct Execution Unavailable: ${response.error}\n\nRecommended Model for Manual IDE Switch: ${response.analysis.recommended?.model.displayName ?? 'N/A'} (${response.analysis.reason})`,
            },
          ],
          structuredContent: response as unknown as Record<string, unknown>,
        };
      }

      const header = `> **Executed via FluxRoute** · Model: \`${response.modelUsed}\` (${response.provider}) · Tokens: ${response.inputTokens} in / ${response.outputTokens} out · Cost: \`$${response.actualCostUsd.toFixed(6)}\` · Saved vs baseline: \`$${response.realizedSavingsUsd.toFixed(6)}\` · Latency: ${response.latencyMs}ms\n\n`;

      return {
        content: [{ type: 'text', text: `${header}${response.outputText}` }],
        structuredContent: response as unknown as Record<string, unknown>,
      };
    }
  );

  // 4. create_handoff_capsule
  server.registerTool(
    'create_handoff_capsule',
    {
      title: 'Create Mid-Workflow Context Handoff Capsule',
      description:
        'Generates a token-efficient Markdown Context Capsule from live git workspace status, modified files, and conversation trajectory for zero-loss mid-workflow model switching.',
      inputSchema: {
        fromModel: z.string().max(160).describe('Current active model name'),
        targetModel: z.string().max(160).describe('Target model to switch to'),
        remainingTaskPrompt: z.string().max(16_000).describe('Exact remaining workflow steps'),
        workspacePath: z.string().max(512).optional(),
        transcriptPath: z.string().max(512).optional(),
        completedSummary: z.array(z.string().max(500)).max(20).optional(),
      },
    },
    async (args) => {
      const analysis = await analyzer.analyzeStep({
        activeModel: args.fromModel,
        promptOrStepText: args.remainingTaskPrompt,
        workspacePath: args.workspacePath,
        transcriptPath: args.transcriptPath,
      });

      const capsule = handoffBuilder.buildCapsule({
        fromModel: args.fromModel,
        targetModel: args.targetModel,
        targetPhase: analysis.phase,
        workspacePath: args.workspacePath,
        transcriptPath: args.transcriptPath,
        completedSummaryOverride: args.completedSummary,
        remainingTaskPrompt: args.remainingTaskPrompt,
      });

      const safeMarkdown = redactSecrets(capsule.compactMarkdown);
      return {
        content: [
          {
            type: 'text',
            text: `${safeMarkdown}\n\n---\n*Capsule size: ~${capsule.estimatedCapsuleTokens} tokens.*`,
          },
        ],
        structuredContent: { ...capsule, compactMarkdown: safeMarkdown } as unknown as Record<
          string,
          unknown
        >,
      };
    }
  );

  // 5. configure_router_policy (Security-hardened: API keys & external URLs are excluded from LLM tool schema!)
  server.registerTool(
    'configure_router_policy',
    {
      title: 'Configure FluxRoute Real-Time Routing Policy',
      description:
        'Updates persistent real-time routing mode (manual_ask, auto_switch, notify_only, off), OS desktop toast alerts, savings thresholds, free-tier privacy gate, and daily budget cap. API keys and external URLs are isolated to the human Vault UI.',
      inputSchema: {
        mode: z.enum(['manual_ask', 'auto_switch', 'notify_only', 'off']).optional(),
        desktopNotifications: z.boolean().optional(),
        minSavingsPercentToNotify: z.number().min(5).max(95).optional(),
        minStepCooldown: z.number().int().min(0).max(20).optional(),
        errorStreakToEscalate: z.number().int().min(1).max(10).optional(),
        enableLiveLlmClassifier: z.boolean().optional(),
        allowFreeCommunityEndpoints: z.boolean().optional(),
        preferredProviders: z
          .array(
            z.enum(['google', 'anthropic', 'openai', 'openrouter', 'ollama', 'xai', 'deepseek', 'groq'])
          )
          .optional(),
        dailyBudgetUsd: z.number().min(0).max(10_000).optional(),
      },
    },
    async (args) => {
      const cleanPatch = Object.fromEntries(
        Object.entries(args).filter(([, v]) => v !== undefined)
      );
      const updated = db.updatePolicy(cleanPatch);
      const providers = catalog.getProviderHealthStatuses();

      return {
        content: [
          {
            type: 'text',
            text: `FluxRoute policy updated:\n- **Mode:** \`${updated.mode}\`\n- **Desktop Notifications:** \`${updated.desktopNotifications}\`\n- **Min Savings Threshold:** \`${updated.minSavingsPercentToNotify}%\`\n- **Free Community Endpoints Blocked:** \`${!updated.allowFreeCommunityEndpoints}\`\n- **Daily Budget Cap:** \`$${updated.dailyBudgetUsd.toFixed(2)}\``,
          },
        ],
        structuredContent: { policy: updated, providers },
      };
    }
  );

  // 6. sync_live_models
  server.registerTool(
    'sync_live_models',
    {
      title: 'Sync Live LLM Models & Real Token Pricing',
      description:
        'Fetches the latest live interactive LLM catalog and real per-token pricing from OpenRouter plus locally installed Ollama models.',
      inputSchema: {
        force: z.boolean().optional(),
        searchQuery: z.string().max(100).optional(),
      },
    },
    async (args) => {
      const syncResult = await catalog.syncLiveCatalog({ force: args.force ?? true });
      let models = db.listSyncedModels().filter((m) => !m.isFreeCommunity);
      if (args.searchQuery?.trim()) {
        const q = args.searchQuery.trim().toLowerCase();
        models = models.filter(
          (m) => m.id.toLowerCase().includes(q) || m.displayName.toLowerCase().includes(q)
        );
      }
      const top = models.slice(0, 20);
      const tableLines = top.map(
        (m) =>
          `- \`${m.id}\` (${m.tier}) — $${m.inputCostPer1M}/1M in, $${m.outputCostPer1M}/1M out, ${Math.round(m.contextLength / 1000)}k ctx`
      );

      return {
        content: [
          {
            type: 'text',
            text: `Synced **${syncResult.syncedCount}** live interactive models (${syncResult.ollamaCount} local Ollama) at ${syncResult.syncedAt}.\n${
              syncResult.errors.length > 0 ? `Warnings: ${syncResult.errors.join('; ')}\n` : ''
            }\n### Matching Live Models (${models.length} paid SLA models, showing up to 20):\n${tableLines.join('\n')}`,
          },
        ],
        structuredContent: { syncResult, matchingCount: models.length, models: top },
      };
    }
  );

  // 7. get_router_telemetry
  server.registerTool(
    'get_router_telemetry',
    {
      title: 'Get Real-Time FluxRoute Telemetry & Security Posture',
      description:
        'Returns real SQLite telemetry, cost savings, provider readiness, and verified AES-256-GCM vault / SSRF / DLP security posture.',
      inputSchema: {},
    },
    async () => {
      await catalog.ensureSynced();
      const summary = db.getTelemetrySummary(catalog.getProviderHealthStatuses());
      const text = [
        `### FluxRoute Live Telemetry & Security Posture`,
        `- **Active Mode:** \`${summary.policy.mode}\` (Desktop Alerts: \`${summary.policy.desktopNotifications}\`)`,
        `- **Security Posture:** Vault \`${summary.security.vaultEncryption.toUpperCase()}\` · Header-Only Auth: \`${summary.security.upstreamHeaderOnlyAuth}\` · SSRF Guard: \`${summary.security.ssrfProtectionActive}\` · Free-Endpoint Leak Guard: \`${summary.security.freeEndpointLeakGuard}\``,
        `- **Live Synced Models:** ${summary.catalogSyncedCount} (Last sync: ${summary.catalogLastSyncedAt ?? 'never'})`,
        `- **Mid-Workflow Evaluations:** ${summary.totalEvaluations} (${summary.totalSwitchAlerts} switch alerts)`,
        `- **Potential Step Savings Identified:** \`$${summary.totalPotentialSavingsUsd.toFixed(5)}\``,
        `- **Direct API Executions:** ${summary.totalDirectExecutions} (${summary.totalInputTokensExecuted} in / ${summary.totalOutputTokensExecuted} out tokens)`,
        `- **Actual API Spend:** \`$${summary.totalActualSpendUsd.toFixed(5)}\` · **Realized Savings:** \`$${summary.totalRealizedSavingsUsd.toFixed(5)}\``,
      ].join('\n');

      return {
        content: [{ type: 'text', text }],
        structuredContent: summary as unknown as Record<string, unknown>,
      };
    }
  );

  // 8. open_router_dashboard (Interactive MCP App UI)
  server.registerTool(
    'open_router_dashboard',
    {
      title: 'FluxRoute Router',
      description:
        'Opens the handcrafted FluxRoute Live Model Router Console inline or in the side pane to toggle Manual Gate / Auto Relay, inspect workflow steps, manage the AES-256-GCM API Key Vault, and monitor real-time credit savings.',
      inputSchema: {
        initialPromptToAnalyze: z.string().max(16_000).optional(),
        activeModel: z.string().max(160).optional(),
      },
      _meta: DASHBOARD_TOOL_META,
    },
    async (args) => {
      await catalog.ensureSynced();
      let lastAnalysis: WorkflowAnalysisResult | null = null;
      if (args?.initialPromptToAnalyze?.trim()) {
        lastAnalysis = await analyzer.analyzeStep({
          activeModel: args.activeModel || 'anthropic/claude-opus-4',
          promptOrStepText: args.initialPromptToAnalyze,
        });
      }
      const payload = buildDashboardPayload(db, catalog, lastAnalysis);
      const telemetry = payload.telemetry as {
        policy: { mode: string };
        catalogSyncedCount: number;
        totalEvaluations: number;
      };
      return {
        content: [
          {
            type: 'text',
            text: `Opened FluxRoute Console (mode: ${telemetry.policy.mode}, ${telemetry.catalogSyncedCount} live models synced, ${telemetry.totalEvaluations} evaluations logged).`,
          },
        ],
        structuredContent: payload,
      };
    }
  );

  // 9. App-only backend tools (Isolated strictly to human iframe interactions — hidden from LLMs!)
  server.registerTool(
    'app_get_state',
    {
      title: 'Get Dashboard State',
      inputSchema: {},
      _meta: APP_ONLY_META,
    },
    async () => {
      await catalog.ensureSynced();
      return {
        content: [{ type: 'text', text: 'OK' }],
        structuredContent: buildDashboardPayload(db, catalog, null),
      };
    }
  );

  server.registerTool(
    'app_set_policy',
    {
      title: 'Update Policy From App',
      inputSchema: {
        mode: z.enum(['manual_ask', 'auto_switch', 'notify_only', 'off']).optional(),
        desktopNotifications: z.boolean().optional(),
        allowFreeCommunityEndpoints: z.boolean().optional(),
      },
      _meta: APP_ONLY_META,
    },
    async (args) => {
      const cleanPatch: Record<string, unknown> = {};
      if (args.mode !== undefined) cleanPatch.mode = args.mode as RoutingMode;
      if (args.desktopNotifications !== undefined) {
        cleanPatch.desktopNotifications = args.desktopNotifications;
      }
      if (args.allowFreeCommunityEndpoints !== undefined) {
        cleanPatch.allowFreeCommunityEndpoints = args.allowFreeCommunityEndpoints;
      }
      db.updatePolicy(cleanPatch);
      return {
        content: [{ type: 'text', text: 'Policy updated' }],
        structuredContent: buildDashboardPayload(db, catalog, null),
      };
    }
  );

  server.registerTool(
    'app_save_secret',
    {
      title: 'Save Encrypted Provider Key From App Vault',
      inputSchema: {
        provider: z.enum(['google', 'anthropic', 'openai', 'openrouter', 'deepseek', 'xai', 'groq']),
        apiKey: z.string().max(512),
      },
      _meta: APP_ONLY_META,
    },
    async (args) => {
      db.setProviderApiKey(args.provider as ProviderId, args.apiKey);
      return {
        content: [{ type: 'text', text: 'Vault updated' }],
        structuredContent: buildDashboardPayload(db, catalog, null),
      };
    }
  );

  server.registerTool(
    'app_sync_catalog',
    {
      title: 'Sync Live Catalog From App',
      inputSchema: {},
      _meta: APP_ONLY_META,
    },
    async () => {
      await catalog.syncLiveCatalog({ force: true });
      return {
        content: [{ type: 'text', text: 'Catalog synced' }],
        structuredContent: buildDashboardPayload(db, catalog, null),
      };
    }
  );

  server.registerTool(
    'app_simulate_step',
    {
      title: 'Analyze Step From App',
      inputSchema: {
        activeModel: z.string().max(160),
        promptOrStepText: z.string().max(16_000),
        triggerNotification: z.boolean().optional(),
      },
      _meta: APP_ONLY_META,
    },
    async (args) => {
      const analysis = await analyzer.analyzeStep({
        activeModel: args.activeModel,
        promptOrStepText: args.promptOrStepText,
      });
      const policy = db.getPolicy();
      const rec = analysis.recommended?.model;

      db.recordRoutingEvent({
        timestamp: analysis.timestamp,
        conversationId: 'dashboard-workbench',
        stepIdx: 0,
        hookEvent: 'ui:app_simulate_step',
        phase: analysis.phase,
        complexityScore: analysis.complexityScore,
        direction: analysis.direction,
        activeModel: analysis.activeModelResolved?.id ?? analysis.activeModelRaw,
        recommendedModel: rec?.id ?? 'none',
        estimatedInputTokens: analysis.estimatedInputTokens,
        estimatedOutputTokens: analysis.estimatedOutputTokens,
        activeCostUsd: analysis.activeStepCostUsd,
        recommendedCostUsd: analysis.recommended?.estimatedStepCostUsd ?? 0,
        potentialSavingsUsd: Math.max(0, analysis.netSavingsUsd),
        decisionOutcome: analysis.shouldSwitch ? 'ui_alerted' : 'stayed',
        reason: analysis.reason,
      });

      if (args.triggerNotification && analysis.shouldSwitch && rec) {
        notifier.notify(
          {
            title:
              analysis.direction === 'downgrade_save'
                ? `FluxRoute · Switch to ${rec.displayName}?`
                : `FluxRoute · Escalate to ${rec.displayName}?`,
            body: analysis.reason,
            direction: analysis.direction,
            activeModel: analysis.activeModelResolved?.id ?? analysis.activeModelRaw,
            recommendedModel: rec.id,
            savingsPercent: analysis.savingsPercent,
          },
          policy
        );
      }

      return {
        content: [{ type: 'text', text: analysis.headline }],
        structuredContent: buildDashboardPayload(db, catalog, analysis),
      };
    }
  );

  return { server, db, catalog };
}
