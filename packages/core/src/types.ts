import type { SecurityPosture } from './security.js';

export type ProviderId =
  | 'google'
  | 'anthropic'
  | 'openai'
  | 'openrouter'
  | 'ollama'
  | 'xai'
  | 'deepseek'
  | 'groq'
  | 'custom';

export type ModelTier =
  | 'frontier_reasoning'
  | 'frontier_coding'
  | 'long_context'
  | 'balanced'
  | 'fast_economy'
  | 'local_free';

export type WorkflowPhase =
  | 'architecture_design'
  | 'deep_debugging'
  | 'algorithmic_reasoning'
  | 'security_audit'
  | 'ui_frontend'
  | 'long_context_synthesis'
  | 'standard_implementation'
  | 'unit_testing_boilerplate'
  | 'documentation_markdown'
  | 'formatting_and_ops'
  | 'routine_boilerplate';

export type RoutingMode = 'manual_ask' | 'auto_switch' | 'notify_only' | 'off';

export type SwitchDirection = 'stay' | 'downgrade_save' | 'upgrade_rescue' | 'capability_pivot';

export interface SyncedModelRecord {
  id: string;
  provider: ProviderId;
  apiModelId: string;
  displayName: string;
  contextLength: number;
  inputCostPer1M: number;
  outputCostPer1M: number;
  supportsTools: boolean;
  supportsVision: boolean;
  supportsReasoning: boolean;
  isFreeCommunity?: boolean;
  tier: ModelTier;
  strengths: WorkflowPhase[];
  source: string;
  syncedAt: string;
}

export interface ComplexityBreakdown {
  reasoningDepth: number;
  codeComplexity: number;
  contextFootprint: number;
  errorPressure: number;
  securitySensitivity: number;
  uiCreativity: number;
  boilerplateRatio: number;
}

export interface StepSignalInput {
  conversationId?: string;
  activeModel?: string;
  promptOrStepText: string;
  toolName?: string;
  toolArgs?: Record<string, unknown>;
  recentErrors?: number;
  estimatedContextTokens?: number;
  transcriptPath?: string;
  workspacePath?: string;
  stepIdx?: number;
  invocationNum?: number;
  useLiveClassifierIfAvailable?: boolean;
}

export interface ModelCandidate {
  model: SyncedModelRecord;
  fitScore: number;
  estimatedStepCostUsd: number;
  savingsVsActiveUsd: number;
  savingsPercent: number;
  apiReady: boolean;
  rationale: string;
}

export interface WorkflowAnalysisResult {
  timestamp: string;
  phase: WorkflowPhase;
  complexityScore: number;
  confidence: number;
  classifierMethod: 'structural_trajectory' | 'hybrid_live_llm';
  breakdown: ComplexityBreakdown;
  estimatedInputTokens: number;
  estimatedOutputTokens: number;
  handoffOverheadTokens: number;
  activeModelResolved: SyncedModelRecord | null;
  activeModelRaw: string;
  activeStepCostUsd: number;
  recommended: ModelCandidate | null;
  alternatives: ModelCandidate[];
  direction: SwitchDirection;
  shouldSwitch: boolean;
  netSavingsUsd: number;
  savingsPercent: number;
  headline: string;
  reason: string;
  securityWarning?: string;
}

export interface RouterPolicyConfig {
  mode: RoutingMode;
  desktopNotifications: boolean;
  webhookUrl: string;
  minSavingsPercentToNotify: number;
  minStepCooldown: number;
  errorStreakToEscalate: number;
  enableLiveLlmClassifier: boolean;
  allowFreeCommunityEndpoints: boolean;
  preferredProviders: ProviderId[];
  customOpenAiBaseUrl: string;
  customOpenAiModel: string;
  ollamaBaseUrl: string;
  dailyBudgetUsd: number;
}

export interface RoutingEventRecord {
  id: number;
  timestamp: string;
  conversationId: string;
  stepIdx: number;
  hookEvent: string;
  phase: WorkflowPhase;
  complexityScore: number;
  direction: SwitchDirection;
  activeModel: string;
  recommendedModel: string;
  estimatedInputTokens: number;
  estimatedOutputTokens: number;
  activeCostUsd: number;
  recommendedCostUsd: number;
  potentialSavingsUsd: number;
  decisionOutcome: string;
  reason: string;
}

export interface ExecutionRecord {
  id: number;
  timestamp: string;
  conversationId: string;
  provider: ProviderId;
  modelId: string;
  baselineModelId: string;
  phase: WorkflowPhase;
  inputTokens: number;
  outputTokens: number;
  actualCostUsd: number;
  baselineCostUsd: number;
  realizedSavingsUsd: number;
  latencyMs: number;
  status: 'success' | 'error';
  errorMessage?: string;
}

export interface ExecutePromptRequest {
  prompt: string;
  systemInstruction?: string;
  contextCapsule?: string;
  preferredProvider?: ProviderId;
  targetModelId?: string;
  baselineModel?: string;
  conversationId?: string;
  maxOutputTokens?: number;
  temperature?: number;
}

export interface ExecutePromptResponse {
  success: boolean;
  provider: ProviderId;
  modelUsed: string;
  outputText: string;
  inputTokens: number;
  outputTokens: number;
  actualCostUsd: number;
  baselineCostUsd: number;
  realizedSavingsUsd: number;
  latencyMs: number;
  analysis: WorkflowAnalysisResult;
  fallbackChainAttempted: string[];
  error?: string;
}

export interface HandoffCapsule {
  generatedAt: string;
  conversationId: string;
  fromModel: string;
  targetModel: string;
  targetPhase: WorkflowPhase;
  workspacePath: string;
  gitBranch: string;
  modifiedFiles: string[];
  completedActionsSummary: string[];
  recentErrors: string[];
  remainingTaskPrompt: string;
  compactMarkdown: string;
  estimatedCapsuleTokens: number;
}

export interface ProviderHealthStatus {
  provider: ProviderId;
  configured: boolean;
  authSource: 'env' | 'stored_config' | 'local_daemon' | 'none';
  endpoint: string;
  availableModelCount: number;
}

export interface TelemetrySummary {
  catalogSyncedCount: number;
  catalogLastSyncedAt: string | null;
  totalEvaluations: number;
  totalSwitchAlerts: number;
  totalDirectExecutions: number;
  totalInputTokensExecuted: number;
  totalOutputTokensExecuted: number;
  totalActualSpendUsd: number;
  totalRealizedSavingsUsd: number;
  totalPotentialSavingsUsd: number;
  todaySpendUsd: number;
  byProvider: Array<{
    provider: string;
    calls: number;
    inputTokens: number;
    outputTokens: number;
    spendUsd: number;
    savedUsd: number;
  }>;
  recentEvents: RoutingEventRecord[];
  recentExecutions: ExecutionRecord[];
  providers: ProviderHealthStatus[];
  policy: RouterPolicyConfig;
  security: SecurityPosture;
}
