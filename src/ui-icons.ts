/**
 * Small line icons for menu and HUD buttons, drawn on the same 20×20 stroked grid as the upgrade icons in
 * upgrades.ts (ability icons live there; reuse them rather than drawing new ones).
 */

/** A soldier: helmeted head with visor over shoulders. */
export const SOLDIER_ICON = '<path d="M6 8.5a4 4 0 0 1 8 0z"/><path d="M6.5 8.5v1a3.5 3.5 0 0 0 7 0v-1"/><path d="M8 10h4"/><path d="M3 18.5c0-3.5 3-5 7-5s7 1.5 7 5"/>';
/**
 * The credit currency symbol: a bold gold C drawn as an orbital arc with Pluto (a navy dot) riding it on the left.
 * It follows an amount like a letter ("1,250₵"); size it with CSS height in em (see `.credit-symbol`). Filled in its
 * own colours, not currentColor, on a 9.5×10 grid. Use credits (campaign-views.ts) or creditAmountHtml for an amount with it.
 */
export const creditSymbolSvg = (className = 'credit-symbol') =>
  `<svg class="${className}" viewBox="-.5 0 9.5 10" aria-hidden="true"><path d="M7.8 2.4A3.8 3.8 0 1 0 7.8 7.6" fill="none" stroke="#ffd76a" stroke-width="1.8"/><circle cx="1.7" cy="5" r="1.9" fill="#3d6bff" stroke="#0b0710" stroke-width=".5"/></svg>`;
/** An amount (already formatted, such as "1,250" or "12k") followed by the credit symbol, as HTML. */
export const creditAmountHtml = (amount: string) => `<span class="credit-amount">${amount}${creditSymbolSvg()}</span>`;
const escapes: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
/**
 * Plain text as HTML (escaped), with every "N cr" shown as N followed by the credit symbol. For text that is built
 * as plain words with "cr" (prices, reasons, labels shared with aria-labels and tests) and shown in an element.
 */
