import type { CampaignContent } from './campaign.ts';
import { CampaignStore, isHostedRundotGame, memoryCampaignStorage, rundotCampaignStorage } from './campaign-storage.ts';
import { captureReceiptView, reportView, victoryView } from './campaign-views.ts';
import { CONTENT, GAME_SETTINGS, TUNING_DEFAULTS } from './content-library.ts';
import { FrontendController, isMenuScreen, type FrontendSessions } from './frontend-controller.ts';
import { rundotCreditShop } from './credit-shop.ts';
import { devClock, rundotClock } from './income-clock.ts';
import { updateIncomeCountdown, type FrontendView } from './frontend-menu.ts';
import { CONTROL_STYLE_KEYS, isTouchControlStyle } from './game-settings.ts';
import { detectPlatform } from './platform.ts';
import { readSetting, writeSetting } from './settings-store.ts';
import { music } from './music.ts';
import { journey } from './analytics.ts';
import { mountHintOverlay } from './hint-overlay.ts';
import { mountLiveResults, renderResultCard, restoreMinimizedResultCard, type LiveResults } from './result-card.ts';
import { capturePromotions, resultsLayout } from './result-summary.ts';
import './holo-theme.css';
import './ui-frame.css';
import './mission.css';
import './menu-blocks.css';
import './report.css';
import './simulator.css';

/** Screens whose UI sits in the desktop phone column. Missions, the simulator and their result overlays do not. */
const FRAMED_SCREENS = ['home', 'campaign', 'armory', 'income', 'squads', 'hangar'];

/** Dev server only: the in-memory dev save, mirrored to localStorage when the dev console's `persist` is on. */
async function openDevStore(content: CampaignContent) {
  if (!import.meta.env.DEV) return undefined;
  const { devCampaignStorage, discardPersistedSave } = await import('./dev/dev-save.ts');
  try { return await CampaignStore.open(devCampaignStorage(), content); }
  catch (reason) { console.warn('Persisted dev save could not be read; starting fresh', reason); discardPersistedSave(); return undefined; }
}

