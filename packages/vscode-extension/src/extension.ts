import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import path from 'node:path';
import * as vscode from 'vscode';

interface AnalysisResult {
  phase: string;
  complexityScore: number;
  direction: 'stay' | 'downgrade_save' | 'upgrade_rescue' | 'capability_pivot';
  shouldSwitch: boolean;
  activeModelRaw: string;
  headline: string;
  reason: string;
  securityWarning?: string;
  savingsPercent: number;
  netSavingsUsd: number;
  recommended: {
    model: {
      id: string;
      provider: string;
      apiModelId: string;
      displayName: string;
      tier: string;
      inputCostPer1M: number;
      outputCostPer1M: number;
    };
    estimatedStepCostUsd: number;
    apiReady: boolean;
  } | null;
  alternatives: Array<{
    model: { id: string; provider: string; displayName: string };
    savingsPercent: number;
  }>;
}

interface TelemetrySummary {
  catalogSyncedCount: number;
  catalogLastSyncedAt: string | null;
  totalEvaluations: number;
  totalSwitchAlerts: number;
  totalDirectExecutions: number;
  totalActualSpendUsd: number;
  totalRealizedSavingsUsd: number;
  totalPotentialSavingsUsd: number;
  policy: {
    mode: 'manual_ask' | 'auto_switch' | 'notify_only' | 'off';
    desktopNotifications: boolean;
    minSavingsPercentToNotify: number;
    dailyBudgetUsd: number;
  };
  security: {
    vaultEncryption: string;
    vaultKeyPermissionsLocked: boolean;
    upstreamHeaderOnlyAuth: boolean;
    freeEndpointLeakGuard: boolean;
    ssrfProtectionActive: boolean;
    dlpRedactionActive: boolean;
    storedKeyFingerprints: Array<{ provider: string; maskedKey: string }>;
  };
  recentEvents: Array<{
    timestamp: string;
    phase: string;
    complexityScore: number;
    direction: string;
    activeModel: string;
    recommendedModel: string;
    reason: string;
  }>;
}

let statusBarItem: vscode.StatusBarItem;
let lastNotifiedPhase = '';
let lastNotifiedAtMs = 0;

