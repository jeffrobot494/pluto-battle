import { ARMORY } from './campaign.ts';
import { STARTER_CAMPAIGN_ID } from './campaign-progress.ts';
import { credits, safe } from './campaign-views.ts';
import type { FrontendPresenter, FrontendState, MissionMode } from './frontend-controller.ts';
import { armoryMenu, campaignMenu, confirmResetProfile, type FrontendView } from './frontend-menu.ts';
import { routeKey } from './frontend-navigation.ts';
import { LOOP_PRESENTATION } from './pluto-loop.ts';
import { mountAudioControls } from './audio-controls.ts';
import { playDeniedSound, playRecruitSound } from './ui-sounds.ts';
import { FEW_TROOPS, hints, type HintScreen } from './hints.ts';
import { journey } from './analytics.ts';
import { addToHomeScreen, canAddToHomeScreen } from './home-screen.ts';
import { BOOT_STAGES, bootFailed, bootProgress, isBooting, revealBoot } from './boot-screen.ts';
import './holo-theme.css';
import './menu-ship.css';

const titleLogoUrl = new URL('./assets/plutonian-tactics-logo.svg', import.meta.url).href;

type Scene = ReturnType<typeof import('./menu-ship/ship-scene.js').createShipScene>;
/** title: outside the ship; entering/leaving: the window dive; room: inside C&C, where the controller's screens show. */
type Phase = 'title' | 'entering' | 'room' | 'leaving';
const MENU_SCREENS = ['home', 'campaign', 'armory'];
/** Inside C&C the clear room shows for this long before the menu and its dim layer fade in. */
const ROOM_MENU_DELAY_MS = 150;
const nextFrames = () => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

/**
 * The ship menu: the 3D mothership and C&C room (src/menu-ship/ship-scene.js) with flat 2D hologram buttons on top.
 * Title → Start flies in through the C&C window → main menu (Campaigns, Armory, Squad Management, Settings).
 */
