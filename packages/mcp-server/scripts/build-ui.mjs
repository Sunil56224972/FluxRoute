import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pkgRoot = path.resolve(__dirname, '..');
const entry = path.join(pkgRoot, 'ui-src', 'app.ts');
const outJs = path.join(pkgRoot, 'ui-src', '.bundle.tmp.js');
const genDir = path.join(pkgRoot, 'src', 'generated');
const outTs = path.join(genDir, 'dashboard-html.ts');

const esbuildBin = path.resolve(
  pkgRoot,
  '..',
  '..',
  'node_modules',
  'esbuild',
  'bin',
  'esbuild'
);

execFileSync(
  process.execPath,
  [
    esbuildBin,
    entry,
    '--bundle',
    '--format=iife',
    '--platform=browser',
    '--target=es2022',
    '--minify',
    `--outfile=${outJs}`,
  ],
  { stdio: 'inherit' }
);

const bundledJs = fs.readFileSync(outJs, 'utf8').replace(/<\/script>/gi, '<\\/script>');
fs.unlinkSync(outJs);

const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>FluxRoute Console</title>
<style>
  :root {
    --surface-0: #111110;
    --surface-1: #191816;
    --surface-2: #22211e;
    --surface-3: #2c2a26;
    --ink-1: #f2efe9;
    --ink-2: #a8a296;
    --ink-3: #736e64;
    --border-hair: rgba(242, 239, 233, 0.09);
    --border-strong: rgba(242, 239, 233, 0.17);
    --copper: #d97757;
    --copper-soft: rgba(217, 119, 87, 0.14);
    --sage: #4e9f76;
    --sage-soft: rgba(78, 159, 118, 0.15);
    --ochre: #d4943a;
    --crimson: #c9524b;
    --crimson-soft: rgba(201, 82, 75, 0.15);
    --font-ui: var(--font-sans, "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif);
    --font-mono: ui-monospace, "Cascadia Code", "SFMono-Regular", Menlo, Consolas, monospace;
  }

  html[data-theme="light"] {
    --surface-0: #f7f5ef;
    --surface-1: #ffffff;
    --surface-2: #f0ede4;
    --surface-3: #e5e1d5;
    --ink-1: #181715;
    --ink-2: #57534a;
    --ink-3: #878175;
    --border-hair: rgba(24, 23, 21, 0.1);
    --border-strong: rgba(24, 23, 21, 0.19);
    --copper: #c25d3c;
    --copper-soft: rgba(194, 93, 60, 0.11);
    --sage: #2f7d57;
    --sage-soft: rgba(47, 125, 87, 0.12);
    --ochre: #b5771e;
    --crimson: #b53c35;
    --crimson-soft: rgba(181, 60, 53, 0.11);
  }

  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 16px 18px 22px;
    background: var(--surface-0);
    color: var(--ink-1);
    font-family: var(--font-ui);
    font-size: 12.5px;
    line-height: 1.45;
    -webkit-font-smoothing: antialiased;
  }

  .mono { font-family: var(--font-mono); font-variant-numeric: tabular-nums; }
  .sage-text { color: var(--sage); }
  .muted { color: var(--ink-3); }

  /* Handcrafted Vector Micro-Animations */
  @keyframes signalTravel {
    from { stroke-dashoffset: 36; }
    to { stroke-dashoffset: 0; }
  }
  @keyframes wheelTurn {
    from { transform: rotate(0deg); }
    to { transform: rotate(360deg); }
  }
  @keyframes clapperSwing {
    0%, 100% { transform: rotate(0deg); }
    30% { transform: rotate(9deg); }
    65% { transform: rotate(-7deg); }
  }

  .signal-pulse {
    animation: signalTravel 1.35s linear infinite;
  }
  .relay-arm-group {
    transform-origin: 242px 52px;
    transition: transform 420ms cubic-bezier(0.22, 1, 0.36, 1);
  }
  .relay-arm-group.arm-down { transform: rotate(-19.5deg); }
  .relay-arm-group.arm-stay { transform: rotate(0deg); }
  .relay-arm-group.arm-up { transform: rotate(19.5deg); }

  .is-spinning .ico-sync {
    animation: wheelTurn 0.95s linear infinite;
  }
  .seg-mode:hover .ico-gate .lever-arm {
    transform-origin: 6.5px 14.5px;
    transform: rotate(-10deg);
    transition: transform 220ms cubic-bezier(0.22, 1, 0.36, 1);
  }
  .seg-mode:hover .ico-bell .bell-clapper {
    transform-origin: 10px 12px;
    animation: clapperSwing 520ms ease-in-out 1;
  }

  @media (prefers-reduced-motion: reduce) {
    .signal-pulse, .is-spinning .ico-sync, .seg-mode:hover .ico-bell .bell-clapper {
      animation: none !important;
    }
    .relay-arm-group { transition: none !important; }
  }

  /* Masthead */
  .top-mast {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 12px;
    flex-wrap: wrap;
    padding-bottom: 12px;
    border-bottom: 1px solid var(--border-hair);
    margin-bottom: 12px;
  }
  .brand-cluster { display: flex; align-items: center; gap: 10px; }
  .ico-brand { width: 26px; height: 26px; flex-shrink: 0; }
  .title-line { display: flex; align-items: center; gap: 8px; }
  h1 { margin: 0; font-size: 15px; font-weight: 700; letter-spacing: -0.015em; }
  h2 { margin: 0; font-size: 11.5px; font-weight: 600; letter-spacing: 0.04em; text-transform: uppercase; color: var(--ink-2); }
  .craft-tag {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: 10.5px;
    font-family: var(--font-mono);
    padding: 2px 7px;
    border-radius: 4px;
    background: var(--sage-soft);
    color: var(--sage);
    border: 1px solid rgba(78, 159, 118, 0.28);
  }
  .craft-tag .ico { width: 12px; height: 12px; }
  .mast-sub { margin: 2px 0 0; font-size: 11px; color: var(--ink-2); font-variant-numeric: tabular-nums; }
  .status-whisper { color: var(--copper); font-weight: 600; }

  /* Segmented Tactile Relay Mode Bar */
  .segmented-modes {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 6px;
    padding: 5px;
    border-radius: 8px;
    background: var(--surface-1);
    border: 1px solid var(--border-hair);
    margin-bottom: 12px;
  }
  @media (max-width: 560px) {
    .segmented-modes { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  }
  .seg-mode {
    text-align: left;
    padding: 8px 10px;
    border-radius: 6px;
    border: 1px solid transparent;
    background: transparent;
    color: var(--ink-2);
    cursor: pointer;
    transition: background 140ms ease, border-color 140ms ease, color 140ms ease;
  }
  .seg-mode:hover { background: var(--surface-2); color: var(--ink-1); }
  .seg-mode.active {
    background: var(--surface-2);
    color: var(--ink-1);
    border-color: var(--border-strong);
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.05), 0 1px 2px rgba(0, 0, 0, 0.18);
  }
  .seg-top { display: flex; align-items: center; gap: 6px; font-weight: 600; font-size: 12px; }
  .seg-sub { font-size: 10.5px; color: var(--ink-3); margin-top: 2px; padding-left: 22px; }

  /* Tabs */
  .tab-bar {
    display: flex;
    gap: 4px;
    border-bottom: 1px solid var(--border-hair);
    margin-bottom: 14px;
    overflow-x: auto;
  }
  .tab-btn {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 7px 12px;
    border: none;
    border-bottom: 2px solid transparent;
    background: transparent;
    color: var(--ink-2);
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
    white-space: nowrap;
  }
  .tab-btn:hover { color: var(--ink-1); }
  .tab-btn.active {
    color: var(--ink-1);
    border-bottom-color: var(--copper);
  }

  /* Schematic Box */
  .schematic-shell {
    background: var(--surface-1);
    border: 1px solid var(--border-hair);
    border-radius: 8px;
    padding: 6px 10px;
    margin-bottom: 12px;
    box-shadow: inset 0 1px 0 rgba(255,255,255,0.03);
  }
  .schematic-svg { display: block; max-width: 100%; }

  /* KPI Strip */
  .kpi-strip {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(135px, 1fr));
    gap: 8px;
    margin-bottom: 12px;
  }
  .kpi-cell {
    padding: 10px 12px;
    border-radius: 7px;
    background: var(--surface-1);
    border: 1px solid var(--border-hair);
    display: flex;
    flex-direction: column;
    gap: 3px;
  }
  .kpi-cell.accented { border-color: rgba(78, 159, 118, 0.35); }
  .kpi-k { font-size: 9.5px; font-family: var(--font-mono); letter-spacing: 0.05em; color: var(--ink-3); }
  .kpi-v { font-size: 18px; font-weight: 700; font-family: var(--font-mono); font-variant-numeric: tabular-nums; }
  .kpi-s { font-size: 10.5px; color: var(--ink-2); }

  /* Panels */
  .panel-box {
    padding: 12px 14px;
    border-radius: 8px;
    background: var(--surface-1);
    border: 1px solid var(--border-hair);
    margin-bottom: 12px;
  }
  .panel-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
    margin-bottom: 10px;
  }
  .panel-title-wrap { display: flex; align-items: center; gap: 7px; }

  /* Tactile Controls */
  .craft-btn {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 6px 12px;
    border-radius: 6px;
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
    border: 1px solid var(--border-strong);
    background: var(--surface-2);
    color: var(--ink-1);
    transition: background 120ms ease, border-color 120ms ease;
  }
  .craft-btn:hover { background: var(--surface-3); }
  .craft-btn.primary {
    background: var(--copper);
    border-color: rgba(0,0,0,0.2);
    color: #fffaf5;
    box-shadow: inset 0 1px 0 rgba(255,255,255,0.18);
  }
  .craft-btn.primary:hover { filter: brightness(1.06); }
  .craft-btn.small { padding: 4px 9px; font-size: 11px; }

  .workbench-row { display: flex; gap: 8px; flex-wrap: wrap; }
  .craft-select, .craft-input {
    background: var(--surface-0);
    color: var(--ink-1);
    border: 1px solid var(--border-strong);
    border-radius: 6px;
    padding: 6px 10px;
    font-size: 12px;
    font-family: var(--font-ui);
  }
  .craft-select:focus, .craft-input:focus {
    outline: none;
    border-color: var(--copper);
  }
  .craft-input { flex: 1; min-width: 200px; }

  /* Custom Hardware Toggle Switch */
  .craft-switch { display: inline-flex; align-items: center; gap: 7px; cursor: pointer; user-select: none; }
  .craft-switch input { display: none; }
  .switch-track {
    width: 30px;
    height: 16px;
    border-radius: 99px;
    background: var(--surface-3);
    border: 1px solid var(--border-strong);
    position: relative;
    transition: background 160ms ease;
  }
  .switch-thumb {
    width: 12px;
    height: 12px;
    border-radius: 50%;
    background: var(--ink-2);
    position: absolute;
    top: 1px;
    left: 1px;
    transition: transform 160ms cubic-bezier(0.22, 1, 0.36, 1), background 160ms ease;
  }
  .craft-switch input:checked + .switch-track { background: var(--sage-soft); border-color: var(--sage); }
  .craft-switch input:checked + .switch-track .switch-thumb { transform: translateX(14px); background: var(--sage); }
  .switch-caption { font-size: 11.5px; color: var(--ink-2); }

  /* Analysis Result Card */
  .result-card {
    margin-top: 12px;
    padding: 11px 12px;
    border-radius: 7px;
    background: var(--surface-0);
    border: 1px solid var(--border-hair);
    border-left: 3px solid var(--copper);
  }
  .result-card.dir-downgrade_save { border-left-color: var(--sage); }
  .result-card.dir-upgrade_rescue { border-left-color: var(--crimson); }
  .result-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap; }
  .result-title { display: flex; align-items: center; gap: 6px; font-size: 12.5px; }
  .result-reason { margin: 6px 0 10px; font-size: 12px; color: var(--ink-2); }
  .dlp-banner {
    display: flex;
    align-items: center;
    gap: 7px;
    padding: 7px 10px;
    border-radius: 5px;
    background: var(--crimson-soft);
    border: 1px solid rgba(201, 82, 75, 0.35);
    font-size: 11.5px;
    margin-bottom: 10px;
  }

  .meters-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
    gap: 6px 14px;
    margin-bottom: 10px;
  }
  .meter-row { display: flex; align-items: center; gap: 7px; font-size: 11px; }
  .meter-label { width: 68px; color: var(--ink-2); flex-shrink: 0; }
  .meter-track { flex: 1; height: 5px; border-radius: 3px; background: var(--surface-2); overflow: hidden; }
  .meter-fill { height: 100%; background: var(--copper); border-radius: 3px; transition: width 260ms ease; }
  .meter-fill.sage { background: var(--sage); }
  .meter-fill.crimson { background: var(--crimson); }
  .meter-num { width: 22px; text-align: right; font-family: var(--font-mono); color: var(--ink-3); font-size: 10.5px; }

  .result-footer { display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap; }
  .alt-models { display: flex; gap: 6px; flex-wrap: wrap; }
  .prov-pill, .mono-chip {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-size: 10.5px;
    padding: 2px 7px;
    border-radius: 4px;
    background: var(--surface-2);
    border: 1px solid var(--border-hair);
    color: var(--ink-2);
  }
  .mono-chip { font-family: var(--font-mono); }

  /* Provider Grid */
  .provider-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(185px, 1fr));
    gap: 8px;
  }
  .prov-card {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 8px 10px;
    border-radius: 6px;
    background: var(--surface-0);
    border: 1px solid var(--border-hair);
  }
  .prov-left { display: flex; align-items: center; gap: 8px; }
  .prov-name { font-size: 11.5px; font-weight: 700; letter-spacing: 0.03em; }
  .prov-sub { font-size: 10.5px; color: var(--ink-3); }
  .state-tag { font-size: 10px; font-family: var(--font-mono); padding: 2px 6px; border-radius: 4px; }
  .state-tag.on { background: var(--sage-soft); color: var(--sage); }
  .state-tag.idle { background: var(--surface-2); color: var(--ink-3); }

  /* Security & Vault */
  .sec-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(230px, 1fr));
    gap: 8px;
  }
  .sec-card {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    padding: 9px 10px;
    border-radius: 6px;
    background: var(--surface-0);
    border: 1px solid var(--border-hair);
  }
  .sec-check { margin-top: 1px; flex-shrink: 0; }
  .sec-title { font-size: 12px; font-weight: 600; }
  .sec-desc { font-size: 11px; color: var(--ink-2); margin-top: 2px; }
  .vault-note { margin: 0 0 10px; font-size: 11.5px; color: var(--ink-2); }
  .fingerprint-list { display: flex; flex-direction: column; gap: 6px; margin-top: 10px; }
  .fp-item {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 7px 10px;
    border-radius: 6px;
    background: var(--surface-0);
    border: 1px solid var(--border-hair);
  }

  /* Tables & Feeds */
  .feed-stack { display: flex; flex-direction: column; gap: 7px; }
  .feed-item { padding: 9px 11px; border-radius: 6px; background: var(--surface-0); border: 1px solid var(--border-hair); }
  .feed-top { display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap; }
  .feed-route { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; }
  .feed-desc { font-size: 11.5px; color: var(--ink-2); margin: 4px 0; }
  .feed-meta { display: flex; justify-content: space-between; font-size: 10.5px; font-family: var(--font-mono); color: var(--ink-3); }

  .search-box {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 4px 9px;
    border-radius: 6px;
    background: var(--surface-0);
    border: 1px solid var(--border-strong);
  }
  .search-box input {
    background: transparent;
    border: none;
    color: var(--ink-1);
    font-size: 12px;
    width: 210px;
    outline: none;
  }

  .table-scroll { overflow-x: auto; max-height: 360px; overflow-y: auto; }
  .craft-table { width: 100%; border-collapse: collapse; font-size: 11.5px; }
  .craft-table th, .craft-table td {
    text-align: left;
    padding: 7px 8px;
    border-bottom: 1px solid var(--border-hair);
  }
  .craft-table th {
    font-size: 10px;
    font-family: var(--font-mono);
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: var(--ink-3);
    position: sticky;
    top: 0;
    background: var(--surface-1);
  }
  .model-cell { display: flex; align-items: center; gap: 8px; }
  .m-name { font-weight: 600; }
  .m-id { font-size: 10px; color: var(--ink-3); }

  .empty-well, .boot-screen {
    padding: 16px;
    border-radius: 6px;
    background: var(--surface-0);
    border: 1px dashed var(--border-strong);
    color: var(--ink-2);
    text-align: center;
    font-size: 12px;
  }
  .boot-screen { display: flex; align-items: center; justify-content: center; gap: 10px; margin-top: 20px; }
</style>
</head>
<body>
  <div id="app-root"></div>
  <script>${bundledJs}</script>
</body>
</html>`;

fs.mkdirSync(genDir, { recursive: true });
fs.writeFileSync(
  outTs,
  `// Auto-generated handcrafted single-file MCP App HTML bundle\nexport const DASHBOARD_HTML = ${JSON.stringify(html)};\n`,
  'utf8'
);
console.log(`Built handcrafted MCP App HTML (${Buffer.byteLength(html, 'utf8')} bytes) -> ${outTs}`);
