import type { CampaignContent } from './campaign.ts';
import { CampaignStore, isHostedRundotGame, memoryCampaignStorage, rundotCampaignStorage } from './campaign-storage.ts';
import { reportView, victoryView } from './campaign-views.ts';
import { CONTENT, GAME_SETTINGS, TUNING_DEFAULTS } from './content-library.ts';
import { FrontendController, type FrontendSessions, type FrontendState } from './frontend-controller.ts';
import { rundotCreditShop } from './credit-shop.ts';
import type { FrontendView } from './frontend-menu.ts';
import { CONTROL_STYLE_KEYS, isTouchControlStyle } from './game-settings.ts';
import { detectPlatform } from './platform.ts';
import { readSetting, writeSetting } from './settings-store.ts';
import { music } from './music.ts';
import { journey } from './analytics.ts';
import { mountHintOverlay } from './hint-overlay.ts';
import { renderResultCard, restoreMinimizedResultCard } from './result-card.ts';
import { mountBattleHonors } from './battle-honors-view.ts';
import './holo-theme.css';
import './ui-frame.css';
import './mission.css';
import './menu-blocks.css';
import './report.css';
import './simulator.css';

/** Screens whose UI sits in the desktop phone column. Missions, the simulator and their result overlays do not. */
const FRAMED_SCREENS = ['home', 'campaign', 'armory', 'squads'];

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
  // Deployed (RUN-hosted) builds keep the campaign in RUN app storage. Every other build starts a fresh
  // campaign on each load. If the RUN save can't be read, this session falls back to a fresh campaign
  // and the shop stays closed, so no purchased credits are ever put into a save that won't be kept.
  const persistent = hosted ? await rundotCampaignStorage().then(storage => CampaignStore.open(storage, content))
    .catch(reason => { console.warn('RUN campaign save unavailable; this session will not be saved', reason); return undefined; }) : undefined;
  const store = persistent ?? await openDevStore(content) ?? await CampaignStore.open(memoryCampaignStorage(), content);
  const menu = document.createElement('div'), session = document.createElement('div');
  session.hidden = true; root.replaceChildren(menu, session);
  let disposeSession: (() => void) | undefined, results: HTMLElement | undefined;
  let sessionBack: (() => boolean | void) | undefined;
  let generation = 0, disposed = false;
  let honorsView: ReturnType<typeof mountBattleHonors> | undefined;
  let honorsReport: FrontendState['report'];
  let observedVictory = '';
  // A4: the victory whose equipment sheen has started, and when. Re-renders replace the card, so each one resumes the sweep
  // at its elapsed time (negative delay) until it has finished; after that, and under reduced motion, it never plays.
  let sheen = { key: '', start: -Infinity };
  const sessions: FrontendSessions = {
    close() {
      honorsView?.dispose(); honorsView = undefined; honorsReport = undefined;
      generation++;
      disposeSession?.(); disposeSession = undefined; sessionBack = undefined; results = undefined;
      session.replaceChildren(); delete session.dataset.resultCard; session.removeAttribute('data-minimized');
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
      });
      sessionBack = (disposeSession as ReturnType<typeof mountMissionBattle>).back;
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
  };
  const shop = persistent ? await rundotCreditShop().catch(reason => { console.warn('RUN shop unavailable', reason); return undefined; }) : undefined;
  const controller = new FrontendController(content, store, sessions, journey, undefined, shop);
  // Desktop: menu screens lay their UI out in a centred phone column (src/ui-frame.css); battles use the whole window.
  let desktop = false;
  const frameUi = () => document.documentElement.toggleAttribute('data-ui-frame', desktop && FRAMED_SCREENS.includes(controller.state.screen));
  void detectPlatform().then(platform => { desktop = platform === 'desktop'; if (!disposed) frameUi(); });
  const disposeHints = mountHintOverlay();
  let view: FrontendView;
  if (presentation === 'ship') { const { mountMenuShip } = await import('./menu-ship-frontend.ts'); view = mountMenuShip(menu, controller); }
  else { const { mountPlaceholder } = await import('./placeholder-frontend.ts'); view = mountPlaceholder(menu, controller); }
  const unsubscribe = controller.subscribe(state => {
    const inMenu = ['home', 'campaign', 'armory'].includes(state.screen);
    menu.hidden = !inMenu; session.hidden = inMenu;
    music.setContext(state.screen === 'home' ? 'title' : ['mission', 'simulator'].includes(state.screen) ? 'mission' : 'ui');
    frameUi();
    view.render(state);
    if (presentation !== 'ship' && state.screen === 'home' && !journey.hasReached('start_screen_viewed')) {
      journey.view('start_screen'); journey.checkpoint('start_screen_viewed');
    }
    if (state.screen === 'results' && state.report && results) {
      const reportScroll = results.querySelector<HTMLElement>('.report-page')?.scrollTop;
      renderResultCard(results, `results:${state.navigation.generation}`, reportView(state.report.result, state.report.heading, state.report.finale, state.report.mode), 'Show results');
      if (state.report.mode === 'live' && state.report.honors.length) {
        if (honorsReport !== state.report) {
          honorsView?.dispose();
          honorsView = mountBattleHonors(GAME_SETTINGS, id => { void controller.promoteSoldier(id); });
          honorsReport = state.report;
        }
        results.querySelector('.campaign-heading')!.after(honorsView!.element);
        honorsView!.update(state.report.honors, state.busy);
      }
      // Restore after reattaching the 3D card: the shorter intermediate report would clamp its saved scroll to zero.
      if (reportScroll !== undefined) results.querySelector<HTMLElement>('.report-page')!.scrollTop = reportScroll;
      const error = results.querySelector<HTMLElement>('[data-report-error]')!;
      error.textContent = state.error ?? ''; error.hidden = !state.error;
      for (const button of results.querySelectorAll<HTMLButtonElement>('[data-report-action]')) {
        button.disabled = state.busy;
        const action = button.dataset.reportAction;
        const promotion = action === 'continue' && state.report.mode === 'live' && state.report.honors.length > 0 && honorsView?.hasPending();
        if (promotion) { button.textContent = 'Promote'; button.setAttribute('data-promote', ''); }
        button.onclick = () => {
          if (promotion) { honorsView!.promoteNext(); return; }
          void (action === 'retry' ? controller.retryMission() : action === 'live' ? controller.playLive()
            : action === 'missions' ? controller.returnToMissions() : controller.acceptResult());
        };
      }
    } else if (state.screen === 'victory' && state.victory) {
      honorsView?.dispose(); honorsView = undefined; honorsReport = undefined;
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
    disposed = true; events.abort(); unsubscribe(); document.documentElement.removeAttribute('data-ui-frame'); controller.dispose(); view.dispose(); disposeHints(); disposeDevConsole?.();
  }
  window.addEventListener('pagehide', event => { if (!event.persisted) dispose(); }, { signal: events.signal });
  if (import.meta.hot) import.meta.hot.dispose(dispose);
  return dispose;
}
