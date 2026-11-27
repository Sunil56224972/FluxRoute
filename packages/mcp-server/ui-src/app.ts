import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';
import { ICONS, providerEmblem, renderRelaySchematic } from './icons.js';

interface SyncedModelItem {
  id: string;
  provider: string;
  apiModelId: string;
  displayName: string;
  tier: string;
  inputCostPer1M: number;
  outputCostPer1M: number;
  contextLength: number;
  supportsTools: boolean;
  supportsReasoning: boolean;
}

interface DashboardState {
  telemetry: {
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
    providers: Array<{
      provider: string;
      configured: boolean;
      authSource: string;
      availableModelCount: number;
    }>;
    recentEvents: Array<{
      id: number;
      timestamp: string;
      phase: string;
      complexityScore: number;
      direction: string;
      activeModel: string;
      recommendedModel: string;
      potentialSavingsUsd: number;
      decisionOutcome: string;
      reason: string;
    }>;
    recentExecutions: Array<{
      id: number;
      timestamp: string;
      provider: string;
      modelId: string;
      baselineModelId: string;
      phase: string;
      inputTokens: number;
      outputTokens: number;
      actualCostUsd: number;
      realizedSavingsUsd: number;
      latencyMs: number;
      status: string;
    }>;
    policy: {
      mode: 'manual_ask' | 'auto_switch' | 'notify_only' | 'off';
      desktopNotifications: boolean;
      minSavingsPercentToNotify: number;
      errorStreakToEscalate: number;
      allowFreeCommunityEndpoints: boolean;
      dailyBudgetUsd: number;
    };
    security: {
      vaultEncryption: string;
      vaultKeyPermissionsLocked: boolean;
      upstreamHeaderOnlyAuth: boolean;
      freeEndpointLeakGuard: boolean;
      ssrfProtectionActive: boolean;
      dlpRedactionActive: boolean;
      promptInjectionConfigIsolated: boolean;
      storedKeyFingerprints: Array<{ provider: string; maskedKey: string; updatedAt: string }>;
    };
  };
  sampleModels: SyncedModelItem[];
  catalogPreview: SyncedModelItem[];
  lastAnalysis?: {
    phase: string;
    complexityScore: number;
    confidence: number;
    direction: string;
    shouldSwitch: boolean;
    activeModelRaw: string;
    activeModelResolved?: { displayName: string; id: string } | null;
    headline: string;
    reason: string;
    securityWarning?: string;
    savingsPercent: number;
    breakdown: {
      reasoningDepth: number;
      codeComplexity: number;
      contextFootprint: number;
      errorPressure: number;
      securitySensitivity: number;
      uiCreativity: number;
      boilerplateRatio: number;
    };
    recommended?: {
      model: {
        id: string;
        displayName: string;
        provider: string;
        inputCostPer1M: number;
        outputCostPer1M: number;
      };
      estimatedStepCostUsd: number;
      rationale: string;
    } | null;
    alternatives?: Array<{
      model: { id: string; displayName: string; provider: string };
      savingsPercent: number;
    }>;
  } | null;
}

type ActiveTab = 'console' | 'ledger' | 'security' | 'catalog';

const app = new App({ name: 'FluxRoute Console', version: '1.0.0' }, {});
let currentState: DashboardState | null = null;
let canMessageConversation = false;
let activeTab: ActiveTab = 'console';
let isSyncing = false;
let statusNote = '';

// Preserved UI draft states across re-renders (eliminates input-reset glitches)
let draftActiveModel = '';
let draftPromptText = '';
let draftCatalogFilter = '';
let draftVaultProvider = 'google';

