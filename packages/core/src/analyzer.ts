import fs from 'node:fs';
import path from 'node:path';
import { resolveProviderApiKey, type ModelCatalogService } from './catalog.js';
import type { FluxRouteDB } from './database.js';
import { scanSensitiveContent } from './security.js';
import type {
  ComplexityBreakdown,
  ModelCandidate,
  StepSignalInput,
  SwitchDirection,
  SyncedModelRecord,
  WorkflowAnalysisResult,
  WorkflowPhase,
} from './types.js';

export interface TranscriptTailSignals {
  activePlanStepTitle: string | null;
  recentToolNames: string[];
  recentErrorCount: number;
  approximateTranscriptTokens: number;
  completedStepTitles: string[];
}

export function estimateTokens(text: string): number {
  if (!text) return 0;
  const byteLen = Buffer.byteLength(text, 'utf8');
  const codeSymbols = (text.match(/[{}()[\];,.<>:=+\-*/&|!@#$%^~`"'\\]/g) ?? []).length;
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  const structuralEstimate = Math.ceil(words * 1.32 + codeSymbols * 0.55);
  const byteEstimate = Math.ceil(byteLen / 3.75);
  return Math.max(1, Math.round((structuralEstimate + byteEstimate) / 2));
}

export function readRecentTranscriptSignals(transcriptPath?: string): TranscriptTailSignals {
  const empty: TranscriptTailSignals = {
    activePlanStepTitle: null,
    recentToolNames: [],
    recentErrorCount: 0,
    approximateTranscriptTokens: 0,
    completedStepTitles: [],
  };
  if (!transcriptPath || !fs.existsSync(transcriptPath)) {
    return empty;
  }

  try {
    const stat = fs.statSync(transcriptPath);
    const approximateTranscriptTokens = Math.min(250_000, Math.ceil(stat.size / 4.2));
    const maxBytes = Math.min(stat.size, 98_304);
    const fd = fs.openSync(transcriptPath, 'r');
    const buf = Buffer.alloc(maxBytes);
    fs.readSync(fd, buf, 0, maxBytes, stat.size - maxBytes);
    fs.closeSync(fd);

    const rawTail = buf.toString('utf8');
    const lines = rawTail.split(/\r?\n/).filter((l) => l.trim().startsWith('{'));

    let activePlanStepTitle: string | null = null;
    const completedStepTitles: string[] = [];
    const recentToolNames: string[] = [];
    let recentErrorCount = 0;

    for (const line of lines.slice(-40)) {
      try {
        const obj = JSON.parse(line) as Record<string, unknown>;
        const serialized = JSON.stringify(obj);

        if (serialized.includes('"update_steps"') || serialized.includes('"steps"')) {
          const stepsMatch = serialized.match(/"steps"\s*:\s*(\[[^\]]+\])/);
          if (stepsMatch) {
            try {
              const steps = JSON.parse(stepsMatch[1]) as Array<{ title?: string; status?: string }>;
              for (const s of steps) {
                if (s.status === 'in_progress' && s.title) {
                  activePlanStepTitle = s.title;
                } else if (
                  s.status === 'done' &&
                  s.title &&
                  !completedStepTitles.includes(s.title)
                ) {
                  completedStepTitles.push(s.title);
                }
              }
            } catch {
              // ignore nested escaped JSON
            }
          }
        }

        const nameMatch = serialized.match(/"(?:toolName|name)"\s*:\s*"([a-zA-Z0-9_:-]+)"/);
        if (nameMatch?.[1]) {
          recentToolNames.push(nameMatch[1]);
        }

        if (
          /"error"\s*:\s*"[^"]+"/.test(serialized) ||
          serialized.includes('Command exited with code 1') ||
          serialized.includes('FAIL ') ||
          serialized.includes('AssertionError')
        ) {
          recentErrorCount++;
        } else if (serialized.includes('Command exited with code 0')) {
          recentErrorCount = Math.max(0, recentErrorCount - 1);
        }
      } catch {
        // partial line at byte boundary
      }
    }

    return {
      activePlanStepTitle,
      recentToolNames: recentToolNames.slice(-10),
      recentErrorCount,
      approximateTranscriptTokens,
      completedStepTitles: completedStepTitles.slice(-8),
    };
  } catch {
    return empty;
  }
}

function computeStructuralSignals(
  input: StepSignalInput,
  tail: TranscriptTailSignals
): {
  phase: WorkflowPhase;
  breakdown: ComplexityBreakdown;
  complexityScore: number;
  confidence: number;
} {
  const stepContext = [
    input.promptOrStepText || '',
    tail.activePlanStepTitle ? `[Active Plan Step: ${tail.activePlanStepTitle}]` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const lower = stepContext.toLowerCase();
  const toolName = (input.toolName || '').toLowerCase();
  const argsJson = input.toolArgs ? JSON.stringify(input.toolArgs) : '';
  const targetFilePath = String(
    input.toolArgs?.Path ?? input.toolArgs?.file_path ?? input.toolArgs?.targetFile ?? ''
  ).toLowerCase();
  const commandLine = String(
    input.toolArgs?.CommandLine ?? input.toolArgs?.command ?? ''
  ).toLowerCase();
  const fileExt = targetFilePath ? path.extname(targetFilePath) : '';

  const errorCount = Math.max(input.recentErrors ?? 0, tail.recentErrorCount);
  const contextTok = Math.max(
    input.estimatedContextTokens ?? 0,
    tail.approximateTranscriptTokens,
    estimateTokens(stepContext + argsJson)
  );

  let reasoningDepth = 25;
  let codeComplexity = 25;
  const contextFootprint = Math.min(100, Math.round((contextTok / 140_000) * 100));
  const errorPressure = Math.min(100, errorCount * 38);
  let securitySensitivity = 10;
  let uiCreativity = 10;
  let boilerplateRatio = 25;

  const archHits = (
    lower.match(
      /\b(architect|architecture|distributed|microservice|consensus|concurrency|deadlock|race condition|lock-free|memory leak|state machine|compiler|ast|protocol|migration|scalab|high-availability|multi-tenant|system design|refactor.*across)\b/g
    ) ?? []
  ).length;
  const algoHits = (
    lower.match(
      /\b(algorithm|dynamic programming|graph|dijkstra|heuristic|convex|matrix|proof|theorem|big-o|complexity|optimization|cryptograph|zero-knowledge|quant|bayesian)\b/g
    ) ?? []
  ).length;
  const debugHits = (
    lower.match(
      /\b(root cause|intermittent|flaky|segfault|panic|stack trace|corrupt|investigate bug|regression|heisenbug|production incident|failing integration)\b/g
    ) ?? []
  ).length;
  const secHits = (
    lower.match(
      /\b(security|vulnerability|cve|auth|oauth|jwt|rbac|encryption|xss|csrf|sql injection|ssrf|privilege escalation|sandbox|audit|threat model)\b/g
    ) ?? []
  ).length;
  const uiHits = (
    lower.match(
      /\b(design system|responsive|animation|framer|glassmorphism|canvas|webgl|three\.js|ux|ui layout|interactive dashboard|theme|accessibility)\b/g
    ) ?? []
  ).length;

  const docHits = (
    lower.match(
      /\b(readme|changelog|jsdoc|docstring|comment|markdown|documentation|typo|spelling|translate|summarize notes|license)\b/g
    ) ?? []
  ).length;
  const testStubHits = (
    lower.match(
      /\b(unit test|test stub|mock data|fixture|snapshot test|jest|vitest|pytest.*basic|coverage for helper|boilerplate test)\b/g
    ) ?? []
  ).length;
  const opsFormatHits = (
    lower.match(
      /\b(prettier|eslint|lint|format|rename variable|bump version|package\.json|gitignore|env\.example|npm install|git status|git commit|clean up imports|scaffold folder)\b/g
    ) ?? []
  ).length;
  const boilerplateHits = (
    lower.match(
      /\b(crud|dto|interface definition|getter|setter|boilerplate|seed script|csv|json schema|simple endpoint|status healthcheck|constants file)\b/g
    ) ?? []
  ).length;

  reasoningDepth += archHits * 22 + algoHits * 26 + debugHits * 20;
  codeComplexity += archHits * 18 + algoHits * 20 + debugHits * 16 + uiHits * 12;
  securitySensitivity += secHits * 30;
  uiCreativity += uiHits * 26;
  boilerplateRatio += (docHits + testStubHits + opsFormatHits + boilerplateHits) * 24;

  if (['.md', '.mdx', '.txt', '.rst'].includes(fileExt)) {
    boilerplateRatio += 45;
    reasoningDepth -= 15;
    codeComplexity -= 18;
  } else if (
    ['.json', '.yaml', '.yml', '.toml', '.env'].includes(fileExt) &&
    !targetFilePath.includes('hooks')
  ) {
    boilerplateRatio += 35;
    reasoningDepth -= 12;
  } else if (/\.(test|spec)\.(ts|tsx|js|jsx|py|go|rs)$/.test(targetFilePath)) {
    boilerplateRatio += 30;
  }

  if (toolName === 'run_command' && commandLine) {
    if (
      /^(npm (i|install|run format|run lint)|npx prettier|eslint|git (status|diff|log|add|commit)|mkdir|dir|ls)\b/.test(
        commandLine
      )
    ) {
      boilerplateRatio += 45;
      reasoningDepth -= 15;
      codeComplexity -= 15;
    }
  }

  const codePayload = String(input.toolArgs?.Content ?? input.toolArgs?.Replacement ?? '');
  if (codePayload.length > 0 && !['.md', '.txt', '.json'].includes(fileExt)) {
    const controlFlowCount = (
      codePayload.match(
        /\b(async|await|Promise\.all|Mutex|Worker|try|catch|switch|recursion|transaction)\b/g
      ) ?? []
    ).length;
    if (controlFlowCount >= 6) {
      codeComplexity += 18;
      boilerplateRatio -= 15;
    } else if (controlFlowCount <= 1 && codePayload.length < 1800) {
      boilerplateRatio += 15;
    }
  }

  if (errorCount >= 2) {
    reasoningDepth += 28;
    codeComplexity += 20;
    boilerplateRatio = Math.max(5, boilerplateRatio - 40);
  }

  const clamp = (n: number) => Math.max(0, Math.min(100, Math.round(n)));
  const breakdown: ComplexityBreakdown = {
    reasoningDepth: clamp(reasoningDepth),
    codeComplexity: clamp(codeComplexity),
    contextFootprint: clamp(contextFootprint),
    errorPressure: clamp(errorPressure),
    securitySensitivity: clamp(securitySensitivity),
    uiCreativity: clamp(uiCreativity),
    boilerplateRatio: clamp(boilerplateRatio),
  };

  let phase: WorkflowPhase = 'standard_implementation';

  if (breakdown.errorPressure >= 70 || (debugHits >= 1 && breakdown.reasoningDepth >= 55)) {
    phase = 'deep_debugging';
  } else if (breakdown.securitySensitivity >= 65) {
    phase = 'security_audit';
  } else if (algoHits >= 1 && breakdown.reasoningDepth >= 60) {
    phase = 'algorithmic_reasoning';
  } else if (
    breakdown.contextFootprint >= 72 ||
    lower.includes('entire repo') ||
    lower.includes('all files')
  ) {
    phase = 'long_context_synthesis';
  } else if (archHits >= 1 && breakdown.reasoningDepth >= 58) {
    phase = 'architecture_design';
  } else if (breakdown.uiCreativity >= 60) {
    phase = 'ui_frontend';
  } else if (
    ['.md', '.mdx', '.txt'].includes(fileExt) ||
    (docHits >= 1 && archHits === 0 && secHits === 0 && debugHits === 0)
  ) {
    phase = 'documentation_markdown';
  } else if (opsFormatHits >= 1 && archHits === 0 && debugHits === 0 && secHits === 0) {
    phase = 'formatting_and_ops';
  } else if (
    (/\.(test|spec)\./.test(targetFilePath) || testStubHits >= 1) &&
    errorCount === 0 &&
    archHits === 0
  ) {
    phase = 'unit_testing_boilerplate';
  } else if (breakdown.boilerplateRatio >= 62 && breakdown.reasoningDepth <= 42) {
    phase = 'routine_boilerplate';
  }

  const rawComplexity =
    breakdown.reasoningDepth * 0.32 +
    breakdown.codeComplexity * 0.25 +
    breakdown.errorPressure * 0.16 +
    breakdown.securitySensitivity * 0.12 +
    breakdown.uiCreativity * 0.08 +
    breakdown.contextFootprint * 0.07 -
    Math.max(0, breakdown.boilerplateRatio - 40) * 0.35;

  const complexityScore = clamp(rawComplexity);
  const signalStrength =
    archHits +
    algoHits +
    debugHits +
    secHits +
    uiHits +
    docHits +
    testStubHits +
    opsFormatHits +
    boilerplateHits +
    errorCount;
  const confidence = Number(Math.min(0.96, 0.62 + signalStrength * 0.06).toFixed(2));

  return { phase, breakdown, complexityScore, confidence };
}

const EASY_PHASES: Set<WorkflowPhase> = new Set([
  'documentation_markdown',
  'formatting_and_ops',
  'unit_testing_boilerplate',
  'routine_boilerplate',
]);

const HARD_PHASES: Set<WorkflowPhase> = new Set([
  'architecture_design',
  'deep_debugging',
  'algorithmic_reasoning',
  'security_audit',
]);

export class WorkflowAnalyzer {
  private readonly db: FluxRouteDB;
  private readonly catalog: ModelCatalogService;

  constructor(db: FluxRouteDB, catalog: ModelCatalogService) {
    this.db = db;
    this.catalog = catalog;
  }

  private async tryLiveMicroClassifier(
    text: string,
    hasSecrets: boolean
  ): Promise<{ phase?: WorkflowPhase; complexityScore?: number } | null> {
    const policy = this.db.getPolicy();
    // Never send payloads containing live secrets to external micro-classifiers
    if (!policy.enableLiveLlmClassifier || hasSecrets || text.trim().length < 20) return null;

    const validPhases: WorkflowPhase[] = [
      'architecture_design',
      'deep_debugging',
      'algorithmic_reasoning',
      'security_audit',
      'ui_frontend',
      'long_context_synthesis',
      'standard_implementation',
      'unit_testing_boilerplate',
      'documentation_markdown',
      'formatting_and_ops',
      'routine_boilerplate',
    ];

    const prompt = `Classify this software engineering workflow step into JSON {"phase": "<one of: ${validPhases.join('|')}>", "complexityScore": <0-100 integer>}. Step:\n${text.slice(0, 1200)}`;

    const geminiKey = resolveProviderApiKey(this.db, 'google').key;
    if (geminiKey) {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 1800);
        const res = await fetch(
          'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent',
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-goog-api-key': geminiKey,
            },
            body: JSON.stringify({
              contents: [{ role: 'user', parts: [{ text: prompt }] }],
              generationConfig: {
                temperature: 0,
                maxOutputTokens: 80,
                responseMimeType: 'application/json',
              },
            }),
            signal: controller.signal,
          }
        );
        clearTimeout(timer);
        if (res.ok) {
          const data = (await res.json()) as {
            candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
          };
          const raw = data.candidates?.[0]?.content?.parts?.[0]?.text;
          if (raw) {
            const parsed = JSON.parse(raw) as { phase?: WorkflowPhase; complexityScore?: number };
            if (parsed.phase && validPhases.includes(parsed.phase)) {
              return parsed;
            }
          }
        }
      } catch {
        // Fallback silently
      }
    }

    const openAiKey = resolveProviderApiKey(this.db, 'openai').key;
    if (openAiKey) {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 1800);
        const res = await fetch('https://api.openai.com/v1/chat/completions', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${openAiKey}`,
          },
          body: JSON.stringify({
            model: 'gpt-4.1-nano',
            temperature: 0,
            max_tokens: 80,
            response_format: { type: 'json_object' },
            messages: [{ role: 'user', content: prompt }],
          }),
          signal: controller.signal,
        });
        clearTimeout(timer);
        if (res.ok) {
          const data = (await res.json()) as {
            choices?: Array<{ message?: { content?: string } }>;
          };
          const raw = data.choices?.[0]?.message?.content;
          if (raw) {
            const parsed = JSON.parse(raw) as { phase?: WorkflowPhase; complexityScore?: number };
            if (parsed.phase && validPhases.includes(parsed.phase)) {
              return parsed;
            }
          }
        }
      } catch {
        // Fallback silently
      }
    }

    return null;
  }

  private scoreCandidateForPhase(
    model: SyncedModelRecord,
    phase: WorkflowPhase,
    complexityScore: number,
    requiredContextTokens: number,
    preferredProviders: string[],
    allowFreeCommunity: boolean,
    hasSecrets: boolean
  ): { fitScore: number; rationale: string } {
    if (model.isFreeCommunity && (!allowFreeCommunity || hasSecrets)) {
      return { fitScore: -1, rationale: 'Free community endpoint gated by privacy policy' };
    }
    if (model.contextLength < requiredContextTokens * 1.15) {
      return { fitScore: -1, rationale: 'Insufficient context window' };
    }
    if (!model.supportsTools && model.provider !== 'ollama') {
      return { fitScore: -1, rationale: 'Does not advertise tool calling support' };
    }

    let score = 50;
    const reasons: string[] = [];
    const lowerId = model.apiModelId.toLowerCase();

    if (model.strengths.includes(phase)) {
      score += 24;
      reasons.push(`aligned with ${phase.replace(/_/g, ' ')}`);
    }

    const weightedPrice = model.inputCostPer1M + model.outputCostPer1M * 2;

    if (EASY_PHASES.has(phase) || complexityScore <= 34) {
      if (model.tier === 'fast_economy') {
        score += 32;
        reasons.push('fast economy tier conserves frontier quota');
      } else if (model.tier === 'local_free') {
        score += 30;
        reasons.push('zero-cost local execution');
      } else if (model.tier === 'frontier_reasoning' || model.tier === 'frontier_coding') {
        score -= 35;
      }
      score += Math.max(0, 18 - weightedPrice * 4);

      if (
        (model.provider === 'google' && lowerId.includes('gemini') && lowerId.includes('flash')) ||
        (model.provider === 'openai' && (lowerId.includes('mini') || lowerId.includes('nano'))) ||
        (model.provider === 'anthropic' && lowerId.includes('haiku'))
      ) {
        score += 18;
      }
    } else if (HARD_PHASES.has(phase) || complexityScore >= 65) {
      if (phase === 'algorithmic_reasoning' && model.supportsReasoning) {
        score += 28;
        reasons.push('native multi-step reasoning capability');
      }
      if (model.tier === 'frontier_reasoning' || model.tier === 'frontier_coding') {
        score += 30;
        reasons.push('frontier multi-file & reasoning accuracy');
      } else if (model.tier === 'fast_economy' || model.tier === 'local_free') {
        score -= 40;
      }

      if (
        (model.provider === 'anthropic' && (lowerId.includes('opus') || lowerId.includes('sonnet'))) ||
        (model.provider === 'openai' && /\b(o3|o4|gpt-4\.1|gpt-5|gpt-6)\b/.test(lowerId) && !lowerId.includes('mini') && !lowerId.includes('nano')) ||
        (model.provider === 'google' && lowerId.includes('gemini') && (lowerId.includes('pro') || lowerId.includes('carbon')))
      ) {
        score += 18;
      }
    } else if (phase === 'long_context_synthesis') {
      if (model.contextLength >= 900_000) {
        score += 38;
        reasons.push(`${Math.round(model.contextLength / 1000)}k token context window`);
      }
    } else if (phase === 'ui_frontend') {
      if (
        model.provider === 'anthropic' ||
        (model.provider === 'google' && lowerId.includes('pro')) ||
        (model.provider === 'openai' && !lowerId.includes('nano'))
      ) {
        score += 24;
        reasons.push('strong UI/frontend layout synthesis');
      }
    } else {
      if (model.tier === 'balanced' || model.tier === 'fast_economy') {
        score += 18;
      }
      if (
        lowerId.includes('gemini') ||
        lowerId.includes('sonnet') ||
        lowerId.includes('gpt-')
      ) {
        score += 14;
      }
    }

    const prefIdx = preferredProviders.indexOf(model.provider);
    if (prefIdx !== -1) {
      score += Math.max(2, 10 - prefIdx * 2);
    }

    if (this.catalog.isModelApiExecutable(model)) {
      score += 6;
      reasons.push('API key ready');
    }

    return {
      fitScore: Math.round(score),
      rationale: reasons.join('; ') || `${model.tier.replace(/_/g, ' ')} model`,
    };
  }

  public async analyzeStep(input: StepSignalInput): Promise<WorkflowAnalysisResult> {
    await this.catalog.ensureSynced();
    const policy = this.db.getPolicy();
    const tail = readRecentTranscriptSignals(input.transcriptPath);

    const fullInspectText = `${input.promptOrStepText}\n${input.toolArgs ? JSON.stringify(input.toolArgs) : ''}`;
    const dlpScan = scanSensitiveContent(fullInspectText);
    const securityWarning = dlpScan.hasSecrets
      ? `DLP Notice: Detected ${dlpScan.detectedTypes.join(', ')} in step payload. Free/unverified external endpoints are blocked and secrets are redacted from telemetry.`
      : undefined;

    let { phase, breakdown, complexityScore, confidence } = computeStructuralSignals(input, tail);
    let classifierMethod: WorkflowAnalysisResult['classifierMethod'] = 'structural_trajectory';

    if (input.useLiveClassifierIfAvailable && confidence < 0.78) {
      const liveRes = await this.tryLiveMicroClassifier(
        `${input.promptOrStepText}\n${tail.activePlanStepTitle ?? ''}`,
        dlpScan.hasSecrets
      );
      if (liveRes?.phase) {
        phase = liveRes.phase;
        if (typeof liveRes.complexityScore === 'number') {
          complexityScore = Math.round((complexityScore + liveRes.complexityScore) / 2);
        }
        confidence = Math.max(confidence, 0.88);
        classifierMethod = 'hybrid_live_llm';
      }
    }

    const activeRaw = input.activeModel?.trim() || 'auto';
    const activeResolved = this.catalog.resolveModel(activeRaw);

    const baseTextTokens = estimateTokens(fullInspectText);
    const activeSessionTokens = Math.max(
      input.estimatedContextTokens ?? 0,
      tail.approximateTranscriptTokens,
      baseTextTokens + 2500
    );

    const handoffOverheadTokens = 1400;
    const estimatedInputTokens = activeSessionTokens;
    const estimatedOutputTokens = EASY_PHASES.has(phase)
      ? 900
      : HARD_PHASES.has(phase)
        ? 2400
        : 1400;

    const calcStepCost = (m: SyncedModelRecord, inTok: number, outTok: number): number =>
      Number(
        (
          (inTok / 1_000_000) * m.inputCostPer1M +
          (outTok / 1_000_000) * m.outputCostPer1M
        ).toFixed(6)
      );

    const activeStepCostUsd = activeResolved
      ? calcStepCost(activeResolved, estimatedInputTokens, estimatedOutputTokens)
      : 0;

    const allModels = this.db.listSyncedModels();
    const candidates: ModelCandidate[] = [];

    for (const m of allModels) {
      const { fitScore, rationale } = this.scoreCandidateForPhase(
        m,
        phase,
        complexityScore,
        Math.min(estimatedInputTokens, 32_000),
        policy.preferredProviders,
        policy.allowFreeCommunityEndpoints,
        dlpScan.hasSecrets
      );
      if (fitScore < 40) continue;

      const delegatedInputTokens = Math.min(
        estimatedInputTokens,
        baseTextTokens + handoffOverheadTokens
      );
      const estimatedStepCostUsd = calcStepCost(m, delegatedInputTokens, estimatedOutputTokens);
      const savingsVsActiveUsd = activeResolved
        ? Number((activeStepCostUsd - estimatedStepCostUsd).toFixed(6))
        : 0;
      const savingsPercent =
        activeStepCostUsd > 0
          ? Number(((savingsVsActiveUsd / activeStepCostUsd) * 100).toFixed(1))
          : 0;

      candidates.push({
        model: m,
        fitScore,
        estimatedStepCostUsd,
        savingsVsActiveUsd,
        savingsPercent,
        apiReady: this.catalog.isModelApiExecutable(m),
        rationale,
      });
    }

    candidates.sort((a, b) => b.fitScore - a.fitScore);

    const diverseTop: ModelCandidate[] = [];
    const seenProviders = new Set<string>();
    for (const c of candidates) {
      if (!seenProviders.has(c.model.provider) || diverseTop.length < 2) {
        diverseTop.push(c);
        seenProviders.add(c.model.provider);
      }
      if (diverseTop.length >= 5) break;
    }

    const recommended = diverseTop[0] ?? candidates[0] ?? null;

    let direction: SwitchDirection = 'stay';
    let shouldSwitch = false;
    let headline = 'Current model fits active workflow step';
    let reason = `Phase "${phase.replace(/_/g, ' ')}" (complexity ${complexityScore}/100) aligns with ${activeResolved?.displayName ?? activeRaw}.`;

    if (recommended && activeResolved && recommended.model.id !== activeResolved.id) {
      const activeIsExpensive =
        activeResolved.tier === 'frontier_reasoning' ||
        activeResolved.tier === 'frontier_coding' ||
        activeResolved.inputCostPer1M >= 1.8;

      const activeIsLightweight =
        activeResolved.tier === 'fast_economy' || activeResolved.tier === 'local_free';

      if (
        activeIsExpensive &&
        (EASY_PHASES.has(phase) || complexityScore <= 35) &&
        recommended.savingsPercent >= policy.minSavingsPercentToNotify
      ) {
        direction = 'downgrade_save';
        shouldSwitch = true;
        headline = `Step-down available: ${activeResolved.displayName} → ${recommended.model.displayName}`;
        reason = `Workflow shifted to "${phase.replace(/_/g, ' ')}" (${complexityScore}/100). ${recommended.model.displayName} completes this reliably while saving ~${recommended.savingsPercent}% ($${recommended.savingsVsActiveUsd.toFixed(4)}).`;
      } else if (
        activeIsLightweight &&
        (HARD_PHASES.has(phase) || complexityScore >= 68 || breakdown.errorPressure >= 70)
      ) {
        direction = 'upgrade_rescue';
        shouldSwitch = true;
        headline = `Escalation advised: ${activeResolved.displayName} → ${recommended.model.displayName}`;
        reason =
          breakdown.errorPressure >= 70
            ? `Repeated tool/test failures detected during "${phase.replace(/_/g, ' ')}". Escalating to ${recommended.model.displayName} (${recommended.rationale}) prevents failure loops.`
            : `Phase "${phase.replace(/_/g, ' ')}" (${complexityScore}/100) benefits from ${recommended.model.displayName} frontier reasoning.`;
      } else if (
        phase === 'long_context_synthesis' &&
        activeResolved.contextLength < 400_000 &&
        recommended.model.contextLength >= 800_000
      ) {
        direction = 'capability_pivot';
        shouldSwitch = true;
        headline = `Long-context pivot: ${recommended.model.displayName}`;
        reason = `Context footprint (~${Math.round(estimatedInputTokens / 1000)}k tokens) fits ${recommended.model.displayName} (${Math.round(recommended.model.contextLength / 1000)}k window).`;
      }
    } else if (recommended && !activeResolved) {
      headline = `Recommended ${recommended.model.displayName} for ${phase.replace(/_/g, ' ')}`;
      reason = `Complexity ${complexityScore}/100 (${phase.replace(/_/g, ' ')}): ${recommended.rationale}.`;
    }

    return {
      timestamp: new Date().toISOString(),
      phase,
      complexityScore,
      confidence,
      classifierMethod,
      breakdown,
      estimatedInputTokens,
      estimatedOutputTokens,
      handoffOverheadTokens,
      activeModelResolved: activeResolved,
      activeModelRaw: activeRaw,
      activeStepCostUsd,
      recommended,
      alternatives: diverseTop.slice(1, 5),
      direction,
      shouldSwitch,
      netSavingsUsd: recommended ? recommended.savingsVsActiveUsd : 0,
      savingsPercent: recommended ? recommended.savingsPercent : 0,
      headline,
      reason,
      securityWarning,
    };
  }
}
