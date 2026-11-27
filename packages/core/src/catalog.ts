import type { FluxRouteDB } from './database.js';
import type {
  ModelTier,
  ProviderHealthStatus,
  ProviderId,
  SyncedModelRecord,
  WorkflowPhase,
} from './types.js';

interface OpenRouterModelItem {
  id: string;
  name?: string;
  context_length?: number;
  pricing?: {
    prompt?: string;
    completion?: string;
  };
  architecture?: {
    modality?: string;
    input_modalities?: string[];
    output_modalities?: string[];
  };
  supported_parameters?: string[];
}

const ENV_KEY_MAP: Record<ProviderId, string[]> = {
  google: ['GEMINI_API_KEY', 'GOOGLE_API_KEY'],
  anthropic: ['ANTHROPIC_API_KEY'],
  openai: ['OPENAI_API_KEY'],
  openrouter: ['OPENROUTER_API_KEY'],
  xai: ['XAI_API_KEY'],
  deepseek: ['DEEPSEEK_API_KEY'],
  groq: ['GROQ_API_KEY'],
  ollama: [],
  custom: ['CUSTOM_OPENAI_API_KEY'],
};

// Exclude offline batch queues and non-chat audio/music/image/moderation/guard models
const NON_INTERACTIVE_CHAT_REGEX =
  /(:batch\b|:extended\b|\blyria\b|\bimagen\b|\bveo\b|\bwhisper\b|\btts\b|\bembed|\bmoderation\b|\bsafeguard\b|\bguard\b|\brerank)/i;

export function resolveProviderApiKey(
  db: FluxRouteDB,
  provider: ProviderId
): { key: string | null; source: 'env' | 'stored_config' | 'local_daemon' | 'none' } {
  if (provider === 'ollama') {
    return { key: 'local', source: 'local_daemon' };
  }
  const envNames = ENV_KEY_MAP[provider] ?? [];
  for (const envName of envNames) {
    const val = process.env[envName];
    if (val && val.trim().length > 0) {
      return { key: val.trim(), source: 'env' };
    }
  }
  const stored = db.getStoredProviderApiKey(provider);
  if (stored && stored.trim().length > 0) {
    return { key: stored.trim(), source: 'stored_config' };
  }
  return { key: null, source: 'none' };
}

function mapVendorPrefixToProvider(openRouterId: string): {
  provider: ProviderId;
  apiModelId: string;
} {
  const slashIdx = openRouterId.indexOf('/');
  if (slashIdx === -1) {
    return { provider: 'openrouter', apiModelId: openRouterId };
  }
  const vendor = openRouterId.slice(0, slashIdx).toLowerCase();
  const slug = openRouterId.slice(slashIdx + 1);

  switch (vendor) {
    case 'google':
      return { provider: 'google', apiModelId: slug };
    case 'anthropic':
      return { provider: 'anthropic', apiModelId: slug };
    case 'openai':
      return { provider: 'openai', apiModelId: slug };
    case 'x-ai':
      return { provider: 'xai', apiModelId: slug };
    case 'deepseek':
      return { provider: 'deepseek', apiModelId: slug };
    default:
      return { provider: 'openrouter', apiModelId: openRouterId };
  }
}

