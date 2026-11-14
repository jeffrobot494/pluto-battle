import { ABILITY, ABILITY_TUNING, abilityCost, reinforcementCount } from './abilities.ts';
import { BattleAudio } from './audio.ts';
import { BattleInput, type GroundPoint } from './battle-input.ts';
import { CONFIG } from './config.ts';
import { CAMPAIGN_PRICES, ENEMY_REWARD, type Level } from './content.ts';
import { aiModel } from './ai-catalog.ts';
import { clampRank, type GameSettings } from './game-settings.ts';
import { deployArmy, missionResult, prepareMission, type MissionArmy, type MissionResult, type MissionSoldier, type PlayerSpawn, type Reserve } from './mission.ts';
import { DeployPhase, type DeployPlan } from './mission-deploy.ts';
import { isMissionReplay, missionReplayName, recordingModels, replayedModels, type MissionReplay, type MissionReplayHeader } from './mission-replay.ts';
import { BattleRenderer } from './renderer.ts';
import { ReplayPlayer, ReplayRecorder } from './replay.ts';
import { downloadJson } from './save-file.ts';
import { SoldierCard } from './soldier-card.ts';
import { UpgradeMenu } from './upgrade-menu.ts';
import { UPGRADES, zoneRadius, type AbilityUpgrade, type Upgrade } from './upgrades.ts';
import type { TuningDefaults } from './tuning.ts';

const PAUSE_ICON = '<svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true"><path d="M5 4h3v12H5zm7 0h3v12h-3z"/></svg>';
/** Milliseconds the survivors celebrate before the results open over them. */
const RESULTS_DELAY = 1500;
const PLAY_ICON ='<svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true"><path d="m6 3 11 7-11 7z"/></svg>';

