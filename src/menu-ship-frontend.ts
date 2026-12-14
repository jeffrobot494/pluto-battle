import { ARMORY } from './campaign.ts';
import { credits, safe } from './campaign-views.ts';
import { isMenuScreen, type FrontendPresenter, type FrontendState, type MissionMode } from './frontend-controller.ts';
import { armoryMenu, incomeMenu, incomeNotice, bodyPreview, bridgeBodies, bridgeSites, canTravel, confirmResetProfile, locationName, lockedReason,
  type BridgeBody, type BridgeSite, type FrontendView } from './frontend-menu.ts';
import { routeKey } from './frontend-navigation.ts';
import { DEFAULT_PLANET } from './content.ts';
import { PLUTO } from './pluto-loop.ts';
import { mountAudioControls } from './audio-controls.ts';
import { playDeniedSound, playJumpBurst, playJumpSound, playPurchaseSound, playRecruitSound } from './ui-sounds.ts';
import { hints, type HintScreen } from './hints.ts';
import { journey } from './analytics.ts';
import { addToHomeScreen, canAddToHomeScreen } from './home-screen.ts';
import { BOOT_STAGES, bootFailed, bootProgress, isBooting, revealBoot } from './boot-screen.ts';
import type { ExteriorWorld, GlobePose, MapTargets, MapView, StationId } from './menu-ship/ship-scene.js';
import { createPlanetReticle } from './menu-ship/planet-reticle.ts';
import './holo-theme.css';
import './menu-ship.css';

const titleLogoUrl = new URL('./assets/plutonian-tactics-logo.svg', import.meta.url).href;

type Scene = ReturnType<typeof import('./menu-ship/ship-scene.js').createShipScene>;
/** title: outside the ship; entering/leaving: the window dive; room: inside C&C, where the controller's screens show. */
type Phase = 'title' | 'entering' | 'room' | 'leaving';
/** Inside C&C the clear room shows for this long before the map's controls fade in. */
const ROOM_MENU_DELAY_MS = 150;
/** The battle's first complete frame lifts the wipe; this bounds the wait so a failed load can never leave it stuck. */
const BATTLE_READY_TIMEOUT_MS = 15000;
const nextFrames = () => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

/**
 * Session memory of the bridge, kept across remounts within this page load: the planets visited and each globe's
 * orientation (restored on Return to Ship). The ship's location itself is the controller's (`state.bridge.location`).
 */
const visited = new Set<string>();
const globePoses = new Map<string, GlobePose>();

/** Status glyphs for labels, so status never depends on colour alone. */
const GLYPHS: Record<string, string> = {
  home: '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M6 1l4.3 2.5v5L6 11 1.7 8.5v-5z" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>',
  available: '<svg viewBox="0 0 12 12" aria-hidden="true"><circle cx="6" cy="6" r="4.3" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>',
  'in-progress': '<svg viewBox="0 0 12 12" aria-hidden="true"><circle cx="6" cy="6" r="4.3" fill="none" stroke="currentColor" stroke-width="1.2"/><path d="M6 1.7a4.3 4.3 0 0 1 0 8.6z" fill="currentColor"/></svg>',
  captured: '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2 6.3l2.6 2.6L10 3.4" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>',
  locked: '<svg viewBox="0 0 12 12" aria-hidden="true"><rect x="2.2" y="5.2" width="7.6" height="5.4" rx="1" fill="currentColor"/><path d="M3.8 5.2V3.8a2.2 2.2 0 0 1 4.4 0v1.4" fill="none" stroke="currentColor" stroke-width="1.3"/></svg>',
  unavailable: '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 2.5l7 7M9.5 2.5l-7 7" stroke="currentColor" stroke-width="1.5"/></svg>',
  ready: '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M6 1l5 5-5 5-5-5z" fill="currentColor"/></svg>',
  won: '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3 11V1.5h6l-1.5 2.2L9 6H3" fill="currentColor"/></svg>',
  uncharted: '',
};
const STATIONS: [StationId, string][] = [['armory', 'Armory'], ['hangar', 'Hangar'], ['settings', 'Settings'], ['income', 'Income']];
const isHangarSession = (screen: string) => screen === 'hangar' || screen === 'squads';
const SHIP_GLYPH = '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M1.5 3h9L6 10z" fill="currentColor"/></svg>';

/**
 * The ship menu: the 3D mothership and C&C room (src/menu-ship/ship-scene.js) with a thin 2D layer on top.
 * Title → Start flies through the C&C window into the commander's forward view. The hologram table
 * is the menu: Pluto and every campaign world (system map, route `home`), or one planet's globe and its mission sites
 * (routes `planet` and `mission-details`).
 */
