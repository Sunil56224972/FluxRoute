import { WorkflowAnalyzer } from './analyzer.js';
import { ModelCatalogService } from './catalog.js';
import { FluxRouteDB } from './database.js';
import { RealTimeNotifier } from './notifier.js';
import { redactSecrets } from './security.js';

export interface HookStdinPayload {
  conversationId?: string;
  session_id?: string;
  workspacePaths?: string[];
  transcriptPath?: string;
  transcript_path?: string;
  artifactDirectoryPath?: string;
  modelName?: string;
  model?: string;
  lastUserInput?: string;
  prompt?: string;
  hookEventName?: string;
  hook_event_name?: string;
  cwd?: string;
  stepIdx?: number;
  invocationNum?: number;
  error?: string;
  toolCall?: {
    id?: string;
    name?: string;
    args?: Record<string, unknown>;
  };
  tool_name?: string;
  tool_input?: Record<string, unknown>;
}

const READ_ONLY_TOOLS = new Set([
  'read_file',
  'view_file',
  'list_dir',
  'grep_search',
  'find_by_name',
  'update_focus',
  'manage_task',
  'manage_subagents',
  'list_plugin_accounts',
]);

const EASY_PHASES = new Set([
  'documentation_markdown',
  'formatting_and_ops',
  'unit_testing_boilerplate',
  'routine_boilerplate',
]);

