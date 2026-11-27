import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  SecretVault,
  lockFilePermissions,
  maskApiKey,
  redactSecrets,
  validateCustomOpenAiUrl,
  validateOllamaUrl,
  validateWebhookUrl,
  type SecurityPosture,
} from './security.js';
import type {
  ExecutionRecord,
  ProviderId,
  RouterPolicyConfig,
  RoutingEventRecord,
  SwitchDirection,
  SyncedModelRecord,
  TelemetrySummary,
  WorkflowPhase,
} from './types.js';

export const DEFAULT_POLICY: RouterPolicyConfig = {
  mode: 'manual_ask',
  desktopNotifications: true,
  webhookUrl: '',
  minSavingsPercentToNotify: 35,
  minStepCooldown: 2,
  errorStreakToEscalate: 2,
  enableLiveLlmClassifier: true,
  allowFreeCommunityEndpoints: false,
  preferredProviders: ['google', 'anthropic', 'openai', 'openrouter', 'ollama'],
  customOpenAiBaseUrl: '',
  customOpenAiModel: '',
  ollamaBaseUrl: 'http://127.0.0.1:11434',
  dailyBudgetUsd: 25.0,
};

export interface SessionStateRow {
  conversationId: string;
  lastPhase: string;
  lastNotifiedPhase: string;
  lastNotifiedStepIdx: number;
  consecutiveEasySteps: number;
  consecutiveErrors: number;
  lastActiveModel: string;
  updatedAt: string;
}

export function resolveDataDir(explicitDir?: string): string {
  const candidates = [
    explicitDir,
    process.env.FLUXROUTE_DATA_DIR,
    process.env.PLUGIN_DATA,
    path.join(os.homedir(), '.fluxroute'),
  ].filter((v): v is string => Boolean(v && v.trim().length > 0));

  for (const dir of candidates) {
    try {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      const probeDb = path.join(dir, 'fluxroute.sqlite');
      if (fs.existsSync(probeDb)) {
        fs.accessSync(probeDb, fs.constants.R_OK | fs.constants.W_OK);
      }
      return dir;
    } catch {
      // Try next candidate
    }
  }

  const fallback = path.join(os.tmpdir(), 'fluxroute-data');
  fs.mkdirSync(fallback, { recursive: true, mode: 0o700 });
  return fallback;
}

export class FluxRouteDB {
  public readonly db: DatabaseSync;
  public readonly dataDir: string;
  public readonly dbPath: string;
  public readonly vault: SecretVault;

  constructor(explicitDataDir?: string) {
    this.dataDir = resolveDataDir(explicitDataDir);
    this.vault = new SecretVault(this.dataDir);
    this.dbPath = path.join(this.dataDir, 'fluxroute.sqlite');
    this.db = new DatabaseSync(this.dbPath);
    lockFilePermissions(this.dbPath);
    this.initSchema();
  }

