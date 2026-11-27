/**
 * Hand-plotted precision vector icon set & mechanical relay schematic for FluxRoute.
 * Drawn on crisp 20x20 pixel-aligned coordinate grids with 1.5px strokes.
 * Zero generic emojis or AI-generated decorative blobs.
 */

export const ICONS = {
  brandMark: `<svg class="ico ico-brand" viewBox="0 0 24 24" width="20" height="20" fill="none" aria-hidden="true">
    <rect x="2.25" y="2.25" width="19.5" height="19.5" rx="4.5" stroke="currentColor" stroke-width="1.5"/>
    <path d="M5.5 12H9.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>
    <path class="brand-arm" d="M9.5 12L14.5 7.5H18.5" stroke="var(--copper)" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M14.5 16.5H18.5" stroke="var(--sage)" stroke-width="1.6" stroke-linecap="round"/>
    <circle cx="9.5" cy="12" r="1.75" fill="currentColor"/>
    <circle cx="18.5" cy="7.5" r="1.5" fill="var(--copper)"/>
    <circle cx="18.5" cy="16.5" r="1.5" fill="var(--sage)"/>
  </svg>`,

  gateManual: `<svg class="ico ico-gate" viewBox="0 0 20 20" width="16" height="16" fill="none" aria-hidden="true">
    <path d="M2.5 14.5H6.5M13.5 14.5H17.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
    <path class="lever-arm" d="M6.5 14.5L13 8.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>
    <circle cx="6.5" cy="14.5" r="1.6" fill="currentColor"/>
    <circle cx="13.5" cy="14.5" r="1.4" stroke="currentColor" stroke-width="1.3"/>
    <path d="M10 3.5V6" stroke="var(--ochre)" stroke-width="1.4" stroke-linecap="round"/>
  </svg>`,

  relayAuto: `<svg class="ico ico-auto" viewBox="0 0 20 20" width="16" height="16" fill="none" aria-hidden="true">
    <path d="M2.5 10H6.5M13.5 6.5H17.5M13.5 13.5H17.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
    <path class="commutator-bridge" d="M6.5 10L13.5 6.5" stroke="var(--sage)" stroke-width="1.6" stroke-linecap="round"/>
    <path d="M6.5 10L13.5 13.5" stroke="currentColor" stroke-opacity="0.35" stroke-width="1.3" stroke-dasharray="1.5 2" stroke-linecap="round"/>
    <circle cx="6.5" cy="10" r="1.6" fill="currentColor"/>
    <circle cx="13.5" cy="6.5" r="1.5" fill="var(--sage)"/>
    <circle cx="13.5" cy="13.5" r="1.3" stroke="currentColor" stroke-width="1.2"/>
  </svg>`,

  bellChime: `<svg class="ico ico-bell" viewBox="0 0 20 20" width="16" height="16" fill="none" aria-hidden="true">
    <path d="M10 3V4.2M6.2 8.5C6.2 6.4 7.9 4.7 10 4.7C12.1 4.7 13.8 6.4 13.8 8.5V12.2L15.2 13.8H4.8L6.2 12.2V8.5Z" stroke="currentColor" stroke-width="1.45" stroke-linejoin="round"/>
    <path class="bell-clapper" d="M8.6 14.2C8.8 15.1 9.3 15.6 10 15.6C10.7 15.6 11.2 15.1 11.4 14.2" stroke="var(--copper)" stroke-width="1.5" stroke-linecap="round"/>
  </svg>`,

  bypassOff: `<svg class="ico ico-off" viewBox="0 0 20 20" width="16" height="16" fill="none" aria-hidden="true">
    <path d="M3 10H7M13 10H17" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
    <path d="M7.5 7.5L12.5 12.5M12.5 7.5L7.5 12.5" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>
  </svg>`,

  shieldVault: `<svg class="ico ico-shield" viewBox="0 0 20 20" width="16" height="16" fill="none" aria-hidden="true">
    <path d="M10 2.4L16 4.8V9.6C16 13.5 13.4 16.5 10 17.7C6.6 16.5 4 13.5 4 9.6V4.8L10 2.4Z" stroke="currentColor" stroke-width="1.45" stroke-linejoin="round"/>
    <path class="vault-tick" d="M7.6 10.1L9.3 11.8L12.7 8.3" stroke="var(--sage)" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>
  </svg>`,

  keyEngraved: `<svg class="ico ico-key" viewBox="0 0 20 20" width="15" height="15" fill="none" aria-hidden="true">
    <circle cx="6.8" cy="10" r="3.3" stroke="currentColor" stroke-width="1.45"/>
    <circle cx="6.3" cy="10" r="0.9" fill="currentColor"/>
    <path d="M10.1 10H17.2M14.6 10V12.6M16.8 10V11.8" stroke="currentColor" stroke-width="1.45" stroke-linecap="round"/>
  </svg>`,

  stepDown: `<svg class="ico ico-down" viewBox="0 0 20 20" width="15" height="15" fill="none" aria-hidden="true">
    <path d="M3.5 5.5H8.5L12.5 13.5H16.5" stroke="var(--sage)" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M14.2 11.2L16.7 13.5L14.2 15.8" stroke="var(--sage)" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
  </svg>`,

  stepUp: `<svg class="ico ico-up" viewBox="0 0 20 20" width="15" height="15" fill="none" aria-hidden="true">
    <path d="M3.5 14.5H8.5L12.5 6.5H16.5" stroke="var(--crimson)" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M14.2 4.2L16.7 6.5L14.2 8.8" stroke="var(--crimson)" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
  </svg>`,

  stayHold: `<svg class="ico ico-stay" viewBox="0 0 20 20" width="15" height="15" fill="none" aria-hidden="true">
    <path d="M3.5 10H16.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
    <circle cx="10" cy="10" r="2.2" fill="var(--surface-1)" stroke="currentColor" stroke-width="1.4"/>
  </svg>`,

  syncWheel: `<svg class="ico ico-sync" viewBox="0 0 20 20" width="15" height="15" fill="none" aria-hidden="true">
    <path d="M15.8 8.2A6.2 6.2 0 0 0 5.1 6.4M4.2 11.8A6.2 6.2 0 0 0 14.9 13.6" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
    <path d="M4.6 3.8V6.7H7.5M15.4 16.2V13.3H12.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
  </svg>`,

  ledgerBook: `<svg class="ico" viewBox="0 0 20 20" width="15" height="15" fill="none" aria-hidden="true">
    <rect x="3.5" y="2.8" width="13" height="14.4" rx="2" stroke="currentColor" stroke-width="1.45"/>
    <path d="M6.8 2.8V17.2M9.5 7H13.8M9.5 10H13.8M9.5 13H12.2" stroke="currentColor" stroke-width="1.35" stroke-linecap="round"/>
  </svg>`,

  catalogDrawer: `<svg class="ico" viewBox="0 0 20 20" width="15" height="15" fill="none" aria-hidden="true">
    <rect x="3" y="3.5" width="14" height="5.5" rx="1.4" stroke="currentColor" stroke-width="1.4"/>
    <rect x="3" y="11" width="14" height="5.5" rx="1.4" stroke="currentColor" stroke-width="1.4"/>
    <path d="M8.5 6.25H11.5M8.5 13.75H11.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
  </svg>`,

  capsuleBlueprint: `<svg class="ico" viewBox="0 0 20 20" width="15" height="15" fill="none" aria-hidden="true">
    <rect x="3" y="5.5" width="14" height="9" rx="4.5" stroke="currentColor" stroke-width="1.45"/>
    <path d="M10 5.5V14.5" stroke="var(--copper)" stroke-width="1.4"/>
    <circle cx="6.8" cy="10" r="1" fill="currentColor"/>
    <path d="M12.2 10H14.2" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>
  </svg>`,

  searchLoupe: `<svg class="ico" viewBox="0 0 20 20" width="14" height="14" fill="none" aria-hidden="true">
    <circle cx="8.8" cy="8.8" r="5.2" stroke="currentColor" stroke-width="1.5"/>
    <path d="M12.8 12.8L16.6 16.6" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>
  </svg>`,

  checkMark: `<svg class="ico" viewBox="0 0 16 16" width="13" height="13" fill="none" aria-hidden="true">
    <path d="M3.2 8.4L6.4 11.6L12.8 4.6" stroke="var(--sage)" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>
  </svg>`,
} as const;