export function mountMenuShip(host: HTMLElement, controller: FrontendPresenter): FrontendView {
  const element = document.createElement('main');
  element.className = 'ship-menu';
  element.innerHTML = `<div class="ship-menu-scene" aria-hidden="true"></div><div class="ship-menu-dim" aria-hidden="true"></div>
    <div class="bridge-labels" role="group" aria-label="Map" hidden></div>
    <div class="bridge-stations" role="group" aria-label="Workstations" hidden>${STATIONS.map(([id, label]) =>
      `<button type="button" class="bridge-station" data-station="${id}" aria-label="${label}" data-off><span aria-hidden="true">${label}</span></button>`).join('')}</div>
    <div class="ship-menu-ui"></div><dialog aria-label="Confirm"></dialog>`;
  host.replaceChildren(element);
  const view = element.querySelector<HTMLElement>('.ship-menu-scene')!;
  const ui = element.querySelector<HTMLElement>('.ship-menu-ui')!;
  const dim = element.querySelector<HTMLElement>('.ship-menu-dim')!;
  const labels = element.querySelector<HTMLElement>('.bridge-labels')!;
  const stationButtons = element.querySelector<HTMLElement>('.bridge-stations')!;
  const reticle = createPlanetReticle(view);
  reticle.setPaused(true);
  const dialog = element.querySelector('dialog')!;
  const cover = document.createElement('div');
  cover.className = 'ship-cover'; cover.dataset.kind = 'green';
  document.body.append(cover);
  const session = () => host.nextElementSibling as HTMLElement | null;
  const events = new AbortController();
  let scene: Scene | undefined, phase: Phase = 'title', settings = false;
  let lastScreen: FrontendState['screen'] | '' = '';
  let lastRoute = '', lastState: FrontendState | undefined, fadeNext = true, menuShownAt = 0, disposed = false, covering = 0;
  let disposeAudio: (() => void) | undefined;
  let observedMenu = '';
  /**
   * A local preview, registered as a modal so Back closes it first: a world tapped on the system map, or a completed
   * site on a globe (the controller's mission-details route only opens playable sites; completed ones stay inspectable).
   */
  let card: { kind: 'body' | 'site'; id: string; unregister: () => void } | undefined;
  /** Travel in progress (input locked), or the last travel that failed (shown with Retry). */
  let jumping = false, travelFailed: string | undefined;
  // An Attack from a planet's close-up jumps in place: the camera stays on the planet and its card stays up (buttons
  // disabled) until the view starts to stretch (`jumpCard`); the mission pane opens once the jump lands.
  let jumpInPlace = false, jumpCard = false;
  /**
   * The workstation the camera is on (flying to it, or its menu open: `stationOpen`). Armory and Settings open in the
   * pane beside it; the Hangar fades into the hangar screen.
   */
  let station: StationId | undefined, stationOpen = false;
  /** A globe always shows a pane: on arrival the first ready site opens (`autoSite` guards a pending open). */
  let autoSite = false, siteSwitch = 0;
  let mapToken = 0, mapKey = '', labelKey = '', focusedRoute = '';
  /** Settings shows Add to Home Screen only while the RUN host says its prompt would work. */
  let canPin = false;
  function checkPin() {
    void canAddToHomeScreen().then(can => { if (disposed || can === canPin) return; canPin = can; if (settings) render(); });
  }
  /** Hints wait until the cover and the menu fade have finished moving. */
  let coverUntil = 0, fadeUntil = 0, hintScreen: HintScreen | undefined;
  const removeHintBlocker = hints.addBlocker(() => cover.hasAttribute('data-on') || jumping || performance.now() < Math.max(coverUntil, fadeUntil));
  function showHints(screen: HintScreen | undefined, state: FrontendState) {
    if (screen !== hintScreen && hintScreen) hints.screenHidden(hintScreen);
    if (screen && screen !== hintScreen) hints.screenShown(screen);
    hintScreen = screen;
  }

  function setCover(kind: 'green' | 'dark', on: boolean, ms = 300) {
    cover.dataset.kind = kind; cover.style.setProperty('--cover-ms', `${ms}ms`);
    cover.toggleAttribute('data-on', on);
    if (!on) coverUntil = performance.now() + ms;
    return wait(on ? ms : 0);
  }
  /**
   * Lift the cover once the session has drawn, so its loading freeze stays hidden. A battle says so itself
   * (`data-battle-ready` on the session element, set from its onReady); the hangar has drawn once it has content.
   * Bounded: a failed or silent load lifts the cover after the timeout, never leaving it stuck.
   */
  async function revealWhenDrawn(kind: 'green' | 'dark') {
    const ticket = ++covering, start = performance.now();
    const drawn = () => {
      const target = session();
      return kind === 'dark' ? !!target?.hasAttribute('data-battle-ready') : !!target?.childElementCount;
    };
    const limit = kind === 'dark' ? BATTLE_READY_TIMEOUT_MS : 8000;
    while (!disposed && ticket === covering && !drawn() && performance.now() - start < limit) await wait(50);
    // Fallback only: a battle that never reported ready still waits (briefly) for something to be mounted before the lift.
    if (kind === 'dark' && !drawn()) while (!disposed && ticket === covering && !session()?.childElementCount && performance.now() - start < limit + 2000) await wait(50);
    await nextFrames(); await wait(kind === 'green' ? 350 : 150);
    if (!disposed && ticket === covering) void setCover(kind, false, 500);
  }

  const worldFor = (id: string): ExteriorWorld => {
    if (id === PLUTO) return { id: PLUTO };
    const campaign = controller.campaigns.find(item => item.id === id);
    return { id, appearance: campaign?.appearance ?? DEFAULT_PLANET };
  };

  void import('./menu-ship/ship-scene.js').then(async ({ createShipScene }) => {
    if (disposed) return;
    scene = createShipScene(view);
    // A planet or globe close-up sits in the screen's free area: under the top bar, above (portrait) or beside
    // (landscape) the pane. Measured live, so the framing follows the card's real size; held still during a jump.
    let lensArea: { left: number; top: number; right: number; bottom: number } | null = null;
    scene.setLensArea(() => {
      if (jumping) return lensArea;
      const box = view.getBoundingClientRect();
      if (!box.width || !box.height) return null;
      const area = { left: 0, top: 0, right: box.width, bottom: box.height };
      const bar = ui.querySelector('.ship-bar')?.getBoundingClientRect();
      const pane = ui.querySelector('.bridge-card, .ship-panel')?.getBoundingClientRect();
      if (pane && pane.height) {
        if (box.width > box.height && pane.left - box.left > box.width * 0.3) area.right = Math.min(area.right, pane.left - box.left);
        else area.bottom = Math.min(area.bottom, pane.top - box.top);
      }
      if (bar && bar.height && bar.left - box.left < area.right - 1) area.top = Math.max(area.top, bar.bottom - box.top);
      return (lensArea = area);
    });
    scene.on('arrived', () => { phase = 'room'; fadeNext = true; menuShownAt = performance.now() + ROOM_MENU_DELAY_MS; render(); });
    scene.on('left', () => { phase = 'title'; fadeNext = true; closeCard(); render(); });
    scene.on('select', selection => {
      // A tap outside a site marker can still hit its projected label.
      let { kind, id } = selection;
      if (!id) {
        const label = [...labels.querySelectorAll<HTMLElement>('.bridge-label[data-map-kind="site"]:not([data-off])')].find(item => {
          const r = item.getBoundingClientRect();
          return selection.x >= r.left && selection.x <= r.right && selection.y >= r.top && selection.y <= r.bottom;
        });
        if (label) { kind = label.dataset.mapKind as 'body' | 'site'; id = label.dataset.mapId!; }
      }
      void select(kind, id, selection.token);
    });
    scene.on('targets', targets => { placeLabels(targets); placeStations(targets); reticle.update(targets); });
    scene.on('station', id => void openStation(id));
    scene.on('pose', pose => {
      const route = lastState?.navigation.current.route;
      if (pose && route && 'planetId' in route) globePoses.set(route.planetId, pose);
    });
    if (lastState) scene.setWorld(worldFor(lastState.bridge.location));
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
    const state = controller.state;
    if (state.screen === 'home') updateMap(state, bridgeBodies(controller, state, visited), undefined, undefined);
    phase = 'entering'; render();
  }
  function closeStation() {
    settings = false; station = undefined; stationOpen = false; fadeNext = true; render();
  }
  function leave() {
    if (settings) { closeStation(); return; }
    if (phase !== 'room' || jumping || !scene?.leaveCommand()) return;
    phase = 'leaving'; render();
  }
  async function back() {
    if (settings) { closeStation(); return; }
    if (jumping || station && !stationOpen) return;
    const route = controller.state.navigation.current.route;
    // On a globe the pane is always there: Back (or its ×) leaves the planet for the table.
    if (card && 'planetId' in route) { closeCard(); await leavePlanet(); return; }
    // A preview card, a capture receipt or a dialog closes before anything navigates.
    if (controller.closeModal()) return;
    if (travelFailed) { travelFailed = undefined; render(); return; }
    if ('planetId' in route) { await leavePlanet(); return; }
    if (lastState?.screen === 'home') leave();
    else {
      fadeNext = true;
      if (await controller.back() === 'root' && controller.state.screen !== 'home') await controller.navigate('home');
    }
  }
  /** Globe -> system table; the camera eases back out to the room (the ship stays where it is). */
  async function leavePlanet() {
    fadeNext = true;
    await controller.navigate('home');
  }
  /** A tap on a workstation: fly the camera to it, then open its menu (the Hangar fades into its own screen). */
  async function openStation(id: StationId, keyboard = false) {
    const state = controller.state;
    if (disposed || !scene || jumping || phase !== 'room' || settings || station || state.busy || state.screen !== 'home' || card || travelFailed) return;
    station = id; stationOpen = false; render();
    const arrived = await scene.focusStation(id);
    if (disposed || station !== id) return;
    if (!arrived) { station = undefined; render(); return; }
    if (id === 'hangar') {
      await enterHangar(id);
      if (controller.state.screen !== id) { station = undefined; render(); }
      return;
    }
    fadeNext = true;
    if (id === 'settings') { stationOpen = settings = true; render(); checkPin(); return; }
    await controller.navigate(id);
    if (disposed || station !== id) return;
    if (controller.state.screen === id) stationOpen = true; else station = undefined;
    render();
    if (keyboard && id === 'income' && stationOpen) ui.querySelector<HTMLButtonElement>('[data-back]')?.focus({ preventScroll: true });
  }
  async function enterHangar(id: 'squads' | 'hangar') {
    closeCard();
    await setCover('green', true, 280);
    await controller.navigate(id);
    if (controller.state.screen !== id) void setCover('green', false, 400);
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
  /**
   * Armory chassis and ability purchases get the recruit buttons' feedback: the press flash on tap, then a cha-ching
   * and a flash on the result once saved (the bought ability's Unlocked label replaces its button), or the denied burp.
   */
  async function purchase(button: HTMLButtonElement, buy: () => Promise<void>, result: () => Element | null) {
    flash(button);
    await buy();
    if (disposed) return;
    if (controller.state.error) { playDeniedSound(); flash(result()); return; }
    playPurchaseSound();
    flash(result());
  }
  /** Deploy: the one live launch action. The dark wipe covers the bridge until the battle's first frame. */
  async function startMission(mode: MissionMode) {
    const route = controller.state.navigation.current.route;
    if (route.id !== 'mission-details' || jumping) return;
    await setCover('dark', true, 350);
    await controller.openMission(mode, { campaignId: route.planetId, levelId: route.missionId });
    if (controller.state.screen !== 'mission') void setCover('dark', false, 300);
  }

  // ---- The map: selection, preview cards and travel ----
  function closeCard() {
    if (!card) return;
    const { unregister } = card; card = undefined; unregister();
    if (!disposed) render();
  }
  function openCard(kind: 'body' | 'site', id: string) {
    if (card?.id === id && card.kind === kind) return;
    if (card) { card.unregister(); card = undefined; }
    const entry = { kind, id, unregister: () => {} };
    entry.unregister = controller.registerModal(() => { if (card === entry) { card = undefined; render(); } });
    card = entry;
    travelFailed = undefined;
    render();
  }
  /** A tap on the table, or a label: `kind`/`id` of what was hit (nothing: an empty spot), against map view `token`. */
  async function select(kind: 'body' | 'site' | null, id: string | null, token: number | undefined) {
    const state = controller.state;
    if (disposed || jumping || phase !== 'room' || settings || state.busy || token !== mapToken) return;
    if (!['home', 'campaign'].includes(state.screen)) return;
    const route = state.navigation.current.route;
    if (kind === 'body' && id) {
      const body = bridgeBodies(controller, state, visited).find(item => item.id === id);
      // The planet the ship is already above: straight to its globe and mission pane, no jump.
      if (body?.here && body.kind !== 'home' && canTravel(controller, state, id)) { closeCard(); fadeNext = true; await controller.travel(id); return; }
      // A locked world still opens its preview (with the reason), but the tap sounds refused.
      if (body?.campaign && !canTravel(controller, state, id)) playDeniedSound();
      openCard('body', id);
    }
    else if (kind === 'site' && id && 'planetId' in route) {
      if (route.id === 'mission-details' && route.missionId === id) return;
      const site = bridgeSites(controller, state, route.planetId).find(item => item.id === id);
      siteSwitch++;
      try {
        if (site?.status === 'won') { // inspect only: no route, no Deploy
          if (route.id === 'mission-details' && await controller.back() !== 'back') return;
          scene?.focusSite(id); openCard('site', id); return;
        }
        if (card) closeCard();
        // One preview at a time: replace an open one, so Back still leads straight to the table.
        if (route.id === 'mission-details' && await controller.back() !== 'back') return;
        await controller.open({ id: 'mission-details', planetId: route.planetId, missionId: id });
      } finally { siteSwitch--; if (!disposed) render(); }
    } else if (card && !('planetId' in route)) closeCard(); // a tap off the planet closes its preview
  }
  /** Open the pane for a globe: the first ready site (authored order), else the first site's completed card. */
  async function openFirstSite(planetId: string) {
    const state = controller.state, route = state.navigation.current.route;
    if (route.id !== 'planet' || route.planetId !== planetId || card || state.busy) return;
    const sites = bridgeSites(controller, state, planetId);
    const site = sites.find(item => item.status === 'ready') ?? sites[0];
    if (!site) return;
    siteSwitch++;
    try {
      scene?.focusSite(site.id);
      if (site.status === 'ready') await controller.open({ id: 'mission-details', planetId, missionId: site.id });
      else openCard('site', site.id);
    } finally { siteSwitch--; }
  }
  function ensureSitePane(state: FrontendState) {
    const route = state.navigation.current.route;
    if (autoSite || route.id !== 'planet' || card || jumping || state.busy || siteSwitch || phase !== 'room') return;
    autoSite = true;
    void wait(0).then(() => openFirstSite(route.planetId)).finally(() => { autoSite = false; });
  }
  /** Confirm Attack / Travel / Return Home: jump first, then tell the controller where the ship is. */
  async function travelTo(target: string) {
    const state = controller.state, from = state.bridge.location;
    if (jumping || !scene || state.busy || !canTravel(controller, state, target)) return;
    travelFailed = undefined;
    if (target === from) { // already here: open the globe without travelling
      closeCard();
      if (target !== PLUTO) { fadeNext = true; await controller.travel(target); }
      return;
    }
    if (target !== PLUTO) journey.checkpoint('destination_confirmed', { campaign_id: target });
    // From a planet's preview (Attack / Travel) the jump plays where the camera is, on the planet; its card stays up until the view stretches, and the mission pane opens once it lands.
    // Otherwise the scene leaves any close-up and faces the windows, and the jump plays outside the ship. Jumping is set
    // first so closing the card doesn't move the camera itself, and the view is the whole screen (no pane) while it plays.
    const stay = card?.kind === 'body' && target !== PLUTO;
    jumpInPlace = stay; jumpCard = stay;
    jumping = true;
    if (!stay) closeCard();
    render();
    playJumpSound(3);
    // At the white-out's peak (the view fully covered) the ship arrives and the table becomes the new world's globe. Once
    // the ship is out the other side and the new world is in the windows, render() below moves in on the globe and opens
    // the first mission's pane.
    const arrived = await scene.jump(worldFor(target), { stay: jumpInPlace, onPunch: () => {
      if (disposed || !jumpCard) return;
      jumpCard = false; closeCard();
    }, onPeak: async () => {
      if (disposed) return;
      fadeNext = true;
      await controller.travel(target);
    }, onBurst: playJumpBurst });
    if (disposed) return;
    jumping = false; jumpInPlace = false; jumpCard = false;
    if (card?.kind === 'body') closeCard();
    if (!arrived || controller.state.bridge.location !== target) {
      // Travel was refused (or interrupted): put the windows back where the ship really is and offer Retry.
      travelFailed = target;
      void scene?.jump(worldFor(controller.state.bridge.location), { quick: true });
    } else visited.add(target);
    render();
  }
  /** Focus cycling: turn the globe to the next site (authored order) and open its preview. */
  async function nextSite(sites: BridgeSite[]) {
    const route = controller.state.navigation.current.route;
    if (!('planetId' in route) || !sites.length) return;
    const selected = route.id === 'mission-details' ? route.missionId : card?.kind === 'site' ? card.id : undefined;
    const current = sites.findIndex(site => site.id === selected);
    const next = sites[(current + 1) % sites.length];
    scene?.focusSite(next.id);
    await select('site', next.id, mapToken);
  }

  // Label positions follow the scene every frame; their content changes only with the map data.
  let labelTargets: MapTargets | undefined;
  function placeLabels(targets: MapTargets) {
    labelTargets = targets;
    if (labels.hidden) return;
    const boxes: { l: number; t: number; r: number; b: number }[] = [];
    const items = [...labels.children] as HTMLElement[];
    const byId = new Map(targets.list.map(target => [`${target.kind}:${target.id}`, target]));
    // Nearest first, so a label in front keeps its place and one behind it moves or hides.
    const order = items.map(item => ({ item, target: byId.get(`${item.dataset.mapKind}:${item.dataset.mapId}`) }))
      .sort((a, b) => (a.target?.depth ?? 9) - (b.target?.depth ?? 9));
    for (const { item, target } of order) {
      if (!target || !target.visible || targets.moving || targets.token !== mapToken) { item.dataset.off = ''; continue; }
      if (target.kind === 'body') {
        delete item.dataset.off;
        const diameter = Math.round(Math.max(44, (target.radius - 11) * 2));
        item.style.width = item.style.height = `${diameter}px`;
        item.style.transform = `translate(${Math.round(target.x - diameter / 2)}px, ${Math.round(target.y - diameter / 2)}px)`;
        continue;
      }
      const w = item.offsetWidth, h = item.offsetHeight;
      const x = Math.max(4, Math.min(labels.clientWidth - w - 4, Math.round(target.labelX - w / 2)));
      let y = Math.round(target.labelY - h);
      const overlaps = (top: number) => boxes.some(box => x < box.r && x + w > box.l && top < box.b && top + h > box.t);
      if (overlaps(y)) y = !overlaps(y - h - 2) ? y - h - 2 : !overlaps(y + h + 2) ? y + h + 2 : NaN;
      if (Number.isNaN(y)) { item.dataset.off = ''; continue; }
      boxes.push({ l: x, t: y, r: x + w, b: y + h });
      delete item.dataset.off;
      const transform = `translate(${x}px, ${y}px)`;
      if (item.style.transform !== transform) item.style.transform = transform;
    }
  }
  /** Workstation buttons: the keyboard and screen-reader route to the menus (taps go through to the room, like labels).
   * On screen: an invisible box over the console's screen. Off screen (the camera orbits the table): parked out of
   * sight but still focusable, so the keyboard route never depends on where the camera happens to be. */
  function placeStations(targets: MapTargets) {
    if (stationButtons.hidden) return;
    for (const target of targets.stations ?? []) {
      const button = stationButtons.querySelector<HTMLElement>(`[data-station="${target.id}"]`);
      if (!button) continue;
      if (targets.moving) { button.dataset.off = ''; continue; }
      delete button.dataset.off;
      const onScreen = target.visible && !target.side;
      const transform = onScreen ? `translate(${Math.round(target.x - 40)}px, ${Math.round(target.y - 24)}px)` : 'translate(-200px, -200px)';
      if (button.style.transform !== transform) button.style.transform = transform;
    }
  }
  /** The camera's close-up follows the menu: a workstation, a planet's globe, a planet's preview, or the room. */
  function lensFor(state: FrontendState): 'station' | 'globe' | 'body' | undefined {
    if (phase !== 'room' || !isMenuScreen(state.screen)) return undefined;
    if (station) return 'station';
    if ('planetId' in state.navigation.current.route) return 'globe';
    if (card?.kind === 'body' || (jumping && jumpInPlace)) return 'body'; // an in-place jump keeps the planet's framing
    return undefined;
  }
  function syncLens(state: FrontendState) {
    if (!scene || jumping || phase !== 'room' || !isMenuScreen(state.screen)) return;
    const kind = lensFor(state);
    if (kind === 'station') {
      if (stationOpen) void scene.focusStation(station!);
    }
    else if (kind === 'globe') void scene.focusGlobe();
    else if (kind === 'body') void scene.focusBody(card!.id);
    else void scene.focusBody(null);
  }
  /** The map's view data for the scene, from the controller's state (rebuilt only when it changes). */
  function updateMap(state: FrontendState, bodies: BridgeBody[], sites: BridgeSite[] | undefined, planetId: string | undefined) {
    const route = state.navigation.current.route;
    const selectedId = planetId ? (route.id === 'mission-details' ? route.missionId : card?.kind === 'site' ? card.id : undefined)
      : card?.kind === 'body' ? card.id : undefined;
    const key = JSON.stringify([bodies.map(b => [b.id, b.status, b.here]), planetId, sites?.map(s => [s.id, s.status]), selectedId, state.bridge.location]);
    if (key === mapKey) return;
    mapKey = key; mapToken++;
    // Campaign worlds can be tapped for a preview even when travel is locked, but only open ones get the aim hint, and
    // never the one the ship is already at.
    reticle.setPlanets(bodies.filter(body => body.campaign && !body.here && canTravel(controller, state, body.id)).map(body => body.id));
    const planet = planetId ? bodies.find(body => body.id === planetId) : undefined;
    const mapView: MapView = Object.freeze({
      token: mapToken, mode: planet && sites ? 'globe' as const : 'system' as const, location: state.bridge.location, selectedId,
      bodies: bodies.map(({ id, kind, label, status, appearance }) => ({ id, kind, label, status, appearance })),
      ...(planet && sites ? { globe: { id: planet.id, appearance: planet.appearance, pose: globePoses.get(planet.id),
        sites: sites.map(({ id, label, status, lat, lon }) => ({ id, label, status, lat, lon })) } } : {}),
    });
    scene?.setMap(mapView);
  }
  function renderLabels(bodies: BridgeBody[], sites: BridgeSite[] | undefined, show: boolean) {
    labels.hidden = !show;
    if (!show) { labelKey = ''; labels.replaceChildren(); return; }
    const html = sites
      ? sites.map(site => `<button type="button" class="bridge-label" data-map-kind="site" data-map-id="${safe(site.id)}" data-status="${site.status}" data-off
          aria-label="${safe(`${site.label}, ${site.statusLabel}`)}">${GLYPHS[site.status]}<span>${safe(site.label)}</span></button>`).join('')
      : bodies.map(body => `<button type="button" class="bridge-label" data-map-kind="body" data-map-id="${safe(body.id)}" data-status="${body.status}" data-off
          aria-label="${safe(`${body.label}, ${body.statusLabel}${body.here ? ', ship is here' : ''}`)}"></button>`).join('');
    if (html === labelKey) return;
    labelKey = html;
    labels.innerHTML = html;
    if (labelTargets) placeLabels(labelTargets);
  }
  // Label buttons are the keyboard and screen-reader route (Enter or Space); touches and clicks pass through them to the
  // table, which tells taps from drags and reports a tap on a label's box (above).
  labels.addEventListener('click', event => {
    const button = (event.target as Element).closest<HTMLButtonElement>('.bridge-label');
    if (button) void select(button.dataset.mapKind as 'body' | 'site', button.dataset.mapId!, mapToken);
  }, { signal: events.signal });
  // Keyboard focus on a far-side site turns the globe to it.
  labels.addEventListener('focusin', event => {
    const button = (event.target as Element).closest<HTMLButtonElement>('.bridge-label[data-map-kind="site"]');
    if (button) scene?.focusSite(button.dataset.mapId!);
  }, { signal: events.signal });

  element.addEventListener('click', event => {
    const button = (event.target as Element).closest<HTMLButtonElement>('button');
    // On the title screen a click or tap anywhere (not on another control) is the Start button.
    if (phase === 'title' && !isBooting() && !dialog.open && (!button || button.dataset.start !== undefined)) { start(); return; }
    if (!button || button.disabled || !element.contains(button)) return;
    if (button.closest('dialog, .game-audio, .bridge-labels')) return;
    if (button.closest('.bridge-stations') && !button.dataset.station) return;
    const data = button.dataset;
    if (data.dismissIncome !== undefined) controller.dismissIncome();
    else if (data.start !== undefined) start();
    else if (data.back !== undefined) void back();
    else if (data.go === 'armory') { closeCard(); fadeNext = true; void controller.navigate('armory'); }
    else if (data.continue !== undefined) { fadeNext = true; void controller.continueCampaign(); }
    else if (data.go === 'squads' || data.go === 'hangar') void enterHangar(data.go);
    else if (data.go === 'settings') { closeCard(); settings = true; fadeNext = true; render(); checkPin(); }
    else if (data.station) void openStation(data.station as StationId, event.detail === 0);
    else if (data.pin !== undefined) void addToHomeScreen().then(checkPin);
    else if (data.go === 'simulator') void controller.navigate('simulator');
    else if (data.resetHints !== undefined) hints.reset();
    else if (data.closeCard !== undefined) { if (card?.kind === 'site') void back(); else closeCard(); }
    else if (data.closeSite !== undefined) void leavePlanet();
    else if (controller.state.busy || jumping) return;
    else if (data.travel) void travelTo(data.travel);
    else if (data.nextSite !== undefined && lastState) {
      const route = lastState.navigation.current.route;
      if ('planetId' in route) void nextSite(bridgeSites(controller, lastState, route.planetId));
    } else if (data.launch === 'live') void startMission('live');
    else if (data.resetProfile !== undefined) confirmResetProfile(dialog, controller, () => {
      hints.reset(); visited.clear(); globePoses.clear(); closeStation();
    });
    else if (data.recruit) void recruit(Number(data.recruit));
    else if (data.buyCredits) { flash(button); void controller.buyCredits(data.buyCredits); }
    else if (data.buyVehicle) {
      const key = data.buyVehicle;
      void purchase(button, () => controller.buyVehicle(key), () => ui.querySelector(`[data-buy-vehicle="${key}"]`));
    }
    else if (button.hasAttribute('data-assign-walker')) {
      const scope = button.parentElement!, value = (name: string) => scope.querySelector<HTMLSelectElement>(`[data-walker-${name}]`)!.value;
      const chassis = value('chassis');
      void controller.assignWalker([Number(value('driver')), Number(value('gunner'))], chassis ? Number(chassis) : undefined);
    } else if (data.releaseWalker) void controller.assignWalker([], Number(data.releaseWalker));
    else {
      const offer = ARMORY.find(item => item.id === data.unlock);
      if (offer) void purchase(button, () => controller.unlock(offer.id),
        () => ui.querySelector(`[data-unlocked="${offer.id}"]`) ?? ui.querySelector(`[data-unlock="${offer.id}"]`));
    }
  }, { signal: events.signal });
  // Escape on a menu screen is the on-screen Back button; battles and the hangar keep the controller's Back.
  document.addEventListener('keydown', event => {
    if (event.code !== 'Escape' || event.repeat || element.closest('[hidden]') || dialog.open) return;
    if (!lastState || !isMenuScreen(lastState.screen)) return;
    event.preventDefault(); event.stopImmediatePropagation();
    void back();
  }, { capture: true, signal: events.signal });

  const bar = (title: string, state: FrontendState, money = true, subtitle = '') => `<header class="ship-bar">
    <button type="button" class="holo" data-back aria-label="Back">‹ Back</button><h1>${safe(title)}${subtitle ? `<small>${subtitle}</small>` : ''}</h1>
    ${money ? `<span class="ship-money">${credits(state.save.army.credits)}</span>` : ''}</header>
    <p class="ship-error" role="alert" ${state.error ? '' : 'hidden'}>${safe(state.error ?? '')}</p>`;

  /** The bridge's map screen: what the table shows, a preview card, and the compact dock. */
  function bridgeBody(state: FrontendState) {
    const route = state.navigation.current.route;
    const planetId = 'planetId' in route ? route.planetId : undefined;
    const bodies = bridgeBodies(controller, state, visited);
    const sites = planetId ? bridgeSites(controller, state, planetId) : undefined;
    updateMap(state, bodies, sites, planetId);
    const location = state.bridge.location, here = locationName(controller, location);
    const title = planetId ? locationName(controller, planetId) : 'Command & Control';
    const subtitle = jumping ? 'Jumping…' : planetId ? `${sites!.filter(site => site.status === 'won').length} of ${sites!.length} sites won`
      : `${SHIP_GLYPH} Above ${safe(here)}`;
    let panel = '';
    const siteId = route.id === 'mission-details' ? route.missionId : card?.kind === 'site' ? card.id : undefined;
    if (jumping && !jumpCard) { /* no pane while the jump plays; the mission pane opens once it lands */ }
    else if (siteId && sites) {
      const site = sites.find(item => item.id === siteId);
      if (site && route.id === 'mission-details' && focusedRoute !== routeKey(route)) { focusedRoute = routeKey(route); scene?.focusSite(site.id); }
      panel = site ? `<section class="bridge-card holo" aria-label="${safe(site.label)}">
        <header><h2>${GLYPHS[site.status]}${safe(site.label)}</h2><span class="bridge-status" data-status="${site.status}">${safe(site.statusLabel)}</span>
          <button type="button" class="bridge-close" ${route.id === 'mission-details' ? 'data-close-site' : 'data-close-card'} aria-label="Close">×</button></header>
        <div class="bridge-card-body"><div class="campaign-block">${site.details}</div>
        ${site.status === 'ready'
          ? `</div><div class="ship-launch bridge-launch"><button type="button" class="holo ship-start-mission danger" data-launch="live">Deploy</button></div>`
          : '<p class="campaign-muted">Completed. This site stays on the map; it cannot be fought again.</p></div>'}</section>` : '';
    } else if (card?.kind === 'body' && !planetId) {
      const body = bodies.find(item => item.id === card!.id);
      if (body?.kind === 'uncharted') {
        panel = `<section class="bridge-card holo" data-lens="body" aria-label="${safe(body.label)}">
          <header><h2></h2><button type="button" class="bridge-close" data-close-card aria-label="Close">×</button></header>
          <div class="bridge-card-body bridge-preview">${bodyPreview(controller, state, body)}</div></section>`;
      } else if (body) {
        const open = canTravel(controller, state, body.id);
        const action = body.kind === 'home'
          ? (body.here ? '<p class="campaign-muted">The ship is here.</p>' : `<button type="button" class="holo ship-start-mission" data-travel="${PLUTO}">Return Home</button>`)
          : !open ? `<p class="bridge-locked">${GLYPHS.locked}${lockedReason(controller)}</p>`
          : body.here ? `<button type="button" class="holo ship-start-mission" data-travel="${safe(body.id)}">Open globe</button>`
          : `<button type="button" class="holo ship-start-mission${body.status === 'captured' ? '' : ' danger'}" data-travel="${safe(body.id)}">${body.status === 'captured' ? 'Travel' : 'Attack'}</button>`;
        panel = `<section class="bridge-card holo" data-lens="body" aria-label="${safe(body.label)}">
          <header><h2>${GLYPHS[body.status]}${safe(body.label)}</h2><span class="bridge-status" data-status="${body.status}">${safe(body.statusLabel)}${body.here ? ' · Ship here' : ''}</span>
            <button type="button" class="bridge-close" data-close-card aria-label="Close">×</button></header>
          <div class="bridge-card-body bridge-preview">${bodyPreview(controller, state, body)}</div>
          <div class="bridge-actions">${action}<button type="button" class="holo" data-close-card>Cancel</button></div></section>`;
      }
    } else if (travelFailed) {
      panel = `<section class="bridge-card holo" role="alert"><p>Couldn't jump to ${safe(locationName(controller, travelFailed))}. The ship is still above ${safe(here)}.</p>
        <div class="bridge-actions"><button type="button" class="holo ship-start-mission" data-travel="${safe(travelFailed)}">Retry</button><button type="button" class="holo" data-back>Cancel</button></div></section>`;
    } else if (!planetId && !bodies.some(body => body.kind === 'planet')) {
      panel = '<section class="bridge-card holo"><p>No worlds are charted yet. New campaigns will appear on this table.</p></section>';
    }
    const dock = planetId && sites && sites.length > 1 && !jumping
      ? '<nav class="ship-main-menu bridge-dock" aria-label="Mission sites"><button type="button" class="holo" data-next-site aria-label="Next site">Next site ›</button></nav>'
      : '';
    return { html: `${bar(title, state, true, subtitle)}${jumping ? '' : incomeNotice(state)}<div class="bridge-space"></div>${panel}${dock}`, bodies, sites };
  }

  function render(state = lastState) {
    if (!state || disposed) return;
    lastState = state;
    const inMenu = isMenuScreen(state.screen);
    const fromMenu = lastScreen !== '' && isMenuScreen(lastScreen);
    if (state.screen !== lastScreen) {
      // Leaving the menu for the hangar or a battle: keep the cover up until that screen has drawn.
      if (isHangarSession(state.screen)) void revealWhenDrawn('green');
      else if (state.screen === 'mission' || state.screen === 'simulator') void revealWhenDrawn('dark');
      else if (inMenu && lastScreen && !fromMenu) { // back from the hangar (green) or a mission (dark)
        const kind = isHangarSession(lastScreen) ? 'green' : 'dark';
        // Back from the hangar lands on the table: the camera leaves the Hangar workstation under the cover.
        if (isHangarSession(lastScreen) && station === 'hangar') { station = undefined; stationOpen = false; void scene?.focusStation(null, { seconds: 0 }); }
        covering++; cover.style.setProperty('--cover-ms', '0ms'); cover.dataset.kind = kind; cover.toggleAttribute('data-on', true);
        void nextFrames().then(() => wait(120)).then(() => { if (!disposed) void setCover(kind, false, 500); });
      }
      fadeNext = true; lastScreen = state.screen;
    }
    const route = state.navigation.current.route;
    if (routeKey(route) !== lastRoute) {
      lastRoute = routeKey(route);
      if (card) { const { unregister } = card; card = undefined; unregister(); } // a preview belongs to the route it opened on
      if (route.id !== 'mission-details') focusedRoute = '';
    }
    if ((station === 'armory' || station === 'income') && stationOpen && state.screen !== station) { station = undefined; stationOpen = false; }
    // The windows always show where the ship is (outside a jump, which swaps them itself).
    if (!jumping) scene?.setWorld(worldFor(state.bridge.location));
    if ('planetId' in route) visited.add(state.bridge.location);
    scene?.setActive(inMenu);
    if (!inMenu) {
      reticle.setPaused(true);
      observedMenu = ''; ui.replaceChildren(); ui.dataset.key = ''; dim.removeAttribute('data-on'); renderLabels([], undefined, false);
      showHints(undefined, state); return;
    }
    let html = '', map: ReturnType<typeof bridgeBody> | undefined;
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
    } else if (phase === 'room' && (state.screen === 'home' || state.screen === 'campaign') && settings) {
      html = `${bar('Settings', state, false)}<section class="ship-panel ship-panel-fill holo"><h2>Audio</h2><div data-audio></div>
        ${canPin ? '<h2>Home screen</h2><button type="button" class="holo" data-pin>Add to Home Screen</button>' : ''}
        <h2>Training</h2><button type="button" class="holo" data-go="simulator">Combat simulator</button>
        <h2>Debug</h2><button type="button" class="holo" data-reset-hints>Reset hints</button>
        <h2>Profile</h2><button type="button" class="holo danger" data-reset-profile>Reset profile</button></section>`;
    } else if (phase === 'room' && (state.screen === 'home' || state.screen === 'campaign')) {
      const delay = Math.max(0, menuShownAt - performance.now());
      if (delay > 0) { setTimeout(() => render(), delay + 10); html = ''; }
      else { map = bridgeBody(state); html = map.html; }
    }
    // The shop fills the space under its bar and scrolls inside its own panel; the bar's Back leaves it.
    else if (phase === 'room' && state.screen === 'armory') html = `${bar('Armory', state)}<section class="ship-panel ship-panel-fill holo ship-shop" aria-label="Armory shop">${armoryMenu(controller, state)}</section>`;
    else if (phase === 'room' && state.screen === 'income') html = `${bar('Income', state)}<section class="ship-panel holo ship-income" aria-label="Planet income">${incomeMenu(controller, state)}</section>`;
    const lensKind = lensFor(state), split = !!lensKind && (!jumping || jumpInPlace); // a jump plays full screen, through the windows (unless in place)
    renderLabels(map?.bodies ?? [], map?.sites, !!map && !jumping && lensKind !== 'station');
    // The room's own menus: hinted planets and workstation buttons only on the clear table.
    const table = !!map && !split && !card && !travelFailed && !jumping && !('planetId' in route);
    stationButtons.hidden = !table;
    reticle.setPaused(!table);
    scene?.idleOrbit(table); // the camera circles the table on its own, showing the player the room turns
    // The map keeps the room clear; full-screen panels soften it behind them (beside a close-up the pane needs no dim).
    dim.toggleAttribute('data-on', phase === 'room' && html !== '' && !map && !split);
    ui.toggleAttribute('data-map', !!map);
    ui.toggleAttribute('data-split', split);
    syncLens(state);
    if (map) ensureSitePane(state);
    const scroll = ui.querySelector('.ship-panel')?.scrollTop ?? 0, key = `${state.busy}|${jumping}|${html}`;
    // While an in-place jump holds the preview up, keep its markup as it stands: rebuilding it would replay the card's entrance.
    if (ui.dataset.key !== key && !jumpCard) {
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
    ui.setAttribute('aria-busy', String(state.busy || jumping));
    // Observe actual mounted controls after arrival/delay, not the controller's shared home state.
    const shown = isBooting() ? '' : ui.querySelector('[data-start]') ? 'start_screen' : map && !('planetId' in route) ? 'map' : '';
    if (shown && shown !== observedMenu) {
      if (shown === 'start_screen') { journey.view('start_screen'); journey.checkpoint('start_screen_viewed'); }
      else { journey.view('main_menu'); journey.checkpoint('map_ready'); }
    }
    observedMenu = shown;
    showHints(!html || phase !== 'room' ? undefined : map ? (ui.querySelector('[data-launch]') ? 'MissionSelect' : 'planetId' in route ? 'Campaign' : 'MainMenu')
      : undefined, state);
    if (state.busy || jumping) for (const button of ui.querySelectorAll<HTMLButtonElement>('button:not([data-back])')) button.disabled = true;
  }

  return {
    render(state) { render(state); },
    dispose() {
      disposed = true; events.abort(); disposeAudio?.(); card?.unregister(); card = undefined; scene?.dispose(); scene = undefined;
      showHints(undefined, lastState!); removeHintBlocker();
      reticle.dispose(); cover.remove(); element.remove();
    },
  };
}
