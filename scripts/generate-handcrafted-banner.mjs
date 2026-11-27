import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

function createRng(seed = 20261128) {
  let s = seed >>> 0;
  return () => {
    s += 0x6d2b79f5;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const rng = createRng(20261128);
const jit = (amp = 1.2) => (rng() - 0.5) * 2 * amp;
const f = (n) => Number(n.toFixed(1));

function sketchLine(x1, y1, x2, y2, opts = {}) {
  const {
    color = '#1E1B18',
    width = 1.85,
    roughness = 1.35,
    passes = 2,
    dash = '',
    opacity = 1,
  } = opts;
  const out = [];
  for (let p = 0; p < passes; p++) {
    const r = roughness * (p === 0 ? 1 : 0.75);
    const sx = x1 + jit(r * 0.6);
    const sy = y1 + jit(r * 0.6);
    const ex = x2 + jit(r * 0.6);
    const ey = y2 + jit(r * 0.6);
    const mx1 = x1 + (x2 - x1) * 0.33 + jit(r * 1.4);
    const my1 = y1 + (y2 - y1) * 0.33 + jit(r * 1.4);
    const mx2 = x1 + (x2 - x1) * 0.68 + jit(r * 1.4);
    const my2 = y1 + (y2 - y1) * 0.68 + jit(r * 1.4);
    const w = p === 0 ? width : width * 0.72;
    const op = p === 0 ? opacity : opacity * 0.68;
    out.push(
      `<path d="M${f(sx)} ${f(sy)} C${f(mx1)} ${f(my1)}, ${f(mx2)} ${f(my2)}, ${f(ex)} ${f(ey)}" stroke="${color}" stroke-width="${f(w)}" stroke-linecap="round"${dash ? ` stroke-dasharray="${dash}"` : ''}${op < 1 ? ` stroke-opacity="${f(op)}"` : ''} fill="none"/>`
    );
  }
  return out.join('\n  ');
}

function hachureRect(x, y, w, h, opts = {}) {
  const {
    fillWash = '',
    hatchColor = '#1E1B18',
    hatchOpacity = 0.16,
    gap = 7.5,
    strokeColor = '#1E1B18',
    strokeWidth = 1.9,
    roughness = 1.3,
  } = opts;
  const parts = [];

  if (fillWash) {
    const ox = 2.8;
    const oy = 2.8;
    parts.push(
      `<path d="M${f(x + ox + jit(1.6))} ${f(y + oy + jit(1.6))} L${f(x + w + ox + jit(1.6))} ${f(y + oy + jit(1.6))} L${f(x + w + ox + jit(1.6))} ${f(y + h + oy + jit(1.6))} L${f(x + ox + jit(1.6))} ${f(y + h + oy + jit(1.6))} Z" fill="${fillWash}"/>`
    );
  }

  for (let d = -h; d < w; d += gap) {
    const sx = Math.max(x + 3, x + d);
    const sy = d < 0 ? y - d : y + 3;
    const dist = Math.min(x + w - 3 - sx, y + h - 3 - sy);
    if (dist > 5) {
      parts.push(
        sketchLine(sx, sy, sx + dist, sy + dist, {
          color: hatchColor,
          width: 1.05,
          roughness: 0.7,
          passes: 1,
          opacity: hatchOpacity,
        })
      );
    }
  }

  const ov = 2.2;
  parts.push(sketchLine(x - ov, y, x + w + ov, y, { color: strokeColor, width: strokeWidth, roughness }));
  parts.push(sketchLine(x + w, y - ov, x + w, y + h + ov, { color: strokeColor, width: strokeWidth, roughness }));
  parts.push(sketchLine(x + w + ov, y + h, x - ov, y + h, { color: strokeColor, width: strokeWidth, roughness }));
  parts.push(sketchLine(x, y + h + ov, x, y - ov, { color: strokeColor, width: strokeWidth, roughness }));

  return parts.join('\n  ');
}

function sketchCircle(cx, cy, r, opts = {}) {
  const { color = '#1E1B18', width = 1.8, fill = 'none', roughness = 1.1, passes = 2 } = opts;
  const parts = [];
  if (fill !== 'none') {
    parts.push(`<circle cx="${f(cx + 1)}" cy="${f(cy + 1)}" r="${f(r)}" fill="${fill}"/>`);
  }
  for (let p = 0; p < passes; p++) {
    const pts = [];
    const steps = 12;
    for (let i = 0; i <= steps; i++) {
      const a = (i / steps) * Math.PI * 2;
      const rr = r + jit(roughness);
      pts.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr]);
    }
    let d = `M${f(pts[0][0])} ${f(pts[0][1])}`;
    for (let i = 1; i < pts.length; i++) {
      const prev = pts[i - 1];
      const curr = pts[i];
      const cpx = (prev[0] + curr[0]) / 2 + jit(roughness * 0.5);
      const cpy = (prev[1] + curr[1]) / 2 + jit(roughness * 0.5);
      d += ` Q${f(cpx)} ${f(cpy)} ${f(curr[0])} ${f(curr[1])}`;
    }
    parts.push(
      `<path d="${d}" stroke="${color}" stroke-width="${f(p === 0 ? width : width * 0.7)}" fill="none" stroke-linecap="round"/>`
    );
  }
  return parts.join('\n  ');
}