export function providerEmblem(provider: string): string {
  switch (provider.toLowerCase()) {
    case 'google':
      return `<svg class="prov-ico" viewBox="0 0 16 16" width="14" height="14" fill="none"><path d="M8 1.6C8.5 5.1 10.9 7.5 14.4 8C10.9 8.5 8.5 10.9 8 14.4C7.5 10.9 5.1 8.5 1.6 8C5.1 7.5 7.5 5.1 8 1.6Z" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round"/></svg>`;
    case 'anthropic':
      return `<svg class="prov-ico" viewBox="0 0 16 16" width="14" height="14" fill="none"><path d="M5.6 13L8 3L10.4 13M3.2 13L5.6 6.5M12.8 13L10.4 6.5M6.3 10.2H9.7" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
    case 'openai':
      return `<svg class="prov-ico" viewBox="0 0 16 16" width="14" height="14" fill="none"><polygon points="8,1.8 13.4,4.9 13.4,11.1 8,14.2 2.6,11.1 2.6,4.9" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round"/><circle cx="8" cy="8" r="2" stroke="currentColor" stroke-width="1.2"/></svg>`;
    case 'ollama':
      return `<svg class="prov-ico" viewBox="0 0 16 16" width="14" height="14" fill="none"><rect x="2.2" y="3" width="11.6" height="10" rx="2" stroke="currentColor" stroke-width="1.35"/><path d="M5 6.5L7.2 8L5 9.5M8.5 9.5H11" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
    default:
      return `<svg class="prov-ico" viewBox="0 0 16 16" width="14" height="14" fill="none"><circle cx="4" cy="8" r="1.8" stroke="currentColor" stroke-width="1.3"/><circle cx="12" cy="4.5" r="1.8" stroke="currentColor" stroke-width="1.3"/><circle cx="12" cy="11.5" r="1.8" stroke="currentColor" stroke-width="1.3"/><path d="M5.7 7.3L10.3 5.2M5.7 8.7L10.3 10.8" stroke="currentColor" stroke-width="1.3"/></svg>`;
  }
}

export function renderRelaySchematic(params: {
  activeLabel: string;
  targetLabel: string;
  direction: string;
  phaseLabel: string;
  mode: string;
  savingsPercent: number;
}): string {
  const isDown = params.direction === 'downgrade_save';
  const isUp = params.direction === 'upgrade_rescue';
  const armClass = isDown ? 'arm-down' : isUp ? 'arm-up' : 'arm-stay';
  const railActiveClass = isDown ? 'rail-economy' : isUp ? 'rail-frontier' : 'rail-direct';

  return `
    <div class="schematic-shell ${railActiveClass}">
      <svg class="schematic-svg" viewBox="0 0 620 104" width="100%" height="104" fill="none" role="img" aria-label="Live routing relay schematic">
        <!-- Subtle drafting grid ticks -->
        <path d="M180 14V90M396 14V90" stroke="currentColor" stroke-opacity="0.07" stroke-width="1" stroke-dasharray="2 3"/>

        <!-- Source Terminal Block -->
        <rect x="10" y="28" width="154" height="48" rx="6" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.2"/>
        <circle cx="24" cy="52" r="3.5" fill="var(--copper)"/>
        <text x="36" y="47" fill="var(--ink-3)" font-size="9.5" font-family="var(--font-mono)" letter-spacing="0.06em">ACTIVE SOURCE</text>
        <text x="36" y="63" fill="var(--ink-1)" font-size="11.5" font-weight="600">${params.activeLabel.slice(0, 18)}</text>

        <!-- Feed Bus into Relay Pivot -->
        <path d="M164 52H242" stroke="var(--ink-2)" stroke-width="1.8"/>
        <path class="signal-pulse pulse-in" d="M164 52H242" stroke="var(--copper)" stroke-width="2" stroke-dasharray="6 10"/>

        <!-- Three Output Rails: Upper = Economy Step-Down, Middle = Direct Hold, Lower = Frontier Escalation -->
        <path class="rail-track track-econ" d="M322 24H436" stroke="${isDown ? 'var(--sage)' : 'var(--ink-3)'}" stroke-opacity="${isDown ? '1' : '0.28'}" stroke-width="${isDown ? '2' : '1.3'}"/>
        <path class="rail-track track-hold" d="M322 52H436" stroke="${!isDown && !isUp ? 'var(--copper)' : 'var(--ink-3)'}" stroke-opacity="${!isDown && !isUp ? '0.9' : '0.28'}" stroke-width="${!isDown && !isUp ? '1.8' : '1.3'}"/>
        <path class="rail-track track-esc" d="M322 80H436" stroke="${isUp ? 'var(--crimson)' : 'var(--ink-3)'}" stroke-opacity="${isUp ? '1' : '0.28'}" stroke-width="${isUp ? '2' : '1.3'}"/>

        ${isDown ? `<path class="signal-pulse pulse-out" d="M322 24H436" stroke="var(--sage)" stroke-width="2.2" stroke-dasharray="7 11"/>` : ''}
        ${!isDown && !isUp ? `<path class="signal-pulse pulse-out" d="M322 52H436" stroke="var(--copper)" stroke-width="2" stroke-dasharray="7 11"/>` : ''}
        ${isUp ? `<path class="signal-pulse pulse-out" d="M322 80H436" stroke="var(--crimson)" stroke-width="2.2" stroke-dasharray="7 11"/>` : ''}

        <!-- Contact Studs -->
        <circle cx="322" cy="24" r="3.2" fill="${isDown ? 'var(--sage)' : 'var(--surface-3)'}" stroke="var(--ink-2)" stroke-width="1.2"/>
        <circle cx="322" cy="52" r="3.2" fill="${!isDown && !isUp ? 'var(--copper)' : 'var(--surface-3)'}" stroke="var(--ink-2)" stroke-width="1.2"/>
        <circle cx="322" cy="80" r="3.2" fill="${isUp ? 'var(--crimson)' : 'var(--surface-3)'}" stroke="var(--ink-2)" stroke-width="1.2"/>

        <!-- Mechanical Pivoting Relay Arm -->
        <g class="relay-arm-group ${armClass}">
          <line x1="242" y1="52" x2="319" y2="52" stroke="var(--ink-1)" stroke-width="2.6" stroke-linecap="round"/>
          <circle cx="319" cy="52" r="2.4" fill="var(--copper)"/>
        </g>
        <!-- Brass Pivot Housing -->
        <circle cx="242" cy="52" r="6" fill="var(--surface-1)" stroke="var(--copper)" stroke-width="1.8"/>
        <circle cx="242" cy="52" r="2" fill="var(--copper)"/>

        <!-- Target Output Terminal Block -->
        <rect x="436" y="16" width="174" height="72" rx="6" fill="var(--surface-2)" stroke="${isDown ? 'var(--sage)' : isUp ? 'var(--crimson)' : 'var(--border-strong)'}" stroke-width="1.3"/>
        <text x="450" y="34" fill="var(--ink-3)" font-size="9.5" font-family="var(--font-mono)" letter-spacing="0.06em">${
          isDown
            ? `STEP-DOWN SAVE (~${params.savingsPercent}%)`
            : isUp
              ? 'ESCALATION TARGET'
              : 'ROUTED TARGET'
        }</text>
        <text x="450" y="53" fill="var(--ink-1)" font-size="12" font-weight="700">${params.targetLabel.slice(0, 21)}</text>
        <text x="450" y="72" fill="var(--ink-2)" font-size="10" font-family="var(--font-mono)">${params.phaseLabel.slice(0, 23)} · ${params.mode.toUpperCase()}</text>
      </svg>
    </div>
  `;
}
