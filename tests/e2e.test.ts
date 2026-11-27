import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const bundledCli = path.join(
  repoRoot,
  'packages',
  'antigravity-plugin',
  'bin',
  'fluxroute-cli.mjs'
);

function runCliProcess(
  args: string[],
  stdinJson?: Record<string, unknown>,
  envExtra?: Record<string, string>
): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--no-warnings', bundledCli, ...args], {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, ...(envExtra ?? {}) },
      windowsHide: true,
    });

    const out: Buffer[] = [];
    const err: Buffer[] = [];
    child.stdout.on('data', (d) => out.push(Buffer.from(d)));
    child.stderr.on('data', (d) => err.push(Buffer.from(d)));
    child.on('error', reject);
    child.on('close', (code) => {
      resolve({
        code,
        stdout: Buffer.concat(out).toString('utf8').trim(),
        stderr: Buffer.concat(err).toString('utf8').trim(),
      });
    });

    if (stdinJson !== undefined) {
      child.stdin.write(JSON.stringify(stdinJson));
    }
    child.stdin.end();
  });
}

test('FluxRoute Comprehensive Security, UI Craft & End-to-End Verification Suite', async (t) => {
  const tempDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fluxroute-e2e-'));

  t.after(async () => {
    await new Promise((r) => setTimeout(r, 150));
    fs.rmSync(tempDataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 120 });
  });

  await t.test(
    '1. Zero fake data, pure interactive LLM catalog (:batch/lyria excluded), & verified security posture',
    async () => {
      assert.ok(fs.existsSync(bundledCli), 'Bundled fluxroute-cli.mjs must exist');

      await runCliProcess(
        ['--rpc', 'set-policy', '--data-dir', tempDataDir],
        { desktopNotifications: false, mode: 'manual_ask', minStepCooldown: 1 }
      );

      const telRes = await runCliProcess(['--rpc', 'telemetry', '--data-dir', tempDataDir], {});
      assert.equal(telRes.code, 0, `Telemetry RPC failed: ${telRes.stderr}`);
      const tel = JSON.parse(telRes.stdout) as {
        catalogSyncedCount: number;
        totalEvaluations: number;
        totalDirectExecutions: number;
        totalActualSpendUsd: number;
        totalRealizedSavingsUsd: number;
        recentEvents: unknown[];
        security: {
          vaultEncryption: string;
          upstreamHeaderOnlyAuth: boolean;
          ssrfProtectionActive: boolean;
          freeEndpointLeakGuard: boolean;
          promptInjectionConfigIsolated: boolean;
        };
      };

      assert.ok(tel.catalogSyncedCount > 100, `Expected >100 real live models, got ${tel.catalogSyncedCount}`);
      assert.equal(tel.totalEvaluations, 0);
      assert.equal(tel.totalDirectExecutions, 0);
      assert.equal(tel.totalActualSpendUsd, 0);
      assert.equal(tel.totalRealizedSavingsUsd, 0);
      assert.equal(tel.security.vaultEncryption, 'aes-256-gcm');
      assert.equal(tel.security.upstreamHeaderOnlyAuth, true);
      assert.equal(tel.security.ssrfProtectionActive, true);
      assert.equal(tel.security.freeEndpointLeakGuard, true);
      assert.equal(tel.security.promptInjectionConfigIsolated, true);

      // Verify SQLite synced_models contains zero :batch or lyria audio models
      const rawDb = new DatabaseSync(path.join(tempDataDir, 'fluxroute.sqlite'));
      try {
        const badRow = rawDb
          .prepare("SELECT COUNT(*) as cnt FROM synced_models WHERE id LIKE '%:batch%' OR id LIKE '%lyria%'")
          .get() as { cnt: number };
        assert.equal(badRow.cnt, 0, 'Offline :batch and audio models must be filtered out');
      } finally {
        rawDb.close();
      }
    }
  );

  await t.test(
    '2. AES-256-GCM Secret Vault encrypts API keys at rest & DLP scrubs leaked credentials from SQLite logs',
    async () => {
      const dummyKey = 'sk-proj-TestSecretKey1234567890ABCDEFG';
      const saveRes = await runCliProcess(['--rpc', 'save-secret', '--data-dir', tempDataDir], {
        provider: 'openai',
        apiKey: dummyKey,
      });
      assert.equal(saveRes.code, 0);

      // Inspect raw SQLite bytes to prove plaintext key is NEVER stored on disk
      const rawDb = new DatabaseSync(path.join(tempDataDir, 'fluxroute.sqlite'));
      try {
        const row = rawDb
          .prepare("SELECT api_key FROM provider_secrets WHERE provider = 'openai'")
          .get() as { api_key: string };
        assert.ok(row.api_key.startsWith('enc:v1:'), `Expected enc:v1: AES-256-GCM ciphertext, got ${row.api_key}`);
        assert.ok(!row.api_key.includes('TestSecretKey'), 'Plaintext API key must never appear in SQLite');
      } finally {
        rawDb.close();
      }

      // Test DLP detection & redaction when a user step accidentally embeds a live secret
      const analyzeSecretRes = await runCliProcess(['--rpc', 'analyze', '--data-dir', tempDataDir], {
        activeModel: 'anthropic/claude-opus-4',
        promptOrStepText: `Write helper config using ${dummyKey} in README.md`,
      });
      assert.equal(analyzeSecretRes.code, 0);
      const parsed = JSON.parse(analyzeSecretRes.stdout) as { securityWarning?: string };
      assert.ok(
        parsed.securityWarning?.includes('DLP Notice'),
        `Expected DLP security warning when secret is present, got: ${parsed.securityWarning}`
      );

      // Revoke test key cleanly
      await runCliProcess(['--rpc', 'save-secret', '--data-dir', tempDataDir], {
        provider: 'openai',
        apiKey: '',
      });
    }
  );

  await t.test('3. SSRF & Loopback Guards block metadata/LAN webhooks and remote unapproved Ollama URLs', async () => {
    const ssrfWebhook = await runCliProcess(['--rpc', 'set-policy', '--data-dir', tempDataDir], {
      webhookUrl: 'http://169.254.169.254/latest/meta-data/',
    });
    assert.notEqual(ssrfWebhook.code, 0, 'Cloud metadata HTTP webhook URL must be rejected');

    const lanWebhook = await runCliProcess(['--rpc', 'set-policy', '--data-dir', tempDataDir], {
      webhookUrl: 'https://192.168.1.10/hook',
    });
    assert.notEqual(lanWebhook.code, 0, 'Private LAN IP webhook URL must be rejected');

    const remoteOllama = await runCliProcess(['--rpc', 'set-policy', '--data-dir', tempDataDir], {
      ollamaBaseUrl: 'http://evil.example.com:11434',
    });
    assert.notEqual(remoteOllama.code, 0, 'Non-loopback Ollama endpoint must be rejected by default');
  });

  await t.test(
    '4. Mid-workflow hook hysteresis: gates on genuine phase transition & suppresses duplicate nagging within same phase',
    async () => {
      const transcriptFile = path.join(tempDataDir, 'transcript.jsonl');
      fs.writeFileSync(
        transcriptFile,
        JSON.stringify({
          toolName: 'update_steps',
          steps: [
            { title: 'Design distributed consensus state machine', status: 'done' },
            { title: 'Write README documentation and basic unit test stubs', status: 'in_progress' },
          ],
        }),
        'utf8'
      );

      // Step 1: Hard architecture step on Opus -> allow
      const hardHook = await runCliProcess(['--hook', '--data-dir', tempDataDir], {
        hookEventName: 'PreToolUse',
        conversationId: 'conv-hysteresis',
        modelName: 'anthropic/claude-opus-4',
        stepIdx: 1,
        lastUserInput: 'Design a lock-free distributed consensus state machine with security audit',
        toolCall: {
          id: 't1',
          name: 'write_file',
          args: {
            Path: 'src/consensus/raft.ts',
            Content: 'export async function raft() { await Promise.all([]); try { switch(1){default:break;} } catch {} }',
          },
        },
      });
      assert.equal((JSON.parse(hardHook.stdout) as { decision: string }).decision, 'allow');

      // Step 4: Genuine transition to documentation_markdown -> force_ask
      const easyHook1 = await runCliProcess(['--hook', '--data-dir', tempDataDir], {
        hookEventName: 'PreToolUse',
        conversationId: 'conv-hysteresis',
        modelName: 'anthropic/claude-opus-4',
        transcriptPath: transcriptFile,
        stepIdx: 4,
        lastUserInput: 'Update README markdown documentation',
        toolCall: {
          id: 't2',
          name: 'write_file',
          args: { Path: 'docs/README.md', Content: '# Setup\nNotes' },
        },
      });
      assert.equal((JSON.parse(easyHook1.stdout) as { decision: string }).decision, 'force_ask');

      // Step 6: Immediately editing a second markdown file in the EXACT same phase -> should NOT nag again!
      const easyHook2 = await runCliProcess(['--hook', '--data-dir', tempDataDir], {
        hookEventName: 'PreToolUse',
        conversationId: 'conv-hysteresis',
        modelName: 'anthropic/claude-opus-4',
        transcriptPath: transcriptFile,
        stepIdx: 6,
        lastUserInput: 'Update CHANGELOG markdown documentation',
        toolCall: {
          id: 't3',
          name: 'write_file',
          args: { Path: 'docs/CHANGELOG.md', Content: '# Changelog\n1.0.0' },
        },
      });
      assert.equal(
        (JSON.parse(easyHook2.stdout) as { decision: string }).decision,
        'allow',
        'Hysteresis must prevent re-prompting within the same workflow phase right after user decision'
      );
    }
  );

  await t.test(
    '5. Consecutive PostToolUse errors on economy model trigger Escalation + Stdio MCP privilege isolation',
    async () => {
      for (let i = 1; i <= 2; i++) {
        await runCliProcess(['--hook', '--data-dir', tempDataDir], {
          hookEventName: 'PostToolUse',
          conversationId: 'conv-flash-err',
          modelName: 'google/gemini-2.5-flash',
          stepIdx: i,
          error: 'Command exited with code 1: race condition deadlock in integration suite',
        });
      }

      const escalateHook = await runCliProcess(['--hook', '--data-dir', tempDataDir], {
        hookEventName: 'PreToolUse',
        conversationId: 'conv-flash-err',
        modelName: 'google/gemini-2.5-flash',
        stepIdx: 5,
        lastUserInput: 'Fix intermittent race condition bug in auth worker',
        toolCall: {
          id: 't4',
          name: 'edit_file',
          args: { Path: 'src/worker/lock.ts', Replacement: '// retry' },
        },
      });
      const escDecision = JSON.parse(escalateHook.stdout) as { decision: string; reason?: string };
      assert.equal(escDecision.decision, 'force_ask');
      assert.ok(escDecision.reason?.includes('Escalation Alert'));

      // Verify Stdio MCP configure_router_policy schema does NOT expose setProviderApiKey or webhookUrl to LLMs
      const transport = new StdioClientTransport({
        command: process.execPath,
        args: ['--no-warnings', bundledCli, '--data-dir', tempDataDir],
      });
      const client = new Client({ name: 'sec-audit-client', version: '1.0.0' });
      await client.connect(transport);
      try {
        const tools = await client.listTools();
        const cfgTool = tools.tools.find((tool) => tool.name === 'configure_router_policy');
        assert.ok(cfgTool);
        const schemaProps = JSON.stringify(cfgTool.inputSchema);
        assert.ok(
          !schemaProps.includes('setProviderApiKey') && !schemaProps.includes('webhookUrl'),
          'Model-callable configure_router_policy must isolate secrets and webhook URLs from prompt injection'
        );
      } finally {
        await client.close();
      }
    }
  );

  await t.test(
    '6. Hardened Streamable HTTP (/mcp) enforces Host/Origin/Bearer security & serves handcrafted emoji-free UI SVG',
    async () => {
      const port = 14791;
      const testToken = 'flux-sec-token-9912';
      const httpChild = spawn(
        process.execPath,
        [
          '--no-warnings',
          bundledCli,
          '--http',
          '--port',
          String(port),
          '--auth-token',
          testToken,
          '--data-dir',
          tempDataDir,
        ],
        { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }
      );

      try {
        await new Promise((r) => setTimeout(r, 900));

        // A: Unauthenticated call must return 401
        const unauthRes = await fetch(`http://127.0.0.1:${port}/healthz`);
        assert.equal(unauthRes.status, 401);

        // B: Untrusted cross-origin browser request without token must return 403
        const csrfRes = await fetch(`http://127.0.0.1:${port}/mcp`, {
          method: 'POST',
          headers: {
            Origin: 'https://evil-attacker.example',
            'Content-Type': 'application/json',
          },
          body: '{}',
        });
        assert.equal(csrfRes.status, 403);

        // C: Authenticated MCP session succeeds and serves handcrafted SVG UI without generic emojis
        const initRes = await fetch(`http://127.0.0.1:${port}/mcp`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${testToken}`,
            'Content-Type': 'application/json',
            Accept: 'application/json, text/event-stream',
          },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method: 'initialize',
            params: {
              protocolVersion: '2025-03-26',
              capabilities: {},
              clientInfo: { name: 'chatgpt-secure-client', version: '1.0.0' },
            },
          }),
        });
        assert.equal(initRes.status, 200);
        const sessionId = initRes.headers.get('mcp-session-id');
        assert.ok(sessionId);

        const resRead = await fetch(`http://127.0.0.1:${port}/mcp`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${testToken}`,
            'Content-Type': 'application/json',
            Accept: 'application/json, text/event-stream',
            'mcp-session-id': sessionId,
          },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 2,
            method: 'resources/read',
            params: { uri: 'ui://fluxroute/dashboard.html' },
          }),
        });
        assert.equal(resRead.status, 200);
        const uiPayload = await resRead.text();
        assert.ok(uiPayload.includes('schematic-svg'), 'Handcrafted relay schematic SVG must be present');
        assert.ok(uiPayload.includes('AES-256-GCM'), 'Security vault UI must be present');
        assert.ok(!uiPayload.includes('⚡') && !uiPayload.includes('🔥'), 'UI must contain zero generic emojis');
      } finally {
        const exited = new Promise<void>((resolve) => {
          httpChild.once('close', () => resolve());
        });
        httpChild.kill();
        await exited;
      }
    }
  );
});