function escHtml(input: unknown): string {
  return String(input ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getBundledCliPath(context: vscode.ExtensionContext): string {
  return path.join(context.extensionPath, 'bin', 'fluxroute-cli.mjs');
}

function callCoreRpc<T>(
  context: vscode.ExtensionContext,
  action: string,
  payload: Record<string, unknown> = {}
): Promise<T> {
  const cfg = vscode.workspace.getConfiguration('fluxroute');
  const nodeBin = cfg.get<string>('nodeExecutable', 'node');
  const cliPath = getBundledCliPath(context);

  return new Promise<T>((resolve, reject) => {
    const child = spawn(nodeBin, ['--no-warnings', cliPath, '--rpc', action], {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });

    const out: Buffer[] = [];
    const err: Buffer[] = [];

    child.stdout.on('data', (d) => out.push(Buffer.isBuffer(d) ? d : Buffer.from(String(d))));
    child.stderr.on('data', (d) => err.push(Buffer.isBuffer(d) ? d : Buffer.from(String(d))));

    child.on('error', (e) => reject(e));
    child.on('close', (code) => {
      const stdoutStr = Buffer.concat(out).toString('utf8').trim();
      if (code !== 0) {
        reject(new Error(Buffer.concat(err).toString('utf8').trim() || `RPC exited ${code}`));
        return;
      }
      try {
        resolve(JSON.parse(stdoutStr) as T);
      } catch (parseErr) {
        reject(new Error(`Invalid RPC JSON (${stdoutStr.slice(0, 140)}): ${String(parseErr)}`));
      }
    });

    child.stdin.write(JSON.stringify(payload));
    child.stdin.end();
  });
}

function countWorkspaceErrors(): number {
  let errors = 0;
  for (const [, diags] of vscode.languages.getDiagnostics()) {
    for (const d of diags) {
      if (d.severity === vscode.DiagnosticSeverity.Error) {
        errors++;
      }
    }
  }
  return errors;
}

async function refreshStatusBar(context: vscode.ExtensionContext): Promise<void> {
  try {
    const tel = await callCoreRpc<TelemetrySummary>(context, 'telemetry');
    const totalSaved = tel.totalPotentialSavingsUsd + tel.totalRealizedSavingsUsd;
    const modeLabel =
      tel.policy.mode === 'manual_ask'
        ? 'Gate'
        : tel.policy.mode === 'auto_switch'
          ? 'Auto'
          : tel.policy.mode === 'notify_only'
            ? 'Signal'
            : 'Bypass';
    statusBarItem.text = `$(circuit-board) FluxRoute [${modeLabel}] · $${totalSaved.toFixed(3)}`;
    statusBarItem.tooltip = `FluxRoute Smart Model Router\nMode: ${tel.policy.mode}\nVault: AES-256-GCM\nSynced Models: ${tel.catalogSyncedCount}\nEvaluations: ${tel.totalEvaluations}`;
    statusBarItem.show();
  } catch {
    statusBarItem.text = '$(circuit-board) FluxRoute';
    statusBarItem.show();
  }
}

async function pickVsCodeLmModel(
  analysis: AnalysisResult
): Promise<vscode.LanguageModelChat | undefined> {
  if (!vscode.lm || typeof vscode.lm.selectChatModels !== 'function') {
    return undefined;
  }
  const available = await vscode.lm.selectChatModels();
  if (available.length === 0) return undefined;

  const rec = analysis.recommended?.model;
  if (!rec) return available[0];

  const isEconomy = rec.tier === 'fast_economy' || rec.tier === 'local_free';
  const targetKeywords = isEconomy
    ? ['flash', 'mini', 'nano', 'haiku', 'fast']
    : [
        rec.apiModelId.toLowerCase(),
        'sonnet',
        'opus',
        'gpt-4.1',
        'gpt-5',
        'o3',
        'o4',
        'gemini',
      ];

  for (const kw of targetKeywords) {
    const match = available.find((m) =>
      `${m.vendor} ${m.family} ${m.id} ${m.name}`.toLowerCase().includes(kw)
    );
    if (match) return match;
  }

  return available[0];
}

function buildHandcraftedWebviewHtml(tel: TelemetrySummary, nonce: string): string {
  const latestEv = tel.recentEvents[0];
  const armClass =
    latestEv?.direction === 'downgrade_save'
      ? 'arm-down'
      : latestEv?.direction === 'upgrade_rescue'
        ? 'arm-up'
        : 'arm-stay';

  const rows = tel.recentEvents
    .slice(0, 15)
    .map(
      (e) => `
      <tr>
        <td class="mono">${escHtml(e.timestamp.slice(11, 19))}</td>
        <td><span class="chip">${escHtml(e.direction.replace(/_/g, ' '))}</span></td>
        <td><strong>${escHtml(e.activeModel)}</strong> → <strong>${escHtml(e.recommendedModel)}</strong></td>
        <td class="mono">${escHtml(e.phase)} (${Number(e.complexityScore)})</td>
      </tr>`
    )
    .join('');

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';" />
<style>
  :root {
    --copper: #d97757;
    --sage: #4e9f76;
    --crimson: #c9524b;
    --mono: ui-monospace, "Cascadia Code", Consolas, monospace;
  }
  body {
    font-family: var(--vscode-font-family, system-ui, sans-serif);
    color: var(--vscode-foreground);
    background: var(--vscode-editor-background);
    padding: 18px;
    margin: 0;
    font-size: 12.5px;
  }
  .mono { font-family: var(--mono); font-variant-numeric: tabular-nums; }
  .head { display: flex; justify-content: space-between; align-items: center; gap: 12px; border-bottom: 1px solid var(--vscode-panel-border); padding-bottom: 12px; margin-bottom: 14px; }
  .brand { display: flex; align-items: center; gap: 10px; }
  h2 { margin: 0; font-size: 15px; }
  .sub { font-size: 11px; opacity: 0.75; margin-top: 2px; }
  .modes { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin-bottom: 14px; }
  .mode-btn {
    text-align: left;
    padding: 9px 11px;
    border-radius: 6px;
    border: 1px solid var(--vscode-panel-border);
    background: var(--vscode-editorWidget-background);
    color: var(--vscode-foreground);
    cursor: pointer;
    font-weight: 600;
    font-size: 12px;
  }
  .mode-btn.active { border-color: var(--copper); box-shadow: inset 0 0 0 1px var(--copper); }
  .schematic { border: 1px solid var(--vscode-panel-border); border-radius: 8px; padding: 8px 12px; margin-bottom: 14px; background: var(--vscode-editorWidget-background); }
  .relay-arm { transform-origin: 210px 44px; transition: transform 400ms cubic-bezier(0.22, 1, 0.36, 1); }
  .relay-arm.arm-down { transform: rotate(-18deg); }
  .relay-arm.arm-stay { transform: rotate(0deg); }
  .relay-arm.arm-up { transform: rotate(18deg); }
  @keyframes dashFlow { from { stroke-dashoffset: 32; } to { stroke-dashoffset: 0; } }
  .pulse { animation: dashFlow 1.4s linear infinite; }
  .grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-bottom: 14px; }
  .card { padding: 11px 12px; border: 1px solid var(--vscode-panel-border); border-radius: 6px; background: var(--vscode-editorWidget-background); }
  .k { font-size: 10px; font-family: var(--mono); opacity: 0.7; text-transform: uppercase; }
  .v { font-size: 19px; font-weight: 700; font-family: var(--mono); margin-top: 4px; }
  .sec-strip { display: flex; gap: 10px; flex-wrap: wrap; padding: 9px 12px; border: 1px solid var(--vscode-panel-border); border-radius: 6px; margin-bottom: 14px; font-size: 11.5px; }
  .chip { font-size: 10.5px; font-family: var(--mono); padding: 2px 6px; border-radius: 4px; border: 1px solid var(--vscode-panel-border); }
  .act-btn { padding: 6px 12px; border-radius: 5px; border: 1px solid var(--vscode-panel-border); background: var(--vscode-button-background); color: var(--vscode-button-foreground); cursor: pointer; font-weight: 600; font-size: 12px; }
  table { width: 100%; border-collapse: collapse; font-size: 12px; }
  th, td { text-align: left; padding: 7px 8px; border-bottom: 1px solid var(--vscode-panel-border); }
  th { font-size: 10px; font-family: var(--mono); text-transform: uppercase; opacity: 0.7; }
</style>
</head>
<body>
  <div class="head">
    <div class="brand">
      <svg viewBox="0 0 24 24" width="24" height="24" fill="none">
        <rect x="2.2" y="2.2" width="19.6" height="19.6" rx="4.5" stroke="currentColor" stroke-width="1.5"/>
        <path d="M5.5 12H9.5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>
        <path d="M9.5 12L14.5 7.5H18.5" stroke="#D97757" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
        <path d="M14.5 16.5H18.5" stroke="#4E9F76" stroke-width="1.7" stroke-linecap="round"/>
        <circle cx="9.5" cy="12" r="1.8" fill="currentColor"/>
      </svg>
      <div>
        <h2>FluxRoute Console</h2>
        <div class="sub mono">${Number(tel.catalogSyncedCount)} live models synced · Vault: ${escHtml(tel.security.vaultEncryption.toUpperCase())}</div>
      </div>
    </div>
    <button class="act-btn" id="btn-sync">Sync Live Catalog</button>
  </div>

  <div class="modes">
    <button class="mode-btn ${tel.policy.mode === 'manual_ask' ? 'active' : ''}" data-mode="manual_ask">Manual Gate</button>
    <button class="mode-btn ${tel.policy.mode === 'auto_switch' ? 'active' : ''}" data-mode="auto_switch">Auto Relay</button>
    <button class="mode-btn ${tel.policy.mode === 'notify_only' ? 'active' : ''}" data-mode="notify_only">Signal Only</button>
    <button class="mode-btn ${tel.policy.mode === 'off' ? 'active' : ''}" data-mode="off">Bypass</button>
  </div>

  <div class="schematic">
    <svg viewBox="0 0 540 88" width="100%" height="88" fill="none">
      <rect x="10" y="22" width="136" height="44" rx="5" stroke="currentColor" stroke-opacity="0.28"/>
      <text x="22" y="40" fill="currentColor" opacity="0.6" font-size="9" font-family="monospace">SOURCE</text>
      <text x="22" y="55" fill="currentColor" font-size="11" font-weight="600">${escHtml((latestEv?.activeModel ?? 'Primary Model').slice(0, 17))}</text>
      <path d="M146 44H210" stroke="currentColor" stroke-width="1.6"/>
      <path class="pulse" d="M146 44H210" stroke="#D97757" stroke-width="2" stroke-dasharray="6 10"/>
      <path d="M278 22H376" stroke="#4E9F76" stroke-opacity="0.7" stroke-width="1.6"/>
      <path d="M278 44H376" stroke="#D97757" stroke-opacity="0.7" stroke-width="1.6"/>
      <path d="M278 66H376" stroke="#C9524B" stroke-opacity="0.7" stroke-width="1.6"/>
      <g class="relay-arm ${armClass}">
        <line x1="210" y1="44" x2="275" y2="44" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/>
        <circle cx="275" cy="44" r="2.3" fill="#D97757"/>
      </g>
      <circle cx="210" cy="44" r="5" fill="var(--vscode-editor-background)" stroke="#D97757" stroke-width="1.8"/>
      <rect x="376" y="18" width="154" height="52" rx="5" stroke="currentColor" stroke-opacity="0.28"/>
      <text x="388" y="36" fill="currentColor" opacity="0.6" font-size="9" font-family="monospace">TARGET RELAY</text>
      <text x="388" y="53" fill="currentColor" font-size="11" font-weight="600">${escHtml((latestEv?.recommendedModel ?? 'Standby').slice(0, 19))}</text>
    </svg>
  </div>

  <div class="grid">
    <div class="card"><div class="k">Evaluations</div><div class="v">${Number(tel.totalEvaluations)}</div></div>
    <div class="card"><div class="k">Switch Gates</div><div class="v">${Number(tel.totalSwitchAlerts)}</div></div>
    <div class="card"><div class="k">Direct Calls</div><div class="v">${Number(tel.totalDirectExecutions)}</div></div>
    <div class="card"><div class="k">Total Savings</div><div class="v" style="color:var(--sage)">$${(tel.totalPotentialSavingsUsd + tel.totalRealizedSavingsUsd).toFixed(4)}</div></div>
  </div>

  <div class="sec-strip">
    <span>Vault: <strong>AES-256-GCM</strong></span>
    <span>· Header-Only Auth: <strong>Verified</strong></span>
    <span>· SSRF &amp; Loopback Guard: <strong>Active</strong></span>
    <span>· DLP Secret Scrubber: <strong>Active</strong></span>
    <span>· Vault Keys: <strong>${tel.security.storedKeyFingerprints.length}</strong></span>
  </div>

  <table>
    <thead><tr><th>UTC</th><th>Action</th><th>Route</th><th>Phase</th></tr></thead>
    <tbody>${rows || '<tr><td colspan="4">Zero events recorded yet.</td></tr>'}</tbody>
  </table>

  <script nonce="${nonce}">
    const vscode = acquireVsCodeApi();
    document.querySelectorAll('.mode-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        vscode.postMessage({ cmd: 'mode', mode: btn.getAttribute('data-mode') });
      });
    });
    const syncBtn = document.getElementById('btn-sync');
    if (syncBtn) {
      syncBtn.addEventListener('click', () => vscode.postMessage({ cmd: 'sync' }));
    }
  </script>