export function mountMenuShip(host: HTMLElement, controller: FrontendPresenter): FrontendView {
  const element = document.createElement('main');
  element.className = 'ship-menu';
  element.innerHTML = `<div class="ship-menu-scene" aria-hidden="true"></div><div class="ship-menu-dim" aria-hidden="true"></div><div class="ship-menu-ui"></div><dialog aria-label="Confirm"></dialog>`;
  host.replaceChildren(element);
  const view = element.querySelector<HTMLElement>('.ship-menu-scene')!;
  const ui = element.querySelector<HTMLElement>('.ship-menu-ui')!;
  const dim = element.querySelector<HTMLElement>('.ship-menu-dim')!;
  const dialog = element.querySelector('dialog')!;
  const cover = document.createElement('div');
  cover.className = 'ship-cover'; cover.dataset.kind = 'green';
  document.body.append(cover);
  const session = () => host.nextElementSibling as HTMLElement | null;
  const events = new AbortController();
  let scene: Scene | undefined, phase: Phase = 'title', settings = false, missionId: string | undefined;
  let lastScreen = '', lastRoute = '', lastState: FrontendState | undefined, fadeNext = true, menuShownAt = 0, disposed = false, covering = 0;
  let disposeAudio: (() => void) | undefined;
  let observedMenu = '';
  /** Settings shows Add to Home Screen only while the RUN host says its prompt would work. */
  let canPin = false;
  function checkPin() {
    void canAddToHomeScreen().then(can => { if (disposed || can === canPin) return; canPin = can; if (settings) render(); });
  }
  /** Hints wait until the cover and the menu fade have finished moving. */
  let coverUntil = 0, fadeUntil = 0, hintScreen: HintScreen | undefined;
  const removeHintBlocker = hints.addBlocker(() => cover.hasAttribute('data-on') || performance.now() < Math.max(coverUntil, fadeUntil));
  function showHints(screen: HintScreen | undefined, state: FrontendState) {
    if (screen !== hintScreen && hintScreen) hints.screenHidden(hintScreen);
    if (screen && screen !== hintScreen) hints.screenShown(screen, { fewTroops: state.save.army.soldiers.length < FEW_TROOPS });
    hintScreen = screen;
  }

  function setCover(kind: 'green' | 'dark', on: boolean, ms = 300) {
    cover.dataset.kind = kind; cover.style.setProperty('--cover-ms', `${ms}ms`);
    cover.toggleAttribute('data-on', on);
    if (!on) coverUntil = performance.now() + ms;
    return wait(on ? ms : 0);
  }
  /** Lift the cover once the session (a battle or the hangar) has drawn, so its loading freeze stays hidden. */
  async function revealWhenDrawn(kind: 'green' | 'dark') {
    const ticket = ++covering, start = performance.now();
    while (!disposed && ticket === covering && !session()?.childElementCount && performance.now() - start < 8000) await wait(50);
    await nextFrames(); await wait(kind === 'green' ? 350 : 150);
    if (!disposed && ticket === covering) void setCover(kind, false, 500);
  }

  void import('./menu-ship/ship-scene.js').then(async ({ createShipScene }) => {
    if (disposed) return;
    scene = createShipScene(view);
    scene.on('arrived', () => { phase = 'room'; fadeNext = true; menuShownAt = performance.now() + ROOM_MENU_DELAY_MS; render(); });
    scene.on('left', () => { phase = 'title'; fadeNext = true; render(); });
    await scene.ready;
    bootProgress(BOOT_STAGES.modelReady);
    render();
    // The title is drawn under the boot screen. Build the C&C room (parse, shaders) there too, so it can't hitch the
    // title screen and Start can dive straight in; then uncover it once the ship is on screen.
    await Promise.all([scene.shown, scene.preloadCommand().then(() => bootProgress(BOOT_STAGES.roomReady))]);
    await nextFrames();
    if (disposed) return;
    await revealBoot();
    render();
  }).catch(reason => { console.warn('Ship menu scene could not render', reason); bootFailed("Couldn't load the ship."); });

  function start() {
    if (phase !== 'title') return;
    journey.checkpoint('start_clicked');
    if (!scene?.enterCommand()) return;
    phase = 'entering'; render();
  }
  function leave() {
    if (settings) { settings = false; fadeNext = true; render(); return; }
    if (phase !== 'room' || !scene?.leaveCommand()) return;
    phase = 'leaving'; render();
  }
  async function back() {
    if (lastState?.screen === 'home') leave();
    else {
      missionId = undefined; fadeNext = true;
      // After a mission the controller resets to the Armory, so it has no caller: Back goes to the C&C main menu.
      if (await controller.back() === 'root' && controller.state.screen !== 'home') await controller.navigate('home');
    }
  }
  async function squads() {
    await setCover('green', true, 280);
    await controller.navigate('squads');
    if (controller.state.screen !== 'squads') void setCover('green', false, 400);
  }
  /** Restart a one-shot CSS flash on an element (the render may have just replaced it). */
  function flash(target: Element | null | undefined) {
    if (!target) return;
    target.removeAttribute('data-flash'); void (target as HTMLElement).offsetWidth; target.setAttribute('data-flash', '');
    target.addEventListener('animationend', () => target.removeAttribute('data-flash'), { once: true });
  }
  /**
   * Armory recruitment with feedback: a sound now, then the button and (once saved) the soldier count flash. Taps are
   * never held back for the feedback: the controller queues each affordable one and refuses the rest at once.
   */
  async function recruit(count: number) {
    playRecruitSound(count);
    const saved = await controller.recruit(count);
    if (disposed) return;
    if (!saved) playDeniedSound();
    flash(ui.querySelector(`[data-recruit="${count}"]`));
    if (saved) flash(ui.querySelector('[data-soldier-count]'));
  }
  async function startMission(mode: MissionMode) {
    const menu = campaignMenu(controller, controller.state);
    if (menu.kind !== 'missions' || missionId === undefined) return;
    await setCover('dark', true, 350);
    await controller.openMission(mode, { campaignId: menu.campaignId, levelId: missionId });
    if (controller.state.screen !== 'mission') void setCover('dark', false, 300);
  }

  element.addEventListener('click', event => {
    const button = (event.target as Element).closest<HTMLButtonElement>('button');
    if (!button || button.disabled || !element.contains(button)) return;
    if (button.closest('dialog, .game-audio')) return;
    const data = button.dataset;
    if (data.start !== undefined) start();
    else if (data.back !== undefined) void back();
    else if (data.go === 'campaign' || data.go === 'armory') { fadeNext = true; void controller.navigate(data.go); }
    else if (data.continue !== undefined) { fadeNext = true; void controller.continueCampaign(); }
    else if (data.go === 'squads') void squads();
    else if (data.go === 'settings') { settings = true; fadeNext = true; render(); checkPin(); }
    else if (data.pin !== undefined) void addToHomeScreen().then(checkPin);
    else if (data.go === 'simulator') void controller.navigate('simulator');
    else if (data.resetHints !== undefined) hints.reset();
    else if (controller.state.busy) return;
    else if (data.campaign) { fadeNext = true; void controller.open({ id: 'planet', planetId: data.campaign }); }
    else if (data.mission) { missionId = data.mission; render(); }
    else if (data.launch === 'live' || data.launch === 'simulate' && LOOP_PRESENTATION.simulate) void startMission(data.launch);
    else if (data.resetProfile !== undefined) confirmResetProfile(dialog, controller, () => hints.reset());
    else if (data.recruit) void recruit(Number(data.recruit));
    else if (data.buyCredits) void controller.buyCredits(data.buyCredits);
    else if (button.hasAttribute('data-assign-walker')) {
      const scope = button.parentElement!, value = (name: string) => scope.querySelector<HTMLSelectElement>(`[data-walker-${name}]`)!.value;
      const chassis = value('chassis');
      void controller.assignWalker([Number(value('driver')), Number(value('gunner'))], chassis ? Number(chassis) : undefined);
    } else if (data.releaseWalker) void controller.assignWalker([], Number(data.releaseWalker));
    else {
      const offer = ARMORY.find(item => item.id === data.unlock);
      if (offer) void controller.unlock(offer.id);
    }
  }, { signal: events.signal });
  // Escape on a menu screen is the on-screen Back button; battles and the hangar keep the controller's Back.
  document.addEventListener('keydown', event => {
    if (event.code !== 'Escape' || event.repeat || element.closest('[hidden]') || dialog.open) return;
    if (!lastState || !MENU_SCREENS.includes(lastState.screen)) return;
    event.preventDefault(); event.stopImmediatePropagation();
    void back();
  }, { capture: true, signal: events.signal });

  const bar = (title: string, state: FrontendState, money = true) => `<header class="ship-bar">
    <button type="button" class="holo" data-back aria-label="Back">‹ Back</button><h1>${safe(title)}</h1>
    ${money ? `<span class="ship-money">${credits(state.save.army.credits)}</span>` : ''}</header>
    <p class="ship-error" role="alert" ${state.error ? '' : 'hidden'}>${safe(state.error ?? '')}</p>`;

  function campaignBody(state: FrontendState) {
    const menu = campaignMenu(controller, state);
    if (menu.kind === 'planets') {
      // Every planet is a card with its own preview (image, difficulty, description, reward); it opens the planet's missions.
      // Locked planets keep their card, but their button stays disabled until the starter campaign is won.
      const starter = menu.entries.find(entry => entry.id === STARTER_CAMPAIGN_ID)?.label ?? 'the first campaign';
      return `${bar(menu.title, state)}<section class="ship-panel holo"><div class="ship-list">${menu.entries.map(entry =>
        `<article class="ship-campaign campaign-block"><header><h2>${safe(entry.label)}</h2><span>${safe(entry.status)}</span></header>${entry.details}
          ${entry.status === 'Locked'
            ? `<button type="button" class="holo ship-start-mission" disabled>Beat ${safe(starter)} to unlock</button>`
            : `<button type="button" class="holo ship-start-mission" data-campaign="${safe(entry.id)}">View missions</button>`}</article>`).join('')
        || '<p>No published campaigns are available.</p>'}</div></section>`;
    }
    // Missions can be played in any order: every unwon mission can be chosen.
    const chosen = menu.entries.find(entry => entry.id === missionId && entry.status === 'Ready');
    return `${bar(menu.title, state)}<section class="ship-panel holo"><div class="ship-list">${menu.entries.map(entry =>
      `<button type="button" class="holo" data-mission="${safe(entry.id)}" aria-pressed="${entry === chosen}" ${entry.status === 'Ready' ? '' : 'disabled'}>
        ${safe(entry.label)}<span>${safe(entry.status)}</span></button>`).join('')}</div>
      ${chosen ? `<div class="ship-details campaign-block">${chosen.details}
        <div class="ship-launch">${LOOP_PRESENTATION.simulate ? `<button type="button" class="holo ship-start-mission" data-launch="simulate">Simulate<small>Retry freely</small></button>
          <button type="button" class="holo ship-start-mission danger" data-launch="live">Live<small>Deaths are final</small></button>`
          : '<button type="button" class="holo ship-start-mission danger" data-launch="live">Deploy<small>Losses are permanent</small></button>'}</div></div>` : '<p class="campaign-muted">Choose a mission.</p>'}</section>`;
  }

  function render(state = lastState) {
    if (!state || disposed) return;
    lastState = state;
    const inMenu = MENU_SCREENS.includes(state.screen);
    const fromMenu = MENU_SCREENS.includes(lastScreen);
    if (state.screen !== lastScreen) {
      // Leaving the menu for the hangar or a battle: keep the cover up until that screen has drawn.
      if (state.screen === 'squads') void revealWhenDrawn('green');
      else if (state.screen === 'mission' || state.screen === 'simulator') void revealWhenDrawn('dark');
      else if (inMenu && lastScreen && !fromMenu) { // back from the hangar (green) or a mission (dark)
        const kind = lastScreen === 'squads' ? 'green' : 'dark';
        covering++; cover.style.setProperty('--cover-ms', '0ms'); cover.dataset.kind = kind; cover.toggleAttribute('data-on', true);
        void nextFrames().then(() => wait(120)).then(() => { if (!disposed) void setCover(kind, false, 500); });
      }
      fadeNext = true; lastScreen = state.screen;
    }
    const route = state.navigation.current.route;
    if (routeKey(route) !== lastRoute) {
      // A new planet (or leaving the Campaign screen) clears the chosen mission; Back from a simulation keeps it chosen.
      lastRoute = routeKey(route);
      missionId = route.id === 'mission-details' ? route.missionId : undefined;
      // Otherwise open the planet with its first playable mission already chosen, as if its button had been clicked.
      if (missionId === undefined && state.screen === 'campaign') {
        const menu = campaignMenu(controller, state);
        if (menu.kind === 'missions') missionId = menu.entries.find(entry => entry.status === 'Ready')?.id;
      }
    }
    scene?.setActive(inMenu);
    if (!inMenu) { observedMenu = ''; ui.replaceChildren(); ui.dataset.key = ''; dim.removeAttribute('data-on'); showHints(undefined, state); return; }
    let html = '';
    if (phase === 'title') {
      html = scene ? `<h1 class="ship-title"><img src="${titleLogoUrl}" alt="Plutonian Tactics" width="1000" height="510" draggable="false"></h1>
        <button type="button" class="ship-title-start" data-start aria-label="Start">
          <svg viewBox="-18 -4 454 100" aria-hidden="true">
            <g class="ship-title-start-word">
              <g transform="skewX(-9)" fill="currentColor" fill-rule="evenodd">
                <path d="M8 0H62L70 8V18H52V13H18V23H62L70 31V52L62 60H8L0 52V42H18V47H52V37H8L0 29V8Z"/>
                <path transform="translate(87 0)" d="M0 0H70V14H44V60H26V14H0Z"/>
                <path transform="translate(174 0)" d="M0 60L23 0H47L70 60H51L46 46H23L18 60ZM28 33H41L35 14Z"/>
                <path transform="translate(261 0)" d="M0 60V0H62L70 8V29L62 37H52L70 60H48L31 37H18V60ZM18 13V24H51V13Z"/>
                <path transform="translate(348 0)" d="M0 0H70V14H44V60H26V14H0Z"/>
              </g>
            </g>
            <path class="ship-title-start-edge" d="M-14 72L6 92H412L432 72" fill="none" stroke-width="5"/>
          </svg>
        </button>` : '';
    } else if (phase === 'room' && state.screen === 'home' && settings) {
      html = `${bar('Settings', state, false)}<section class="ship-panel holo"><h2>Audio</h2><div data-audio></div>
        ${canPin ? '<h2>Home screen</h2><button type="button" class="holo" data-pin>Add to Home Screen</button>' : ''}
        <h2>Training</h2><button type="button" class="holo" data-go="simulator">Combat simulator</button>
        <h2>Debug</h2><button type="button" class="holo" data-reset-hints>Reset hints</button>
        <h2>Profile</h2><button type="button" class="holo danger" data-reset-profile>Reset profile</button></section>`;
    } else if (phase === 'room' && state.screen === 'home') {
      const delay = Math.max(0, menuShownAt - performance.now());
      if (delay > 0) { setTimeout(() => render(), delay + 10); html = ''; }
      else html = `${bar('Command & Control', state)}<nav class="ship-main-menu" aria-label="Main menu">
        <button type="button" class="holo" data-go="campaign">Attack</button>
        <button type="button" class="holo" data-go="armory">Armory</button>
        <button type="button" class="holo" data-go="squads">Squad Management</button>
        <button type="button" class="holo" data-go="settings">Settings</button></nav>`;
    } else if (phase === 'room' && state.screen === 'campaign') html = campaignBody(state);
    // The shop scrolls inside its own panel, so Continue below it always stays on screen.
    else if (phase === 'room' && state.screen === 'armory') html = `${bar('Armory', state)}<section class="ship-panel holo ship-shop" aria-label="Armory shop">${armoryMenu(controller, state)}</section>
      <button type="button" class="holo ship-continue" data-continue>Continue</button>`;
    dim.toggleAttribute('data-on', phase === 'room' && html !== '');
    const scroll = ui.querySelector('.ship-panel')?.scrollTop ?? 0, key = `${state.busy}|${html}`;
    if (ui.dataset.key !== key) {
      disposeAudio?.(); disposeAudio = undefined;
      ui.innerHTML = html; ui.dataset.key = key;
      const audio = ui.querySelector<HTMLElement>('[data-audio]');
      if (audio) {
        disposeAudio = mountAudioControls(audio);
        audio.querySelector('details')?.setAttribute('open', '');
      }
      if (fadeNext && html) { ui.removeAttribute('data-fade'); void ui.offsetWidth; ui.setAttribute('data-fade', ''); fadeNext = false; fadeUntil = performance.now() + 450; }
      const panel = ui.querySelector('.ship-panel');
      if (panel && !fadeNext) panel.scrollTop = scroll;
    }
    ui.setAttribute('aria-busy', String(state.busy));
    // Observe actual mounted controls after arrival/delay, not the controller's shared home state.
    const shown = isBooting() ? '' : ui.querySelector('[data-start]') ? 'start_screen' : ui.querySelector('.ship-main-menu') ? 'main_menu' : '';
    if (shown && shown !== observedMenu) {
      journey.view(shown);
      journey.checkpoint(shown === 'start_screen' ? 'start_screen_viewed' : 'main_menu_viewed');
    }
    observedMenu = shown;
    const missionChosen = !!ui.querySelector('[data-launch]');
    showHints(!html || phase !== 'room' ? undefined : state.screen === 'home' ? (settings ? undefined : 'MainMenu')
      : state.screen === 'campaign' ? (missionChosen ? 'MissionSelect' : 'Campaign') : undefined, state);
    if (state.busy) for (const button of ui.querySelectorAll<HTMLButtonElement>('button:not([data-back])')) button.disabled = true;
  }

  return {
    render(state) { render(state); },
    dispose() {
      disposed = true; events.abort(); disposeAudio?.(); scene?.dispose(); scene = undefined;
      showHints(undefined, lastState!); removeHintBlocker();
      cover.remove(); element.remove();
    },
  };
}