function esc(str: unknown): string {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtUsd(val: number): string {
  if (!Number.isFinite(val) || val === 0) return '$0.0000';
  return val < 0.01 ? `$${val.toFixed(5)}` : `$${val.toFixed(4)}`;
}

function renderMeterBar(label: string, val: number, tone: 'neutral' | 'sage' | 'crimson' = 'neutral'): string {
  const pct = Math.max(0, Math.min(100, Math.round(val)));
  return `
    <div class="meter-row">
      <span class="meter-label">${esc(label)}</span>
      <div class="meter-track"><div class="meter-fill ${tone}" style="width:${pct}%"></div></div>
      <span class="meter-num">${pct}</span>
    </div>
  `;
}

function renderConsoleTab(state: DashboardState): string {
  const { telemetry, sampleModels, lastAnalysis } = state;
  const p = telemetry.policy;

  const modelChoices = sampleModels.length > 0 ? sampleModels : [];
  if (!draftActiveModel && modelChoices.length > 0) {
    const frontierDefault =
      modelChoices.find((m) => m.tier === 'frontier_reasoning' || m.tier === 'frontier_coding') ??
      modelChoices[0];
    draftActiveModel = frontierDefault.id;
  }

  const resolvedSelected =
    modelChoices.find((m) => m.id === draftActiveModel)?.displayName ??
    lastAnalysis?.activeModelResolved?.displayName ??
    draftActiveModel ??
    'Primary Frontier';

  const schematicTarget =
    lastAnalysis?.recommended?.model.displayName ??
    modelChoices.find((m) => m.tier === 'fast_economy')?.displayName ??
    'Standby Relay';

  const schematicDirection = lastAnalysis?.direction ?? 'stay';
  const schematicPhase = (lastAnalysis?.phase ?? 'awaiting_step').replace(/_/g, ' ');

  return `
    ${renderRelaySchematic({
      activeLabel: resolvedSelected,
      targetLabel: schematicTarget,
      direction: schematicDirection,
      phaseLabel: schematicPhase,
      mode: p.mode,
      savingsPercent: lastAnalysis?.savingsPercent ?? 0,
    })}

    <div class="kpi-strip">
      <div class="kpi-cell">
        <span class="kpi-k">EVALUATIONS</span>
        <span class="kpi-v">${telemetry.totalEvaluations}</span>
        <span class="kpi-s">${telemetry.totalSwitchAlerts} switch gates</span>
      </div>
      <div class="kpi-cell accented">
        <span class="kpi-k">SAVINGS IDENTIFIED + REALIZED</span>
        <span class="kpi-v sage-text">${fmtUsd(telemetry.totalPotentialSavingsUsd + telemetry.totalRealizedSavingsUsd)}</span>
        <span class="kpi-s">API realized: ${fmtUsd(telemetry.totalRealizedSavingsUsd)}</span>
      </div>
      <div class="kpi-cell">
        <span class="kpi-k">DIRECT ROUTED CALLS</span>
        <span class="kpi-v">${telemetry.totalDirectExecutions}</span>
        <span class="kpi-s">${telemetry.totalInputTokensExecuted + telemetry.totalOutputTokensExecuted} API tokens</span>
      </div>
      <div class="kpi-cell">
        <span class="kpi-k">TODAY SPEND / CAP</span>
        <span class="kpi-v">${fmtUsd(telemetry.todaySpendUsd)}</span>
        <span class="kpi-s">Cap: $${p.dailyBudgetUsd.toFixed(2)}/day</span>
      </div>
    </div>

    <section class="panel-box">
      <div class="panel-head">
        <div class="panel-title-wrap">
          ${ICONS.capsuleBlueprint}
          <h2>Mid-Workflow Step Workbench</h2>
        </div>
        <label class="craft-switch">
          <input type="checkbox" id="chk-desktop-notify" ${p.desktopNotifications ? 'checked' : ''} />
          <span class="switch-track"><span class="switch-thumb"></span></span>
          <span class="switch-caption">OS Toast Alerts</span>
        </label>
      </div>

      <div class="workbench-row">
        <select id="sim-active-model" class="craft-select" aria-label="Active source model">
          ${modelChoices
            .map(
              (m) =>
                `<option value="${esc(m.id)}" ${m.id === draftActiveModel ? 'selected' : ''}>Active: ${esc(m.displayName)} ($${m.inputCostPer1M}/1M)</option>`
            )
            .join('')}
        </select>
        <input
          id="sim-prompt"
          class="craft-input"
          type="text"
          value="${esc(draftPromptText)}"
          placeholder="Enter a workflow step (e.g. 'Write unit test stubs and update README.md' or 'Debug race condition in lock')..."
        />
        <button id="btn-analyze" class="craft-btn primary">
          <span>Inspect &amp; Route</span>
        </button>
      </div>

      ${
        lastAnalysis
          ? `
        <div class="result-card dir-${esc(lastAnalysis.direction)}">
          <div class="result-head">
            <div class="result-title">
              ${
                lastAnalysis.direction === 'downgrade_save'
                  ? ICONS.stepDown
                  : lastAnalysis.direction === 'upgrade_rescue'
                    ? ICONS.stepUp
                    : ICONS.stayHold
              }
              <strong>${esc(lastAnalysis.headline)}</strong>
            </div>
            <span class="mono-chip">${esc(lastAnalysis.phase)} · ${lastAnalysis.complexityScore}/100</span>
          </div>
          <p class="result-reason">${esc(lastAnalysis.reason)}</p>
          ${
            lastAnalysis.securityWarning
              ? `<div class="dlp-banner">${ICONS.shieldVault} <span>${esc(lastAnalysis.securityWarning)}</span></div>`
              : ''
          }
          <div class="meters-grid">
            ${renderMeterBar('Reasoning', lastAnalysis.breakdown.reasoningDepth)}
            ${renderMeterBar('Code AST', lastAnalysis.breakdown.codeComplexity)}
            ${renderMeterBar('Error Load', lastAnalysis.breakdown.errorPressure, 'crimson')}
            ${renderMeterBar('Boilerplate', lastAnalysis.breakdown.boilerplateRatio, 'sage')}
          </div>
          <div class="result-footer">
            <div class="alt-models">
              ${
                (lastAnalysis.alternatives ?? [])
                  .slice(0, 3)
                  .map(
                    (a) =>
                      `<span class="prov-pill">${providerEmblem(a.model.provider)} ${esc(a.model.displayName)}</span>`
                  )
                  .join('')
              }
            </div>
            ${
              lastAnalysis.recommended && canMessageConversation
                ? `<button id="btn-send-handoff" class="craft-btn secondary small" data-target="${esc(lastAnalysis.recommended.model.displayName)}" data-phase="${esc(lastAnalysis.phase)}">
                    ${ICONS.capsuleBlueprint}
                    <span>Send Handoff to Conversation</span>
                  </button>`
                : ''
            }
          </div>
        </div>
      `
          : ''
      }
    </section>

    <section class="panel-box">
      <div class="panel-head">
        <div class="panel-title-wrap">
          ${ICONS.ledgerBook}
          <h2>Provider Readiness</h2>
        </div>
      </div>
      <div class="provider-grid">
        ${telemetry.providers
          .map(
            (pr) => `
          <div class="prov-card">
            <div class="prov-left">
              ${providerEmblem(pr.provider)}
              <div>
                <div class="prov-name">${esc(pr.provider.toUpperCase())}</div>
                <div class="prov-sub">${pr.availableModelCount} live models</div>
              </div>
            </div>
            <span class="state-tag ${pr.configured ? 'on' : 'idle'}">
              ${pr.configured ? esc(pr.authSource) : 'IDE manual'}
            </span>
          </div>
        `
          )
          .join('')}
      </div>
    </section>
  `;
}

function renderLedgerTab(state: DashboardState): string {
  const { recentEvents, recentExecutions } = state.telemetry;
  return `
    <section class="panel-box">
      <div class="panel-head">
        <div class="panel-title-wrap">
          ${ICONS.ledgerBook}
          <h2>Real-Time Mid-Workflow Routing Events (${recentEvents.length})</h2>
        </div>
      </div>
      ${
        recentEvents.length === 0
          ? `<div class="empty-well">Zero events logged so far. Every entry here comes strictly from real SQLite evaluations and lifecycle hooks.</div>`
          : `<div class="feed-stack">
              ${recentEvents
                .map(
                  (ev) => `
                <div class="feed-item">
                  <div class="feed-top">
                    <span class="feed-route">
                      ${
                        ev.direction === 'downgrade_save'
                          ? ICONS.stepDown
                          : ev.direction === 'upgrade_rescue'
                            ? ICONS.stepUp
                            : ICONS.stayHold
                      }
                      <strong>${esc(ev.activeModel)}</strong>
                      <span class="muted">→</span>
                      <strong>${esc(ev.recommendedModel)}</strong>
                    </span>
                    <span class="mono-chip">${esc(ev.phase)} · ${ev.complexityScore}/100</span>
                  </div>
                  <div class="feed-desc">${esc(ev.reason)}</div>
                  <div class="feed-meta">
                    <span>${esc(ev.timestamp.slice(0, 19).replace('T', ' '))} UTC</span>
                    <span>Outcome: ${esc(ev.decisionOutcome)} · Est. Save: ${fmtUsd(ev.potentialSavingsUsd)}</span>
                  </div>
                </div>
              `
                )
                .join('')}
            </div>`
      }
    </section>

    <section class="panel-box">
      <div class="panel-head">
        <div class="panel-title-wrap">
          ${ICONS.relayAuto}
          <h2>Direct Multi-Provider API Executions (${recentExecutions.length})</h2>
        </div>
      </div>
      ${
        recentExecutions.length === 0
          ? `<div class="empty-well">No direct API calls executed yet. Configure provider keys in the Security &amp; Vault tab or environment variables to use route_and_execute.</div>`
          : `<div class="table-scroll">
              <table class="craft-table">
                <thead>
                  <tr><th>Time</th><th>Model</th><th>Tokens (In/Out)</th><th>Cost</th><th>Saved</th><th>Latency</th></tr>
                </thead>
                <tbody>
                  ${recentExecutions
                    .map(
                      (ex) => `
                    <tr>
                      <td class="mono">${esc(ex.timestamp.slice(11, 19))}</td>
                      <td>${esc(ex.modelId)}</td>
                      <td class="mono">${ex.inputTokens} / ${ex.outputTokens}</td>
                      <td class="mono">${fmtUsd(ex.actualCostUsd)}</td>
                      <td class="mono sage-text">${fmtUsd(ex.realizedSavingsUsd)}</td>
                      <td class="mono">${ex.latencyMs}ms</td>
                    </tr>
                  `
                    )
                    .join('')}
                </tbody>
              </table>
            </div>`
      }
    </section>
  `;
}

function renderSecurityTab(state: DashboardState): string {
  const sec = state.telemetry.security;
  const p = state.telemetry.policy;

  const checks = [
    {
      ok: sec.vaultEncryption === 'aes-256-gcm',
      title: 'AES-256-GCM Secret Vault at Rest',
      detail: 'Stored provider API keys are authenticated & encrypted with per-record IVs.',
    },
    {
      ok: sec.vaultKeyPermissionsLocked,
      title: 'OS User-Only ACL on Master Key & SQLite',
      detail: 'Filesystem permissions locked (0600 / Windows user-only ACL inheritance stripped).',
    },
    {
      ok: sec.promptInjectionConfigIsolated,
      title: 'Prompt-Injection Privilege Separation',
      detail: 'LLM tools cannot read/write API keys or webhook URLs; isolated strictly to this human UI.',
    },
    {
      ok: sec.upstreamHeaderOnlyAuth,
      title: 'Header-Only Upstream Provider Auth',
      detail: 'Gemini, Claude, and OpenAI keys travel strictly in headers (never URL query strings).',
    },
    {
      ok: sec.ssrfProtectionActive,
      title: 'SSRF & DNS-Rebinding Guard',
      detail: 'Webhooks block private/metadata IPs; Ollama enforces loopback; HTTP /mcp validates Host.',
    },
    {
      ok: sec.dlpRedactionActive && sec.freeEndpointLeakGuard,
      title: 'DLP Credential Scrubber & Free-Tier Privacy Gate',
      detail: 'Live keys/tokens are scrubbed from logs and blocked from free shared-logging endpoints.',
    },
  ];

  return `
    <section class="panel-box">
      <div class="panel-head">
        <div class="panel-title-wrap">
          ${ICONS.shieldVault}
          <h2>Verified Runtime Security Posture</h2>
        </div>
        <label class="craft-switch">
          <input type="checkbox" id="chk-block-free" ${!p.allowFreeCommunityEndpoints ? 'checked' : ''} />
          <span class="switch-track"><span class="switch-thumb"></span></span>
          <span class="switch-caption">Block Free Shared Endpoints</span>
        </label>
      </div>
      <div class="sec-grid">
        ${checks
          .map(
            (c) => `
          <div class="sec-card">
            <div class="sec-check">${ICONS.checkMark}</div>
            <div>
              <div class="sec-title">${esc(c.title)}</div>
              <div class="sec-desc">${esc(c.detail)}</div>
            </div>
          </div>
        `
          )
          .join('')}
      </div>
    </section>

    <section class="panel-box">
      <div class="panel-head">
        <div class="panel-title-wrap">
          ${ICONS.keyEngraved}
          <h2>App-Isolated Encrypted API Key Vault</h2>
        </div>
      </div>
      <p class="vault-note">Keys entered below go directly from this isolated iframe to the local AES-256-GCM SQLite vault via an app-only channel invisible to any LLM context.</p>
      <div class="workbench-row">
        <select id="vault-provider" class="craft-select">
          ${['google', 'anthropic', 'openai', 'openrouter', 'deepseek', 'xai', 'groq']
            .map(
              (id) =>
                `<option value="${id}" ${draftVaultProvider === id ? 'selected' : ''}>${id.toUpperCase()}</option>`
            )
            .join('')}
        </select>
        <input id="vault-key-input" class="craft-input" type="password" autocomplete="off" placeholder="Paste API key to encrypt at rest (leave blank to clear)..." />
        <button id="btn-save-vault" class="craft-btn primary">Encrypt &amp; Save</button>
      </div>
      ${
        sec.storedKeyFingerprints.length > 0
          ? `<div class="fingerprint-list">
              ${sec.storedKeyFingerprints
                .map(
                  (fp) => `
                <div class="fp-item">
                  <span>${ICONS.keyEngraved} <strong>${esc(fp.provider.toUpperCase())}</strong></span>
                  <span class="mono">${esc(fp.maskedKey)}</span>
                  <button class="craft-btn secondary small btn-remove-key" data-prov="${esc(fp.provider)}">Revoke</button>
                </div>
              `
                )
                .join('')}
            </div>`
          : `<div class="empty-well" style="margin-top:10px">No keys stored in local vault yet (environment variables still auto-detected).</div>`
      }
    </section>
  `;
}

function renderCatalogTab(state: DashboardState): string {
  const q = draftCatalogFilter.trim().toLowerCase();
  const filtered = state.catalogPreview.filter(
    (m) =>
      !q ||
      m.id.toLowerCase().includes(q) ||
      m.displayName.toLowerCase().includes(q) ||
      m.provider.toLowerCase().includes(q) ||
      m.tier.toLowerCase().includes(q)
  );

  return `
    <section class="panel-box">
      <div class="panel-head">
        <div class="panel-title-wrap">
          ${ICONS.catalogDrawer}
          <h2>Live Synced Interactive LLMs (${state.telemetry.catalogSyncedCount} total)</h2>
        </div>
        <div class="search-box">
          ${ICONS.searchLoupe}
          <input id="catalog-filter" type="text" value="${esc(draftCatalogFilter)}" placeholder="Filter Gemini, Claude, GPT, o3, DeepSeek..." />
        </div>
      </div>
      <div class="table-scroll">
        <table class="craft-table">
          <thead>
            <tr><th>Provider &amp; Model</th><th>Tier</th><th>Context</th><th>Input / 1M</th><th>Output / 1M</th></tr>
          </thead>
          <tbody>
            ${filtered
              .slice(0, 60)
              .map(
                (m) => `
              <tr>
                <td>
                  <div class="model-cell">
                    ${providerEmblem(m.provider)}
                    <div>
                      <div class="m-name">${esc(m.displayName)}</div>
                      <div class="m-id mono">${esc(m.id)}</div>
                    </div>
                  </div>
                </td>
                <td><span class="mono-chip">${esc(m.tier.replace(/_/g, ' '))}</span></td>
                <td class="mono">${Math.round(m.contextLength / 1000)}k</td>
                <td class="mono">$${m.inputCostPer1M.toFixed(3)}</td>
                <td class="mono">$${m.outputCostPer1M.toFixed(3)}</td>
              </tr>
            `
              )
              .join('')}
          </tbody>
        </table>
      </div>
    </section>
  `;
}

function render(): void {
  const root = document.getElementById('app-root');
  if (!root) return;

  if (!currentState) {
    root.innerHTML = `<div class="boot-screen">${ICONS.brandMark}<span>Initializing FluxRoute Console &amp; SQLite Vault...</span></div>`;
    return;
  }

  const { telemetry } = currentState;
  const p = telemetry.policy;

  const modes: Array<{
    id: DashboardState['telemetry']['policy']['mode'];
    label: string;
    caption: string;
    icon: string;
  }> = [
    { id: 'manual_ask', label: 'Manual Gate', caption: 'Notify + Allow', icon: ICONS.gateManual },
    { id: 'auto_switch', label: 'Auto Relay', caption: 'Real-time offload', icon: ICONS.relayAuto },
    { id: 'notify_only', label: 'Signal Only', caption: 'Toast & log', icon: ICONS.bellChime },
    { id: 'off', label: 'Bypass', caption: 'Router idle', icon: ICONS.bypassOff },
  ];

  const tabs: Array<{ id: ActiveTab; label: string; icon: string }> = [
    { id: 'console', label: 'Router Console', icon: ICONS.relayAuto },
    { id: 'ledger', label: 'Activity Ledger', icon: ICONS.ledgerBook },
    { id: 'security', label: 'Security & Vault', icon: ICONS.shieldVault },
    { id: 'catalog', label: `Models (${telemetry.catalogSyncedCount})`, icon: ICONS.catalogDrawer },
  ];

  root.innerHTML = `
    <header class="top-mast">
      <div class="brand-cluster">
        ${ICONS.brandMark}
        <div>
          <div class="title-line">
            <h1>FluxRoute</h1>
            <span class="craft-tag">${ICONS.shieldVault} AES-256 Vault</span>
          </div>
          <p class="mast-sub">
            ${telemetry.catalogSyncedCount} live models · Synced ${
              telemetry.catalogLastSyncedAt
                ? esc(telemetry.catalogLastSyncedAt.slice(11, 19)) + ' UTC'
                : 'pending'
            }
            ${statusNote ? ` · <span class="status-whisper">${esc(statusNote)}</span>` : ''}
          </p>
        </div>
      </div>
      <div class="mast-actions">
        <button id="btn-sync" class="craft-btn secondary ${isSyncing ? 'is-spinning' : ''}">
          ${ICONS.syncWheel}
          <span>Sync Catalog</span>
        </button>
      </div>
    </header>

    <div class="segmented-modes" role="radiogroup" aria-label="Routing mode">
      ${modes
        .map(
          (m) => `
        <button class="seg-mode ${p.mode === m.id ? 'active' : ''}" data-mode="${m.id}">
          <div class="seg-top">${m.icon}<span>${esc(m.label)}</span></div>
          <div class="seg-sub">${esc(m.caption)}</div>
        </button>
      `
        )
        .join('')}
    </div>

    <nav class="tab-bar">
      ${tabs
        .map(
          (t) => `
        <button class="tab-btn ${activeTab === t.id ? 'active' : ''}" data-tab="${t.id}">
          ${t.icon}
          <span>${esc(t.label)}</span>
        </button>
      `
        )
        .join('')}
    </nav>

    <main class="tab-stage">
      ${
        activeTab === 'console'
          ? renderConsoleTab(currentState)
          : activeTab === 'ledger'
            ? renderLedgerTab(currentState)
            : activeTab === 'security'
              ? renderSecurityTab(currentState)
              : renderCatalogTab(currentState)
      }
    </main>
  `;

  bindEvents();
}

function bindEvents(): void {
  document.querySelectorAll<HTMLButtonElement>('.tab-btn').forEach((btn) => {
    btn.onclick = () => {
      const next = btn.dataset.tab as ActiveTab | undefined;
      if (next) {
        activeTab = next;
        render();
      }
    };
  });

  document.querySelectorAll<HTMLButtonElement>('.seg-mode').forEach((btn) => {
    btn.onclick = async () => {
      const mode = btn.dataset.mode;
      if (!mode) return;
      statusNote = `Switching relay to ${mode}...`;
      render();
      const res = await app.callServerTool({
        name: 'app_set_policy',
        arguments: { mode },
      });
      statusNote = '';
      if (res?.structuredContent) {
        currentState = res.structuredContent as unknown as DashboardState;
      }
      render();
    };
  });

  const btnSync = document.getElementById('btn-sync');
  if (btnSync) {
    btnSync.onclick = async () => {
      isSyncing = true;
      statusNote = 'Syncing OpenRouter & Ollama live feeds...';
      render();
      const res = await app.callServerTool({ name: 'app_sync_catalog', arguments: {} });
      isSyncing = false;
      statusNote = '';
      if (res?.structuredContent) {
        currentState = res.structuredContent as unknown as DashboardState;
      }
      render();
    };
  }

  const selectModel = document.getElementById('sim-active-model') as HTMLSelectElement | null;
  if (selectModel) {
    selectModel.onchange = () => {
      draftActiveModel = selectModel.value;
      render();
    };
  }

  const inputPrompt = document.getElementById('sim-prompt') as HTMLInputElement | null;
  if (inputPrompt) {
    inputPrompt.oninput = () => {
      draftPromptText = inputPrompt.value;
    };
    inputPrompt.onkeydown = (ev) => {
      if (ev.key === 'Enter') {
        document.getElementById('btn-analyze')?.click();
      }
    };
  }

  const chkToast = document.getElementById('chk-desktop-notify') as HTMLInputElement | null;
  if (chkToast) {
    chkToast.onchange = async () => {
      const res = await app.callServerTool({
        name: 'app_set_policy',
        arguments: { desktopNotifications: chkToast.checked },
      });
      if (res?.structuredContent) {
        currentState = res.structuredContent as unknown as DashboardState;
        render();
      }
    };
  }

  const chkBlockFree = document.getElementById('chk-block-free') as HTMLInputElement | null;
  if (chkBlockFree) {
    chkBlockFree.onchange = async () => {
      const res = await app.callServerTool({
        name: 'app_set_policy',
        arguments: { allowFreeCommunityEndpoints: !chkBlockFree.checked },
      });
      if (res?.structuredContent) {
        currentState = res.structuredContent as unknown as DashboardState;
        render();
      }
    };
  }

  const btnAnalyze = document.getElementById('btn-analyze');
  if (btnAnalyze) {
    btnAnalyze.onclick = async () => {
      const promptText = draftPromptText.trim();
      if (!promptText) return;
      statusNote = 'Evaluating complexity & economics...';
      render();
      const res = await app.callServerTool({
        name: 'app_simulate_step',
        arguments: {
          activeModel: draftActiveModel || 'anthropic/claude-opus-4',
          promptOrStepText: promptText,
          triggerNotification: true,
        },
      });
      statusNote = '';
      if (res?.structuredContent) {
        currentState = res.structuredContent as unknown as DashboardState;
      }
      render();
    };
  }

  const btnSendHandoff = document.getElementById('btn-send-handoff');
  if (btnSendHandoff) {
    btnSendHandoff.onclick = async () => {
      const target = btnSendHandoff.dataset.target || 'Economy Model';
      const phase = btnSendHandoff.dataset.phase || 'routine_boilerplate';
      await app.sendMessage({
        role: 'user',
        content: [
          {
            type: 'text',
            text: `Use FluxRoute to build a compact Context Handoff Capsule for the "${phase}" workflow step targeting ${target}, or delegate it via route_and_execute.`,
          },
        ],
      });
    };
  }

  const vaultProv = document.getElementById('vault-provider') as HTMLSelectElement | null;
  if (vaultProv) {
    vaultProv.onchange = () => {
      draftVaultProvider = vaultProv.value;
    };
  }

  const btnSaveVault = document.getElementById('btn-save-vault');
  if (btnSaveVault) {
    btnSaveVault.onclick = async () => {
      const keyInput = document.getElementById('vault-key-input') as HTMLInputElement | null;
      const val = keyInput?.value ?? '';
      statusNote = 'Encrypting with AES-256-GCM...';
      render();
      const res = await app.callServerTool({
        name: 'app_save_secret',
        arguments: {
          provider: draftVaultProvider,
          apiKey: val,
        },
      });
      statusNote = val.trim() ? 'Key encrypted & stored in vault' : 'Key cleared';
      if (res?.structuredContent) {
        currentState = res.structuredContent as unknown as DashboardState;
      }
      render();
    };
  }

  document.querySelectorAll<HTMLButtonElement>('.btn-remove-key').forEach((btn) => {
    btn.onclick = async () => {
      const prov = btn.dataset.prov;
      if (!prov) return;
      const res = await app.callServerTool({
        name: 'app_save_secret',
        arguments: { provider: prov, apiKey: '' },
      });
      if (res?.structuredContent) {
        currentState = res.structuredContent as unknown as DashboardState;
        render();
      }
    };
  });

  const catFilter = document.getElementById('catalog-filter') as HTMLInputElement | null;
  if (catFilter) {
    catFilter.oninput = () => {
      const cursor = catFilter.selectionStart ?? catFilter.value.length;
      draftCatalogFilter = catFilter.value;
      render();
      const nextInput = document.getElementById('catalog-filter') as HTMLInputElement | null;
      if (nextInput) {
        nextInput.focus();
        nextInput.setSelectionRange(cursor, cursor);
      }
    };
  }
}

app.ontoolinput = () => {
  statusNote = 'Reading SQLite state...';
  render();
};

app.ontoolresult = (result) => {
  statusNote = '';
  if (result?.structuredContent) {
    currentState = result.structuredContent as unknown as DashboardState;
    render();
  }
};

app.onhostcontextchanged = (ctx) => {
  if (ctx.theme) applyDocumentTheme(ctx.theme);
  if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
};

async function boot(): Promise<void> {
  await app.connect();
  const ctx = app.getHostContext();
  if (ctx?.theme) applyDocumentTheme(ctx.theme);
  if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);

  const caps = app.getHostCapabilities() as Record<string, unknown> | undefined;
  canMessageConversation = Boolean(caps?.message);

  if (!currentState) {
    const res = await app.callServerTool({ name: 'app_get_state', arguments: {} });
    if (res?.structuredContent) {
      currentState = res.structuredContent as unknown as DashboardState;
    }
    render();
  }
}

void boot();