function sketchCurvedArrow(x1, y1, cx, cy, x2, y2, opts = {}) {
  const { color = '#1E1B18', width = 1.75, headSize = 9 } = opts;
  const d1 = `M${f(x1 + jit(0.8))} ${f(y1 + jit(0.8))} Q${f(cx + jit(1.4))} ${f(cy + jit(1.4))} ${f(x2)} ${f(y2)}`;
  const d2 = `M${f(x1 + jit(0.8))} ${f(y1 + jit(0.8))} Q${f(cx + jit(1.4))} ${f(cy + jit(1.4))} ${f(x2 + jit(0.6))} ${f(y2 + jit(0.6))}`;

  const angle = Math.atan2(y2 - cy, x2 - cx);
  const a1 = angle + Math.PI * 0.82;
  const a2 = angle - Math.PI * 0.82;

  return [
    `<path d="${d1}" stroke="${color}" stroke-width="${f(width)}" fill="none" stroke-linecap="round"/>`,
    `<path d="${d2}" stroke="${color}" stroke-width="${f(width * 0.65)}" stroke-opacity="0.65" fill="none" stroke-linecap="round"/>`,
    sketchLine(x2, y2, x2 + Math.cos(a1) * headSize, y2 + Math.sin(a1) * headSize, { color, width, roughness: 0.7 }),
    sketchLine(x2, y2, x2 + Math.cos(a2) * headSize, y2 + Math.sin(a2) * headSize, { color, width, roughness: 0.7 }),
  ].join('\n  ');
}

function markerSwipe(x, y, w, h, color = '#F4D37E') {
  return `<path d="M${f(x)} ${f(y + h * 0.65)} Q${f(x + w * 0.45)} ${f(y + h * 0.42)} ${f(x + w)} ${f(y + h * 0.58)}" stroke="${color}" stroke-width="${f(h)}" stroke-linecap="round" stroke-opacity="0.55" fill="none"/>`;
}

