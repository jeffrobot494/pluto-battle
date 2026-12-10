/**
 * The mission results and campaign victory cards (campaign-views.ts reportView / victoryView), shown over the finished
 * battlefield or, for a victory whose battle is gone, on their own page.
 *
 * Re-rendering the same card (same `key`) keeps its open sections, scroll position and minimized state. The card's
 * minimize button ([data-minimize]) hides the card and its scrim behind a small restore control, so the battlefield
 * can be looked at. Minimizing is presentation only: it never calls the controller, so it cannot accept, retry,
 * navigate or grant anything, and the card comes back exactly as it was.
 */
const scrolls = new WeakMap<HTMLElement, number>();

const cardOf = (host: HTMLElement) => host.querySelector<HTMLElement>(':scope > .campaign-page');

/** Puts `html` (one card) in `host`, keeping the previous render's state when `key` is unchanged. Returns the card. */
export function renderResultCard(host: HTMLElement, key: string, html: string, restoreLabel: string) {
  const previous = host.dataset.resultCard === key ? cardOf(host) : null;
  const kept = previous && {
    open: [...previous.querySelectorAll('details')].map(details => details.open),
    scroll: previous.scrollTop, hostScroll: host.scrollTop, minimized: host.hasAttribute('data-minimized'),
  };
  host.innerHTML = html;
  host.dataset.resultCard = key;
  const card = cardOf(host)!;
  const restore = document.createElement('button');
  restore.type = 'button'; restore.className = 'result-restore'; restore.dataset.restore = ''; restore.textContent = restoreLabel;
  host.append(restore);
  card.querySelector<HTMLButtonElement>('[data-minimize]')?.addEventListener('click', () => setResultCardMinimized(host, true));
  restore.addEventListener('click', () => setResultCardMinimized(host, false));
  if (kept) {
    card.querySelectorAll('details').forEach((details, i) => { details.open = kept.open[i] ?? details.open; });
    card.scrollTop = kept.scroll; host.scrollTop = kept.hostScroll;
  }
  setResultCardMinimized(host, kept?.minimized ?? false, false);
  return card;
}

/** Hides the card (and the overlay's scrim) behind its restore control, or brings it back as it was. */
export function setResultCardMinimized(host: HTMLElement, minimized: boolean, focus = true) {
  const card = cardOf(host), restore = host.querySelector<HTMLButtonElement>(':scope > [data-restore]');
  if (!card || !restore) return;
  if (minimized && !host.hasAttribute('data-minimized')) scrolls.set(host, card.scrollTop);
  const restoring = !minimized && host.hasAttribute('data-minimized');
  host.toggleAttribute('data-minimized', minimized);
  card.inert = minimized; restore.hidden = !minimized;
  if (restoring) card.scrollTop = scrolls.get(host) ?? card.scrollTop;
  if (focus) (minimized ? restore : card.querySelector<HTMLButtonElement>('[data-minimize]'))?.focus({ preventScroll: true });
}

/** Back/Escape on a minimized card restores it instead of leaving. Returns whether one was restored. */
export function restoreMinimizedResultCard(root: ParentNode) {
  const host = [...root.querySelectorAll<HTMLElement>('[data-result-card][data-minimized]')].find(host => cardOf(host) && !host.closest('[hidden]'));
  if (!host) return false;
  setResultCardMinimized(host, false);
  return true;
}
