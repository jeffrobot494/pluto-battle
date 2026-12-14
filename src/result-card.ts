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
const backHandlers = new WeakMap<HTMLElement, () => boolean>();

import type { BattleHonor } from './battle-honors.ts';
import { mountBattleHonors, promotionFanfare } from './battle-honors-view.ts';
import { compactResultsView, honorCountView, liveReportView, resultActionsView, resultErrorView, resultLedgerView, type PendingPrompt } from './campaign-views.ts';
import type { GameSettings } from './game-settings.ts';
import type { MissionResult } from './mission.ts';
import type { ResultActions } from './pluto-loop.ts';
import { resultsSummary, trackHonorBaseline, type ResultAction, type ResultsLayout, type ResultsSummary } from './result-summary.ts';
import { creditAmountHtml, iconSvg, TANK_ICON } from './ui-icons.ts';
import { UPGRADES } from './upgrades.ts';
import { VEHICLE_TYPES } from './vehicle-types.ts';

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
  // Live results handle Back themselves: close an inline prompt, then open the minimized report.
  for (const results of root.querySelectorAll<HTMLElement>('[data-results]')) {
    if (!results.closest('[hidden]') && backHandlers.get(results)?.()) return true;
  }
  const host = [...root.querySelectorAll<HTMLElement>('[data-result-card][data-minimized]')].find(host => cardOf(host) && !host.closest('[hidden]'));
  if (!host) return false;
  setResultCardMinimized(host, false);
  return true;
}

/* ---- Live results presenter (plan §6 E1/E2) ---- */

export interface LiveResultsState {
  result: MissionResult; heading: string; actions: ResultActions; honors: BattleHonor[];
  busy: boolean; error?: string;
  /** The presented save's balance (read once `actions.saved`), and the one-time capture grant when this win completes the planet. */
  savedCredits: number; captureReward: number;
}
/** Controller actions; each resolves after the controller has published its outcome (`error` set on failure). */
export interface LiveResultsActions {
  next(): Promise<unknown>; returnToShip(): Promise<unknown>; promoteAll(): Promise<unknown>; promote(id: number): Promise<unknown>;
  /** Saves the result again after a failed automatic save, granting nothing else. */
  retrySave(): Promise<unknown>;
}

const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
/** The elements a re-render may replace, so focus can follow the same control into the new markup. */
const FOCUS_KEYS = ['data-expand', 'data-collapse', 'data-result-action', 'data-results-promote', 'data-prompt', 'data-results-retry'];
const focusKey = (element: Element | null) => {
  const key = element && FOCUS_KEYS.find(name => element.hasAttribute(name));
  return key ? `[${key}${element!.getAttribute(key) ? `="${element!.getAttribute(key)}"` : ''}]` : undefined;
};

/**
 * Live results over the finished battlefield. Every new result opens minimized: a compact summary at the top and a slim
 * action area at the bottom, with no scrim, so the battlefield keeps every touch outside those controls. The summary
 * expands the detailed report (it scrolls, collapses again, and Back opens it before anything else). The presenter keeps
 * its own state (expanded, prompt, scroll, focus) across the controller's busy and error publications, mounts the 3D
 * Battle Honors only while the report is open, celebrates once per confirmed award save, and never writes progress:
 * every change goes through the controller actions.
 */