function sketchRailwayTrack(x1, y1, cx, cy, x2, y2, railColor = '#1E1B18', steps = 11) {
  const parts = [];
  const ptAt = (t) => {
    const mt = 1 - t;
    const x = mt * mt * x1 + 2 * mt * t * cx + t * t * x2;
    const y = mt * mt * y1 + 2 * mt * t * cy + t * t * y2;
    const dx = 2 * mt * (cx - x1) + 2 * t * (x2 - cx);
    const dy = 2 * mt * (cy - y1) + 2 * t * (y2 - cy);
    const len = Math.hypot(dx, dy) || 1;
    return { x, y, nx: -dy / len, ny: dx / len };
  };

  for (let i = 1; i < steps; i++) {
    const p = ptAt(i / steps);
    parts.push(
      sketchLine(
        p.x + p.nx * 7.8,
        p.y + p.ny * 7.8,
        p.x - p.nx * 7.8,
        p.y - p.ny * 7.8,
        { color: '#6E5D4F', width: 2.2, roughness: 0.65, passes: 1, opacity: 0.7 }
      )
    );
  }

  for (const offset of [-4.2, 4.2]) {
    const s = ptAt(0);
    const m = ptAt(0.5);
    const e = ptAt(1);
    const cpx = 2 * (m.x + m.nx * offset) - 0.5 * (s.x + s.nx * offset) - 0.5 * (e.x + e.nx * offset);
    const cpy = 2 * (m.y + m.ny * offset) - 0.5 * (s.y + s.ny * offset) - 0.5 * (e.y + e.ny * offset);
    parts.push(
      `<path d="M${f(s.x + s.nx * offset)} ${f(s.y + s.ny * offset)} Q${f(cpx)} ${f(cpy)} ${f(e.x + e.nx * offset)} ${f(e.y + e.ny * offset)}" stroke="${railColor}" stroke-width="1.95" fill="none" stroke-linecap="round"/>`
    );
  }

  return parts.join('\n  ');
}

const dots = [];
for (let gx = 30; gx < 1096; gx += 26) {
  for (let gy = 26; gy < 306; gy += 26) {
    dots.push(`<circle cx="${gx}" cy="${gy}" r="0.95" fill="#C6BBA3" fill-opacity="0.58"/>`);
  }
}

function maskingTape(cx, cy, angleDeg) {
  return `<g transform="translate(${cx},${cy}) rotate(${angleDeg})">
    <path d="M-36 -10 L34 -11 L37 -2 L32 10 L-34 11 L-38 1 Z" fill="#EAE0C6" fill-opacity="0.88" stroke="#B7AA8E" stroke-width="1.1"/>
    <path d="M-26 -4 L24 -5 M-22 4 L20 3" stroke="#D3C7AC" stroke-width="0.9"/>
  </g>`;
}

