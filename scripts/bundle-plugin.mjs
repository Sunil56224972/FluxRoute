import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const pluginSrcDir = path.join(repoRoot, 'packages', 'antigravity-plugin');
const binDir = path.join(pluginSrcDir, 'bin');
const cliEntry = path.join(repoRoot, 'packages', 'mcp-server', 'dist', 'cli.js');
const bundledOut = path.join(binDir, 'fluxroute-cli.mjs');

fs.mkdirSync(binDir, { recursive: true });

const esbuildBin = path.join(repoRoot, 'node_modules', 'esbuild', 'bin', 'esbuild');

// Bundle MCP server + Core + Hook Runner + UI HTML into a single zero-dep Node ESM file
execFileSync(
  process.execPath,
  [
    esbuildBin,
    cliEntry,
    '--bundle',
    '--platform=node',
    '--format=esm',
    '--target=node22',
    '--external:node:*',
    '--banner:js=import { createRequire as __fluxCreateRequire } from "node:module"; const require = __fluxCreateRequire(import.meta.url);',
    `--outfile=${bundledOut}`,
  ],
  { stdio: 'inherit' }
);

// Strip duplicate shebang if esbuild preserved cli.ts shebang after banner
let code = fs.readFileSync(bundledOut, 'utf8');
code = code.replace(/^#!.*\r?\n/gm, '');
code = `#!/usr/bin/env node\n${code}`;
fs.writeFileSync(bundledOut, code, 'utf8');

function copyRecursive(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyRecursive(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

// 1. Sync into workspace .agents/plugins/fluxroute and .agents/skills/fluxroute-model-router
const wsPluginDir = path.join(repoRoot, '.agents', 'plugins', 'fluxroute');
copyRecursive(pluginSrcDir, wsPluginDir);

const wsSkillDir = path.join(repoRoot, '.agents', 'skills', 'fluxroute-model-router');
copyRecursive(
  path.join(pluginSrcDir, 'skills', 'fluxroute-model-router'),
  wsSkillDir
);

// 2. Sync into global Antigravity plugins directory (~/.gemini/config/plugins/fluxroute)
const globalPluginDir = path.join(os.homedir(), '.gemini', 'config', 'plugins', 'fluxroute');
try {
  copyRecursive(pluginSrcDir, globalPluginDir);
  console.log(`Synced FluxRoute plugin to global Antigravity directory: ${globalPluginDir}`);
} catch (err) {
  console.warn(`Could not sync global plugin dir: ${err.message}`);
}

console.log(`Bundled standalone CLI (${fs.statSync(bundledOut).size} bytes) -> ${bundledOut}`);