export function mountLiveResults(host: HTMLElement, key: string, layoutOf: () => ResultsLayout, settings: GameSettings, actions: LiveResultsActions) {
  host.replaceChildren(); delete host.dataset.resultCard; host.removeAttribute('data-minimized');
  let layout = layoutOf(); host.dataset.results = layout;
  host.innerHTML = `<div class="results-top"><div data-results-compact></div><div data-results-acquired></div><p class="results-status" data-results-status role="status" aria-live="polite"></p></div>
    <div class="results-report-slot" data-results-report></div>
    <div class="results-bottom" data-results-actions></div>`;
  const compact = host.querySelector<HTMLElement>('[data-results-compact]')!, status = host.querySelector<HTMLElement>('[data-results-status]')!;
  const reportSlot = host.querySelector<HTMLElement>('[data-results-report]')!, bottom = host.querySelector<HTMLElement>('[data-results-actions]')!;
  const cap = settings.ranks.length, baseline = new Map<number, number>();
  let state: LiveResultsState | undefined, summary: ResultsSummary | undefined;
  let expanded = false, prompt: PendingPrompt | undefined, reviewing: ResultAction | undefined, lastAction: (() => Promise<unknown>) | undefined;
  let raisedSeen: number | undefined, celebrateTimer = 0, proceedTimer = 0, disposed = false, proceeding = false;
  let honors: ReturnType<typeof mountBattleHonors> | undefined;
  host.toggleAttribute('data-minimized', true);

  const replace = (container: HTMLElement, html: string) => {
    if (container.dataset.html === html) return;
    const active = container.contains(document.activeElement) ? focusKey(document.activeElement) : undefined;
    container.innerHTML = html; container.dataset.html = html;
    if (active) container.querySelector<HTMLElement>(active)?.focus({ preventScroll: true });
  };
  function renderReport() {
    if (!state || !summary) return;
    if (!reportSlot.firstElementChild) reportSlot.innerHTML = liveReportView(state.result, state.heading, summary);
    const card = reportSlot.firstElementChild as HTMLElement;
    replace(card.querySelector<HTMLElement>('[data-ledger]')!, resultLedgerView(state.result, summary));
    card.querySelector('[data-ledger-total]')!.innerHTML = creditAmountHtml(summary.balance.toLocaleString());
    const count = card.querySelector<HTMLElement>('[data-honor-count]');
    if (count && summary.honors) replace(count, honorCountView(summary.honors));
    card.inert = !expanded; card.hidden = !expanded;
    const slot = card.querySelector<HTMLElement>('[data-honors-slot]');
    if (expanded && slot && state.honors.length) {
      honors ??= mountBattleHonors(settings, id => run(() => actions.promote(id)), { sound: false });
      if (honors.element.parentElement !== slot) slot.append(honors.element);
      honors.update(state.honors, state.busy || !state.actions.saved || !!prompt);
    } else if (honors) { honors.dispose(); honors.element.remove(); honors = undefined; }
  }
  function render() {
    if (!state || !summary) return;
    // Review builds can switch the layout over the same finished battle (?results=strip|tab); it applies on the next render.
    layout = layoutOf(); host.dataset.results = layout;
    host.toggleAttribute('data-minimized', !expanded);
    host.toggleAttribute('data-busy', state.busy);
    replace(compact, compactResultsView(summary, layout));
    const entries = Object.entries(state.result.acquired ?? {}).filter(([, quantity]) => quantity > 0);
    const acquisitions = entries.map(([key, count]) => {
      const upgrade = UPGRADES.find(u => u.id === key), vehicle = VEHICLE_TYPES.find(v => v.key === key);
      const name = upgrade?.name ?? vehicle?.name ?? 'Equipment';
      return `<span title="${name}" aria-label="${name} ×${count}">${iconSvg(upgrade?.icon ?? TANK_ICON)} ×${count}</span>`;
    }).join('');
    replace(host.querySelector<HTMLElement>('[data-results-acquired]')!, acquisitions
      ? `<div class="results-acquired" role="group" aria-label="New acquisitions">${acquisitions}</div>` : '');
    compact.querySelector('[data-expand]')?.setAttribute('aria-expanded', String(expanded));
    renderReport();
    const retry = !!state.error && !state.busy;
    replace(bottom, `${resultErrorView(state.error, retry)}${reviewing && summary.honors?.outstanding.length
      ? `<p class="results-review-note">Promote the soldiers above, then ${reviewing === 'next' ? 'the next mission opens' : 'the ship takes you back'}.</p>` : ''}${resultActionsView(summary, state.busy || proceeding, prompt)}`);
  }
  function setExpanded(open: boolean, focus = true) {
    if (open === expanded) return;
    expanded = open; render();
    if (focus) host.querySelector<HTMLElement>(open ? '[data-collapse]' : '[data-expand]')?.focus({ preventScroll: true });
  }
  function celebrate(count: number) {
    promotionFanfare();
    status.textContent = `${count === 1 ? 'Soldier' : `${count} soldiers`} promoted`;
    if (reducedMotion()) return;
    host.classList.remove('results-celebrating'); void host.offsetWidth; host.classList.add('results-celebrating');
    clearTimeout(celebrateTimer);
    celebrateTimer = window.setTimeout(() => host.classList.remove('results-celebrating'), 1400);
  }
  /** Runs one controller action, remembering it so a failure can offer Retry. */
  async function run(action: () => Promise<unknown>) {
    if (!state || state.busy || disposed) return;
    lastAction = action;
    await action();
  }
  async function go(destination: ResultAction) {
    proceeding = true; render();
    try { await (destination === 'next' ? actions.next() : actions.returnToShip()); }
    finally { proceeding = false; if (!disposed) render(); }
  }
  /** Leave for `destination` once, after a short beat so the confirmed celebration is seen (none with reduced motion). */
  function proceedAfterPromotion(destination: ResultAction) {
    clearTimeout(proceedTimer); reviewing = undefined; prompt = undefined; proceeding = true; render();
    proceedTimer = window.setTimeout(() => { if (!disposed) void run(() => go(destination)); }, reducedMotion() ? 0 : 900);
  }
  function choose(destination: ResultAction) {
    const outstanding = summary?.honors?.outstanding.length ?? 0;
    if (outstanding) { prompt = { destination, outstanding }; render(); bottom.querySelector<HTMLElement>('[data-prompt="promote"]')?.focus({ preventScroll: true }); return; }
    void run(() => go(destination));
  }
  async function promoteAndContinue() {
    const destination = prompt!.destination, pending = summary?.honors?.outstanding ?? [];
    // The same destination survives a failed award and a subsequent Retry.
    reviewing = destination;
    await run(() => pending.length > 1 ? actions.promoteAll() : actions.promote(pending[0].soldier.id));
  }
  const listeners = new AbortController();
  host.addEventListener('click', event => {
    const target = (event.target as Element).closest<HTMLButtonElement>("button");
    if (!target || !host.contains(target) || target.disabled) return;
    if (target.hasAttribute('data-expand')) setExpanded(true);
    else if (target.hasAttribute('data-collapse')) setExpanded(false);
    else if (target.dataset.resultAction) choose(target.dataset.resultAction as ResultAction);
    else if (target.dataset.resultsPromote) {
      const id = target.dataset.resultsPromote;
      void run(() => id === 'all' ? actions.promoteAll() : actions.promote(Number(id)));
    } else if (target.dataset.prompt === 'promote') void promoteAndContinue();
    else if (target.dataset.prompt === 'review') {
      reviewing = prompt!.destination; prompt = undefined;
      if (expanded) render(); else setExpanded(true, false);
      honors?.showOutstanding(); host.querySelector<HTMLElement>('[data-honor-promote]:not([hidden])')?.focus({ preventScroll: true });
    } else if (target.dataset.prompt === 'cancel') { prompt = undefined; reviewing = undefined; render(); bottom.querySelector<HTMLElement>('[data-result-action]')?.focus({ preventScroll: true }); }
    else if (target.hasAttribute('data-results-retry')) void run(lastAction ?? actions.retrySave);
  }, { signal: listeners.signal });
  backHandlers.set(host, () => {
    if (disposed) return false;
    if (prompt) { prompt = undefined; reviewing = undefined; render(); return true; }
    if (!expanded) { setExpanded(true); return true; }
    setExpanded(false); return true;
  });

  return {
    key, host,
    /** Soldiers whose rank a Battle Honor actually raised (for the capture receipt's people count). */
    promoted: () => summary?.honors?.promoted ?? [],
    get expanded() { return expanded; },
    /** Redraws (after a review layout switch). */
    refresh() { render(); },
    update(next: LiveResultsState) {
      if (disposed) return;
      state = next;
      trackHonorBaseline(baseline, next.honors);
      summary = resultsSummary({ result: next.result, actions: next.actions, savedCredits: next.savedCredits, captureReward: next.captureReward,
        error: next.error, cap, honors: next.honors, baseline });
      const raised = summary.honors?.promoted.length ?? 0;
      // One celebration per confirmed save: a batch of fourteen raises the count once, after the write succeeded.
      if (!next.busy && raisedSeen !== undefined && raised > raisedSeen) celebrate(raised - raisedSeen);
      if (!next.busy) raisedSeen = raised;
      if (prompt && !summary.honors?.outstanding.length && !next.busy) prompt = undefined;
      render();
      // Reviewing one by one: once the last waiting award is saved, go where the player asked, once.
      if (reviewing && !next.busy && !next.error && !summary.honors?.outstanding.length) proceedAfterPromotion(reviewing);
    },
    dispose() {
      if (disposed) return;
      disposed = true; listeners.abort(); clearTimeout(celebrateTimer); clearTimeout(proceedTimer);
      honors?.dispose(); honors = undefined; backHandlers.delete(host);
    },
  };
}
export type LiveResults = ReturnType<typeof mountLiveResults>;
