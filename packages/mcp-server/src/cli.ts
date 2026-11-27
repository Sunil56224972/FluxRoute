#!/usr/bin/env node
import { randomUUID } from 'node:crypto';
import http from 'node:http';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import {
  FluxRouteDB,
  HandoffBuilder,
  ModelCatalogService,
  ProviderExecutor,
  RealTimeNotifier,
  WorkflowAnalyzer,
  runHookCliFromStdin,
  verifyBearerTokenConstantTime,
  type ExecutePromptRequest,
  type RouterPolicyConfig,
  type StepSignalInput,
} from '@fluxroute/core';
import { createFluxRouteMcpServer } from './server.js';

function parseArgValue(args: string[], flag: string): string | undefined {
  for (let i = 0; i < args.length; i++) {
    if (args[i] === flag && args[i + 1]) {
      return args[i + 1];
    }
    if (args[i].startsWith(`${flag}=`)) {
      return args[i].slice(flag.length + 1);
    }
  }
  return undefined;
}

async function readStdinString(): Promise<string> {
  if (process.stdin.isTTY) return '';
  const chunks: Buffer[] = [];
  let totalBytes = 0;
  for await (const chunk of process.stdin) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    totalBytes += buf.length;
    if (totalBytes > 2 * 1024 * 1024) {
      throw new Error('RPC stdin payload exceeded 2 MiB safety limit');
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks).toString('utf8').trim();
}

async function handleRpcCommand(action: string, dataDir?: string): Promise<void> {
  const rawInput = await readStdinString();
  const payload = rawInput ? (JSON.parse(rawInput) as Record<string, unknown>) : {};
  const db = new FluxRouteDB(dataDir);

  try {
    const catalog = new ModelCatalogService(db);
    const analyzer = new WorkflowAnalyzer(db, catalog);
    const executor = new ProviderExecutor(db, catalog, analyzer);
    const handoff = new HandoffBuilder();
    const notifier = new RealTimeNotifier();

    switch (action) {
      case 'sync': {
        const res = await catalog.syncLiveCatalog({ force: Boolean(payload.force ?? true) });
        process.stdout.write(`${JSON.stringify(res)}\n`);
        return;
      }
      case 'telemetry': {
        await catalog.ensureSynced();
        const summary = db.getTelemetrySummary(catalog.getProviderHealthStatuses());
        process.stdout.write(`${JSON.stringify(summary)}\n`);
        return;
      }
      case 'set-policy': {
        const updated = db.updatePolicy(payload as Partial<RouterPolicyConfig>);
        process.stdout.write(`${JSON.stringify(updated)}\n`);
        return;
      }
      case 'save-secret': {
        const prov = String(payload.provider || '');
        const key = String(payload.apiKey || '');
        if (!prov) throw new Error('provider required');
        db.setProviderApiKey(prov as Parameters<typeof db.setProviderApiKey>[0], key);
        process.stdout.write(`${JSON.stringify({ ok: true, security: db.getSecurityPosture() })}\n`);
        return;
      }
      case 'analyze': {
        const res = await analyzer.analyzeStep(payload as unknown as StepSignalInput);
        if (payload.recordEvent !== false) {
          db.recordRoutingEvent({
            timestamp: res.timestamp,
            conversationId: String(payload.conversationId || 'vscode-extension'),
            stepIdx: Number(payload.stepIdx ?? 0),
            hookEvent: String(payload.source || 'rpc:analyze'),
            phase: res.phase,
            complexityScore: res.complexityScore,
            direction: res.direction,
            activeModel: res.activeModelResolved?.id ?? res.activeModelRaw,
            recommendedModel: res.recommended?.model.id ?? 'none',
            estimatedInputTokens: res.estimatedInputTokens,
            estimatedOutputTokens: res.estimatedOutputTokens,
            activeCostUsd: res.activeStepCostUsd,
            recommendedCostUsd: res.recommended?.estimatedStepCostUsd ?? 0,
            potentialSavingsUsd: Math.max(0, res.netSavingsUsd),
            decisionOutcome: res.shouldSwitch ? 'recommended_switch' : 'stayed',
            reason: res.reason,
          });
        }
        if (payload.triggerNotification && res.shouldSwitch && res.recommended) {
          notifier.notify(
            {
              title:
                res.direction === 'downgrade_save'
                  ? `FluxRoute · Switch to ${res.recommended.model.displayName}?`
                  : `FluxRoute · Escalate to ${res.recommended.model.displayName}?`,
              body: res.reason,
              direction: res.direction,
              activeModel: res.activeModelResolved?.id ?? res.activeModelRaw,
              recommendedModel: res.recommended.model.id,
              savingsPercent: res.savingsPercent,
            },
            db.getPolicy()
          );
        }
        process.stdout.write(`${JSON.stringify(res)}\n`);
        return;
      }
      case 'handoff': {
        const analysis = await analyzer.analyzeStep({
          activeModel: String(payload.fromModel || 'auto'),
          promptOrStepText: String(payload.remainingTaskPrompt || ''),
          workspacePath: payload.workspacePath ? String(payload.workspacePath) : undefined,
        });
        const capsule = handoff.buildCapsule({
          fromModel: String(payload.fromModel || 'Current Model'),
          targetModel: String(
            payload.targetModel || analysis.recommended?.model.displayName || 'Target Model'
          ),
          targetPhase: analysis.phase,
          workspacePath: payload.workspacePath ? String(payload.workspacePath) : undefined,
          remainingTaskPrompt: String(payload.remainingTaskPrompt || 'Continue active task'),
        });
        process.stdout.write(`${JSON.stringify(capsule)}\n`);
        return;
      }
      case 'execute': {
        const res = await executor.routeAndExecute(payload as unknown as ExecutePromptRequest);
        process.stdout.write(`${JSON.stringify(res)}\n`);
        return;
      }
      default:
        throw new Error(`Unknown --rpc action: ${action}`);
    }
  } finally {
    db.close();
  }
}