function classifyLiveModelMetadata(params: {
  id: string;
  provider: ProviderId;
  contextLength: number;
  inputCostPer1M: number;
  outputCostPer1M: number;
  supportsReasoning: boolean;
  supportsTools: boolean;
}): { tier: ModelTier; strengths: WorkflowPhase[] } {
  const lower = params.id.toLowerCase();
  const totalWeightedCost = params.inputCostPer1M + params.outputCostPer1M * 2;
  const strengths = new Set<WorkflowPhase>();

  if (params.provider === 'ollama') {
    strengths.add('routine_boilerplate');
    strengths.add('formatting_and_ops');
    strengths.add('documentation_markdown');
    strengths.add('unit_testing_boilerplate');
    return { tier: 'local_free', strengths: Array.from(strengths) };
  }

  if (params.contextLength >= 400_000) {
    strengths.add('long_context_synthesis');
  }

  const isReasoningLine =
    params.supportsReasoning ||
    /\b(o1|o3|o4|r1|thinking|reasoner)\b/.test(lower) ||
    lower.includes('opus');

  const isEconomyLine =
    lower.includes('flash') ||
    lower.includes('mini') ||
    lower.includes('nano') ||
    lower.includes('haiku') ||
    lower.includes('lite') ||
    (totalWeightedCost > 0 && totalWeightedCost <= 2.4);

  const isFrontierCoding =
    (lower.includes('claude') && (lower.includes('sonnet') || lower.includes('opus'))) ||
    (lower.includes('gpt-') && !isEconomyLine && !lower.includes('oss')) ||
    (lower.includes('gemini') && (lower.includes('pro') || lower.includes('carbon'))) ||
    lower.includes('codex');

  let tier: ModelTier = 'balanced';

  if (isEconomyLine && !lower.includes('o3-pro') && !lower.includes('opus')) {
    tier = 'fast_economy';
    strengths.add('routine_boilerplate');
    strengths.add('unit_testing_boilerplate');
    strengths.add('documentation_markdown');
    strengths.add('formatting_and_ops');
    strengths.add('standard_implementation');
  } else if (isReasoningLine && totalWeightedCost >= 5.5) {
    tier = 'frontier_reasoning';
    strengths.add('architecture_design');
    strengths.add('deep_debugging');
    strengths.add('algorithmic_reasoning');
    strengths.add('security_audit');
  } else if (isFrontierCoding || totalWeightedCost >= 7.0) {
    tier = 'frontier_coding';
    strengths.add('architecture_design');
    strengths.add('deep_debugging');
    strengths.add('ui_frontend');
    strengths.add('security_audit');
    strengths.add('standard_implementation');
  } else if (params.contextLength >= 500_000) {
    tier = 'long_context';
    strengths.add('long_context_synthesis');
    strengths.add('standard_implementation');
  } else {
    tier = 'balanced';
    strengths.add('standard_implementation');
    strengths.add('unit_testing_boilerplate');
    strengths.add('documentation_markdown');
  }

  if (
    params.provider === 'anthropic' &&
    (tier === 'frontier_coding' || tier === 'frontier_reasoning')
  ) {
    strengths.add('ui_frontend');
    strengths.add('architecture_design');
    strengths.add('deep_debugging');
  }
  if (params.provider === 'openai' && (isReasoningLine || tier === 'frontier_coding')) {
    strengths.add('algorithmic_reasoning');
    strengths.add('deep_debugging');
  }
  if (params.provider === 'google' && params.contextLength >= 800_000) {
    strengths.add('long_context_synthesis');
  }

  return { tier, strengths: Array.from(strengths) };
}

export class ModelCatalogService {
  private readonly db: FluxRouteDB;

  constructor(db: FluxRouteDB) {
    this.db = db;
  }

  public async syncLiveCatalog(options?: { force?: boolean }): Promise<{
    syncedCount: number;
    openRouterCount: number;
    ollamaCount: number;
    syncedAt: string;
    errors: string[];
  }> {
    const meta = this.db.getCatalogMeta();
    const errors: string[] = [];

    if (!options?.force && meta.count > 20 && meta.lastSyncedAt) {
      const ageMs = Date.now() - new Date(meta.lastSyncedAt).getTime();
      if (ageMs >= 0 && ageMs < 30 * 60 * 1000) {
        return {
          syncedCount: meta.count,
          openRouterCount: meta.count,
          ollamaCount: 0,
          syncedAt: meta.lastSyncedAt,
          errors: [],
        };
      }
    }

    const syncedAt = new Date().toISOString();
    const openRouterModels: SyncedModelRecord[] = [];
    const ollamaModels: SyncedModelRecord[] = [];

    // 1. Live OpenRouter Interactive LLM Catalog
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 12_000);
      const res = await fetch('https://openrouter.ai/api/v1/models', {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      });
      clearTimeout(timer);

