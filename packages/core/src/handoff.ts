import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { estimateTokens, readRecentTranscriptSignals } from './analyzer.js';
import type { HandoffCapsule, WorkflowPhase } from './types.js';

function safeGit(cwd: string, args: string[]): string {
  try {
    return execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      timeout: 2500,
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return '';
  }
}

export class HandoffBuilder {
  public buildCapsule(params: {
    conversationId?: string;
    fromModel: string;
    targetModel: string;
    targetPhase: WorkflowPhase;
    workspacePath?: string;
    transcriptPath?: string;
    completedSummaryOverride?: string[];
    remainingTaskPrompt: string;
  }): HandoffCapsule {
    const workspacePath =
      params.workspacePath && fs.existsSync(params.workspacePath)
        ? params.workspacePath
        : process.cwd();

    const gitBranch = safeGit(workspacePath, ['branch', '--show-current']) || 'non-git-workspace';
    const porcelain = safeGit(workspacePath, ['status', '--porcelain']);
    const modifiedFiles = porcelain
      ? porcelain
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter(Boolean)
          .slice(0, 25)
      : [];

    const tail = readRecentTranscriptSignals(params.transcriptPath);
    const completedActionsSummary =
      params.completedSummaryOverride && params.completedSummaryOverride.length > 0
        ? params.completedSummaryOverride
        : tail.completedStepTitles.length > 0
          ? tail.completedStepTitles
          : tail.recentToolNames.length > 0
            ? [`Recent workflow tools executed: ${Array.from(new Set(tail.recentToolNames)).join(', ')}`]
            : ['Initial workflow phase completed on primary model'];

    const recentErrors =
      tail.recentErrorCount > 0
        ? [`${tail.recentErrorCount} recent command/tool error(s) observed prior to handoff`]
        : [];

    const lines: string[] = [
      `# FluxRoute Mid-Workflow Handoff Capsule`,
      `- **From Model:** \`${params.fromModel}\` → **Target Model:** \`${params.targetModel}\``,
      `- **Workflow Phase:** \`${params.targetPhase}\``,
      `- **Workspace:** \`${workspacePath}\` (branch: \`${gitBranch}\`)`,
      ``,
      `## Completed So Far`,
      ...completedActionsSummary.map((item) => `- ${item}`),
    ];

    if (modifiedFiles.length > 0) {
      lines.push(``, `## Modified Workspace Files`, ...modifiedFiles.map((f) => `- \`${f}\``));
    }

    if (recentErrors.length > 0) {
      lines.push(``, `## Recent Errors / Watchouts`, ...recentErrors.map((e) => `- ${e}`));
    }

    lines.push(
      ``,
      `## Remaining Task to Execute Now`,
      params.remainingTaskPrompt.trim()
    );

    const compactMarkdown = lines.join('\n');
    const estimatedCapsuleTokens = estimateTokens(compactMarkdown);

    return {
      generatedAt: new Date().toISOString(),
      conversationId: params.conversationId || 'manual-handoff',
      fromModel: params.fromModel,
      targetModel: params.targetModel,
      targetPhase: params.targetPhase,
      workspacePath,
      gitBranch,
      modifiedFiles,
      completedActionsSummary,
      recentErrors,
      remainingTaskPrompt: params.remainingTaskPrompt.trim(),
      compactMarkdown,
      estimatedCapsuleTokens,
    };
  }
}