const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1120 330" width="1120" height="330" fill="none">
  <style>
    .hand-pen {
      font-family: "Segoe Print", "Bradley Hand", "Chalkboard SE", "Marker Felt", Georgia, cursive;
      fill: #241F1B;
    }
    .ink-serif {
      font-family: Georgia, "Palatino Linotype", "Book Antiqua", Cambria, serif;
      font-weight: 700;
      fill: #1C1916;
    }
    .draft-mono {
      font-family: ui-monospace, "Cascadia Mono", "SFMono-Regular", Consolas, monospace;
      font-weight: 700;
      fill: #3A322B;
    }
  </style>

  <!-- Torn/Taped Engineer's Cream Dot-Grid Sketchbook Page -->
  <path d="M16 18 Q280 13 560 16 Q840 19 1104 15 Q1108 165 1103 313 Q820 317 560 314 Q290 311 15 314 Q11 165 16 18 Z" fill="#FAF4E6"/>
  <!-- Offset paper drop shadow in ink hatching -->
  <path d="M22 315 L1108 316 L1109 22" stroke="#1E1B18" stroke-opacity="0.14" stroke-width="4" stroke-linecap="round" fill="none"/>
  ${dots.join('\n  ')}

  <!-- Faint Pencil Construction Compass Arcs -->
  <path d="M614 134 A56 56 0 0 1 696 206" stroke="#C4B89E" stroke-width="1.1" stroke-dasharray="4 4" fill="none"/>
  <line x1="48" y1="36" x2="48" y2="296" stroke="#E5B9B2" stroke-width="1.1" stroke-opacity="0.65"/>

  <!-- Double-Pass Hand-Inked Sketchbook Frame -->
  ${sketchLine(16, 17, 1104, 16, { color: '#1E1B18', width: 2.2, roughness: 1.7 })}
  ${sketchLine(1104, 16, 1103, 313, { color: '#1E1B18', width: 2.2, roughness: 1.7 })}
  ${sketchLine(1103, 313, 15, 313, { color: '#1E1B18', width: 2.2, roughness: 1.7 })}
  ${sketchLine(15, 313, 16, 17, { color: '#1E1B18', width: 2.2, roughness: 1.7 })}

  <!-- Masking Tape Holding Sketch Sheet -->
  ${maskingTape(46, 20, -26)}
  ${maskingTape(1074, 20, 25)}

  <!-- ================= LEFT HALF: HAND-DRAWN INK TITLE & MARGIN SKETCH NOTES ================= -->
  <g transform="translate(64, 48)">
    <!-- Highlighter Wash + Offset Ink Shadow Title -->
    ${markerSwipe(-4, 20, 236, 24, '#F5CE70')}
    <text x="2" y="38" class="ink-serif" font-size="45" fill="#D1603D" fill-opacity="0.28" letter-spacing="-0.8">FluxRoute</text>
    <text x="0" y="36" class="ink-serif" font-size="45" letter-spacing="-0.8">FluxRoute</text>

    <!-- Hand-inked fountain-pen swoosh + little star doodle -->
    <path d="M0 48 Q116 40 238 49" stroke="#D1603D" stroke-width="3.2" stroke-linecap="round" fill="none"/>
    <path d="M8 54 Q104 49 198 55" stroke="#1E1B18" stroke-width="1.5" stroke-linecap="round" fill="none"/>
    <path d="M252 24 L255 32 L263 34 L255 37 L252 45 L249 37 L241 34 L249 32 Z" fill="#D1603D" stroke="#1E1B18" stroke-width="1.1" stroke-linejoin="round"/>

    <text x="2" y="80" class="hand-pen" font-size="16" font-weight="600">Mid-workflow LLM track switcher &amp; credit-saver</text>

    <!-- Hand-sketched Checklist Notes -->
    <g transform="translate(2, 102)">
      ${hachureRect(0, 0, 17, 17, { fillWash: '#CFE8D7', gap: 6, strokeWidth: 1.5, roughness: 0.7 })}
      <path d="M3 9 L7 13 L15 2" stroke="#1D6B43" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>
      <text x="27" y="14" class="hand-pen" font-size="14">Spots easy workflow steps in real-time (-90% cost)</text>

      ${hachureRect(0, 31, 17, 17, { fillWash: '#F9DCCE', gap: 6, strokeWidth: 1.5, roughness: 0.7 })}
      <path d="M3 40 L7 44 L15 33" stroke="#B84A2B" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>
      <text x="27" y="45" class="hand-pen" font-size="14">Live Notify + Manual Allow gate, or Auto-Relay</text>

      ${hachureRect(0, 62, 17, 17, { fillWash: '#F7E6B5', gap: 6, strokeWidth: 1.5, roughness: 0.7 })}
      <path d="M3 71 L7 75 L15 64" stroke="#9B6A17" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>
      <text x="27" y="76" class="hand-pen" font-size="14">Gemini · Claude · ChatGPT · OpenRouter · Ollama</text>
    </g>

    <!-- Tilted Hand-Inked Rubber Stamps -->
    <g transform="translate(0, 202) rotate(-1.6)">
      ${hachureRect(0, 0, 118, 32, { fillWash: '#EFE5CE', gap: 7, strokeWidth: 1.7 })}
      <text x="59" y="21" text-anchor="middle" class="draft-mono" font-size="11.5">MCP + UI App</text>
    </g>
    <g transform="translate(130, 204) rotate(1.1)">
      ${hachureRect(0, 0, 152, 32, { fillWash: '#D5EBDC', hatchColor: '#1D6B43', gap: 7, strokeWidth: 1.7 })}
      <!-- Tiny hand-drawn padlock icon inside stamp -->
      <rect x="11" y="14" width="10" height="8" rx="1.5" stroke="#1D6B43" stroke-width="1.5" fill="#FAF4E6"/>
      <path d="M13.5 14 V11 A2.5 2.5 0 0 1 18.5 11 V14" stroke="#1D6B43" stroke-width="1.5"/>
      <text x="86" y="21" text-anchor="middle" class="draft-mono" font-size="11.5">AES-256 Vault</text>
    </g>
    <g transform="translate(294, 201) rotate(-0.9)">
      ${hachureRect(0, 0, 134, 32, { fillWash: '#F8DFD1', hatchColor: '#B84A2B', gap: 7, strokeWidth: 1.7 })}
      <text x="67" y="21" text-anchor="middle" class="draft-mono" font-size="11.5">AGY + VS Code</text>
    </g>
  </g>

  <!-- Sketchy Notebook Fold Line -->
  ${sketchLine(508, 34, 504, 296, { color: '#B7AB93', width: 1.3, dash: '5 6', passes: 1 })}

  <!-- ================= RIGHT HALF: ANIMATED HAND-DRAWN RAILWAY TRACK SWITCHYARD ================= -->

  <!-- Track 1: Incoming Mainline (526,190 -> 646,190) -->
  ${sketchRailwayTrack(526, 190, 586, 190, 646, 190, '#1E1B18', 7)}

  <!-- Incoming Frontier Note Card -->
  <g transform="translate(522, 120) rotate(-1.4)">
    ${hachureRect(0, 0, 106, 50, { fillWash: '#F7DDD0', hatchColor: '#B84A2B', hatchOpacity: 0.2, gap: 6.5 })}
    <text x="53" y="20" text-anchor="middle" class="draft-mono" font-size="10">STEP 1-3: HARD</text>
    <text x="53" y="39" text-anchor="middle" class="ink-serif" font-size="14">Claude Opus</text>
  </g>

  <!-- Track 2: Switched Upper Economy Rail (646,190 -> 844,94) -->
  ${sketchRailwayTrack(646, 190, 740, 184, 844, 94, '#1F6B45', 10)}

  <!-- Track 3: Lower Escalation Spur Rail (646,190 -> 844,252) -->
  ${sketchRailwayTrack(646, 190, 742, 198, 844, 252, '#786D61', 9)}

  <!-- SMIL-Animated Hand-Sketched Task Cart Gliding Along Mainline -> Switched Up to Economy Rail! -->
  <g>
    <g transform="translate(-14, -18)">
      <path d="M2 4 L26 4 L24 17 L4 17 Z" fill="#F4CF72" stroke="#1E1B18" stroke-width="1.8" stroke-linejoin="round"/>
      <circle cx="8" cy="19" r="3.2" fill="#FAF4E6" stroke="#1E1B18" stroke-width="1.7"/>
      <circle cx="20" cy="19" r="3.2" fill="#FAF4E6" stroke="#1E1B18" stroke-width="1.7"/>
      <path d="M7 10 H21" stroke="#1E1B18" stroke-width="1.4" stroke-linecap="round"/>
    </g>
    <animateMotion
      dur="4.8s"
      repeatCount="indefinite"
      keyPoints="0;0.34;1"
      keyTimes="0;0.35;1"
      calcMode="spline"
      keySplines="0.4 0 0.6 1; 0.25 0.1 0.25 1"
      path="M532 190 L646 190 Q740 184 840 96"
    />
  </g>

  <!-- SMIL-Animated Hand-Drawn Brass Warning Bell -->
  <g>
    <path d="M634 106 Q634 88 646 88 Q658 88 658 106 L663 112 L629 112 Z" fill="#F4CF72" stroke="#1E1B18" stroke-width="1.85" stroke-linejoin="round"/>
    <circle cx="646" cy="115" r="3.1" fill="#1E1B18"/>
    <path d="M646 82 V88" stroke="#1E1B18" stroke-width="1.85" stroke-linecap="round"/>
    <animateTransform
      attributeName="transform"
      type="rotate"
      values="0 646 88; 0 646 88; -12 646 88; 12 646 88; -9 646 88; 7 646 88; 0 646 88; 0 646 88"
      keyTimes="0; 0.24; 0.29; 0.34; 0.39; 0.44; 0.50; 1"
      dur="4.8s"
      repeatCount="indefinite"
    />
  </g>

  <!-- Ringing Sound Ticks Around Bell -->
  <g stroke="#D1603D" stroke-width="1.8" stroke-linecap="round">
    <path d="M622 94 Q616 101 622 108"/>
    <path d="M615 90 Q608 101 615 112"/>
    <path d="M670 94 Q676 101 670 108"/>
    <path d="M677 90 Q684 101 677 112"/>
    <animate
      attributeName="opacity"
      values="0; 0; 1; 1; 0; 0"
      keyTimes="0; 0.24; 0.29; 0.45; 0.52; 1"
      dur="4.8s"
      repeatCount="indefinite"
    />
  </g>

  <!-- Handwritten Switchman Speech Note + Curved Ink Arrow -->
  <g transform="translate(674, 36) rotate(-2.2)">
    ${markerSwipe(0, 4, 158, 17, '#F5CE70')}
    <text x="2" y="17" class="hand-pen" font-size="13.5" font-weight="700">"Easy step! Switch?"</text>
    <text x="4" y="34" class="draft-mono" font-size="10.5">[Allow] [Auto] [Stay]</text>
  </g>
  ${sketchCurvedArrow(684, 72, 666, 126, 654, 166, { color: '#B84A2B', width: 1.6, headSize: 7.5 })}

  <!-- SMIL-Animated Mechanical Switchman Throw-Lever at Junction (646, 190) -->
  <g>
    <line x1="646" y1="190" x2="646" y2="144" stroke="#1E1B18" stroke-width="3.4" stroke-linecap="round"/>
    ${sketchCircle(646, 140, 6.8, { fill: '#D1603D', color: '#1E1B18', width: 1.85, passes: 2 })}
    <animateTransform
      attributeName="transform"
      type="rotate"
      values="16 646 190; 16 646 190; -22 646 190; -22 646 190; 16 646 190"
      keyTimes="0; 0.22; 0.34; 0.86; 1"
      dur="4.8s"
      repeatCount="indefinite"
    />
  </g>
  <!-- Iron Lever Housing -->
  <path d="M631 196 A15 15 0 0 1 661 196 Z" fill="#4E453C" stroke="#1E1B18" stroke-width="2"/>
  ${sketchCircle(646, 190, 4.5, { fill: '#FAF4E6', color: '#1E1B18', width: 1.6, passes: 1 })}

  <!-- Upper Switched Destination Sketch Card: Economy Step-Down -->
  <g transform="translate(850, 46) rotate(0.9)">
    ${hachureRect(0, 0, 232, 86, { fillWash: '#D4ECDC', hatchColor: '#1D6B43', hatchOpacity: 0.19, gap: 7 })}
    ${markerSwipe(12, 10, 164, 15, '#A5DFBE')}
    <text x="14" y="23" class="draft-mono" font-size="10.5" fill="#175836">STEP 4+: DOCS &amp; TESTS</text>
    <text x="14" y="48" class="ink-serif" font-size="18.5">Gemini Flash / Mini</text>
    <text x="14" y="70" class="hand-pen" font-size="13.5">+ Context Capsule (-90% cost!)</text>
  </g>

  <!-- Lower Destination Sketch Card: Error Escalation Rescue -->
  <g transform="translate(850, 206) rotate(-0.8)">
    ${hachureRect(0, 0, 232, 82, { fillWash: '#F7DED2', hatchColor: '#B84A2B', hatchOpacity: 0.17, gap: 7.5 })}
    <text x="14" y="23" class="draft-mono" font-size="10.5">2x ERRORS / HARD BUG?</text>
    <text x="14" y="47" class="ink-serif" font-size="17.5">Frontier Escalation</text>
    <text x="14" y="68" class="hand-pen" font-size="13.5">Opus · OpenAI o3 · Gemini Pro</text>
  </g>
</svg>
`;

const outPath = path.join(repoRoot, 'docs', 'banner.svg');
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, svg, 'utf8');
console.log(`Generated SMIL-animated hand-inked sketchbook banner (${Buffer.byteLength(svg, 'utf8')} bytes) -> ${outPath}`);