export const withCreditSymbols = (text: string) =>
  text.replace(/[&<>"']/g, c => escapes[c]).replace(/(\d[\d,.]*[kM]?) cr\b/g, (_, amount: string) => creditAmountHtml(amount));
/** Sets `element` to `text` through withCreditSymbols, skipping the write when the text is unchanged. */
export function setCreditText(element: HTMLElement, text: string) {
  if (element.dataset.creditText === text) return;
  element.dataset.creditText = text; element.innerHTML = withCreditSymbols(text);
}
/** A galactic credit: a ringed planet stamped on a coin. */
export const CREDITS_ICON = '<circle cx="10" cy="10" r="8"/><circle cx="10" cy="10" r="3"/><path d="M3.5 12.5c3 .5 10-2 13-5"/>';
export const TANK_ICON = '<rect x="2" y="12" width="16" height="5" rx="2"/><path d="M4 12V9h11l2 3M7 9V6h7v3m0-2h5M6 14.5h8"/>';

/** An inline SVG for one of these icons (or an upgrade's `icon`), coloured by `currentColor`. */
export const iconSvg = (paths: string, className = 'ui-icon') =>
  `<svg class="${className}" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;

/**
 * Soldier type icons for the deploy screen, in the game's own colours: black capsule, green visor, gold rank
 * epaulets (rank 2 one, rank 3 both), each holding its weapon across the chest. Only the rim follows `currentColor`,
 * so a tile's colour outlines them. Same 20×20 grid; draw with soldierTypeIconSvg (filled, not stroked).
 */
/** Rank 1 laser infantry with the standard rifle. */
export const RIFLEMAN_ICON = '<rect x="6.2" y="1.8" width="7.6" height="15" rx="3.8" fill="#20242b" stroke="currentColor" stroke-width=".8"/><rect x="6.9" y="16.9" width="2.5" height="1.6" rx=".4" fill="#20242b" stroke="currentColor" stroke-width=".6"/><rect x="10.6" y="16.9" width="2.5" height="1.6" rx=".4" fill="#20242b" stroke="currentColor" stroke-width=".6"/><rect x="7.6" y="5.3" width="4.8" height="1.7" rx=".85" fill="#75ff32"/><g transform="rotate(-30 10 11.4)" stroke="currentColor" stroke-width=".6" stroke-linejoin="round"><path d="M9.2 12.1h1.7l.6 3h-1.7z" fill="#4a4c55"/><path d="M3 10.4h3.2l.7.5h6v-.3h4.3v1.4h-4.3v.6H6.9l-.7.6H3z" fill="#4a4c55"/></g>';
/** Rank 2 sniper scout: one epaulet, scoped sniper rifle. */
export const SNIPER_SCOUT_ICON = '<path d="M7.5 7.3C5.8 7.3 4 7.8 3.3 9.2l.2 1.2 4-.5z" fill="#ffb62e" stroke="#20242b" stroke-width=".4" stroke-linejoin="round"/><rect x="6.2" y="1.8" width="7.6" height="15" rx="3.8" fill="#20242b" stroke="currentColor" stroke-width=".8"/><rect x="6.9" y="16.9" width="2.5" height="1.6" rx=".4" fill="#20242b" stroke="currentColor" stroke-width=".6"/><rect x="10.6" y="16.9" width="2.5" height="1.6" rx=".4" fill="#20242b" stroke="currentColor" stroke-width=".6"/><rect x="7.6" y="5.3" width="4.8" height="1.7" rx=".85" fill="#75ff32"/><g transform="rotate(-30 10 11.4)" stroke="currentColor" stroke-width=".6" stroke-linejoin="round"><path d="M2.6 10.6h3l.7.4h6.2v.6h5.9v.8h-5.9v.5H6.3l-.7.5h-3z" fill="#030405"/><rect x="7" y="8.6" width="4.4" height="1.6" rx=".5" fill="#030405"/><path d="M8.6 10.2v.8M9.8 10.2v.8"/><rect x="6.75" y="8.95" width=".5" height=".9" rx=".2" fill="#55ff16" stroke="none"/><rect x="11.15" y="8.95" width=".5" height=".9" rx=".2" fill="#55ff16" stroke="none"/></g>';
/** Rank 3 rocket infantry: both epaulets, red launcher. */
export const ROCKETEER_ICON = '<path d="M7.5 7.3C5.8 7.3 4 7.8 3.3 9.2l.2 1.2 4-.5z" fill="#ffb62e" stroke="#20242b" stroke-width=".4" stroke-linejoin="round"/><path d="M12.5 7.3c1.7 0 3.5.5 4.2 1.9l-.2 1.2-4-.5z" fill="#ffb62e" stroke="#20242b" stroke-width=".4" stroke-linejoin="round"/><rect x="6.2" y="1.8" width="7.6" height="15" rx="3.8" fill="#20242b" stroke="currentColor" stroke-width=".8"/><rect x="6.9" y="16.9" width="2.5" height="1.6" rx=".4" fill="#20242b" stroke="currentColor" stroke-width=".6"/><rect x="10.6" y="16.9" width="2.5" height="1.6" rx=".4" fill="#20242b" stroke="currentColor" stroke-width=".6"/><rect x="7.6" y="5.3" width="4.8" height="1.7" rx=".85" fill="#75ff32"/><g transform="translate(0 2)"><g transform="rotate(-20 10 11.4)" stroke="currentColor" stroke-width=".6" stroke-linejoin="round"><path d="M8.5 12.8h1.5v2.2H8.5z" fill="#4a4c55"/><rect x="3.4" y="9.9" width="13.2" height="2.9" rx=".5" fill="#a82424"/><rect x="15.4" y="9.6" width="1.7" height="3.5" rx=".4" fill="#30161a"/><rect x="2.9" y="9.6" width="1.4" height="3.5" rx=".4" fill="#30161a"/></g></g>';

/** An inline SVG for a soldier type icon. */
export const soldierTypeIconSvg = (paths: string, className = 'ui-icon') =>
  `<svg class="${className}" viewBox="0 0 20 20" aria-hidden="true">${paths}</svg>`;
