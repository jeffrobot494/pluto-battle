/**
 * Small line icons for menu and HUD buttons, drawn on the same 20×20 stroked grid as the upgrade icons in
 * upgrades.ts (ability icons live there; reuse them rather than drawing new ones).
 */

/** A soldier: helmeted head with visor over shoulders. */
export const SOLDIER_ICON = '<path d="M6 8.5a4 4 0 0 1 8 0z"/><path d="M6.5 8.5v1a3.5 3.5 0 0 0 7 0v-1"/><path d="M8 10h4"/><path d="M3 18.5c0-3.5 3-5 7-5s7 1.5 7 5"/>';
/** A galactic credit: a ringed planet stamped on a coin. */
export const CREDITS_ICON = '<circle cx="10" cy="10" r="8"/><circle cx="10" cy="10" r="3"/><path d="M3.5 12.5c3 .5 10-2 13-5"/>';

/** An inline SVG for one of these icons (or an upgrade's `icon`), coloured by `currentColor`. */
export const iconSvg = (paths: string, className = 'ui-icon') =>
  `<svg class="${className}" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