/** Browser integration only: attaches the same controller to either presentation. */
export async function mountFrontend(root: HTMLElement, presentation: 'ship' | 'buttons' = 'ship') {
  const hosted = isHostedRundotGame();
  root.toggleAttribute('data-rundot-hosted', hosted);
  if (hosted) await import('@series-inc/rundot-game-sdk/api').catch(reason => console.warn('RUN host layout unavailable', reason));
  const content = { library: CONTENT, settings: GAME_SETTINGS, tuning: TUNING_DEFAULTS };
  // Dev and browser-test builds only: an isolated test catalog (?catalog=epsilon-two-site); release builds drop this branch.
  if (import.meta.env.DEV || import.meta.env.MODE === 'browser-test') {
    const { fixtureLibrary, requestedFixture } = await import('./catalog-fixtures.ts');
    const fixture = requestedFixture();
    if (fixture) { content.library = fixtureLibrary(CONTENT, fixture); console.info(`Test catalog fixture: ${fixture}`); root.dataset.catalogFixture = fixture; }
  }
  // Deployed (RUN-hosted) builds keep the campaign in RUN app storage. Every other build starts a fresh
  // campaign on each load. If the RUN save can't be read, this session falls back to a fresh campaign
  // and the shop stays closed, so no purchased credits are ever put into a save that won't be kept.
  const persistent = hosted ? await rundotCampaignStorage().then(storage => CampaignStore.open(storage, content))
    .catch(reason => { console.warn('RUN campaign save unavailable; this session will not be saved', reason); return undefined; }) : undefined;
  const store = persistent ?? await openDevStore(content) ?? await CampaignStore.open(memoryCampaignStorage(), content);
  const menu = document.createElement('div'), session = document.createElement('div'), receiptHost = document.createElement('div');
  session.hidden = true; receiptHost.hidden = true; receiptHost.className = 'mission-result bridge-receipt';
  root.replaceChildren(menu, session, receiptHost);
  let unregisterReceipt: (() => void) | undefined;
  let disposeSession: (() => void) | undefined, results: HTMLElement | undefined;
  let sessionBack: (() => boolean | void) | undefined;
  let generation = 0, disposed = false;
  // Live results (result-card.ts) and the Battle Honors their battle raised, kept for that planet's capture receipt.
  let liveResults: LiveResults | undefined;
  let honorsRaised: { campaignId: string; ids: number[] } | undefined;
  let observedVictory = '';
  // A4: the victory whose equipment sheen has started, and when. Re-renders replace the card, so each one resumes the sweep
  // at its elapsed time (negative delay) until it has finished; after that, and under reduced motion, it never plays.
  let sheen = { key: '', start: -Infinity };
  const sessions: FrontendSessions = {
    close() {
      liveResults?.dispose(); liveResults = undefined;
      generation++;
      disposeSession?.(); disposeSession = undefined; sessionBack = undefined; results = undefined;
      session.replaceChildren(); delete session.dataset.resultCard; session.removeAttribute('data-minimized'); session.removeAttribute('data-battle-ready');
    },
    closeModal() {
      const dialogs = root.querySelectorAll<HTMLDialogElement>('dialog[open]');
      const dialog = dialogs[dialogs.length - 1];
      // A minimized results or victory card comes back before Back can leave it.
      if (!dialog) return restoreMinimizedResultCard(root);
      dialog.close(); return true;
    },
    requestBack() { return sessionBack?.(); },
    async mission(options) {
      const current = generation;
      const [{ mountMissionBattle }, platform] = await Promise.all([import('./mission-battle.ts'), detectPlatform(), import('./rundot-storage.ts')]);
      if (disposed || current !== generation) return;
      const key = CONTROL_STYLE_KEYS[platform], preference = readSetting(key);
      disposeSession = mountMissionBattle(session, { ...options,
        controlStyle: isTouchControlStyle(preference) ? preference : GAME_SETTINGS.touchControlStyles[platform],
        leaveLabel: 'Return to menu',
        onControlStyleChange: style => writeSetting(key, style),
        finish(result, _replay, overlay) { results = overlay; options.finish(result); },
        // The transition's single cover lifts on this (menu-ship-frontend waits for data-battle-ready, bounded).
        onReady() { if (!disposed && current === generation) { session.setAttribute('data-battle-ready', ''); options.onReady?.(); } },
        onLoadFailed(reason) { if (!disposed && current === generation) { session.setAttribute('data-battle-ready', ''); journey.event('navigation_error', { stage: 'battle_load', reason }); } },
      });
      sessionBack = (disposeSession as ReturnType<typeof mountMissionBattle>).back;
      // Placement deployment has no load gate of its own: it is ready once mounted and drawn.
      if (options.deployment !== 'hatch') requestAnimationFrame(() => requestAnimationFrame(() => {
        if (!disposed && current === generation) session.setAttribute('data-battle-ready', '');
      }));
      session.querySelector<HTMLButtonElement>('[data-deploy]')?.focus({ preventScroll: true });
    },
    async simulator(unlocks, back) {
      const current = generation;
      const { mountSandbox } = await import('./main.ts');
      if (disposed || current !== generation) return;
      disposeSession = await mountSandbox(session, { unlocks, back, backLabel: 'Back to menu' });
      if (disposed || current !== generation) { disposeSession?.(); disposeSession = undefined; }
    },
    async squads(army, back, management, context) {
      const current = generation;
      const { mountSquadHangar } = await import('./squad-hangar.ts');
      if (disposed || current !== generation) return;
      const mounted = mountSquadHangar(session, army, back, management, context);
      disposeSession = mounted; sessionBack = mounted.back;
    },
    async hangar(vehicles, living, back, change) {
      const current = generation;
      const { mountFleetHangar } = await import('./fleet-hangar.ts');
      if (!disposed && current === generation) disposeSession = mountFleetHangar(session, vehicles, living, back, change);
    },
  };
  const shop = persistent ? await rundotCreditShop().catch(reason => { console.warn('RUN shop unavailable', reason); return undefined; }) : undefined;
  const incomeEvents = new AbortController();
  // Income needs trusted time: hosted builds use the RUN server clock; elsewhere a dev-only clock may be injected.
  const clock = import.meta.env.VITE_PAUSE_INCOME === '1' ? undefined : hosted ? rundotClock() : import.meta.env.DEV || import.meta.env.MODE === 'browser-test' ? devClock() : undefined;
  const controller = new FrontendController(content, store, sessions, journey, undefined, shop, { clock });
  // Desktop: menu screens lay their UI out in a centred phone column (src/ui-frame.css); battles use the whole window.
  let desktop = false;
  const frameUi = () => document.documentElement.toggleAttribute('data-ui-frame', desktop && FRAMED_SCREENS.includes(controller.state.screen));
  void detectPlatform().then(platform => { desktop = platform === 'desktop'; if (!disposed) frameUi(); });
  const disposeHints = mountHintOverlay();
  let view: FrontendView;
  if (presentation === 'ship') { const { mountMenuShip } = await import('./menu-ship-frontend.ts'); view = mountMenuShip(menu, controller); }
  else { const { mountPlaceholder } = await import('./placeholder-frontend.ts'); view = mountPlaceholder(menu, controller); }
  let incomeDisplayTimer: ReturnType<typeof setInterval> | undefined;
  function tickIncomeDisplay() {
    const enteredAt = performance.now();
    let retryAt = enteredAt;
    return () => {
      if (document.hidden) return;
      const state = controller.state, now = performance.now();
      const due = updateIncomeCountdown(menu, state.incomeTime);
      const needsSync = !state.incomeTime && now - enteredAt >= 5000;
      if (!clock || !state.save.completed.length || state.busy || now < retryAt || !(due || needsSync)) return;
      retryAt = now + 15_000;
      void controller.checkIncome();
    };
  }
  const unsubscribe = controller.subscribe(state => {
    const inMenu = isMenuScreen(state.screen);
    menu.hidden = !inMenu; session.hidden = inMenu;
    // Title, C&C and Hangar share one menu track; setContext keeps the same voice playing as those screens change.
    music.setContext(['mission', 'simulator'].includes(state.screen) ? 'mission' : 'ui');
    frameUi();
    view.render(state);
    if (state.screen === 'income') {
      updateIncomeCountdown(menu, state.incomeTime);
      incomeDisplayTimer ??= setInterval(tickIncomeDisplay(), 1000);
    } else if (incomeDisplayTimer !== undefined) {
      clearInterval(incomeDisplayTimer); incomeDisplayTimer = undefined;
    }
    if (presentation !== 'ship' && state.screen === 'home' && !journey.hasReached('start_screen_viewed')) {
      journey.view('start_screen'); journey.checkpoint('start_screen_viewed');
    }
    if (state.screen === 'results' && state.report?.mode === 'live' && results) {
      // Live results open minimized over the battlefield (plan §6 E1); the presenter keeps its state across publications.
      const report = state.report, route = state.navigation.current.route;
      const campaignId = 'planetId' in route ? route.planetId : undefined;
      const key = `results:${state.navigation.generation}`;
      if (liveResults?.key !== key || liveResults.host !== results) {
        liveResults?.dispose();
        liveResults = mountLiveResults(results, key, () => resultsLayout(location.search, import.meta.env.DEV || import.meta.env.MODE === 'browser-test'), GAME_SETTINGS, {
          next: () => controller.nextMission(), returnToShip: () => controller.returnToShip(), promoteAll: () => controller.promoteAll(),
          promote: id => controller.promoteSoldier(id),
          retrySave: () => controller.retryResultSave(),
        });
      }
      const campaign = campaignId ? content.library.campaigns.find(item => item.id === campaignId) : undefined;
      liveResults.update({ result: report.result, heading: report.heading, actions: report.actions, honors: report.honors, busy: state.busy, error: state.error,
        savedCredits: state.save.army.credits, captureReward: report.finale ? campaign?.creditReward ?? 0 : 0 });
      if (campaignId) honorsRaised = { campaignId, ids: liveResults.promoted() };
    } else if (state.screen === 'results' && state.report && results) {
      // Simulated results (dormant: Simulate is hidden) keep their full card and Retry / Back to missions / Fight live.
      renderResultCard(results, `results:${state.navigation.generation}`, reportView(state.report.result, state.report.heading, state.report.finale, state.report.mode), 'Show results');
      const error = results.querySelector<HTMLElement>('[data-report-error]')!;
      error.textContent = state.error ?? ''; error.hidden = !state.error;
      for (const button of results.querySelectorAll<HTMLButtonElement>('[data-report-action]')) {
        button.disabled = state.busy;
        const action = button.dataset.reportAction;
        button.onclick = () => {
          void (action === 'retry' ? controller.retryMission() : action === 'live' ? controller.playLive() : controller.returnToMissions());
        };
      }
    }
    // A capture's receipt waits over the bridge (either presentation) until dismissed; Back dismisses it first.
    const receipt = state.bridge.receipt;
    if (receipt && ['home', 'campaign'].includes(state.screen)) {
      const key = `receipt:${receipt.campaign.id}`;
      if (receiptHost.dataset.resultCard !== key) {
        // Display only: the capture's grants were saved with the win. Battle Honors from the capturing battle count once.
        const honorIds = honorsRaised?.campaignId === receipt.campaign.id ? honorsRaised.ids : [];
        receiptHost.innerHTML = captureReceiptView(receipt, capturePromotions(receipt, honorIds));
        receiptHost.dataset.resultCard = key;
        const card = receiptHost.firstElementChild as HTMLElement;
        card.querySelector<HTMLButtonElement>('[data-return]')!.onclick = () => void controller.viewMap();
        card.querySelector<HTMLElement>('.receipt-unlock')?.addEventListener('animationend', event => { if (event.animationName === 'equipment-sheen') (event.currentTarget as HTMLElement).classList.remove('equipment-sheen'); });
        receiptHost.hidden = false;
        card.querySelector<HTMLButtonElement>('[data-return]')!.focus({ preventScroll: true });
        unregisterReceipt?.(); unregisterReceipt = controller.registerModal(() => controller.dismissReceipt());
        journey.view('campaign_victory', receipt.journey);
        journey.checkpoint('capture_viewed', receipt.journey);
      }
    } else if (receiptHost.dataset.resultCard) {
      receiptHost.replaceChildren(); delete receiptHost.dataset.resultCard; receiptHost.hidden = true;
      unregisterReceipt?.(); unregisterReceipt = undefined;
    }
    if (state.screen === 'victory' && state.victory) {
      // Over the final level, which is still rendered behind the results overlay; on its own page if that battle is gone.
      const host = results ?? session;
      const key = `${state.navigation.generation}:${state.victory.campaign.id}`;
      const card = renderResultCard(host, `victory:${key}`, victoryView(state.victory, state.save.army.soldiers.length, state.save.army.credits, presentation === 'buttons' ? 'Return to menu' : 'Return to Ship'), 'Show victory');
      const unlock = card.querySelector<HTMLElement>('.campaign-unlock:not([data-new-equipment="0"])');
      if (unlock && sheen.key !== key) sheen = { key, start: matchMedia('(prefers-reduced-motion: reduce)').matches ? -Infinity : performance.now() };
      const delay = 250 - (performance.now() - sheen.start); // the sweep: 250 ms wait, then 1100 ms (report.css)
      if (unlock && delay > -1100) {
        unlock.classList.add('equipment-sheen'); unlock.style.setProperty('--sheen-delay', `${Math.round(delay)}ms`);
        // Finished: drop the class, so nothing that regenerates the sweep (a reduced-motion toggle) can play it again.
        unlock.addEventListener('animationend', event => { if (event.animationName === 'equipment-sheen') unlock.classList.remove('equipment-sheen'); });
      }
      host.querySelector<HTMLButtonElement>('[data-return]')!.onclick = () => { void controller.navigate('campaign'); };
      if (observedVictory !== key) {
        observedVictory = key;
        journey.checkpoint('campaign_results_viewed', { campaign_id: state.victory.campaign.id, mode: 'live' });
      }
    }
  });
  controller.start();
  // Income checkpoints: returning to the app, and every few minutes while idle on the bridge (only whole hours pay).
  document.addEventListener('visibilitychange', () => { if (!document.hidden) void controller.checkIncome(); }, { signal: incomeEvents.signal });
  const incomeTimer = setInterval(() => void controller.checkIncome(), 5 * 60_000);
  incomeEvents.signal.addEventListener('abort', () => { clearInterval(incomeTimer); clearInterval(incomeDisplayTimer); });
  // Dev server only: Vite replaces import.meta.env.DEV with false in release builds and drops this import entirely.
  let disposeDevConsole: (() => void) | undefined;
  if (import.meta.env.DEV) void import('./dev/dev-console.ts').then(({ mountDevConsole }) => {
    if (disposed) return;
    disposeDevConsole = mountDevConsole({ content, save: () => store.save, screen: () => controller.state.screen, apply: update => controller.devApply(update) });
  });
  const events = new AbortController();
  document.addEventListener('keydown', event => {
    if (event.code !== 'Escape' || event.repeat || event.defaultPrevented) return;
    if (event.target instanceof Element && event.target.closest('input,select,textarea') && controller.state.screen !== 'squads') return;
    event.preventDefault(); event.stopImmediatePropagation();
    void controller.back();
  }, { capture: true, signal: events.signal });
  function dispose() {
    if (disposed) return;
    disposed = true; events.abort(); incomeEvents.abort(); unsubscribe(); document.documentElement.removeAttribute('data-ui-frame'); controller.dispose(); view.dispose(); disposeHints(); disposeDevConsole?.();
  }
  window.addEventListener('pagehide', event => { if (!event.persisted) dispose(); }, { signal: events.signal });
  if (import.meta.hot) import.meta.hot.dispose(dispose);
  return dispose;
}