  private initSchema(): void {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA busy_timeout = 5000;

      CREATE TABLE IF NOT EXISTS router_config (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS provider_secrets (
        provider TEXT PRIMARY KEY,
        api_key TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS synced_models (
        id TEXT PRIMARY KEY,
        provider TEXT NOT NULL,
        api_model_id TEXT NOT NULL,
        display_name TEXT NOT NULL,
        context_length INTEGER NOT NULL,
        input_cost_per_1m REAL NOT NULL,
        output_cost_per_1m REAL NOT NULL,
        supports_tools INTEGER NOT NULL,
        supports_vision INTEGER NOT NULL,
        supports_reasoning INTEGER NOT NULL,
        tier TEXT NOT NULL,
        strengths_json TEXT NOT NULL,
        source TEXT NOT NULL,
        synced_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS routing_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        timestamp TEXT NOT NULL,
        conversation_id TEXT NOT NULL,
        step_idx INTEGER NOT NULL,
        hook_event TEXT NOT NULL,
        phase TEXT NOT NULL,
        complexity_score INTEGER NOT NULL,
        direction TEXT NOT NULL,
        active_model TEXT NOT NULL,
        recommended_model TEXT NOT NULL,
        estimated_input_tokens INTEGER NOT NULL,
        estimated_output_tokens INTEGER NOT NULL,
        active_cost_usd REAL NOT NULL,
        recommended_cost_usd REAL NOT NULL,
        potential_savings_usd REAL NOT NULL,
        decision_outcome TEXT NOT NULL,
        reason TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS executions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        timestamp TEXT NOT NULL,
        conversation_id TEXT NOT NULL,
        provider TEXT NOT NULL,
        model_id TEXT NOT NULL,
        baseline_model_id TEXT NOT NULL,
        phase TEXT NOT NULL,
        input_tokens INTEGER NOT NULL,
        output_tokens INTEGER NOT NULL,
        actual_cost_usd REAL NOT NULL,
        baseline_cost_usd REAL NOT NULL,
        realized_savings_usd REAL NOT NULL,
        latency_ms INTEGER NOT NULL,
        status TEXT NOT NULL,
        error_message TEXT
      );

      CREATE TABLE IF NOT EXISTS session_states (
        conversation_id TEXT PRIMARY KEY,
        last_phase TEXT NOT NULL,
        last_notified_phase TEXT NOT NULL,
        last_notified_step_idx INTEGER NOT NULL,
        consecutive_easy_steps INTEGER NOT NULL,
        consecutive_errors INTEGER NOT NULL,
        last_active_model TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_routing_events_ts ON routing_events(timestamp DESC);
      CREATE INDEX IF NOT EXISTS idx_executions_ts ON executions(timestamp DESC);
      CREATE INDEX IF NOT EXISTS idx_synced_models_provider ON synced_models(provider);
    `);
  }

  public getPolicy(): RouterPolicyConfig {
    const stmt = this.db.prepare('SELECT value FROM router_config WHERE key = ?');
    const row = stmt.get('policy') as { value: string } | undefined;
    if (!row) {
      return { ...DEFAULT_POLICY };
    }
    try {
      const parsed = JSON.parse(row.value) as Partial<RouterPolicyConfig>;
      return { ...DEFAULT_POLICY, ...parsed };
    } catch {
      return { ...DEFAULT_POLICY };
    }
  }

  public updatePolicy(patch: Partial<RouterPolicyConfig>): RouterPolicyConfig {
    if (patch.webhookUrl !== undefined) {
      const check = validateWebhookUrl(patch.webhookUrl);
      if (!check.valid) {
        throw new Error(check.reason);
      }
    }
    if (patch.ollamaBaseUrl !== undefined) {
      const check = validateOllamaUrl(patch.ollamaBaseUrl);
      if (!check.valid) {
        throw new Error(check.reason);
      }
    }
    if (patch.customOpenAiBaseUrl !== undefined) {
      const check = validateCustomOpenAiUrl(patch.customOpenAiBaseUrl);
      if (!check.valid) {
        throw new Error(check.reason);
      }
    }

    const merged: RouterPolicyConfig = {
      ...this.getPolicy(),
      ...patch,
    };
    const now = new Date().toISOString();
    const stmt = this.db.prepare(`
      INSERT INTO router_config (key, value, updated_at)
      VALUES (?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
    `);
    stmt.run('policy', JSON.stringify(merged), now);
    return merged;
  }

  public setProviderApiKey(provider: ProviderId, apiKey: string): void {
    const now = new Date().toISOString();
    if (!apiKey.trim()) {
      this.db.prepare('DELETE FROM provider_secrets WHERE provider = ?').run(provider);
      return;
    }
    const encrypted = this.vault.encrypt(apiKey.trim());
    this.db
      .prepare(`
        INSERT INTO provider_secrets (provider, api_key, updated_at)
        VALUES (?, ?, ?)
        ON CONFLICT(provider) DO UPDATE SET api_key = excluded.api_key, updated_at = excluded.updated_at
      `)
      .run(provider, encrypted, now);
  }

  public getStoredProviderApiKey(provider: ProviderId): string | null {
    const row = this.db
      .prepare('SELECT api_key FROM provider_secrets WHERE provider = ?')
      .get(provider) as { api_key: string } | undefined;
    if (!row?.api_key) return null;

    const decrypted = this.vault.decrypt(row.api_key);
    // Transparently upgrade any legacy plaintext secret to AES-256-GCM ciphertext
    if (!this.vault.isEncryptedFormat(row.api_key)) {
      this.setProviderApiKey(provider, decrypted);
    }
    return decrypted;
  }

  public getSecurityPosture(): SecurityPosture {
    const secretRows = this.db
      .prepare('SELECT provider, api_key, updated_at FROM provider_secrets ORDER BY provider ASC')
      .all() as Array<{ provider: string; api_key: string; updated_at: string }>;

    const fingerprints = secretRows.map((r) => {
      let masked = '••••••••';
      try {
        masked = maskApiKey(this.vault.decrypt(r.api_key));
      } catch {
        masked = 'corrupted';
      }
      return {
        provider: r.provider,
        maskedKey: masked,
        updatedAt: r.updated_at,
      };
    });

    const policy = this.getPolicy();
    return {
      vaultEncryption: 'aes-256-gcm',
      vaultKeyPermissionsLocked: this.vault.permissionsLocked,
      upstreamHeaderOnlyAuth: true,
      freeEndpointLeakGuard: !policy.allowFreeCommunityEndpoints,
      ssrfProtectionActive: true,
      dlpRedactionActive: true,
      promptInjectionConfigIsolated: true,
      storedKeyFingerprints: fingerprints,
    };
  }

  public replaceSyncedModelsBySource(source: string, models: SyncedModelRecord[]): void {
    const insertStmt = this.db.prepare(`
      INSERT INTO synced_models (
        id, provider, api_model_id, display_name, context_length,
        input_cost_per_1m, output_cost_per_1m,
        supports_tools, supports_vision, supports_reasoning,
        tier, strengths_json, source, synced_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        provider = excluded.provider,
        api_model_id = excluded.api_model_id,
        display_name = excluded.display_name,
        context_length = excluded.context_length,
        input_cost_per_1m = excluded.input_cost_per_1m,
        output_cost_per_1m = excluded.output_cost_per_1m,
        supports_tools = excluded.supports_tools,
        supports_vision = excluded.supports_vision,
        supports_reasoning = excluded.supports_reasoning,
        tier = excluded.tier,
        strengths_json = excluded.strengths_json,
        source = excluded.source,
        synced_at = excluded.synced_at
    `);

    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.prepare('DELETE FROM synced_models WHERE source = ?').run(source);
      for (const m of models) {
        insertStmt.run(
          m.id,
          m.provider,
          m.apiModelId,
          m.displayName,
          m.contextLength,
          m.inputCostPer1M,
          m.outputCostPer1M,
          m.supportsTools ? 1 : 0,
          m.supportsVision ? 1 : 0,
          m.supportsReasoning ? 1 : 0,
          m.tier,
          JSON.stringify(m.strengths),
          m.source,
          m.syncedAt
        );
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  public clearModelsBySource(source: string): void {
    this.db.prepare('DELETE FROM synced_models WHERE source = ?').run(source);
  }

  public listSyncedModels(providerFilter?: ProviderId): SyncedModelRecord[] {
    const sql = providerFilter
      ? 'SELECT * FROM synced_models WHERE provider = ? ORDER BY input_cost_per_1m ASC'
      : 'SELECT * FROM synced_models ORDER BY input_cost_per_1m ASC';
    const rows = (providerFilter
      ? this.db.prepare(sql).all(providerFilter)
      : this.db.prepare(sql).all()) as Array<Record<string, unknown>>;

    return rows.map((r) => {
      const id = String(r.id);
      return {
        id,
        provider: String(r.provider) as ProviderId,
        apiModelId: String(r.api_model_id),
        displayName: String(r.display_name),
        contextLength: Number(r.context_length),
        inputCostPer1M: Number(r.input_cost_per_1m),
        outputCostPer1M: Number(r.output_cost_per_1m),
        supportsTools: Number(r.supports_tools) === 1,
        supportsVision: Number(r.supports_vision) === 1,
        supportsReasoning: Number(r.supports_reasoning) === 1,
        isFreeCommunity: id.endsWith(':free'),
        tier: String(r.tier) as SyncedModelRecord['tier'],
        strengths: JSON.parse(String(r.strengths_json || '[]')) as WorkflowPhase[],
        source: String(r.source),
        syncedAt: String(r.synced_at),
      };
    });
  }

  public getCatalogMeta(): { count: number; lastSyncedAt: string | null } {
    const row = this.db
      .prepare('SELECT COUNT(*) as cnt, MAX(synced_at) as last_ts FROM synced_models')
      .get() as { cnt: number; last_ts: string | null };
    return {
      count: Number(row?.cnt ?? 0),
      lastSyncedAt: row?.last_ts ?? null,
    };
  }

  public recordRoutingEvent(event: Omit<RoutingEventRecord, 'id'>): number {
    const safeReason = redactSecrets(event.reason);
    const res = this.db
      .prepare(`
        INSERT INTO routing_events (
          timestamp, conversation_id, step_idx, hook_event, phase,
          complexity_score, direction, active_model, recommended_model,
          estimated_input_tokens, estimated_output_tokens,
          active_cost_usd, recommended_cost_usd, potential_savings_usd,
          decision_outcome, reason
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        event.timestamp,
        event.conversationId,
        event.stepIdx,
        event.hookEvent,
        event.phase,
        event.complexityScore,
        event.direction,
        event.activeModel,
        event.recommendedModel,
        event.estimatedInputTokens,
        event.estimatedOutputTokens,
        event.activeCostUsd,
        event.recommendedCostUsd,
        event.potentialSavingsUsd,
        event.decisionOutcome,
        safeReason
      );
    return Number(res.lastInsertRowid);
  }

  public recordExecution(exec: Omit<ExecutionRecord, 'id'>): number {
    const safeError = exec.errorMessage ? redactSecrets(exec.errorMessage) : null;
    const res = this.db
      .prepare(`
        INSERT INTO executions (
          timestamp, conversation_id, provider, model_id, baseline_model_id,
          phase, input_tokens, output_tokens,
          actual_cost_usd, baseline_cost_usd, realized_savings_usd,
          latency_ms, status, error_message
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        exec.timestamp,
        exec.conversationId,
        exec.provider,
        exec.modelId,
        exec.baselineModelId,
        exec.phase,
        exec.inputTokens,
        exec.outputTokens,
        exec.actualCostUsd,
        exec.baselineCostUsd,
        exec.realizedSavingsUsd,
        exec.latencyMs,
        exec.status,
        safeError
      );
    return Number(res.lastInsertRowid);
  }

  public getSessionState(conversationId: string): SessionStateRow | null {
    const row = this.db
      .prepare('SELECT * FROM session_states WHERE conversation_id = ?')
      .get(conversationId) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      conversationId: String(row.conversation_id),
      lastPhase: String(row.last_phase),
      lastNotifiedPhase: String(row.last_notified_phase),
      lastNotifiedStepIdx: Number(row.last_notified_step_idx),
      consecutiveEasySteps: Number(row.consecutive_easy_steps),
      consecutiveErrors: Number(row.consecutive_errors),
      lastActiveModel: String(row.last_active_model),
      updatedAt: String(row.updated_at),
    };
  }

  public upsertSessionState(state: SessionStateRow): void {
    this.db
      .prepare(`
        INSERT INTO session_states (
          conversation_id, last_phase, last_notified_phase, last_notified_step_idx,
          consecutive_easy_steps, consecutive_errors, last_active_model, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(conversation_id) DO UPDATE SET
          last_phase = excluded.last_phase,
          last_notified_phase = excluded.last_notified_phase,
          last_notified_step_idx = excluded.last_notified_step_idx,
          consecutive_easy_steps = excluded.consecutive_easy_steps,
          consecutive_errors = excluded.consecutive_errors,
          last_active_model = excluded.last_active_model,
          updated_at = excluded.updated_at
      `)
      .run(
        state.conversationId,
        state.lastPhase,
        state.lastNotifiedPhase,
        state.lastNotifiedStepIdx,
        state.consecutiveEasySteps,
        state.consecutiveErrors,
        state.lastActiveModel,
        state.updatedAt
      );
  }

  public getTelemetrySummary(providers: TelemetrySummary['providers']): TelemetrySummary {
    const meta = this.getCatalogMeta();
    const evAgg = this.db
      .prepare(`
        SELECT
          COUNT(*) as total_evals,
          SUM(CASE WHEN direction != 'stay' THEN 1 ELSE 0 END) as switch_alerts,
          COALESCE(SUM(CASE WHEN potential_savings_usd > 0 THEN potential_savings_usd ELSE 0 END), 0) as potential_savings
        FROM routing_events
      `)
      .get() as Record<string, unknown>;

    const exAgg = this.db
      .prepare(`
        SELECT
          COUNT(*) as total_execs,
          COALESCE(SUM(input_tokens), 0) as in_tok,
          COALESCE(SUM(output_tokens), 0) as out_tok,
          COALESCE(SUM(actual_cost_usd), 0) as spend_usd,
          COALESCE(SUM(realized_savings_usd), 0) as saved_usd
        FROM executions
        WHERE status = 'success'
      `)
      .get() as Record<string, unknown>;

    const todayPrefix = new Date().toISOString().slice(0, 10);
    const todayRow = this.db
      .prepare(`
        SELECT COALESCE(SUM(actual_cost_usd), 0) as today_spend
        FROM executions
        WHERE status = 'success' AND timestamp LIKE ?
      `)
      .get(`${todayPrefix}%`) as { today_spend: number };

    const byProviderRows = this.db
      .prepare(`
        SELECT
          provider,
          COUNT(*) as calls,
          COALESCE(SUM(input_tokens), 0) as input_tokens,
          COALESCE(SUM(output_tokens), 0) as output_tokens,
          COALESCE(SUM(actual_cost_usd), 0) as spend_usd,
          COALESCE(SUM(realized_savings_usd), 0) as saved_usd
        FROM executions
        WHERE status = 'success'
        GROUP BY provider
        ORDER BY calls DESC
      `)
      .all() as Array<Record<string, unknown>>;

    const recentEventRows = this.db
      .prepare('SELECT * FROM routing_events ORDER BY id DESC LIMIT 25')
      .all() as Array<Record<string, unknown>>;

    const recentExecRows = this.db
      .prepare('SELECT * FROM executions ORDER BY id DESC LIMIT 25')
      .all() as Array<Record<string, unknown>>;

    return {
      catalogSyncedCount: meta.count,
      catalogLastSyncedAt: meta.lastSyncedAt,
      totalEvaluations: Number(evAgg?.total_evals ?? 0),
      totalSwitchAlerts: Number(evAgg?.switch_alerts ?? 0),
      totalDirectExecutions: Number(exAgg?.total_execs ?? 0),
      totalInputTokensExecuted: Number(exAgg?.in_tok ?? 0),
      totalOutputTokensExecuted: Number(exAgg?.out_tok ?? 0),
      totalActualSpendUsd: Number(exAgg?.spend_usd ?? 0),
      totalRealizedSavingsUsd: Number(exAgg?.saved_usd ?? 0),
      totalPotentialSavingsUsd: Number(evAgg?.potential_savings ?? 0),
      todaySpendUsd: Number(todayRow?.today_spend ?? 0),
      byProvider: byProviderRows.map((r) => ({
        provider: String(r.provider),
        calls: Number(r.calls),
        inputTokens: Number(r.input_tokens),
        outputTokens: Number(r.output_tokens),
        spendUsd: Number(r.spend_usd),
        savedUsd: Number(r.saved_usd),
      })),
      recentEvents: recentEventRows.map((r) => ({
        id: Number(r.id),
        timestamp: String(r.timestamp),
        conversationId: String(r.conversation_id),
        stepIdx: Number(r.step_idx),
        hookEvent: String(r.hook_event),
        phase: String(r.phase) as WorkflowPhase,
        complexityScore: Number(r.complexity_score),
        direction: String(r.direction) as SwitchDirection,
        activeModel: String(r.active_model),
        recommendedModel: String(r.recommended_model),
        estimatedInputTokens: Number(r.estimated_input_tokens),
        estimatedOutputTokens: Number(r.estimated_output_tokens),
        activeCostUsd: Number(r.active_cost_usd),
        recommendedCostUsd: Number(r.recommended_cost_usd),
        potentialSavingsUsd: Number(r.potential_savings_usd),
        decisionOutcome: String(r.decision_outcome),
        reason: String(r.reason),
      })),
      recentExecutions: recentExecRows.map((r) => ({
        id: Number(r.id),
        timestamp: String(r.timestamp),
        conversationId: String(r.conversation_id),
        provider: String(r.provider) as ProviderId,
        modelId: String(r.model_id),
        baselineModelId: String(r.baseline_model_id),
        phase: String(r.phase) as WorkflowPhase,
        inputTokens: Number(r.input_tokens),
        outputTokens: Number(r.output_tokens),
        actualCostUsd: Number(r.actual_cost_usd),
        baselineCostUsd: Number(r.baseline_cost_usd),
        realizedSavingsUsd: Number(r.realized_savings_usd),
        latencyMs: Number(r.latency_ms),
        status: String(r.status) as 'success' | 'error',
        errorMessage: r.error_message ? String(r.error_message) : undefined,
      })),
      providers,
      policy: this.getPolicy(),
      security: this.getSecurityPosture(),
    };
  }

  public close(): void {
    try {
      this.db.close();
    } catch {
      // ignore close errors
    }
  }
}