export interface BattleOptions {
  level: Level; army: MissionArmy;
  /** Start the battle at once from this spawn (replays always do). Without it, the battle opens on the deploy phase. */
  spawn?: PlayerSpawn;
  /** Deployment choices for the deploy phase; edited in place, so passing the same plan to a retry keeps the zones. */
  plan?: DeployPlan;
  /** A line above the deploy panel's title, such as the campaign and level number. */
  heading?: string;
  /** Global Game Settings: soldier AI by rank and the rank cap. */
  settings: GameSettings;
  /** Saved tuning defaults (content/tuning-defaults.json) on top of DEFAULT_TUNING. */
  tuning?: TuningDefaults;
  /** Text of the HUD button that calls `leave`. */
  leaveLabel?: string;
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

/** Battle options that replay `replay`. */
export function replayOptions(replay: MissionReplay, rest: Pick<BattleOptions, 'leave' | 'leaveLabel' | 'watch'>): BattleOptions {
  const { level, army, spawn, settings, tuning } = structuredClone(replay.header);
  return { level, army, spawn, settings, tuning, replay, finish: () => {}, ...rest };
}

export function mountMissionBattle(host: HTMLElement, options: BattleOptions) {
  const { level, army, settings, tuning, replay } = options;
  const dev = import.meta.env.DEV;
  /** Builds the battle from a spawn; replays rebuild it from the same inputs. */
  function launch(spawn: PlayerSpawn) {
    // Dev builds record every live battle; the header is copied before the mission can touch its inputs.
    const header: MissionReplayHeader | undefined = dev && !replay ? {
      version: 1, kind: 'mission', ...structuredClone({ level, army, spawn, settings, tuning: tuning ?? {} }), models: [],
      recordedAt: new Date().toISOString(), screen: { width: innerWidth, height: innerHeight },
    } : undefined;
    const model = replay ? replayedModels(replay.header) : header ? recordingModels(aiModel, header.models) : aiModel;
    const made = deployArmy(prepareMission(level, tuning), army, spawn, { settings, model });
    return { ...made, recorder: header ? new ReplayRecorder(header, made.sim) : null };
  }
  // The deploy phase shows a prepared mission; deploying builds the battle afresh, with the same enemy layout.
  const prepared = options.spawn ? undefined : prepareMission(level, tuning);
  let { sim, soldiers, reserve, recorder } = options.spawn ? launch(options.spawn)
    : { sim: prepared!.sim, soldiers: new Map<number, MissionSoldier>(), reserve: undefined as Reserve | undefined, recorder: null as ReplayRecorder<MissionReplayHeader> | null };
  const player = replay ? new ReplayPlayer(replay, sim, () => {}) : null;
  host.innerHTML = `<main id="battle-app" class="mission-battle">
    <div id="viewport"></div><div class="vignette" aria-hidden="true"></div>
    <header class="mission-hud">
      <button type="button" data-back></button>
      <div class="mission-hud-center"><strong data-title></strong><div class="mission-counts">
        <span data-allies></span><span data-enemies></span><span data-credits></span>
      </div></div>
    </header>
    <footer class="bottom-bar mission-controls"><nav class="battle-controls" aria-label="Battle controls">
      <button type="button" data-pause class="primary" aria-label="Pause battle" aria-pressed="false">${PAUSE_ICON}<span>Pause</span></button>
    </nav></footer>
    <div class="mission-camera"><button type="button" data-zoom="1.2" aria-label="Zoom in">+</button>
      <button type="button" data-zoom="0.8333333" aria-label="Zoom out">−</button>
      <button type="button" data-center>Center</button></div>
    <div class="mission-result" data-result hidden></div>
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
  const find = <T extends HTMLElement = HTMLElement>(selector: string) => app.querySelector<T>(selector)!;
  const renderer = new BattleRenderer(find('#viewport'), sim.tuning);
  const audio = new BattleAudio();
  const listeners = new AbortController();
  const pause = find<HTMLButtonElement>('[data-pause]'), creditsLabel = find('[data-credits]');
  const initialEnemies = sim.alive[1];
  let credits = army.credits, spent = 0, defeated = 0, vehicleCount = 0, buyingTrucks = false;
  let frame = 0, lastFrame = 0, accumulator = 0, lastHud = -Infinity, fps = 0;
  let paused = false, disposed = false, resultTime = 0, result: MissionResult | undefined, shown = false;
  let hold: { point: GroundPoint; at: number } | undefined;

  find('[data-title]').textContent = player ? `● REPLAY · ${level.name}` : level.name;
  find('[data-back]').textContent = options.leaveLabel ?? '← Leave battle';
  // A replay's purchases arrive as recorded commands, so its credit count would be wrong.
  creditsLabel.hidden = !!player;
  const controls = find('.mission-controls');
  const card = new SoldierCard(app, () => inspect(0), id => deploy ? deploy.preview.records.get(id) : soldiers.get(id));
  const menu = new UpgradeMenu(app, () => {});
  find('.upgrade-target').hidden = true;
  let deploy: DeployPhase | undefined = prepared
    && new DeployPhase(app, renderer, prepared, army, options.plan ?? { zones: [], zone: 0 }, settings, start, options.heading);
  const showRanks = () => renderer.setSoldierRanks(sim, id => { const record = soldiers.get(id); return record ? clampRank(settings, record.level) : 0; });
  /** Leaves the deploy phase (or skips it) and starts the clock. */
  function begin() {
    deploy?.dispose(); deploy = undefined;
    renderer.idle = false; app.classList.remove('deploying');
    inspect(0);
    vehicleCount = sim.vehicles.totalDeployed;
    audio.reset(sim);
    showRanks();
    menu.setTruckRange(sim.vehicles.range);
    menu.element.hidden = level.upgrades.length === 0 || !!player;
    controls.hidden = false;
    lastFrame = 0; accumulator = 0;
    updateHud();
  }
  function start(spawn: PlayerSpawn) {
    if (disposed || !deploy) return;
    try { ({ sim, soldiers, reserve, recorder } = launch(spawn)); }
    catch (reason) { deploy.fail(reason instanceof Error ? reason.message : 'The battle could not start.'); return; }
    begin();
  }
  if (deploy) { renderer.idle = true; app.classList.add('deploying'); menu.element.hidden = controls.hidden = true; }
  for (const upgrade of UPGRADES) {
    const button = find<HTMLButtonElement>(`[data-upgrade="${upgrade.id}"]`);
    button.hidden = !level.upgrades.includes(upgrade.id);
    if (upgrade.kind === 'ability') {
      const factor = sim.tuning[ABILITY_TUNING[ABILITY[upgrade.ability]].cost];
      button.setAttribute('aria-label', `${upgrade.name}, ${factor} credits per square unit of zone`);
      button.title = `${upgrade.name} · ${factor} cr per u² of zone (${upgrade.key})`;
      continue;
    }
    const price = CAMPAIGN_PRICES[upgrade.id];
    button.querySelector('small')!.textContent = `${price} cr`;
    button.setAttribute('aria-label', `${upgrade.name}, ${price} credits`);
    button.title = `${upgrade.name} · ${price} credits (${upgrade.key})`;
  }

  function inspect(id: number, vehicleId = 0) {
    renderer.selectedId = id; renderer.selectedVehicleId = vehicleId;
    card.show(id, vehicleId); card.update(sim); card.position(sim, renderer);
  }
  function syncEconomy() {
    const losses = initialEnemies - sim.alive[1];
    credits += (losses - defeated) * ENEMY_REWARD;
    defeated = losses;
    if (buyingTrucks) {
      const price = (sim.vehicles.totalDeployed - vehicleCount) * CAMPAIGN_PRICES.truck;
      credits -= price; spent += price;
      if (!sim.vehicles.pendingCrews) {
        buyingTrucks = false;
        const report = sim.vehicles.lastDeployment;
        menu.say(report?.trucks ? `${report.trucks} trucks deployed · ${report.trucks * CAMPAIGN_PRICES.truck} cr` : 'No trucks could deploy here.');
      }
    }
    vehicleCount = sim.vehicles.totalDeployed;
  }
  function buyWeapons(upgrade: Extract<Upgrade, { kind: 'weapon' }>, slots: number[]) {
    syncEconomy();
    const price = CAMPAIGN_PRICES[upgrade.id];
    const reserve = buyingTrucks ? sim.vehicles.pendingCrews * CAMPAIGN_PRICES.truck : 0;
    const eligible = slots.filter(i => sim.team[i] === 0 && sim.hp[i] > 0 && !(sim.inventory[i] & (1 << upgrade.weapon)));
    const ids = eligible.slice(0, Math.max(0, Math.floor((credits - reserve) / price))).map(i => sim.id[i]);
    if (!ids.length) { menu.say(eligible.length ? 'Insufficient available credits.' : 'No eligible Plutonians.'); return; }
    sim.queue({ type: 'upgrade', ids, weapon: upgrade.weapon });
    sim.flushCommands();
    const cost = ids.length * price;
    credits -= cost; spent += cost;
    menu.say(`${ids.length} of ${eligible.length} upgraded · ${cost} cr`);
    updateHud();
  }
  function buyTrucks(point: GroundPoint, radius: number) {
    syncEconomy();
    if (sim.vehicles.pendingCrews) { menu.say('Wait for the current truck deployment.'); return; }
    const limit = Math.floor(credits / CAMPAIGN_PRICES.truck);
    if (limit < 1) { menu.say('Insufficient credits for a truck.'); return; }
    if (sim.vehicles.range === null) { menu.say('Trucks are unavailable.'); return; }
    // A command, not a direct call, so replays reproduce the purchase; flushing places the first trucks at once.
    sim.queue({ type: 'deployTrucks', teams: 1, x: point.x, z: point.z, radius, limit });
    buyingTrucks = true;
    menu.say('Placing trucks…');
    sim.flushCommands();
    syncEconomy(); updateHud();
  }
  /** Credits charged per ability zone, refunded if the zone fails (a teleport with an enemy inside). */
  const charges = new Map<number, { cost: number; upgrade: AbilityUpgrade }>();
  /** Reserve soldiers riding each drop pod, by zone id, in landing order (the pod's drop tags). */
  const pods = new Map<number, MissionSoldier[]>();
  function castAbility(upgrade: AbilityUpgrade, point: GroundPoint, size: number) {
    // The reserve exists once the army has deployed, before any ability can be cast.
    const pool = reserve; if (!pool) return;
    syncEconomy();
    const left = sim.abilities.readyTime(1, ABILITY[upgrade.ability]) - sim.time;
    if (left > 0) { menu.say(`${upgrade.name} recharging · ${Math.ceil(left)}s`); return; }
    const cost = abilityCost(sim.tuning, upgrade.ability, size);
    const available = credits - (buyingTrucks ? sim.vehicles.pendingCrews * CAMPAIGN_PRICES.truck : 0);
    if (cost > available) { menu.say(`${upgrade.name} needs ${cost} cr for this zone.`); return; }
    let passengers: MissionSoldier[] | undefined;
    if (upgrade.ability === 'reinforce') {
      if (!pool.soldiers.length) { menu.say('No soldiers in pool.'); return; }
      passengers = pool.soldiers.splice(0, reinforcementCount(sim.tuning, size));
    }
    const casts = sim.abilities.totalCasts;
    sim.queue({ type: 'ability', ability: upgrade.ability, teams: 1, x: point.x, z: point.z, radius: size,
      drop: passengers?.map((soldier, tag) => ({ team: 0, inventory: soldier.inventory, tag })) });
    sim.flushCommands();
    if (sim.abilities.totalCasts === casts) { if (passengers) pool.soldiers.unshift(...passengers); menu.say(`${upgrade.name} could not be cast.`); return; }
    const zoneId = sim.abilities.lastCast;
    credits -= cost; spent += cost; charges.set(zoneId, { cost, upgrade });
    if (passengers) {
      pods.set(zoneId, passengers);
      // Reserve crews must be made only of reserve soldiers.
      const leaving = new Set(passengers.map(soldier => soldier.id));
      pool.crews = pool.crews.filter(crew => !crew.some(id => leaving.has(id)));
    }
    menu.say(passengers ? `Drop pod inbound · ${passengers.length} soldier${passengers.length === 1 ? '' : 's'} · ${cost} cr` : `${upgrade.name} inbound · ${cost} cr`);
    updateHud();
  }
  /** Refunds failed zones, reports beams, and moves landed pod soldiers from the reserve onto the battlefield. */
  function settleAbilities() {
    const a = sim.abilities;
    for (const [zoneId, { cost, upgrade }] of charges) {
      const outcome = a.results.get(zoneId);
      if (!outcome) continue;
      charges.delete(zoneId);
      if (!outcome.ok) { credits += cost; spent -= cost; menu.say(`${upgrade.name} failed${upgrade.ability === 'teleport' ? ' · enemy in the beam' : ''} · ${cost} cr refunded`, 5); }
      else if (upgrade.ability === 'teleport') menu.say(`Beamed out ${outcome.evacuated} soldier${outcome.evacuated === 1 ? '' : 's'}`, 5);
    }
    let landedAny = false;
    for (const [zoneId, passengers] of pods) {
      const landed = a.landed.get(zoneId), outcome = a.results.get(zoneId);
      if (!landed && outcome?.ok !== false) continue;
      pods.delete(zoneId);
      const back: MissionSoldier[] = [];
      passengers.forEach((soldier, tag) => {
        const id = landed?.find(l => l.tag === tag)?.id ?? 0;
        if (id) { soldiers.set(id, soldier); landedAny = true; } else back.push(soldier);
      });
      reserve!.soldiers.unshift(...back);
      if (back.length && landed) menu.say(`${back.length} soldier${back.length === 1 ? '' : 's'} found no room to land and stayed in reserve.`, 5);
    }
    if (landedAny) showRanks();
  }
  /** At the end of the battle, pods still in the air return their soldiers to the reserve. */
  function recallPods() {
    for (const passengers of pods.values()) reserve!.soldiers.unshift(...passengers);
    pods.clear();
  }
  function radius(now: number) {
    return zoneRadius((now - hold!.at) / 1000, Math.hypot(level.width, level.length), sim.tuning.zoneSpeed);
  }
  const input = new BattleInput(renderer.webgl.domElement, {
    pick: (x, y) => renderer.pickGround(x, y, sim),
    tap(x, y) {
      void audio.unlock();
      if (deploy?.tap(renderer.pickGround(x, y, sim))) { inspect(0); return; }
      const vehicle = renderer.pickVehicle(x, y, sim);
      if (vehicle >= 0) { inspect(0, sim.vehicles.id[vehicle]); return; }
      const slot = renderer.pickSoldier(x, y, sim);
      if (slot < 0) { inspect(0); return; }
      const upgrade = player || deploy ? null : menu.selected;
      if (sim.result === 'running' && upgrade?.kind === 'weapon') buyWeapons(upgrade, [slot]);
      if (sim.result === 'running' && upgrade?.kind === 'vehicle') menu.say('Hold the battlefield to deploy a truck crew.');
      if (sim.result === 'running' && upgrade?.kind === 'ability') menu.say(`Hold the battlefield to paint the ${upgrade.label.toLowerCase()} zone.`);
      inspect(sim.id[slot]);
    },
    holdStart(point) {
      if (deploy) deploy.holdStart(point);
      else if (sim.result === 'running' && !player) hold = { point, at: performance.now() };
    },
    holdEnd(commit) {
      if (deploy) { deploy.holdEnd(commit); return; }
      const chosen = menu.selected;
      if (commit && hold && chosen && sim.result === 'running') {
        const { point } = hold, size = radius(performance.now());
        if (chosen.kind === 'vehicle') buyTrucks(point, size);
        else if (chosen.kind === 'ability') castAbility(chosen, point, size);
        else {
          const slots: number[] = [];
          for (let i = 0; i < sim.used; i++) if ((sim.x[i] - point.x) ** 2 + (sim.z[i] - point.z) ** 2 <= size ** 2) slots.push(i);
          buyWeapons(chosen, slots);
        }
      }
      hold = undefined; renderer.setZone(null);
    },
    hover() {}, hoverEnd() {},
    lockPan(locked) { renderer.controls.enablePan = !locked; },
  });
  /** The battle is decided: the survivors celebrate (a draw just goes quiet) and the battle controls go away. */
  function endBattle(now: number) {
    result = missionResult(sim, soldiers, credits, defeated, spent, settings, reserve);
    resultTime = now; input.reset(); hold = undefined; renderer.setZone(null);
    if (!player) { pause.disabled = true; controls.hidden = true; menu.element.hidden = true; inspect(0); }
    if (result.outcome === 'draw') return;
    const winner = result.outcome === 'plutonians' ? 0 : 1;
    renderer.celebrate(sim, winner, (id, x) => audio.cue(id, x / sim.grid.halfWidth, id === 'firework' ? 0.85 + Math.random() * 0.3 : 1));
    audio.playMusic(winner === 0 ? 'victory' : 'defeat');
  }
  /** After the celebration's first moments, the results open over the battlefield, which keeps celebrating behind them. */
  function showResults() {
    shown = true;
    const overlay = find('[data-result]');
    overlay.hidden = false;
    requestAnimationFrame(() => overlay.classList.add('shown'));
    options.finish(result!, recorder?.finish(), overlay);
  }
  function setPaused(value: boolean) {
    if (result && !player || deploy) return;
    paused = value; accumulator = 0; lastFrame = 0; input.reset();
    if (paused) audio.stop();
    // Same look as the sandbox's pause button (src/main.ts).
    pause.innerHTML = `${paused ? PLAY_ICON : PAUSE_ICON}<span>${paused ? 'Resume' : 'Pause'}</span>`;
    pause.setAttribute('aria-label', paused ? 'Resume battle' : 'Pause battle'); pause.setAttribute('aria-pressed', String(paused));
  }
  function updateHud() {
    find('[data-allies]').textContent = `${sim.alive[0]} Plutonians`;
    find('[data-enemies]').textContent = `${sim.alive[1]} Sectoids`;
    const reserved = buyingTrucks ? sim.vehicles.pendingCrews * CAMPAIGN_PRICES.truck : 0;
    creditsLabel.textContent = `${credits - reserved} cr`;
    card.update(sim);
    if (!player) menu.setAbilityCooldowns(u => sim.abilities.readyTime(1, ABILITY[u.ability]) - sim.time);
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
      else status('That file is not a mission replay. Sandbox replays open in the sandbox (D there).');
    } catch { status('That replay file could not be read.'); }
  }

  const eventOptions = { signal: listeners.signal };
  find('[data-back]').addEventListener('click', options.leave, eventOptions);
  pause.addEventListener('click', () => setPaused(!paused), eventOptions);
  find('[data-center]').addEventListener('click', () => renderer.resetCamera(), eventOptions);
  for (const button of app.querySelectorAll<HTMLButtonElement>('[data-zoom]')) button.addEventListener('click', () => renderer.zoom(Number(button.dataset.zoom)), eventOptions);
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
  document.addEventListener('visibilitychange', () => { if (document.hidden) setPaused(true); }, eventOptions);
  document.addEventListener('keydown', event => {
    if (event.repeat || event.target instanceof Element && event.target.closest('input,select,textarea')) return;
    if (event.code === 'Escape') { if (panel && !panel.hidden) togglePanel(false); else options.leave(); }
    else if (event.code === 'KeyC') renderer.resetCamera();
    else if (event.code === 'KeyD') togglePanel();
    else if (deploy) return;
    else if (event.code === 'Space' && !(event.target instanceof Element && event.target.closest('button'))) { event.preventDefault(); setPaused(!paused); }
    else if (!player && !result) {
      const upgrade = UPGRADES.find(upgrade => event.code === `Digit${upgrade.key}` && level.upgrades.includes(upgrade.id));
      if (upgrade) menu.toggle(upgrade.id);
    }
  }, eventOptions);

  function animate(now: number) {
    if (disposed) return;
    const dt = lastFrame ? Math.min(.1, (now - lastFrame) / 1000) : CONFIG.step;
    lastFrame = now;
    if (dt > 0) fps = fps ? fps * .95 + .05 / dt : 1 / dt;
    if (deploy) {
      deploy.frame(now);
      renderer.update(sim, 1, sim.time);
      card.position(sim, renderer);
      if (now - lastHud >= 160) { updateHud(); lastHud = now; }
      frame = requestAnimationFrame(animate);
      return;
    }
    // Once the results are up the battle itself stops; only the celebration keeps moving.
    const running = !paused && !shown;
    if (running) {
      const speed = player?.speed ?? 1;
      accumulator = Math.min(accumulator + dt * speed, CONFIG.step * 4 * Math.max(1, speed));
      while (accumulator >= CONFIG.step) {
        // A replay holds on its last recorded frame instead of inventing what happened next.
        if (player && sim.tick >= player.endTick) { accumulator = 0; break; }
        sim.step(); accumulator -= CONFIG.step;
        syncEconomy();
        if (charges.size || pods.size) settleAbilities();
        if (!result && sim.result !== 'running') { recallPods(); endBattle(now); }
      }
      renderer.adapt(dt * 1000);
    }
    // Inputs recorded while the battle was paused still play back.
    if (player) { player.feed(); player.applyCamera(renderer, sim.tick + (paused ? 0 : accumulator / CONFIG.step)); }
    else recorder?.camera(renderer);
    if (hold) renderer.setZone(hold.point, radius(now), menu.selected?.color ?? '#fff');
    audio.update(sim, !paused);
    renderer.update(sim, running ? accumulator / CONFIG.step : 1, sim.time);
    card.position(sim, renderer);
    if (now - lastHud >= 160) { updateHud(); lastHud = now; }
    if (result && !player && !shown && now - resultTime > RESULTS_DELAY) showResults();
    frame = requestAnimationFrame(animate);
  }
  if (deploy) updateHud(); else begin();
  frame = requestAnimationFrame(animate);
  // Dev builds: browser scripts reach the live battle here, as the sandbox's window.__battle.
  if (dev) (window as unknown as { __mission?: object }).__mission = { get sim() { return sim; }, get deploying() { return !!deploy; }, get result() { return result; }, get shown() { return shown; }, audio, renderer };
  return () => {
    if (dev) delete (window as unknown as { __mission?: object }).__mission;
    disposed = true; cancelAnimationFrame(frame); listeners.abort(); deploy?.dispose();
    input.dispose(); menu.dispose(); audio.dispose(); renderer.dispose();
    renderer.webgl.forceContextLoss();
  };
}
