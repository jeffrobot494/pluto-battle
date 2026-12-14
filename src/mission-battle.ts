import './holo-theme.css';
import { playDeniedSound } from './ui-sounds.ts';
import './mission.css';
import { abilityCost, castRadius } from './abilities.ts';
import { BattleAudio } from './audio.ts';
import { CreditDisplay, CreditFloats } from './credit-display.ts';
import { CAMPAIGN_PRICES } from './content.ts';
import { DeployOrders, type Spend } from './deploy-orders.ts';
import { music } from './music.ts';
import { mountAudioControls } from './audio-controls.ts';
import { BattleInput, type GroundPoint } from './battle-input.ts';
import { CONFIG } from './config.ts';
import type { Level } from './content.ts';
import { aiModel } from './ai-catalog.ts';
import { clampRank, CONTROL_STYLE_OPTIONS, isTouchControlStyle, type GameSettings, type TouchControlStyle } from './game-settings.ts';
import { justTapAbilityRadius } from './just-tap.ts';
import { deployArmy, hatchSpawn, prepareMission, stageActiveFleet, type MissionArmy, type MissionResult, type MissionSoldier, type PlayerSpawn } from './mission.ts';
import type { CockpitEvent, HatchDeploy } from './hatch-deploy.ts';
import { hatchCategories } from './deploy-categories.ts';
import { hints } from './hints.ts';
import { MissionAttempt, type AttemptRules } from './mission-attempt.ts';
import { PausedOrderMarkers } from './paused-orders.ts';
import { DeployPhase, type DeployPlan } from './mission-deploy.ts';
import { isMissionReplay, missionReplayName, recordingModels, replayedModels, type MissionReplay, type MissionReplayHeader } from './mission-replay.ts';
import { BattleRenderer } from './renderer.ts';
import { ReplayPlayer, ReplayRecorder } from './replay.ts';
import { downloadJson } from './save-file.ts';
import { ScaleZoneCue } from './scale-zone-cue.ts';
import { SoldierCard } from './soldier-card.ts';
import { UpgradeMenu } from './upgrade-menu.ts';
import { HOLD_DELAY_MS, UPGRADES, upgradeForKey, zoneRadius } from './upgrades.ts';
import type { TuningDefaults } from './tuning.ts';
import type { SquadRecord } from './squads.ts';
import { squadGoButton } from './squad-go-button.ts';

const PAUSE_ICON = '<svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true"><path d="M5 4h3v12H5zm7 0h3v12h-3z"/></svg>';
/** Milliseconds before the results open over the battlefield. */
const RESULTS_DELAY = 1500;
const VICTORY_RESULTS_DELAY = 2000;
const PLAY_ICON ='<svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true"><path d="m6 3 11 7-11 7z"/></svg>';

export interface BattleOptions {
  level: Level; army: MissionArmy;
  squads?: readonly SquadRecord[];
  /** Start the battle at once from this spawn (replays always do). Without it, the battle opens on the deploy phase. */
  spawn?: PlayerSpawn;
  /** Deployment choices for the deploy phase; edited in place, so passing the same plan to a retry keeps the zones. */
  plan?: DeployPlan;
  savePlan?: (plan: DeployPlan) => Promise<void>;
  rules?: AttemptRules;
  /** Global Game Settings: soldier AI by rank and the rank cap. */
  settings: GameSettings;
  controlStyle: TouchControlStyle;
  onControlStyleChange?: (style: TouchControlStyle) => void;
  /** Live campaign telemetry; editor playtests/replays do not install these callbacks. */
  onStarted?: () => void;
  onStartFailed?: () => void;
  onSoldiersPlaced?: (count: number) => void;
  onDeployClicked?: () => void;
  /** Saved tuning defaults (content/tuning-defaults.json) on top of DEFAULT_TUNING. */
  tuning?: TuningDefaults;
  /** Text of the HUD button that calls `leave`. */
  leaveLabel?: string;
  /**
   * How the player's troops enter: 'hatch' deploys live from the dropship cockpit (the battle is built at once, troops
   * in reserve, clock stopped until the first accepted launch); 'plan' opens the placement deploy phase. Explicit
   * spawns and replays ignore it. Default 'plan' (dev builds also honour ?ramp).
   */
  deployment?: 'hatch' | 'plan';
  /** The first complete frame (cockpit, arms and hit regions included) is on screen; the transition may lift its cover. */
  onReady?: () => void;
  /** Hatch deployment: the player set a valid landing mark (the X) for the first time in this battle. */
  onTargetSet?: () => void;
  /** Essential assets failed to load. The view offers Retry (remount) and Back to map; nothing was spent. */
  onLoadFailed?: (reason: string) => void;
  /** Campaign missions: shown on the deploy screen. A live battle that has started is left by retreating. */
  mode?: 'simulate' | 'live';
  /** Live battles: the player left a started battle. Every soldier and vehicle still on the field is lost. */
  retreat?: (result: MissionResult) => void;
  /**
   * Called once the winners have celebrated for a moment. `overlay` is an empty panel over the still-running
   * 3D scene, for the results; `replay` is the finished battle's recording, in dev builds only.
   */
  leave: () => void; finish: (result: MissionResult, replay: MissionReplay | undefined, overlay: HTMLElement) => void;
  /** Plays this recording instead of a live battle (`level`, `army` and the rest should come from its header). */
  replay?: MissionReplay;
  /** Dev builds: opens a recording on a fresh battle screen (Watch replay / Load replay file in the D panel). */
  watch?: (replay: MissionReplay) => void;
}

/** Longest the cockpit may take to load (ms) before the battle offers Retry and Back to map instead. */
const HATCH_LOAD_LIMIT = 20000;

/** Battle options that replay `replay`. */
export function replayOptions(replay: MissionReplay, rest: Pick<BattleOptions, 'leave' | 'leaveLabel' | 'watch'>): BattleOptions {
  const { level, army, spawn, settings, tuning, rules } = structuredClone(replay.header);
  return { level, army, spawn, settings, controlStyle: 'tap-to-hold', tuning, rules, replay, finish: () => {}, ...rest };
}

/**
 * Mounts a mission battle in `host`. Returns its disposer, with `back` (shared navigation) and `credits`.
 *
 * Hatch deployment can hand over to plan deployment before the first launch (the battle menu's "Plan deployment
 * instead", for squads and crewed vehicles): the cockpit is disposed and the same options are mounted again on the
 * placement screen, nothing spent.
 */
export function mountMissionBattle(host: HTMLElement, options: BattleOptions) {
  let current: ReturnType<typeof mountBattle>;
  let readyCalled = false;
  const ready = options.onReady && (() => { if (!readyCalled) { readyCalled = true; options.onReady!(); } });
  const mount = (plan: boolean) => {
    current = mountBattle(host, { ...options, onReady: ready }, plan, () => { current(); mount(true); });
  };
  mount(false);
  const dispose = () => current();
  return Object.assign(dispose, { back: () => current.back(), get credits() { return current.credits; } });
}