export async function processHookEvent(
  payload: HookStdinPayload,
  explicitDataDir?: string
): Promise<Record<string, unknown>> {
  const eventName = payload.hookEventName || payload.hook_event_name || 'PreToolUse';
  let db: FluxRouteDB | null = null;

  try {
    db = new FluxRouteDB(explicitDataDir);
    const policy = db.getPolicy();
    if (policy.mode === 'off') {
      return eventName === 'PreToolUse' ? { decision: 'allow' } : {};
    }

    const conversationId = payload.conversationId || payload.session_id || 'default-session';
    const transcriptPath = payload.transcriptPath || payload.transcript_path;
    const activeModel = payload.modelName || payload.model || 'auto';
    const stepIdx = Number(payload.stepIdx ?? payload.invocationNum ?? 0);
    const now = new Date().toISOString();

    const prevSession = db.getSessionState(conversationId) ?? {
      conversationId,
      lastPhase: 'standard_implementation',
      lastNotifiedPhase: '',
      lastNotifiedStepIdx: -999,
      consecutiveEasySteps: 0,
      consecutiveErrors: 0,
      lastActiveModel: activeModel,
      updatedAt: now,
    };

    if (eventName === 'SessionStart') {
      const catalog = new ModelCatalogService(db);
      await catalog.ensureSynced();
      return {};
    }

    if (eventName === 'PostToolUse') {
      const hasError = Boolean(payload.error && String(payload.error).trim().length > 0);
      db.upsertSessionState({
        ...prevSession,
        consecutiveErrors: hasError ? prevSession.consecutiveErrors + 1 : 0,
        lastActiveModel: activeModel,
        updatedAt: now,
      });
      return {};
    }

    const catalog = new ModelCatalogService(db);
    const analyzer = new WorkflowAnalyzer(db, catalog);
    const notifier = new RealTimeNotifier();

    if (eventName === 'PreToolUse') {
      const toolName = payload.toolCall?.name || payload.tool_name || '';
      const toolArgs = payload.toolCall?.args || payload.tool_input || {};

      if (toolName.includes('fluxroute') || READ_ONLY_TOOLS.has(toolName)) {
        return { decision: 'allow' };
      }

      let stepText = payload.lastUserInput || payload.prompt || '';
      let isPlanTransition = false;
      if (toolName === 'update_steps' && Array.isArray(toolArgs.steps)) {
        const inProg = (toolArgs.steps as Array<{ title?: string; status?: string }>).find(
          (s) => s.status === 'in_progress'
        );
        if (inProg?.title) {
          stepText = inProg.title;
          isPlanTransition = true;
        }
      } else {
        const fileTarget = String(toolArgs.Path ?? toolArgs.file_path ?? '');
        const cmdTarget = String(toolArgs.CommandLine ?? toolArgs.command ?? '');
        const summaryTarget = String(toolArgs.toolSummary ?? '');
        stepText = [summaryTarget, fileTarget, cmdTarget, stepText].filter(Boolean).join(' | ');
      }

      const analysis = await analyzer.analyzeStep({
        conversationId,
        activeModel,
        promptOrStepText: stepText,
        toolName,
        toolArgs,
        recentErrors: prevSession.consecutiveErrors,
        transcriptPath,
        workspacePath: payload.cwd || payload.workspacePaths?.[0],
        stepIdx,
        useLiveClassifierIfAvailable: false,
      });

      const isEasy = EASY_PHASES.has(analysis.phase);
      const nextEasyStreak = isEasy ? prevSession.consecutiveEasySteps + 1 : 0;

      // Phase-shift hysteresis: notify immediately on a genuine phase transition or error escalation,
      // and avoid re-prompting inside the exact same phase unless sustained for >=10 steps.
      const isGenuinePhaseChange = analysis.phase !== prevSession.lastNotifiedPhase;
      const isSustainedBurn = stepIdx - prevSession.lastNotifiedStepIdx >= Math.max(10, policy.minStepCooldown * 4);
      const isErrorEscalation =
        analysis.direction === 'upgrade_rescue' &&
        prevSession.consecutiveErrors >= policy.errorStreakToEscalate &&
        stepIdx - prevSession.lastNotifiedStepIdx >= policy.minStepCooldown;

      const shouldFireGate =
        analysis.shouldSwitch &&
        analysis.recommended !== null &&
        (isGenuinePhaseChange || isSustainedBurn || isErrorEscalation) &&
        (isPlanTransition ||
          nextEasyStreak >= 2 ||
          analysis.direction === 'upgrade_rescue' ||
          (isEasy && ['write_file', 'edit_file', 'run_command'].includes(toolName)));

      if (!shouldFireGate || !analysis.recommended) {
        db.upsertSessionState({
          ...prevSession,
          lastPhase: analysis.phase,
          consecutiveEasySteps: nextEasyStreak,
          lastActiveModel: activeModel,
          updatedAt: now,
        });
        return { decision: 'allow' };
      }

      const recModel = analysis.recommended.model;
      const altNames = analysis.alternatives
        .slice(0, 2)
        .map((a) => a.model.displayName)
        .join(' / ');

      const notifyTitle =
        analysis.direction === 'downgrade_save'
          ? `FluxRoute · Switch to ${recModel.displayName}?`
          : `FluxRoute · Escalate to ${recModel.displayName}?`;

      const notifyBody =
        analysis.direction === 'downgrade_save'
          ? `Easy workflow (${analysis.phase.replace(/_/g, ' ')}) on ${analysis.activeModelResolved?.displayName ?? activeModel}. Save ~${analysis.savingsPercent}% credits.`
          : analysis.reason;

      notifier.notify(
        {
          title: notifyTitle,
          body: notifyBody,
          direction: analysis.direction,
          activeModel: analysis.activeModelResolved?.id ?? activeModel,
          recommendedModel: recModel.id,
          savingsPercent: analysis.savingsPercent,
        },
        policy
      );

      const decisionOutcome =
        policy.mode === 'manual_ask'
          ? 'asked_user'
          : policy.mode === 'auto_switch'
            ? 'auto_delegated'
            : 'notified';

      db.recordRoutingEvent({
        timestamp: now,
        conversationId,
        stepIdx,
        hookEvent: eventName,
        phase: analysis.phase,
        complexityScore: analysis.complexityScore,
        direction: analysis.direction,
        activeModel: analysis.activeModelResolved?.id ?? activeModel,
        recommendedModel: recModel.id,
        estimatedInputTokens: analysis.estimatedInputTokens,
        estimatedOutputTokens: analysis.estimatedOutputTokens,
        activeCostUsd: analysis.activeStepCostUsd,
        recommendedCostUsd: analysis.recommended.estimatedStepCostUsd,
        potentialSavingsUsd: Math.max(0, analysis.netSavingsUsd),
        decisionOutcome,
        reason: analysis.reason,
      });

      db.upsertSessionState({
        ...prevSession,
        lastPhase: analysis.phase,
        lastNotifiedPhase: analysis.phase,
        lastNotifiedStepIdx: stepIdx,
        consecutiveEasySteps: nextEasyStreak,
        lastActiveModel: activeModel,
        updatedAt: now,
      });

      if (policy.mode === 'manual_ask') {
        const promptReason =
          analysis.direction === 'downgrade_save'
            ? `[FluxRoute Mid-Workflow Switch] Routine phase "${analysis.phase.replace(/_/g, ' ')}" detected on ${analysis.activeModelResolved?.displayName ?? activeModel}. ${recModel.displayName}${altNames ? ` (or ${altNames})` : ''} can complete this step at ~${analysis.savingsPercent}% lower cost. Click Allow to stay on ${analysis.activeModelResolved?.displayName ?? activeModel}, or Deny/Pause to switch models or delegate via FluxRoute.`
            : `[FluxRoute Escalation Alert] ${redactSecrets(analysis.reason)} Recommended: ${recModel.displayName}${altNames ? ` (or ${altNames})` : ''}. Click Allow to continue anyway, or Deny/Pause to switch to a frontier model.`;

        return {
          decision: 'force_ask',
          reason: promptReason,
        };
      }

      return { decision: 'allow' };
    }

    if (eventName === 'PreInvocation' || eventName === 'UserPromptSubmit') {
      const promptText = payload.lastUserInput || payload.prompt || '';
      if (!promptText.trim() && prevSession.consecutiveErrors < policy.errorStreakToEscalate) {
        return {};
      }

      const invNum = Number(payload.invocationNum ?? stepIdx);
      const analysis = await analyzer.analyzeStep({
        conversationId,
        activeModel,
        promptOrStepText: promptText,
        recentErrors: prevSession.consecutiveErrors,
        transcriptPath,
        workspacePath: payload.cwd || payload.workspacePaths?.[0],
        stepIdx: invNum,
        useLiveClassifierIfAvailable: false,
      });

      const isGenuinePhaseChange = analysis.phase !== prevSession.lastNotifiedPhase;
      if (!analysis.shouldSwitch || !analysis.recommended || !isGenuinePhaseChange) {
        return {};
      }

      const recModel = analysis.recommended.model;
      const altList = analysis.alternatives
        .slice(0, 2)
        .map((a) => `\`${a.model.displayName}\``)
        .join(', ');

      notifier.notify(
        {
          title: `FluxRoute · ${recModel.displayName} Recommended`,
          body: analysis.reason,
          direction: analysis.direction,
          activeModel: analysis.activeModelResolved?.id ?? activeModel,
          recommendedModel: recModel.id,
          savingsPercent: analysis.savingsPercent,
        },
        policy
      );

      db.recordRoutingEvent({
        timestamp: now,
        conversationId,
        stepIdx: invNum,
        hookEvent: eventName,
        phase: analysis.phase,
        complexityScore: analysis.complexityScore,
        direction: analysis.direction,
        activeModel: analysis.activeModelResolved?.id ?? activeModel,
        recommendedModel: recModel.id,
        estimatedInputTokens: analysis.estimatedInputTokens,
        estimatedOutputTokens: analysis.estimatedOutputTokens,
        activeCostUsd: analysis.activeStepCostUsd,
        recommendedCostUsd: analysis.recommended.estimatedStepCostUsd,
        potentialSavingsUsd: Math.max(0, analysis.netSavingsUsd),
        decisionOutcome: policy.mode === 'auto_switch' ? 'auto_delegated' : 'notified',
        reason: analysis.reason,
      });

      db.upsertSessionState({
        ...prevSession,
        lastPhase: analysis.phase,
        lastNotifiedPhase: analysis.phase,
        lastNotifiedStepIdx: invNum,
        lastActiveModel: activeModel,
        updatedAt: now,
      });

      const userMarkdown =
        analysis.direction === 'downgrade_save'
          ? `> **[FluxRoute · Step-Down Credit Saver]** Active: \`${analysis.activeModelResolved?.displayName ?? activeModel}\` → Suggested: **\`${recModel.displayName}\`**${altList ? ` (or ${altList})` : ''} · Phase: \`${analysis.phase}\` · Est. Savings: **~${analysis.savingsPercent}%**`
          : `> **[FluxRoute · Escalation Alert]** Active: \`${analysis.activeModelResolved?.displayName ?? activeModel}\` → Suggested: **\`${recModel.displayName}\`**${altList ? ` (or ${altList})` : ''} · ${redactSecrets(analysis.reason)}`;

      const modelDirective =
        policy.mode === 'auto_switch' && analysis.direction === 'downgrade_save'
          ? `[FluxRoute Auto-Switch Policy]: Current workflow phase "${analysis.phase}" is low complexity (${analysis.complexityScore}/100). Offload boilerplate/routine generation using FluxRoute's MCP tool \`route_and_execute\` (if provider keys are configured) or \`invoke_subagent\` with Model="flash" to conserve frontier model credits.`
          : '';

      return {
        injectSteps: [
          {
            systemMessage: {
              systemMessage: modelDirective,
              metadata: {
                user_markdown: userMarkdown,
              },
            },
          },
        ],
      };
    }

    return {};
  } catch {
    return eventName === 'PreToolUse' ? { decision: 'allow' } : {};
  } finally {
    db?.close();
  }
}

export async function runHookCliFromStdin(explicitDataDir?: string): Promise<void> {
  let raw = '';
  try {
    const chunks: Buffer[] = [];
    for await (const chunk of process.stdin) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
    }
    raw = Buffer.concat(chunks).toString('utf8').trim();
    const payload: HookStdinPayload = raw ? (JSON.parse(raw) as HookStdinPayload) : {};
    const output = await processHookEvent(payload, explicitDataDir);
    process.stdout.write(`${JSON.stringify(output)}\n`);
  } catch {
    // Strictly fail-open so IDE tool execution is never blocked by an unexpected runtime error
    const isPreTool = raw.includes('"PreToolUse"');
    process.stdout.write(`${JSON.stringify(isPreTool ? { decision: 'allow' } : {})}\n`);
  }
}