      if (!res.ok) {
        errors.push(`OpenRouter catalog HTTP ${res.status}`);
      } else {
        const payload = (await res.json()) as { data?: OpenRouterModelItem[] };
        const items = Array.isArray(payload.data) ? payload.data : [];

        for (const item of items) {
          if (!item?.id || item.id.includes('auto') || NON_INTERACTIVE_CHAT_REGEX.test(item.id)) {
            continue;
          }

          // Require text output modality so audio/image-only generators are excluded
          const outMods = item.architecture?.output_modalities;
          if (Array.isArray(outMods) && outMods.length > 0 && !outMods.includes('text')) {
            continue;
          }

          const promptPerTok = Number(item.pricing?.prompt ?? NaN);
          const completionPerTok = Number(item.pricing?.completion ?? NaN);
          if (!Number.isFinite(promptPerTok) || !Number.isFinite(completionPerTok)) continue;
          if (promptPerTok < 0 || completionPerTok < 0) continue;

          // Exclude $0 non-:free placeholder/preview anomalies without valid pricing
          const isFreeCommunity = item.id.endsWith(':free');
          if (!isFreeCommunity && promptPerTok === 0 && completionPerTok === 0) {
            continue;
          }

          const inputCostPer1M = Number((promptPerTok * 1_000_000).toFixed(4));
          const outputCostPer1M = Number((completionPerTok * 1_000_000).toFixed(4));
          const contextLength = Number(item.context_length ?? 0);
          if (contextLength < 4096) continue;

          const { provider, apiModelId } = mapVendorPrefixToProvider(item.id);
          const paramsList = Array.isArray(item.supported_parameters)
            ? item.supported_parameters
            : [];
          const supportsTools =
            paramsList.includes('tools') || paramsList.includes('tool_choice');
          const supportsReasoning =
            paramsList.includes('reasoning') || paramsList.includes('include_reasoning');
          const inputMods = item.architecture?.input_modalities ?? [];
          const supportsVision =
            inputMods.includes('image') ||
            Boolean(item.architecture?.modality?.includes('image'));

          const { tier, strengths } = classifyLiveModelMetadata({
            id: item.id,
            provider,
            contextLength,
            inputCostPer1M,
            outputCostPer1M,
            supportsReasoning,
            supportsTools,
          });

          openRouterModels.push({
            id: item.id,
            provider,
            apiModelId,
            displayName: item.name || item.id,
            contextLength,
            inputCostPer1M,
            outputCostPer1M,
            supportsTools,
            supportsVision,
            supportsReasoning,
            isFreeCommunity,
            tier,
            strengths,
            source: 'openrouter_live',
            syncedAt,
          });
        }
      }
    } catch (err) {
      errors.push(`OpenRouter sync failed: ${err instanceof Error ? err.message : String(err)}`);
    }

    if (openRouterModels.length > 0) {
      this.db.replaceSyncedModelsBySource('openrouter_live', openRouterModels);
    }

    // 2. Live Local Ollama Discovery (loopback verified)
    const policy = this.db.getPolicy();
    const ollamaUrl = (policy.ollamaBaseUrl || 'http://127.0.0.1:11434').replace(/\/+$/, '');
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 1000);
      const res = await fetch(`${ollamaUrl}/api/tags`, {
        method: 'GET',
        signal: controller.signal,
      });
      clearTimeout(timer);

      if (res.ok) {
        const data = (await res.json()) as {
          models?: Array<{ name: string; details?: { parameter_size?: string } }>;
        };
        for (const m of data.models ?? []) {
          if (!m.name) continue;
          ollamaModels.push({
            id: `ollama/${m.name}`,
            provider: 'ollama',
            apiModelId: m.name,
            displayName: `Ollama: ${m.name}${m.details?.parameter_size ? ` (${m.details.parameter_size})` : ''}`,
            contextLength: 32_768,
            inputCostPer1M: 0,
            outputCostPer1M: 0,
            supportsTools: true,
            supportsVision: m.name.includes('vl') || m.name.includes('vision'),
            supportsReasoning: m.name.includes('r1') || m.name.includes('qwq'),
            tier: 'local_free',
            strengths: [
              'routine_boilerplate',
              'formatting_and_ops',
              'documentation_markdown',
              'unit_testing_boilerplate',
            ],
            source: 'ollama_local',
            syncedAt,
          });
        }
        this.db.replaceSyncedModelsBySource('ollama_local', ollamaModels);
      }
    } catch {
      // Local Ollama daemon not active
    }

    const updatedMeta = this.db.getCatalogMeta();
    return {
      syncedCount: updatedMeta.count,
      openRouterCount: openRouterModels.length,
      ollamaCount: ollamaModels.length,
      syncedAt: updatedMeta.lastSyncedAt ?? syncedAt,
      errors,
    };
  }

  public async ensureSynced(): Promise<void> {
    const meta = this.db.getCatalogMeta();
    if (meta.count === 0) {
      await this.syncLiveCatalog({ force: true });
    }
  }

  public resolveModel(rawModelName?: string): SyncedModelRecord | null {
    if (!rawModelName || !rawModelName.trim()) return null;
    const all = this.db
      .listSyncedModels()
      .filter((m) => !m.isFreeCommunity && !m.id.includes(':batch'));
    if (all.length === 0) return null;

    const clean = rawModelName.trim().toLowerCase();

    const exact = all.find(
      (m) => m.id.toLowerCase() === clean || m.apiModelId.toLowerCase() === clean
    );
    if (exact) return exact;

    if (clean === 'flash' || clean === 'flash-lite' || clean === 'flash_lite') {
      const flashes = all
        .filter(
          (m) =>
            m.provider === 'google' &&
            m.apiModelId.includes('gemini') &&
            m.apiModelId.includes(clean.includes('lite') ? 'lite' : 'flash') &&
            m.supportsTools
        )
        .sort((a, b) => b.id.localeCompare(a.id));
      if (flashes.length > 0) return flashes[0];
    }

    if (
      clean === 'pro' ||
      clean.includes('carbon') ||
      (clean.includes('gemini') && clean.includes('pro'))
    ) {
      const pros = all
        .filter(
          (m) =>
            m.provider === 'google' &&
            m.apiModelId.includes('gemini') &&
            (m.apiModelId.includes('pro') || m.apiModelId.includes('carbon'))
        )
        .sort((a, b) => b.inputCostPer1M - a.inputCostPer1M);
      if (pros.length > 0) return pros[0];
    }

    if (clean.includes('opus')) {
      const opuses = all
        .filter((m) => m.provider === 'anthropic' && m.apiModelId.includes('opus'))
        .sort((a, b) => b.inputCostPer1M - a.inputCostPer1M);
      if (opuses.length > 0) return opuses[0];
    }

    if (clean.includes('sonnet')) {
      const sonnets = all
        .filter((m) => m.provider === 'anthropic' && m.apiModelId.includes('sonnet'))
        .sort((a, b) => b.id.localeCompare(a.id));
      if (sonnets.length > 0) return sonnets[0];
    }

    if (clean.includes('haiku')) {
      const haikus = all
        .filter((m) => m.provider === 'anthropic' && m.apiModelId.includes('haiku'))
        .sort((a, b) => b.id.localeCompare(a.id));
      if (haikus.length > 0) return haikus[0];
    }

    const queryTokens = clean.split(/[^a-z0-9.]+/).filter((t) => t.length > 1);
    let best: SyncedModelRecord | null = null;
    let bestScore = 0;

    for (const m of all) {
      const target = `${m.id} ${m.displayName}`.toLowerCase();
      let score = 0;
      for (const tok of queryTokens) {
        if (target.includes(tok)) score += tok.length;
      }
      if (score > bestScore) {
        bestScore = score;
        best = m;
      }
    }

    return bestScore >= 4 ? best : null;
  }

  public getProviderHealthStatuses(): ProviderHealthStatus[] {
    const allModels = this.db.listSyncedModels();
    const policy = this.db.getPolicy();

    const countFor = (p: ProviderId) =>
      p === 'openrouter'
        ? allModels.filter((m) => m.source === 'openrouter_live').length
        : allModels.filter((m) => m.provider === p).length;

    const providers: Array<{ provider: ProviderId; endpoint: string }> = [
      { provider: 'google', endpoint: 'https://generativelanguage.googleapis.com/v1beta' },
      { provider: 'anthropic', endpoint: 'https://api.anthropic.com/v1/messages' },
      { provider: 'openai', endpoint: 'https://api.openai.com/v1/chat/completions' },
      { provider: 'openrouter', endpoint: 'https://openrouter.ai/api/v1/chat/completions' },
      { provider: 'deepseek', endpoint: 'https://api.deepseek.com/v1/chat/completions' },
      { provider: 'xai', endpoint: 'https://api.x.ai/v1/chat/completions' },
      { provider: 'groq', endpoint: 'https://api.groq.com/openai/v1/chat/completions' },
      { provider: 'ollama', endpoint: policy.ollamaBaseUrl || 'http://127.0.0.1:11434' },
    ];

    return providers.map(({ provider, endpoint }) => {
      if (provider === 'ollama') {
        const ollamaModels = countFor('ollama');
        return {
          provider,
          configured: ollamaModels > 0,
          authSource: ollamaModels > 0 ? 'local_daemon' : 'none',
          endpoint,
          availableModelCount: ollamaModels,
        };
      }
      const resolved = resolveProviderApiKey(this.db, provider);
      return {
        provider,
        configured: Boolean(resolved.key),
        authSource: resolved.source,
        endpoint,
        availableModelCount: countFor(provider),
      };
    });
  }

  public isModelApiExecutable(model: SyncedModelRecord): boolean {
    if (model.provider === 'ollama') {
      return model.source === 'ollama_local';
    }
    const direct = resolveProviderApiKey(this.db, model.provider);
    if (direct.key) return true;
    const openRouter = resolveProviderApiKey(this.db, 'openrouter');
    if (openRouter.key && model.source === 'openrouter_live') return true;
    return false;
  }
}