function isAllowedLoopbackHost(hostHeader: string | undefined): boolean {
  if (!hostHeader) return false;
  const hostname = hostHeader.split(':')[0].replace(/^\[|\]$/g, '').toLowerCase();
  return hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '::1';
}

async function startHttpServer(
  port: number,
  dataDir?: string,
  authToken?: string,
  allowRemoteHost = false
): Promise<void> {
  const sessions = new Map<string, StreamableHTTPServerTransport>();
  const requiredToken = authToken || process.env.FLUXROUTE_HTTP_TOKEN?.trim() || '';

  const httpServer = http.createServer(async (req, res) => {
    // Hardened HTTP security headers
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');

    // 1. DNS-Rebinding Guard: verify Host header is strictly loopback unless remote mode enabled
    if (!allowRemoteHost && !isAllowedLoopbackHost(req.headers.host)) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Forbidden Host header (DNS rebinding guard)' }));
      return;
    }

    // 2. Cross-Origin Browser CSRF Guard: reject arbitrary browser Origin headers unless Bearer token matches
    const origin = req.headers.origin;
    const hasValidBearer =
      requiredToken.length > 0 &&
      verifyBearerTokenConstantTime(req.headers.authorization, requiredToken);

    if (origin && !hasValidBearer) {
      const originAllowed =
        origin.startsWith('https://chatgpt.com') ||
        origin.startsWith('https://chat.openai.com');
      if (!originAllowed) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            error: 'Cross-origin browser request blocked. Configure FLUXROUTE_HTTP_TOKEN for browser origins.',
          })
        );
        return;
      }
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, mcp-session-id, Authorization');
      res.setHeader('Access-Control-Expose-Headers', 'mcp-session-id');
    }

    // 3. Optional Bearer Token Authentication
    if (requiredToken && !hasValidBearer && req.method !== 'OPTIONS') {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Unauthorized: valid Bearer token required' }));
      return;
    }

    // 4. Payload size guard (1 MiB cap)
    const contentLength = Number(req.headers['content-length'] ?? 0);
    if (contentLength > 1024 * 1024) {
      res.writeHead(413, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Payload too large (1 MiB limit)' }));
      return;
    }

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const url = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);

    if (url.pathname === '/healthz') {
      const { db, catalog } = createFluxRouteMcpServer(dataDir);
      const meta = db.getCatalogMeta();
      const providers = catalog.getProviderHealthStatuses();
      const sec = db.getSecurityPosture();
      db.close();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          status: 'ok',
          service: 'fluxroute-smart-model-router',
          catalogModels: meta.count,
          lastSyncedAt: meta.lastSyncedAt,
          configuredProviders: providers.filter((p) => p.configured).map((p) => p.provider),
          vaultEncryption: sec.vaultEncryption,
          authProtected: Boolean(requiredToken),
        })
      );
      return;
    }

    if (url.pathname === '/mcp') {
      const sessionIdHeader = req.headers['mcp-session-id'];
      const sessionId = Array.isArray(sessionIdHeader) ? sessionIdHeader[0] : sessionIdHeader;

      if (sessionId && sessions.has(sessionId)) {
        const transport = sessions.get(sessionId)!;
        await transport.handleRequest(req, res);
        return;
      }

      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: () => randomUUID(),
        onsessioninitialized: (id) => {
          sessions.set(id, transport);
        },
      });

      transport.onclose = () => {
        if (transport.sessionId) {
          sessions.delete(transport.sessionId);
        }
      };

      const { server } = createFluxRouteMcpServer(dataDir);
      await server.connect(transport);
      await transport.handleRequest(req, res);
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Use /mcp for Streamable HTTP MCP or /healthz' }));
  });

  await new Promise<void>((resolve) => {
    httpServer.listen(port, '127.0.0.1', () => resolve());
  });
  process.stderr.write(
    `[FluxRoute MCP] Hardened Streamable HTTP server listening on http://127.0.0.1:${port}/mcp\n`
  );
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const dataDir = parseArgValue(argv, '--data-dir') ?? parseArgValue(argv, '--data_dir');

  if (argv.includes('--hook')) {
    await runHookCliFromStdin(dataDir);
    return;
  }

  const rpcAction = parseArgValue(argv, '--rpc');
  if (rpcAction) {
    await handleRpcCommand(rpcAction, dataDir);
    return;
  }

  if (argv.includes('--http')) {
    const port = Number(parseArgValue(argv, '--port') ?? process.env.FLUXROUTE_PORT ?? 4789);
    const authToken = parseArgValue(argv, '--auth-token');
    const allowRemoteHost = argv.includes('--allow-remote-host');
    await startHttpServer(port, dataDir, authToken, allowRemoteHost);
    return;
  }

  const { server } = createFluxRouteMcpServer(dataDir);
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  process.stderr.write(`[FluxRoute Fatal]: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
