import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const extRoot = path.resolve(__dirname, '..');
const repoRoot = path.resolve(extRoot, '..', '..');

const esbuildBin = path.join(repoRoot, 'node_modules', 'esbuild', 'bin', 'esbuild');
const distDir = path.join(extRoot, 'dist');
const binDir = path.join(extRoot, 'bin');
const assetsDir = path.join(extRoot, 'assets');

fs.mkdirSync(distDir, { recursive: true });
fs.mkdirSync(binDir, { recursive: true });
fs.mkdirSync(assetsDir, { recursive: true });

/**
 * Generates a crisp anti-aliased 256x256 PNG icon matching our handcrafted mechanical relay SVG
 * using signed-distance-field (SDF) vector geometry and native zlib (zero external deps).
 */
function generateHandcraftedRelayPng(outPath) {
  const W = 256;
  const H = 256;
  const rgba = Buffer.alloc(W * H * 4, 0);

  const sdRoundedBox = (px, py, cx, cy, bw, bh, r) => {
    const qx = Math.abs(px - cx) - bw + r;
    const qy = Math.abs(py - cy) - bh + r;
    return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
  };

  const sdSegment = (px, py, ax, ay, bx, by) => {
    const pax = px - ax;
    const pay = py - ay;
    const bax = bx - ax;
    const bay = by - ay;
    const h = Math.max(0, Math.min(1, (pax * bax + pay * bay) / (bax * bax + bay * bay)));
    return Math.hypot(pax - bax * h, pay - bay * h);
  };

  const blend = (idx, r, g, b, cov) => {
    if (cov <= 0) return;
    const a = Math.min(1, cov);
    const dstA = rgba[idx + 3] / 255;
    const outA = a + dstA * (1 - a);
    if (outA <= 0) return;
    rgba[idx] = Math.round((r * a + rgba[idx] * dstA * (1 - a)) / outA);
    rgba[idx + 1] = Math.round((g * a + rgba[idx + 1] * dstA * (1 - a)) / outA);
    rgba[idx + 2] = Math.round((b * a + rgba[idx + 2] * dstA * (1 - a)) / outA);
    rgba[idx + 3] = Math.round(outA * 255);
  };

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;

      const dBox = sdRoundedBox(x, y, 128, 128, 102, 102, 42);
      blend(i, 22, 21, 19, 1 - dBox);
      const dBorder = Math.abs(dBox + 3) - 2.5;
      blend(i, 58, 55, 49, 1 - dBorder);

      const dIn = sdSegment(x, y, 62, 128, 108, 128) - 4.5;
      blend(i, 242, 239, 233, 1 - dIn);

      const dEcon = sdSegment(x, y, 150, 166, 194, 166) - 4.5;
      blend(i, 78, 159, 118, 1 - dEcon);

      const dArm1 = sdSegment(x, y, 108, 128, 152, 88) - 5;
      const dArm2 = sdSegment(x, y, 152, 88, 194, 88) - 5;
      blend(i, 217, 119, 87, 1 - Math.min(dArm1, dArm2));

      const drawRing = (cx, cy, rad, thick, r, g, b) => {
        const dc = Math.hypot(x - cx, y - cy);
        blend(i, 22, 21, 19, 1 - (dc - rad));
        blend(i, r, g, b, 1 - (Math.abs(dc - rad) - thick));
      };
      drawRing(62, 128, 9, 2.5, 242, 239, 233);
      drawRing(194, 88, 9, 2.5, 217, 119, 87);
      drawRing(194, 166, 9, 2.5, 78, 159, 118);
      drawRing(108, 128, 13, 2.7, 217, 119, 87);
      blend(i, 242, 239, 233, 1 - (Math.hypot(x - 108, y - 128) - 4.2));
    }
  }

  const rawScanlines = Buffer.alloc(H * (1 + W * 4));
  for (let y = 0; y < H; y++) {
    rawScanlines[y * (1 + W * 4)] = 0;
    rgba.copy(rawScanlines, y * (1 + W * 4) + 1, y * W * 4, (y + 1) * W * 4);
  }

  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    crcTable[n] = c >>> 0;
  }
  const crc32 = (buf) => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
      c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    }
    return (c ^ 0xffffffff) >>> 0;
  };
  const makeChunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const typeBuf = Buffer.from(type, 'ascii');
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
    return Buffer.concat([len, typeBuf, data, crcBuf]);
  };

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0);
  ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const idat = zlib.deflateSync(rawScanlines, { level: 9 });
  const pngSig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  const png = Buffer.concat([
    pngSig,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', idat),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
  fs.writeFileSync(outPath, png);
}

generateHandcraftedRelayPng(path.join(assetsDir, 'icon.png'));

execFileSync(
  process.execPath,
  [
    esbuildBin,
    path.join(extRoot, 'src', 'extension.ts'),
    '--bundle',
    '--platform=node',
    '--format=cjs',
    '--target=node20',
    '--external:vscode',
    `--outfile=${path.join(distDir, 'extension.js')}`,
  ],
  { stdio: 'inherit' }
);

const builtCli = path.join(repoRoot, 'packages', 'antigravity-plugin', 'bin', 'fluxroute-cli.mjs');
if (fs.existsSync(builtCli)) {
  fs.copyFileSync(builtCli, path.join(binDir, 'fluxroute-cli.mjs'));
}

const rootReadme = path.join(repoRoot, 'README.md');
if (fs.existsSync(rootReadme)) {
  // VS Code Marketplace forbids .svg images inside VSIX README; convert banner/badges cleanly for VSIX
  let vsixReadme = fs.readFileSync(rootReadme, 'utf8');
  vsixReadme = vsixReadme.replace(
    /<img src="\.\/docs\/banner\.svg"[^>]*\/>/g,
    '<img src="./assets/icon.png" alt="FluxRoute" width="96" />'
  );
  vsixReadme = vsixReadme.replace(/\[!\[[^\]]*\]\([^)]*\.svg[^)]*\)\]\([^)]*\)\s*/g, '');
  fs.writeFileSync(path.join(extRoot, 'README.md'), vsixReadme, 'utf8');
}

if (process.argv.includes('--package')) {
  if (!fs.existsSync(path.join(binDir, 'fluxroute-cli.mjs'))) {
    throw new Error('Run root npm run bundle:plugin before --package');
  }
  const vsceCli = path.join(repoRoot, 'node_modules', '@vscode', 'vsce', 'vsce');
  execFileSync(
    process.execPath,
    [
      vsceCli,
      'package',
      '--no-dependencies',
      '--allow-missing-repository',
      '-o',
      path.join(extRoot, 'fluxroute-vscode-1.0.0.vsix'),
    ],
    { cwd: extRoot, stdio: 'inherit' }
  );
  console.log(`Packaged VSIX -> ${path.join(extRoot, 'fluxroute-vscode-1.0.0.vsix')}`);
}