function mountBattle(host: HTMLElement, options: BattleOptions, forcePlan: boolean, switchToPlan: () => void) {
  const { level, army, settings, tuning, replay } = options;
  let controlStyle = options.controlStyle;
  let tapToScale = controlStyle === 'tap-to-scale', justTap = controlStyle === 'just-tap';
  const maxRadius = Math.hypot(level.width, level.length);
  const dev = import.meta.env.DEV || import.meta.env.MODE === 'browser-test';
  const rules: AttemptRules = options.rules ?? { finale: false, payout: level.victoryPayout ?? 0, nextTruck: 1, unlocks: UPGRADES.map(upgrade => upgrade.id) };
  const unlocked = new Set(rules.unlocks);
  /**
   * Hatch deployment (hatch-deploy.ts): live deployment from the dropship's cockpit replaces placement planning. The
   * battle is built at once with everyone aboard and its clock starts at the first accepted launch. `deployment:
   * 'hatch'` asks for it in any build; ?ramp forces it in dev builds. Explicit spawns and replays never use it.
   */
  const ramp = import.meta.env.DEV && new URLSearchParams(location.search).has('ramp');
  const hatchMode = !forcePlan && !options.spawn && !replay && (options.deployment === 'hatch' || ramp);
  let hatch: HatchDeploy | undefined;
  /** The cockpit's first complete frame is on screen and input is live. */
  let hatchReady = false;
  /** Builds the battle from a spawn; replays rebuild it from the same inputs. */
  function launch(spawn: PlayerSpawn) {
    // Dev builds record every live battle; the header is copied before the mission can touch its inputs.
    const header: MissionReplayHeader | undefined = dev && !replay ? {
      version: 2, kind: 'mission', ...structuredClone({ level, army, spawn, settings, rules, tuning: tuning ?? {} }), models: [],
      recordedAt: new Date().toISOString(), screen: { width: innerWidth, height: innerHeight },
    } : undefined;
    const model = replay ? replayedModels(replay.header) : header ? recordingModels(aiModel, header.models) : aiModel;
    const mission = prepareMission(level, tuning, settings);
    const made = deployArmy(mission, army, spawn, { settings, model }, rules.nextTruck);
    return { ...made, mission, attempt: replay?.header.version === 1 ? undefined : new MissionAttempt(made, army, rules, settings.justTapAbilities),
      recorder: header ? new ReplayRecorder(header, made.sim) : null };
  }
  // The deploy phase shows a prepared mission; deploying builds the battle afresh, with the same enemy layout.
  const prepared = options.spawn || hatchMode ? undefined : prepareMission(level, tuning, settings);
  if (prepared) stageActiveFleet(prepared, army);
  const hatchBattle = hatchMode ? launch(hatchSpawn()) : undefined;
  let { sim, soldiers, attempt, recorder, squadOrders } = hatchBattle ?? (options.spawn ? launch(options.spawn)
    : { sim: prepared!.sim, soldiers: new Map<number, MissionSoldier>(), attempt: undefined, recorder: null as ReplayRecorder<MissionReplayHeader> | null, squadOrders: new Map<string, number[]>() });
  const player = replay ? new ReplayPlayer(replay, sim, () => {}) : null;
  host.innerHTML = `<main id="battle-app" class="mission-battle">
    <header class="mission-hud">
      <button type="button" data-back hidden></button>
      <div class="mission-counts"><span data-allies></span></div>
    </header>
    <div id="viewport" aria-label="Battlefield" tabindex="0"><p class="mission-aim" data-aim hidden></p>
      <button type="button" class="mission-cancel-zone" data-cancel-zone hidden>Cancel zone</button></div>
    <p class="mission-fleet-warning" role="status" data-fleet-warning hidden></p>
    <button type="button" class="mission-pause" data-pause aria-label="Pause battle" title="Pause battle" aria-pressed="false">${PAUSE_ICON}</button>
    ${hatchMode ? '<button type="button" class="mission-supplies" data-hatch-supplies aria-expanded="false" hidden>Supplies</button>' : ''}
    <dialog class="mission-dialog" aria-label="Battle menu" data-menu></dialog>
    <div class="mission-result" data-result hidden></div>
    ${options.mode ? `<p class="mission-mode" data-mission-mode="${options.mode}">${options.mode === 'live' ? 'Live' : 'Simulated'}</p>` : ''}
    ${dev ? `<aside id="diagnostics" hidden aria-label="Developer tools">
      <div class="panel-heading"><span>FIELD DIAGNOSTICS</span><button type="button" data-dev-close aria-label="Close diagnostics">×</button></div>
      <dl id="metrics"></dl>
      ${player ? `<div class="settings"><label>Replay speed <select data-replay-speed>${[0.5, 1, 2, 4, 8].map(s => `<option value="${s}"${s === 1 ? ' selected' : ''}>${s}×</option>`).join('')}</select></label>
        <button type="button" data-replay-camera aria-pressed="true">Player camera</button></div>` : ''}
      <div class="settings"><button type="button" data-replay-save>Save replay file</button>
        ${options.watch ? `<button type="button" data-replay-watch>${player ? 'Restart replay' : 'Watch replay'}</button><button type="button" data-replay-load-button>Load replay file</button><input data-replay-load type="file" accept=".json,application/json" hidden>` : ''}</div>
      <p data-replay-status role="status">${player ? 'Playing a mission replay. Your inputs do not change it.' : 'Every playtest battle is recorded. Watching a replay ends this battle.'}</p>
    </aside>` : ''}
  </main>`;
  const app = host.querySelector<HTMLElement>('#battle-app')!;
  // The cockpit's console holds LAUNCH at the bottom left: its pause button moves up, under the sound control.
  app.classList.toggle('hatch-mode', hatchMode);
  const find = <T extends HTMLElement = HTMLElement>(selector: string) => app.querySelector<T>(selector)!;
  const fleetWarnings = hatchBattle?.assignmentIssues ?? prepared?.placedFleet?.warnings ?? [];
  const fleetNotice = find('[data-fleet-warning]');
  fleetNotice.textContent = fleetWarnings.length ? fleetWarnings[0] + (fleetWarnings.length > 1 ? ` (+${fleetWarnings.length - 1})` : '') : '';
  fleetNotice.title = fleetWarnings.join('\n'); fleetNotice.hidden = !fleetWarnings.length;
  const renderer = new BattleRenderer(find('#viewport'), sim.tuning);
  const audio = new BattleAudio(renderer.camera);
  music.setContext('mission');
  const listeners = new AbortController();
  const pause = find<HTMLButtonElement>('[data-pause]');
  let frame = 0, lastFrame = 0, accumulator = 0, lastHud = -Infinity, fps = 0;
  let paused = false, disposed = false, showResultsAt = 0, result: MissionResult | undefined, shown = false;
  let hold: { point: GroundPoint; at: number } | undefined;
  /** `troops`: a deploy zone for soldiers, not a purchase. */
  let scale: { point: GroundPoint; radius: number; limit: number; count?: number; resized: boolean; wheelUntil: number; troops: boolean } | undefined;

  /** The player's credits beside the troop count; see CreditDisplay for the spending-feedback hooks. */
  const credits = new CreditDisplay();
  const floats = new CreditFloats(find('#viewport'));
  const project = (x: number, y: number, z: number) => renderer.worldScreen(x, y, z);
  // Every change flashes the total; spending also chimes (kill rewards stay quiet: they come too often).
  credits.onChange = (next, previous) => { credits.flash(); if (next < previous) audio.cue('purchase'); };
  /** Floating "−N" over each soldier a purchase equipped, cascading so a packed group's costs stay readable. */
  const showSpends = (spends: readonly Spend[]) => spends.forEach(({ cost, at }, n) => floats.atWorld(-cost, at, project, Math.min(n, 8) * 70));
  const dialog = find<HTMLDialogElement>('[data-menu]');
  find('[data-back]').textContent = 'Menu';
  const card = new SoldierCard(find('#viewport'), () => inspect(0), id => deploy ? deploy.preview.records.get(id) : soldiers.get(id));
  const menu = new UpgradeMenu(app, upgrade => {
    // While a purchase is armed on the deploy screen, taps buy: the placement pins step aside so they cannot be hit by mistake.
    app.classList.toggle('deploy-buying', !!upgrade);
    input?.cancel();
    finishScale(false);
    if (upgrade) inspect(0);
    updateTiles();
  }, id => unlocked.has(id), true);
  menu.onDenied = playDeniedSound;
  let deploy: DeployPhase | undefined;
  const goLayer = document.createElement('div');
  goLayer.className = 'squad-go-layer';
  find('#viewport').append(goLayer);
  const goButtons = new Map<string, HTMLButtonElement>();
  function drawGoOrders() {
    if (!squadOrders.size) return;
    const viewport = find('#viewport').getBoundingClientRect();
    const equipment = find('.mission-equipment').getBoundingClientRect();
    const abilities = find('.mission-abilities').getBoundingClientRect();
    const hud = find('.mission-hud').getBoundingClientRect();
    for (const [id, ids] of squadOrders) {
      const slots = ids.map(id => sim.byId.get(id)).filter((i): i is number => i !== undefined && sim.hp[i] > 0 && !!sim.waitingForGo[i]);
      if (!slots.length) { goButtons.get(id)?.remove(); goButtons.delete(id); squadOrders.delete(id); continue; }
      let button = goButtons.get(id);
      if (!button) {
        const name = options.squads?.find(s => s.id === id)?.name ?? 'squad';
        button = squadGoButton(`Go ${name}`);
        button.dataset.squadGo = id;
        button.addEventListener('click', () => {
          if (player || paused || shown || dialog.open || sim.result !== 'running') return;
          sim.queue({ type: 'squadGo', ids });
          goButtons.get(id)?.remove(); goButtons.delete(id); squadOrders.delete(id);
        }, { signal: listeners.signal });
        goButtons.set(id, button); goLayer.append(button);
      }
      const average = (values: Float32Array | Float64Array) => slots.reduce((sum, i) => sum + values[i], 0) / slots.length;
      const point = renderer.worldScreen(average(sim.x), average(sim.y) + 1.8, average(sim.z));
      button.hidden = !point || shown || sim.result !== 'running';
      button.disabled = !!player || paused || dialog.open;
      if (point) {
        // Keep a waiting squad's order reachable above the purchase controls.
        let x = Math.max(24, Math.min(viewport.width - 24, point.x));
        const top = hud.bottom - viewport.top + 48;
        // A bar with nothing unlocked has an empty 0×0 box at the corner: there is nothing to keep clear of.
        const onScreen = (box: DOMRect) => !menu.element.hidden && box.width > 0 && box.height > 0;
        const bottom = (onScreen(equipment) ? equipment.top - viewport.top : viewport.height) - 6;
        const y = Math.max(top, Math.min(bottom, point.y));
        if (onScreen(abilities) && y > abilities.top - viewport.top && x + 22 > abilities.left - viewport.left) x = Math.max(24, abilities.left - viewport.left - 26);
        button.style.transform = `translate(${x}px, ${y}px) translate(-50%, -100%)`;
      }
    }
  }
  if (prepared) {
    deploy = new DeployPhase(app, renderer, prepared, army, options.plan ?? { zones: [], zone: 0 }, settings, options.controlStyle, start, options.savePlan, options.squads,
      { placed: count => options.onSoldiersPlaced?.(count), deployClicked: () => options.onDeployClicked?.(), cleared: () => orders?.cancelAll() },
      id => unlocked.has(id));
  }
  /** Deploy-screen purchases, handed to the battle when it starts (see DeployOrders). */
  const orders = deploy && !player ? new DeployOrders(deploy.preview, army, unlocked, find('#viewport'), settings.justTapAbilities) : undefined;
  if (orders) orders.onCancel = refund => { deploy?.setMarkers(orders.rings()); updateHud(); floats.below(refund, credits.amount); };
  /** Who prices and takes purchases now: the deploy screen's orders, then the battle's attempt. */
  const buyer = () => deploy ? orders : attempt;
  /**
   * Pause planning: abilities aimed while paused are queued on the attempt (credits reserved) and cast once on resume;
   * equipment bought while paused is charged and equipped at once (MissionAttempt.issue), with no undo.
   */
  const planned = new PausedOrderMarkers(find('#viewport'), order => {
    if (!attempt?.cancelPlan(order)) return;
    showPlans(); updateHud(); floats.below(order.cost, credits.amount);
  });
  function showPlans() {
    planned.sync(attempt?.plans ?? []);
    if (!deploy) renderer.setRings(planned.rings());
  }
  const showRanks = () => renderer.setSoldierRanks(sim, id => { const record = soldiers.get(id); return record ? clampRank(settings, record.level) : 0; });
  /** Leaves the deploy phase (or skips it) and starts the clock. */
  function begin() {
    input.reset();
    finishScale(false);
    deploy?.dispose(); deploy = undefined;
    renderer.idle = false; app.classList.remove('deploying', 'scene-only-deploy');
    find('.mission-hud').hidden = false;
    credits.mount(find('.mission-counts'));
    inspect(0);
    audio.reset(sim);
    showRanks();
    // The cockpit keeps the view through the glazing clear: its purchase rail opens from the Supplies button instead.
    menu.element.hidden = !!player || hatchMode;
    watchUpgrades();
    // Replays keep the playback toggle even though equipment purchases are hidden.
    if (player) app.append(pause);
    pause.hidden = pause.disabled = false;
    find('[data-back]').hidden = !paused;
    lastFrame = 0; accumulator = 0;
    updateHud();
    if (!player && !hatchMode) options.onStarted?.();
  }
  function start(spawn: PlayerSpawn) {
    if (disposed || !deploy) return;
    try { ({ sim, soldiers, attempt, recorder, squadOrders } = launch(spawn)); }
    catch (reason) { options.onStartFailed?.(); deploy.fail(reason instanceof Error ? reason.message : 'The battle could not start.'); return; }
    // The battle is the deployed map rebuilt: keep the camera where the player left it while deploying.
    renderer.keepCamera();
    // Deploy-screen purchases become the battle's first inputs, before its first tick.
    orders?.launch(sim, soldiers, attempt);
    begin();
  }
  /** Battle purchases: a floating "−N" over each soldier equipped (the attempt charges them through the same hook). */
  function watchUpgrades() {
    const charged = sim.upgraded;
    sim.upgraded = (id, weapon) => {
      charged?.(id, weapon);
      const item = UPGRADES.find(item => (item.kind === 'weapon' || item.kind === 'gear') && item.weapon === weapon), slot = sim.byId.get(id);
      if ((item?.kind === 'weapon' || item?.kind === 'gear') && soldiers.has(id) && slot !== undefined) showSpends([{ cost: CAMPAIGN_PRICES[item.id], at: { x: sim.x[slot], y: sim.y[slot], z: sim.z[slot] } }]);
    };
  }
  if (deploy) {
    renderer.idle = true; app.classList.add('deploying'); pause.hidden = true; menu.element.hidden = !orders;
    app.classList.add('scene-only-deploy'); find('.mission-hud').hidden = true;
    credits.mount(find('.deploy-remaining'));
  }
  const tiles = UPGRADES.map(upgrade => {
    const button = find<HTMLButtonElement>(`[data-upgrade="${upgrade.id}"]`);
    if (upgrade.kind !== 'ability') return { upgrade, button, fixedRadius: undefined, fixedQuote: '' };
    const fixedRadius = justTapAbilityRadius(upgrade.ability, settings.justTapAbilities);
    return { upgrade, button, fixedRadius, fixedQuote: `${abilityCost(sim.tuning, upgrade.ability, fixedRadius)} cr` };
  });
  function updateTiles() {
    const shop = buyer();
    if (!shop || player) return;
    for (const { upgrade, button, fixedQuote, fixedRadius } of tiles) {
      const status = shop.status(upgrade, justTap ? fixedRadius : undefined), chosen = menu.selected === upgrade;
      // Soft-disabled, so a tap on a tile that cannot be used still arrives and is answered with the denied sound.
      button.setAttribute('aria-disabled', String(!!status && !chosen));
      const label = status || (chosen ? upgrade.kind === 'ability' ? 'Aiming' : 'Give' : upgrade.kind === 'ability' ? (justTap ? fixedQuote : 'By area') : `${shop.quote(upgrade, 0)} cr`);
      const small = button.querySelector('small')!;
      if (small.textContent !== label) small.textContent = label;
    }
  }

  function inspect(id: number, vehicleId = 0) {
    if (deploy) { id = 0; vehicleId = 0; }
    renderer.selectedId = id; renderer.selectedVehicleId = vehicleId;
    card.show(id, vehicleId); card.update(sim); card.position(sim, renderer);
  }
  function radius(now: number) {
    const held = zoneRadius((now - hold!.at) / 1000, maxRadius, sim.tuning.zoneSpeed), upgrade = menu.selected;
    return upgrade?.kind === 'ability' ? castRadius(upgrade.ability, held) : held;
  }
  const aim = find('[data-aim]'), cancelZone = find<HTMLButtonElement>('[data-cancel-zone]');
  const createScaleCue = () => new ScaleZoneCue(find('#viewport'), () => finishScale(true));
  let scaleCue = tapToScale ? createScaleCue() : undefined;
  function clearHold() {
    if (!hold) return;
    hold = undefined;
    aim.hidden = true;
    renderer.setZone(null);
  }
  function clearAim() { finishScale(false); clearHold(); }
  function applyAim(point: GroundPoint, size: number | 'just-tap') {
    const upgrade = menu.selected;
    if (!upgrade || dialog.open) return;
    // Whether the aim bought or ordered anything; a refused one (no credits, nobody to equip, off the map) gets the denied sound.
    let ordered = false;
    if (deploy) {
      if (!orders) return;
      const before = orders.spent;
      const spends = orders.issue(upgrade, point, size);
      showSpends(spends);
      deploy.setMarkers(orders.rings());
      // One order per ability: once queued, its tile reads "Queued" until the marker is tapped.
      const queued = upgrade.kind === 'ability' && orders.status(upgrade) === 'Queued';
      if (queued) menu.select(null);
      ordered = queued || orders.spent > before || spends.length > 0;
    }
    else if (attempt && paused) {
      if (upgrade.kind === 'ability') {
        // One pending order per ability: the tile reads "Queued" until the marker is tapped or the battle resumes.
        if (attempt.plan(upgrade, point, size)) { showPlans(); menu.select(null); ordered = true; }
      } else ordered = attempt.issue(upgrade, point, size);
    }
    else if (attempt) ordered = attempt.issue(upgrade, point, size);
    if (!ordered) playDeniedSound();
    updateHud();
  }
  function tapAim(point: GroundPoint | null) {
    if (point) applyAim(point, 'just-tap');
  }
  /** A purchase is armed and can be aimed now: on the deploy screen, or in a running battle. */
  const buying = () => !!menu.selected && !player && !dialog.open && (deploy ? !!orders : sim.result === 'running' && !result);
  function canScale() {
    return tapToScale && buying();
  }
  function finishScale(commit: boolean) {
    if (!scale || (commit && scale.troops && !deploy?.scaleCommit())) return;
    const { point, radius, troops } = scale;
    scale = undefined;
    scaleCue?.hide();
    cancelZone.hidden = true;
    if (troops) {
      if (!commit) deploy?.holdEnd(false);
    } else {
      aim.hidden = true;
      renderer.setZone(null);
      if (commit) applyAim(point, radius);
    }
  }
  function tapScale(x: number, y: number, point: GroundPoint | null) {
    if (scale) {
      const { point: center, radius } = scale;
      const screen = renderer.worldScreen(center.x, center.y, center.z);
      const bounds = renderer.webgl.domElement.getBoundingClientRect();
      // A small draft needs a touch target even when its initial radius covers only a few pixels.
      const nearCenter = screen && Math.hypot(x - bounds.left - screen.x, y - bounds.top - screen.y) <= 12;
      if (nearCenter || scaleCue?.hitsButton(x, y) || (point && Math.hypot(point.x - center.x, point.z - center.z) <= radius)) finishScale(true);
    } else if (point) {
      const troops = !!deploy && !menu.selected, limit = troops ? deploy!.scaleStart(point) : maxRadius;
      if (limit === undefined) return;
      clearHold();
      const radius = Math.min(.8, limit);
      scale = { point, radius, limit, count: troops ? deploy!.scaleRadius(radius) : undefined, resized: false, wheelUntil: 0, troops };
      cancelZone.hidden = false;
      inspect(0);
    }
  }
  const createInput = () => new BattleInput(renderer.webgl.domElement, {
    pick: (x, y) => renderer.pickGround(x, y, sim),
    canHold: () => (!hatchMode || !!menu.selected) && !dialog.open && (!deploy && !paused || buying()) && !justTap && !canScale(),
    scale: tapToScale ? {
      active: () => !!scale,
      resize(factor) {
        if (!scale) return;
        if (factor !== 1) scale.resized = true;
        if (!input.pinchingScale) scale.wheelUntil = performance.now() + 160;
        scale.radius = Math.min(scale.limit, Math.max(.2, scale.radius * factor));
        if (scale.troops) scale.count = deploy?.scaleRadius(scale.radius);
      },
    } : undefined,
    tap(x, y) {
      void audio.unlock();
      if (dialog.open) return;
      // The cockpit owns canvas taps, unless a purchase from its Supplies rail is armed.
      if (hatchMode && !app.classList.contains('hatch-supplies-open')) { if (!player && hatchReady) hatch?.tap(x, y); return; }
      const scaling = canScale();
      if (deploy?.tap || scaling) {
        const point = renderer.pickGround(x, y, sim);
        // With a purchase armed, taps on the deploy screen buy instead of placing soldiers.
        if (!scale && !menu.selected && deploy?.tap?.(point)) { inspect(0); return; }
        if (scaling) { tapScale(x, y, point); return; }
      }
      // Quick taps cast abilities or deploy one vehicle; holding still targets a custom area.
      if ((justTap || menu.selected?.kind === 'ability' || menu.selected?.kind === 'vehicle') && buying()) {
        tapAim(renderer.pickGround(x, y, sim));
        return;
      }
      const upgrade = player ? null : menu.selected;
      if (upgrade) {
        if (buying() && (upgrade.kind === 'weapon' || upgrade.kind === 'gear')) {
          const slot = renderer.pickSoldier(x, y, sim);
          if (slot >= 0 && sim.team[slot] === 0) applyAim({ x: sim.x[slot], y: sim.y[slot], z: sim.z[slot] }, 2.2);
        }
        return;
      }
      const vehicle = renderer.pickVehicle(x, y, sim);
      if (vehicle >= 0) { inspect(0, sim.vehicles.id[vehicle]); return; }
      const slot = renderer.pickSoldier(x, y, sim);
      if (slot < 0) { inspect(0); return; }
      inspect(sim.id[slot]);
    },
    holdStart(point) {
      if (buying()) hold = { point, at: performance.now() };
      else if (deploy) deploy.holdStart(point);
    },
    holdEnd(commit) {
      if (deploy && !hold) { deploy.holdEnd(commit); return; }
      if (commit && hold) applyAim(hold.point, radius(performance.now()));
      clearHold();
    },
    hover() {}, hoverEnd() {},
    lockPan(locked) { renderer.controls.enablePan = !locked; },
  });
  let input = createInput();
  function changeControlStyle(style: TouchControlStyle) {
    if (style === controlStyle) return;
    input.dispose(); clearAim();
    controlStyle = style;
    justTap = style === 'just-tap'; tapToScale = style === 'tap-to-scale';
    scaleCue?.dispose();
    scaleCue = tapToScale ? createScaleCue() : undefined;
    input = createInput();
    deploy?.setControlStyle?.(style);
    updateTiles();
    options.onControlStyleChange?.(style);
  }
  /** The battle is decided: the survivors celebrate (a draw just goes quiet) and the battle controls go away. */
  function endBattle(now: number) {
    result = attempt?.finish();
    hatch?.end(); closeSupplies(); if (hatchMode) hints.screenHidden('Cockpit');
    const outcome = result?.outcome ?? sim.result;
    showResultsAt = now + (outcome === 'plutonians' ? VICTORY_RESULTS_DELAY : RESULTS_DELAY);
    input.reset(); clearAim();
    if (!player) { pause.disabled = true; menu.element.hidden = true; find('[data-back]').hidden = true; inspect(0); }
    if (sim.result === 'draw' || outcome === 'running') return;
    const winner = outcome === 'plutonians' ? 0 : 1;
    renderer.celebrate(sim, winner, (id, x, y, z) => audio.cue(id, { x, y, z }, id === 'firework' ? 0.85 + Math.random() * 0.3 : 1));
    audio.playMusic(winner === 0 ? 'victory' : 'defeat');
  }
  /** After the celebration's first moments, the results open over the battlefield, which keeps celebrating behind them. */
  function showResults() {
    shown = true;
    const overlay = find('[data-result]');
    overlay.hidden = false;
    options.finish(result!, recorder?.finish(), overlay);
  }
  function setPaused(value: boolean) {
    if (result && !player || deploy || hatchMode && !hatchReady) return;
    const resuming = paused && !value;
    paused = value; accumulator = 0; lastFrame = 0; input.reset(); clearAim(); hatch?.stop();
    if (paused) audio.stop();
    pause.innerHTML = paused ? PLAY_ICON : PAUSE_ICON;
    pause.setAttribute('aria-label', paused ? 'Resume battle' : 'Pause battle'); pause.setAttribute('aria-pressed', String(paused));
    pause.title = paused ? 'Resume battle' : 'Pause battle';
    find('[data-back]').hidden = !paused;
    // Abilities queued while paused are cast now, in order, before the next tick: delays and cooldowns start here.
    if (resuming && attempt && !player && attempt.plans.length) { attempt.commitPlans(); showPlans(); updateHud(); }
    updateTiles();
  }
  function updateHud() {
    find('[data-allies]').textContent = hatchMode && attempt
      ? `Field ${sim.alive[0]} · Air ${attempt.airborne.length} · Aboard ${attempt.reserve.length}`
      : `Plutonians ${deploy ? deploy.preview.records.size : sim.alive[0]}`;
    credits.set(buyer()?.available ?? army.credits);
    card.update(sim);
    updateTiles();
    updatePanel();
  }

  // ---- Dev panel (D): replays ----
  const panel = dev ? find('#diagnostics') : null;
  const status = (text: string) => { if (panel) find('[data-replay-status]').textContent = text; };
  /** The recording so far: the battle being played back, or this live battle up to now. */
  const currentReplay = (): MissionReplay | null => player ? player.replay : recorder && recorder.sim.tick > 0 ? recorder.finish() : null;
  function togglePanel(force?: boolean) {
    if (!panel) return;
    panel.hidden = !(force ?? panel.hidden);
    if (!panel.hidden) updatePanel();
  }
  function updatePanel() {
    if (!panel || panel.hidden) return;
    const time = (ticks: number) => { const s = ticks * CONFIG.step; return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(Math.floor(s % 60)).padStart(2, '0')}`; };
    const entries: [string, string][] = [
      ['Frame rate', fps ? `${Math.round(fps)} FPS` : '—'],
      [player ? 'Replay' : 'Battle time', player ? `${time(sim.tick)} / ${time(player.endTick)}${player.finished ? ' · END' : ''}` : time(sim.tick)],
      ['Live units', `${sim.alive[0]} / ${sim.alive[1]}`],
      ['Trucks / crews waiting', `${sim.vehicles.count} / ${sim.vehicles.pendingCrews}`],
    ];
    if (player) entries.push(['Sync', player.desyncTick !== null ? `DESYNC at ${time(player.desyncTick)}` : player.checkedHashes ? `in sync · ${player.checkedHashes} checks` : '—']);
    else entries.push(['Recorded inputs', String(recorder?.events.filter(e => e.kind === 'command').length ?? 0)]);
    find('#metrics').innerHTML = entries.map(([label, value]) => `<div><dt>${label}</dt><dd>${value}</dd></div>`).join('');
  }
  async function loadReplay(file: File) {
    try {
      const data: unknown = JSON.parse(await file.text());
      if (isMissionReplay(data)) options.watch!(data);
      else status('Unsupported mission replay or older combat rules. Record a new mission replay; sandbox replays open in the sandbox.');
    } catch { status('That replay file could not be read.'); }
  }

  const eventOptions = { signal: listeners.signal };
  let removeMenuAudio: (() => void) | undefined;
  function openMenu() {
    removeMenuAudio?.();
    input.reset(); clearAim(); setPaused(true);
    const controls = options.onControlStyleChange ? `<label class="mission-control-style">Control style <select data-control-style>
      ${CONTROL_STYLE_OPTIONS.map(([id, label]) => `<option value="${id}"${id === controlStyle ? ' selected' : ''}>${label}</option>`).join('')}</select></label>` : '';
    dialog.innerHTML = `<h2></h2><button type="button" class="primary" data-resume></button>${controls}
      <button type="button" data-leave></button>`;
    removeMenuAudio = mountAudioControls(dialog);
    dialog.querySelector('h2')!.textContent = deploy ? 'Campaign menu' : 'Paused';
    dialog.querySelector('[data-resume]')!.textContent = deploy || result ? 'Resume' : 'Resume battle';
    const leave = dialog.querySelector('[data-leave]');
    if (leave) leave.textContent = options.leaveLabel ?? 'Return to ship';
    if (hatchMode && hatchReady && !hatch?.committed && !result && !player) {
      // The planning screen adds squad orders and prebattle purchases.
      const plan = document.createElement('button');
      plan.type = 'button'; plan.dataset.planDeploy = ''; plan.textContent = 'Plan deployment instead';
      const note = document.createElement('p'); note.className = 'mission-plan-note';
      note.textContent = 'Place squads and plan purchases before the battle starts.';
      leave?.before(note, plan);
    }
    if (leave && retreating()) {
      const field = sim.alive[0] + (hatchMode ? attempt?.airborne.length ?? 0 : 0), warning = document.createElement('p');
      warning.className = 'mission-retreat-warning';
      warning.textContent = `This is a live battle. Retreating loses all ${field} soldier${field === 1 ? '' : 's'} on the field.`;
      leave.before(warning); leave.textContent = 'Retreat'; leave.classList.add('danger');
    }
    if (!dialog.open) dialog.showModal();
    else dialog.querySelector<HTMLButtonElement>('[data-resume]')!.focus();
  }
  /** Shared navigation delegates here, preserving the scene's existing input/menu priority. */
  function requestBack() {
    if (disposed || shown) return;
    // Behind the cockpit's curtain (loading, or failed to load) Back leaves: nothing has been spent.
    if (hatchMode && !hatchReady) { options.leave(); return; }
    if (dialog.open) { dialog.close(); return; }
    if (hold || scale) { input.reset(); clearAim(); }
    else if (panel && !panel.hidden) togglePanel(false);
    else openMenu();
  }
  dialog.addEventListener('change', event => {
    const select = event.target;
    if (select instanceof HTMLSelectElement && select.hasAttribute('data-control-style') && isTouchControlStyle(select.value)) changeControlStyle(select.value);
  }, eventOptions);
  /** Leaving now would be a retreat: a live battle that has started and is not yet decided. */
  const retreating = () => options.mode === 'live' && !!options.retreat && !deploy && !player && !result && !!attempt && sim.result === 'running'
    && (!hatchMode || !!hatch?.committed);
  function leave() {
    if (retreating()) { options.retreat!(attempt!.retreat()); return; }
    // A decided live battle cannot be walked away from during its celebration: its results open now instead.
    if (options.mode === 'live' && result && !player) { dialog.close(); if (!shown) showResults(); return; }
    // Finish the deployment queue before its owner invalidates the checkpoint callbacks.
    void (async () => { if (!deploy?.flush || await deploy.flush()) { if (!disposed) options.leave(); } })();
  }
  dialog.addEventListener('click', event => {
    const button = (event.target as Element).closest('button');
    if (button?.hasAttribute('data-leave')) leave();
    else if (button?.hasAttribute('data-plan-deploy')) { if (!hatch?.committed && !disposed) { dialog.close(); switchToPlan(); } }
    else if (button?.hasAttribute('data-resume')) dialog.close();
  }, eventOptions);
  // The deploy screen's Back returns to mission select, as the menu's leave button does.
  app.addEventListener('click', event => {
    if (deploy && !player && (event.target as Element).closest('[data-deploy-back]')) leave();
  }, eventOptions);
  dialog.addEventListener('close', () => { removeMenuAudio?.(); removeMenuAudio = undefined; setPaused(false); }, eventOptions);
  find('[data-back]').addEventListener('click', () => openMenu(), eventOptions);
  cancelZone.addEventListener('click', () => finishScale(false), eventOptions);
  pause.addEventListener('click', () => setPaused(!paused), eventOptions);
  app.addEventListener('pointerdown', event => {
    if (event.target !== renderer.webgl.domElement) input.reset();
    if (hold && !input.holding) clearHold();
  }, { ...eventOptions, capture: true });
  if (panel) {
    find('[data-dev-close]').addEventListener('click', () => togglePanel(false), eventOptions);
    find('[data-replay-save]').addEventListener('click', () => {
      // Mid-battle, this saves the battle so far and keeps recording.
      const saved = currentReplay();
      if (!saved) { status('Nothing recorded yet. Let the battle run first.'); return; }
      void downloadJson(JSON.stringify(saved), missionReplayName(saved)).then(where => status(`Replay saved to ${where}`));
    }, eventOptions);
    app.querySelector('[data-replay-watch]')?.addEventListener('click', () => {
      const chosen = currentReplay();
      if (chosen) options.watch!(chosen); else status('Nothing recorded yet. Let the battle run first.');
    }, eventOptions);
    const loader = app.querySelector<HTMLInputElement>('[data-replay-load]');
    app.querySelector('[data-replay-load-button]')?.addEventListener('click', () => loader?.click(), eventOptions);
    loader?.addEventListener('change', () => { const file = loader.files?.[0]; loader.value = ''; if (file) void loadReplay(file); }, eventOptions);
    if (player) {
      const speed = find<HTMLSelectElement>('[data-replay-speed]'), camera = find<HTMLButtonElement>('[data-replay-camera]');
      speed.addEventListener('change', () => { player.speed = Number(speed.value); }, eventOptions);
      camera.addEventListener('click', () => {
        player.followCamera = !player.followCamera;
        camera.setAttribute('aria-pressed', String(player.followCamera));
        camera.textContent = player.followCamera ? 'Player camera' : 'Free camera';
      }, eventOptions);
      togglePanel(true);
    }
  }
  app.addEventListener('pointerdown', () => void audio.unlock(), eventOptions);
  document.addEventListener('visibilitychange', () => { if (document.hidden) { input.reset(); clearAim(); hatch?.stop(); setPaused(true); } }, eventOptions);
  window.addEventListener('blur', () => { input.reset(); clearAim(); hatch?.stop(); }, eventOptions);
  // A resize reframes the view under the fingers: no gesture survives it.
  window.addEventListener('resize', () => { input.reset(); hatch?.stop(); }, eventOptions);
  document.addEventListener('keydown', event => {
    if (event.repeat || dialog.open || event.target instanceof Element && event.target.closest('input,select,textarea')) return;
    // Behind the cockpit's curtain only Escape works (it leaves).
    if (hatchMode && !hatchReady) { if (event.code === 'Escape') { event.preventDefault(); requestBack(); } return; }
    if (event.code === 'Escape') { event.preventDefault(); requestBack(); }
    else if (event.code === 'KeyC') renderer.resetCamera();
    else if (event.code === 'KeyD') togglePanel();
    else if (event.code === 'Space' && event.target === find('#viewport') && buying()) {
      event.preventDefault();
      if (scale) return;
      const bounds = renderer.webgl.domElement.getBoundingClientRect();
      const point = renderer.pickGround(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2, sim);
      if (justTap) tapAim(point);
      else if (point) hold = { point, at: performance.now() + HOLD_DELAY_MS };
    } else if (event.code === 'Space' && !(event.target instanceof Element && event.target.closest('button'))) { event.preventDefault(); setPaused(!paused); }
    else if (!player && !result) {
      const upgrade = upgradeForKey(event.code, false);
      if (upgrade) menu.toggle(upgrade.id);
    }
  }, eventOptions);
  find('#viewport').addEventListener('keyup', event => {
    if (event.code === 'Space' && hold && !input.holding) {
      if (performance.now() >= hold.at) applyAim(hold.point, radius(performance.now()));
      clearAim();
    }
  }, eventOptions);
  find('#viewport').addEventListener('blur', () => { if (!input.holding) clearHold(); }, eventOptions);

  function drawScaleCue(now: number, count = scale?.count, quote = '') {
    if (!scale) return;
    const state = input.pinchingScale || now < scale.wheelUntil ? 'scaling' : scale.resized ? 'ready' : 'initial';
    scaleCue?.update(renderer, sim.terrain, scale.point, scale.radius, state, count, quote);
  }

  function animate(now: number) {
    if (disposed) return;
    const dt = lastFrame ? Math.min(.1, (now - lastFrame) / 1000) : CONFIG.step;
    lastFrame = now;
    if (dt > 0) fps = fps ? fps * .95 + .05 / dt : 1 / dt;
    if (deploy) {
      deploy.frame(now);
      // Placement changes rebuild the preview soldiers: keep their purchases on them, refunding any no longer placed.
      const refunded = orders?.reconcile();
      if (refunded) { deploy.setMarkers(orders!.rings()); updateHud(); floats.below(refunded, credits.amount); }
      renderer.update(sim, 1, sim.time);
      drawAim(now);
      floats.frame(project);
      orders?.frame(project);
      card.position(sim, renderer);
      if (now - lastHud >= 160) { updateHud(); lastHud = now; }
      frame = requestAnimationFrame(animate);
      return;
    }
    // A hatch battle waits, clock stopped, until the first soldier jumps.
    if (hatchMode && !hatch?.committed) {
      // The X and the cockpit's hit regions are placed after the renderer has moved the camera and drawn: same pose.
      hatch?.prepare(now, 1);
      renderer.update(sim, 1, sim.time);
      hatch?.place(now);
      firstFrame();
      if (now - lastHud >= 160) { updateHud(); lastHud = now; }
      frame = requestAnimationFrame(animate);
      return;
    }
    // Once the results are up the battle itself stops; only the celebration keeps moving.
    const running = !paused && !shown && !dialog.open;
    if (running) {
      const speed = player?.speed ?? 1;
      accumulator = Math.min(accumulator + dt * speed, CONFIG.step * 4 * Math.max(1, speed));
      while (accumulator >= CONFIG.step) {
        // A replay holds on its last recorded frame instead of inventing what happened next.
        if (player && sim.tick >= player.endTick) { accumulator = 0; break; }
        sim.step(); accumulator -= CONFIG.step;
        attempt?.settle(showRanks);
        // Credits from kills can make another jump affordable, and a landing can use up the last one.
        if (hatchMode && attempt && !player) attempt.syncHatch();
        if (!showResultsAt && sim.result !== 'running') endBattle(now);
      }
      renderer.adapt(dt * 1000);
    }
    // Inputs recorded while the battle was paused still play back.
    if (player) { player.feed(); if (!paused) player.applyCamera(renderer, sim.tick + accumulator / CONFIG.step); }
    else recorder?.camera(renderer);
    hatch?.prepare(now, running ? accumulator / CONFIG.step : 1);
    renderer.update(sim, running ? accumulator / CONFIG.step : 1, sim.time);
    hatch?.place(now);
    audio.update(sim, !paused);
    drawGoOrders();
    drawAim(now);
    floats.frame(project);
    planned.frame(project);
    card.position(sim, renderer);
    if (now - lastHud >= 160) { updateHud(); lastHud = now; }
    if (result && !player && !shown && now > showResultsAt) showResults();
    frame = requestAnimationFrame(animate);
  }
  /** The purchase zone being aimed (held or scaled), with its price. */
  function drawAim(now: number) {
    if (scale?.troops) { drawScaleCue(now); return; }
    const aiming = scale ?? (hold && now >= hold.at ? { point: hold.point, radius: radius(now) } : undefined), shop = buyer();
    if (aiming && shop && menu.selected) {
      const { radius: size, point } = aiming, upgrade = menu.selected;
      renderer.setZone(point, size, upgrade.color);
      const price = shop.quote(upgrade, size);
      const label = `${size.toFixed(1)} u · ${price} cr${upgrade.kind === 'ability' ? '' : ' each'}${price > shop.available ? ' · Need credits' : ''}`;
      if (scale) {
        drawScaleCue(now, upgrade.id === 'reinforce' ? shop.dropSize(size) : undefined, label);
      } else {
        const projected = renderer.worldScreen(point.x, point.y, point.z);
        aim.hidden = !projected;
        if (projected) {
          if (aim.textContent !== label) aim.textContent = label;
          const margin = aim.offsetWidth / 2 + 4, width = find('#viewport').clientWidth;
          aim.style.left = `${Math.max(margin, Math.min(projected.x, width - margin))}px`;
          aim.style.top = `${Math.max(28, projected.y - 22)}px`;
        }
      }
    }
  }
  if (deploy) updateHud(); else begin();
  // ---- Hatch deployment: the cockpit's load, its first frame, failure, Supplies ----
  /**
   * The cockpit starts behind an opaque black curtain that also takes every touch: it holds through the code import, the
   * cockpit and arm model loads (checked for their expected nodes) and the first complete frame drawn with them, then
   * goes. With an `onReady` listener, the caller's transition cover does the fade and the curtain just goes; without one
   * the curtain fades itself. An essential failure (or a load past HATCH_LOAD_LIMIT) shows Retry and Back to map on it.
   */
  const curtain = hatchBattle ? document.createElement('div') : undefined;
  if (curtain) {
    curtain.className = 'hatch-curtain';
    curtain.setAttribute('aria-busy', 'true');
    curtain.innerHTML = '<p class="hatch-curtain-status" role="status" aria-live="polite"></p>';
    app.append(curtain);
  }
  /** Each load attempt's token: a late result from an older attempt (or after dispose) is ignored. */
  let loadToken = 0, awaitingFrame = false, failed = false;
  const categories = hatchBattle ? hatchCategories(id => unlocked.has(id), army.soldiers) : [];
  if (attempt && hatchBattle) attempt.hatchWeapons = categories.map(category => category.weapon);
  function loadHatch() {
    if (!hatchBattle || disposed) return;
    const token = ++loadToken;
    failed = false;
    curtain!.classList.remove('failed');
    curtain!.querySelector('.hatch-curtain-status')!.textContent = 'Boarding the dropship…';
    curtain!.querySelector('.hatch-failed')?.remove();
    let timer = 0;
    const limit = new Promise<string>(resolve => { timer = window.setTimeout(() => resolve('The cockpit took too long to load.'), HATCH_LOAD_LIMIT); });
    const load = import('./hatch-deploy.ts').then(async ({ HatchDeploy }) => {
      if (disposed || token !== loadToken) return '';
      hatch?.dispose();
      hatch = new HatchDeploy(find('#viewport'), renderer, hatchBattle.mission, {
        sim: () => sim, attempt: () => attempt!,
        canAct: () => hatchReady && !paused && !dialog.open && !shown && !result && sim.result === 'running',
        jumped(price, at, first) {
          if (first) {
            // The first accepted launch starts the battle's clock: from here, leaving is a retreat.
            lastFrame = 0; accumulator = 0;
            options.onStarted?.();
            // Only with something to buy or cast: a new player's rail would be empty.
            if (UPGRADES.some(upgrade => unlocked.has(upgrade.id))) supplies?.removeAttribute('hidden');
          }
          if (price) showSpends([{ cost: price, at }]);
          updateHud();
        },
        event: cockpitEvent,
      }, categories);
      return hatch.scene.loading;
    }).catch(reason => { console.warn('Hatch deployment failed to load', reason); return 'The cockpit could not be loaded.'; });
    void Promise.race([load, limit]).then(reason => {
      clearTimeout(timer);
      if (disposed || token !== loadToken) return;
      if (reason || !hatch) { fail(reason || 'The cockpit could not be loaded.'); return; }
      hatch.start();
      // The next animation frame draws the whole cockpit; the one after that knows it is on screen (firstFrame).
      awaitingFrame = true;
    });
  }
  /** Called after each pre-launch frame is drawn: once the cockpit has drawn a whole frame, it is ready. */
  let framesDrawn = 0;
  function firstFrame() {
    if (!awaitingFrame || !hatch || hatchReady) return;
    // The first whole frame was drawn by the previous animation frame and has been presented: lift now.
    if (++framesDrawn < 2) return;
    awaitingFrame = false;
    hatchReady = true; hatch.ready = true;
    hatch.start();
    curtain!.setAttribute('aria-busy', 'false');
    if (options.onReady) { options.onReady(); curtain!.remove(); }
    else {
      curtain!.classList.add('lifted');
      curtain!.addEventListener('transitionend', () => curtain!.remove(), { once: true });
      window.setTimeout(() => curtain!.remove(), 1200);
    }
    find('#viewport').focus({ preventScroll: true });
    cockpitHints();
    if (!hatch.canLaunch()) noSoldiers();
  }
  function fail(reason: string) {
    if (failed || disposed) return;
    failed = true; loadToken++; awaitingFrame = false; framesDrawn = 0;
    hatch?.dispose(); hatch = undefined;
    curtain!.classList.add('failed');
    curtain!.querySelector('.hatch-curtain-status')!.textContent = '';
    const panel = document.createElement('div');
    panel.className = 'hatch-failed'; panel.setAttribute('role', 'alertdialog'); panel.setAttribute('aria-labelledby', 'hatch-failed-title');
    panel.innerHTML = `<h2 id="hatch-failed-title">The cockpit could not load</h2><p></p><p class="hatch-failed-note">Nothing was spent.</p>
      <button type="button" class="primary" data-hatch-retry>Retry</button><button type="button" data-hatch-back>Back to map</button>`;
    panel.querySelector('p')!.textContent = reason;
    panel.querySelector('[data-hatch-retry]')!.addEventListener('click', () => loadHatch());
    panel.querySelector('[data-hatch-back]')!.addEventListener('click', () => { if (!disposed) options.leave(); });
    curtain!.append(panel);
    panel.querySelector<HTMLButtonElement>('[data-hatch-retry]')!.focus();
    options.onLoadFailed?.(reason);
  }
  /** Nobody aboard can launch from any arm: offer the way back to recruit, instead of a cockpit that cannot act. */
  function noSoldiers() {
    const panel = document.createElement('div');
    panel.className = 'hatch-failed hatch-empty'; panel.setAttribute('role', 'alertdialog'); panel.setAttribute('aria-labelledby', 'hatch-empty-title');
    panel.innerHTML = `<h2 id="hatch-empty-title">No soldiers can launch</h2>
      <p>${attempt?.reserve.length ? 'Nobody aboard can launch, and there are not enough credits to equip them.' : 'There is nobody aboard the dropship.'} Recruit soldiers in the Armory, then try again.</p>
      <p class="hatch-failed-note">Nothing was spent.</p><button type="button" class="primary" data-hatch-back>Back to map</button>`;
    panel.querySelector('[data-hatch-back]')!.addEventListener('click', () => { if (!disposed) options.leave(); });
    app.append(panel);
    panel.querySelector('button')!.focus();
  }
  /** Cockpit events: guidance (hints), analytics and the DOM `cockpit` event that sounds can listen for (detail: CockpitEvent). */
  function cockpitEvent(event: CockpitEvent) {
    if (disposed) return;
    app.dispatchEvent(new CustomEvent<CockpitEvent>('cockpit', { detail: event, bubbles: true }));
    if (event.type === 'target' && event.first) {
      options.onTargetSet?.();
      cockpitHints();
      hints.notify('cockpit_target_set');
    } else if (event.type === 'launch') hints.notify('cockpit_launched');
    else if (event.type === 'select' && (event.category === 'sniper' || event.category === 'rocket')) hints.notify(`cockpit_${event.category}_selected`);
  }
  function cockpitHints() {
    if (!hatch || !hatchReady || result) return;
    hints.screenShown('Cockpit', { cockpitTarget: !!hatch.target, cockpitSniper: categories.some(c => c.id === 'sniper'), cockpitRocket: categories.some(c => c.id === 'rocket') }, level.id);
  }
  /** Supplies: the battle's purchase rail (abilities, equipment, vehicles), opened from a compact button once the battle runs. */
  const supplies = app.querySelector<HTMLButtonElement>('[data-hatch-supplies]');
  function closeSupplies() {
    if (!supplies) return;
    menu.select(null); menu.element.hidden = true;
    supplies.setAttribute('aria-expanded', 'false'); app.classList.remove('hatch-supplies-open');
  }
  supplies?.addEventListener('click', () => {
    if (!hatch?.committed || result || player) return;
    if (supplies.getAttribute('aria-expanded') === 'true') { closeSupplies(); return; }
    hatch.stop(); input.reset();
    menu.element.hidden = false;
    supplies.setAttribute('aria-expanded', 'true'); app.classList.add('hatch-supplies-open');
    updateTiles();
  }, eventOptions);
  loadHatch();
  frame = requestAnimationFrame(animate);
  // Dev builds: browser scripts reach the live battle here, as the sandbox's window.__battle.
  if (dev) (window as unknown as { __mission?: object }).__mission = { get sim() { return sim; }, get deploying() { return !!deploy; }, get deployment() { return deploy; }, get records() { return deploy?.preview.records ?? soldiers; }, get result() { return result; }, get shown() { return shown; }, credits, orders, get recorder() { return recorder; }, audio, renderer, get attempt() { return attempt; }, get hatch() { return hatch; } };
  return Object.assign(() => {
    removeMenuAudio?.();
    if (dev) delete (window as unknown as { __mission?: object }).__mission;
    disposed = true; loadToken++; cancelAnimationFrame(frame); listeners.abort(); deploy?.dispose(); orders?.dispose(); hatch?.dispose();
    if (hatchMode) hints.screenHidden('Cockpit');
    // Leaving mid-pause: unexecuted orders are dropped and their reservations released (nothing was charged).
    for (const order of [...attempt?.plans ?? []]) attempt?.cancelPlan(order);
    planned.dispose();
    input.dispose(); audio.dispose(); floats.dispose(); renderer.dispose();
    renderer.webgl.forceContextLoss();
  }, { back: requestBack, credits });
}