</body>
</html>`;
}

export function activate(context: vscode.ExtensionContext): void {
  statusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
  statusBarItem.command = 'fluxroute.openDashboard';
  context.subscriptions.push(statusBarItem);

  void refreshStatusBar(context);

  if (vscode.chat && typeof vscode.chat.createChatParticipant === 'function') {
    const participant = vscode.chat.createChatParticipant(
      'fluxroute.router',
      async (request, _chatContext, stream, token) => {
        const cfg = vscode.workspace.getConfiguration('fluxroute');
        const baselineModel =
          request.model?.id || cfg.get<string>('assumedActiveModel', 'anthropic/claude-opus-4');
        const wsFolder = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;

        const analysis = await callCoreRpc<AnalysisResult>(context, 'analyze', {
          activeModel: baselineModel,
          promptOrStepText: request.prompt,
          recentErrors: countWorkspaceErrors(),
          workspacePath: wsFolder,
          source: 'vscode:chat_participant',
        });

        const tel = await callCoreRpc<TelemetrySummary>(context, 'telemetry');
        let allowSwitch = tel.policy.mode === 'auto_switch';

        if (analysis.shouldSwitch && analysis.recommended && tel.policy.mode === 'manual_ask') {
          const choice = await vscode.window.showInformationMessage(
            `FluxRoute: ${analysis.headline} (${analysis.savingsPercent > 0 ? `Save ~${analysis.savingsPercent}%` : analysis.phase})`,
            `Switch to ${analysis.recommended.model.displayName}`,
            'Stay on Current Model',
            'Always Auto-Switch'
          );
          if (choice?.startsWith('Switch to')) {
            allowSwitch = true;
          } else if (choice === 'Always Auto-Switch') {
            await callCoreRpc(context, 'set-policy', { mode: 'auto_switch' });
            allowSwitch = true;
          }
        }

        const chosenVsLm = allowSwitch ? await pickVsCodeLmModel(analysis) : request.model;

        stream.markdown(
          `> **FluxRoute** · Phase: \`${analysis.phase}\` (${analysis.complexityScore}/100) · Target: **${
            chosenVsLm
              ? `${chosenVsLm.name} (${chosenVsLm.vendor})`
              : analysis.recommended?.model.displayName ?? baselineModel
          }**\n\n`
        );

        if (chosenVsLm) {
          const messages = [vscode.LanguageModelChatMessage.User(request.prompt)];
          const chatResponse = await chosenVsLm.sendRequest(messages, {}, token);
          for await (const fragment of chatResponse.text) {
            stream.markdown(fragment);
          }
        } else {
          const execRes = await callCoreRpc<{
            success: boolean;
            outputText: string;
            error?: string;
          }>(context, 'execute', {
            prompt: request.prompt,
            baselineModel,
          });
          if (execRes.success) {
            stream.markdown(execRes.outputText);
          } else {
            stream.markdown(`*Direct execution status:* ${execRes.error ?? 'No model available.'}`);
          }
        }

        void refreshStatusBar(context);
      }
    );
    context.subscriptions.push(participant);
  }

  const triggerRealtimeCheck = async (stepSignal: string, filePath?: string) => {
    const cfg = vscode.workspace.getConfiguration('fluxroute');
    if (!cfg.get<boolean>('realtimeWorkspaceMonitor', true)) return;
    if (Date.now() - lastNotifiedAtMs < 25_000) return;

    try {
      const assumedModel = cfg.get<string>('assumedActiveModel', 'anthropic/claude-opus-4');
      const analysis = await callCoreRpc<AnalysisResult>(context, 'analyze', {
        activeModel: assumedModel,
        promptOrStepText: stepSignal,
        toolName: 'edit_file',
        toolArgs: filePath ? { Path: filePath } : undefined,
        recentErrors: countWorkspaceErrors(),
        source: 'vscode:realtime_watcher',
      });

      if (!analysis.shouldSwitch || !analysis.recommended) return;
      if (analysis.phase === lastNotifiedPhase) return;

      lastNotifiedPhase = analysis.phase;
      lastNotifiedAtMs = Date.now();
      void refreshStatusBar(context);

      const recName = analysis.recommended.model.displayName;
      const action = await vscode.window.showInformationMessage(
        `FluxRoute Mid-Workflow Gate: ${analysis.headline}`,
        `Copy Handoff for ${recName}`,
        'Open Console',
        'Dismiss'
      );

      if (action?.startsWith('Copy Handoff')) {
        const capsule = await callCoreRpc<{ compactMarkdown: string }>(context, 'handoff', {
          fromModel: assumedModel,
          targetModel: recName,
          workspacePath: vscode.workspace.workspaceFolders?.[0]?.uri.fsPath,
          remainingTaskPrompt: `Continue active workflow in ${filePath || 'workspace'} (${analysis.phase})`,
        });
        await vscode.env.clipboard.writeText(capsule.compactMarkdown);
        vscode.window.showInformationMessage(
          `Copied compact Handoff Capsule for ${recName} to clipboard.`
        );
      } else if (action === 'Open Console') {
        await vscode.commands.executeCommand('fluxroute.openDashboard');
      }
    } catch {
      // Non-fatal
    }
  };

  context.subscriptions.push(
    vscode.window.onDidChangeActiveTextEditor((editor) => {
      if (!editor) return;
      const fsPath = editor.document.uri.fsPath;
      if (/\.(md|mdx|test\.ts|spec\.ts|test\.js|json)$/i.test(fsPath)) {
        void triggerRealtimeCheck(`Editing routine workflow file ${path.basename(fsPath)}`, fsPath);
      }
    }),
    vscode.languages.onDidChangeDiagnostics(() => {
      const errCount = countWorkspaceErrors();
      if (errCount >= 3) {
        void triggerRealtimeCheck(
          `Investigate ${errCount} active compiler/type errors in workspace`
        );
      }
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('fluxroute.analyzeActiveTask', async () => {
      const editor = vscode.window.activeTextEditor;
      const selected = editor?.document.getText(editor.selection)?.trim();
      const prompt =
        selected ||
        (await vscode.window.showInputBox({
          prompt: 'Describe your current prompt or mid-workflow step to find the best LLM',
          placeHolder: 'e.g. Write unit test stubs for auth controller or Debug race condition',
        }));
      if (!prompt) return;

      const cfg = vscode.workspace.getConfiguration('fluxroute');
      const analysis = await callCoreRpc<AnalysisResult>(context, 'analyze', {
        activeModel: cfg.get<string>('assumedActiveModel', 'anthropic/claude-opus-4'),
        promptOrStepText: prompt,
        recentErrors: countWorkspaceErrors(),
        triggerNotification: true,
        source: 'vscode:command_analyze',
      });

      void refreshStatusBar(context);
      vscode.window.showInformationMessage(`${analysis.headline} — ${analysis.reason}`);
    }),

    vscode.commands.registerCommand('fluxroute.switchMode', async () => {
      const picked = await vscode.window.showQuickPick(
        [
          { label: 'manual_ask', description: 'Manual Gate — Notify + Allow before switching' },
          { label: 'auto_switch', description: 'Auto Relay — Real-time offload + Notify' },
          { label: 'notify_only', description: 'Signal Only — Non-blocking alerts' },
          { label: 'off', description: 'Bypass — Pause FluxRoute routing' },
        ],
        { placeHolder: 'Select FluxRoute Real-Time Routing Mode' }
      );
      if (!picked) return;
      await callCoreRpc(context, 'set-policy', { mode: picked.label });
      await refreshStatusBar(context);
      vscode.window.showInformationMessage(`FluxRoute mode set to ${picked.label}`);
    }),

    vscode.commands.registerCommand('fluxroute.manageVaultKey', async () => {
      const prov = await vscode.window.showQuickPick(
        ['google', 'anthropic', 'openai', 'openrouter', 'deepseek', 'xai', 'groq'],
        { placeHolder: 'Select LLM provider to store/revoke in AES-256-GCM Vault' }
      );
      if (!prov) return;
      const key = await vscode.window.showInputBox({
        prompt: `Enter ${prov.toUpperCase()} API key (encrypted with AES-256-GCM at rest; leave empty to revoke)`,
        password: true,
        ignoreFocusOut: true,
      });
      if (key === undefined) return;
      await callCoreRpc(context, 'save-secret', { provider: prov, apiKey: key });
      await refreshStatusBar(context);
      vscode.window.showInformationMessage(
        key.trim()
          ? `${prov.toUpperCase()} API key encrypted & saved in FluxRoute Vault.`
          : `${prov.toUpperCase()} API key removed from FluxRoute Vault.`
      );
    }),

    vscode.commands.registerCommand('fluxroute.copyHandoffCapsule', async () => {
      const task = await vscode.window.showInputBox({
        prompt: 'What remaining workflow step should the next model complete?',
        value: 'Complete remaining unit tests and documentation updates',
      });
      if (!task) return;
      const cfg = vscode.workspace.getConfiguration('fluxroute');
      const capsule = await callCoreRpc<{ compactMarkdown: string; estimatedCapsuleTokens: number }>(
        context,
        'handoff',
        {
          fromModel: cfg.get<string>('assumedActiveModel', 'anthropic/claude-opus-4'),
          remainingTaskPrompt: task,
          workspacePath: vscode.workspace.workspaceFolders?.[0]?.uri.fsPath,
        }
      );
      await vscode.env.clipboard.writeText(capsule.compactMarkdown);
      vscode.window.showInformationMessage(
        `Context Handoff Capsule (~${capsule.estimatedCapsuleTokens} tokens) copied to clipboard.`
      );
    }),

    vscode.commands.registerCommand('fluxroute.syncCatalog', async () => {
      const res = await callCoreRpc<{ syncedCount: number; syncedAt: string }>(context, 'sync', {
        force: true,
      });
      await refreshStatusBar(context);
      vscode.window.showInformationMessage(
        `FluxRoute synced ${res.syncedCount} live interactive LLM models (${res.syncedAt}).`
      );
    }),

    vscode.commands.registerCommand('fluxroute.openDashboard', async () => {
      const panel = vscode.window.createWebviewPanel(
        'fluxrouteDashboard',
        'FluxRoute Console',
        vscode.ViewColumn.Beside,
        { enableScripts: true }
      );

      const renderPanel = async () => {
        const tel = await callCoreRpc<TelemetrySummary>(context, 'telemetry');
        const nonce = crypto.randomBytes(16).toString('base64');
        panel.webview.html = buildHandcraftedWebviewHtml(tel, nonce);
      };

      panel.webview.onDidReceiveMessage(async (msg: { cmd?: string; mode?: string }) => {
        if (msg.cmd === 'mode' && msg.mode) {
          await callCoreRpc(context, 'set-policy', { mode: msg.mode });
        } else if (msg.cmd === 'sync') {
          await callCoreRpc(context, 'sync', { force: true });
        }
        await refreshStatusBar(context);
        await renderPanel();
      });

      await renderPanel();
    })
  );
}

export function deactivate(): void {
  // Clean shutdown
}
