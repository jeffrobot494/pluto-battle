import { BattleAudio } from './audio.ts';
import { BattleInput, type GroundPoint } from './battle-input.ts';
import { CONFIG } from './config.ts';
import { CAMPAIGN_PRICES, ENEMY_REWARD, type Level } from './content.ts';
import { aiModel } from './ai-catalog.ts';
import { clampRank, type GameSettings } from './game-settings.ts';
import { createMission, deployArmy, missionResult, prepareMission, type MissionArmy, type MissionResult, type MissionSoldier, type PlayerSpawn } from './mission.ts';
import { DeployPhase, type DeployPlan } from './mission-deploy.ts';
import { BattleRenderer } from './renderer.ts';
import { SoldierCard } from './soldier-card.ts';
import { UpgradeMenu } from './upgrade-menu.ts';
import { UPGRADES, zoneRadius, type Upgrade } from './upgrades.ts';
import type { TuningDefaults } from './tuning.ts';

export interface BattleOptions {
  level: Level; army: MissionArmy;
  /** Start the battle at once from this spawn. Without it, the battle opens on the deploy phase. */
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
  leave: () => void; finish: (result: MissionResult) => void;
}

export function mountMissionBattle(host: HTMLElement, options: BattleOptions) {
  const { level, army, settings, tuning } = options, ai = { settings, model: aiModel };
  // The deploy phase shows a prepared mission; deploying builds the battle afresh, with the same enemy layout.
  const prepared = options.spawn ? undefined : prepareMission(level, tuning);
  let { sim, soldiers } = options.spawn ? createMission(level, army, options.spawn, ai, tuning) : { sim: prepared!.sim, soldiers: new Map<number, MissionSoldier>() };
  host.innerHTML = `<main id="battle-app" class="mission-battle">
    <div id="viewport"></div><div class="vignette" aria-hidden="true"></div>
    <header class="mission-hud">
      <button type="button" data-back></button>
      <div class="mission-hud-center"><strong data-title></strong><div class="mission-counts">
        <span data-allies></span><span data-enemies></span><span data-credits></span>
      </div></div>
      <button type="button" data-pause aria-pressed="false">Pause</button>
    </header>
    <div class="mission-camera"><button type="button" data-zoom="1.2" aria-label="Zoom in">+</button>
      <button type="button" data-zoom="0.8333333" aria-label="Zoom out">−</button>
      <button type="button" data-center>Center</button></div>
  </main>`;
  const app = host.querySelector<HTMLElement>('#battle-app')!;
  const find = <T extends HTMLElement = HTMLElement>(selector: string) => app.querySelector<T>(selector)!;
  const renderer = new BattleRenderer(find('#viewport'), sim.tuning);
  const audio = new BattleAudio();
  const listeners = new AbortController();
  const pause = find<HTMLButtonElement>('[data-pause]'), creditsLabel = find('[data-credits]');
  const initialEnemies = sim.alive[1];
  let credits = army.credits, spent = 0, defeated = 0, vehicleCount = 0, buyingTrucks = false;
  let frame = 0, lastFrame = 0, accumulator = 0, lastHud = -Infinity;
  let paused = false, disposed = false, resultTime = 0, result: MissionResult | undefined;
  let hold: { point: GroundPoint; at: number } | undefined;

  find('[data-title]').textContent = level.name;
  find('[data-back]').textContent = options.leaveLabel ?? '← Leave battle';
  const card = new SoldierCard(app, () => inspect(0), id => deploy ? deploy.preview.records.get(id) : soldiers.get(id));
  const menu = new UpgradeMenu(app, () => {});
  find('.upgrade-target').hidden = true;
  let deploy: DeployPhase | undefined = prepared
    && new DeployPhase(app, renderer, prepared, army, options.plan ?? { zones: [], zone: 0 }, settings, start, options.heading);
  /** Leaves the deploy phase (or skips it) and starts the clock. */
  function begin() {
    deploy?.dispose(); deploy = undefined;
    renderer.idle = false; app.classList.remove('deploying');
    inspect(0);
    vehicleCount = sim.vehicles.totalDeployed;
    audio.reset(sim);
    renderer.setSoldierRanks(sim, id => { const record = soldiers.get(id); return record ? clampRank(settings, record.level) : 0; });
    menu.setTruckRange(sim.vehicles.range);
    menu.element.hidden = level.upgrades.length === 0;
    pause.hidden = false;
    lastFrame = 0; accumulator = 0;
    updateHud();
  }
  function start(spawn: PlayerSpawn) {
    if (disposed || !deploy) return;
    try { ({ sim, soldiers } = deployArmy(prepareMission(level, tuning), army, spawn, ai)); }
    catch (reason) { deploy.fail(reason instanceof Error ? reason.message : 'The battle could not start.'); return; }
    begin();
  }
  if (deploy) { renderer.idle = true; app.classList.add('deploying'); menu.element.hidden = pause.hidden = true; }
  for (const upgrade of UPGRADES) {
    const button = find<HTMLButtonElement>(`[data-upgrade="${upgrade.id}"]`);
    button.hidden = !level.upgrades.includes(upgrade.id);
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
    sim.vehicles.paint(point.x, point.z, radius, 1, false, limit);
    buyingTrucks = true;
    menu.say('Placing trucks…');
    sim.vehicles.place(true);
    syncEconomy(); updateHud();
  }
  function radius(now: number) {
    return zoneRadius((now - hold!.at) / 1000, Math.hypot(level.width, level.length));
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
      const upgrade = deploy ? undefined : menu.selected;
      if (sim.result === 'running' && upgrade?.kind === 'weapon') buyWeapons(upgrade, [slot]);
      if (sim.result === 'running' && upgrade?.kind === 'vehicle') menu.say('Hold the battlefield to deploy a truck crew.');
      inspect(sim.id[slot]);
    },
    holdStart(point) {
      if (deploy) deploy.holdStart(point);
      else if (sim.result === 'running') hold = { point, at: performance.now() };
    },
    holdEnd(commit) {
      if (deploy) { deploy.holdEnd(commit); return; }
      if (commit && hold && menu.selected && sim.result === 'running') {
        const { point } = hold, size = radius(performance.now());
        if (menu.selected.kind === 'vehicle') buyTrucks(point, size);
        else {
          const slots: number[] = [];
          for (let i = 0; i < sim.used; i++) if ((sim.x[i] - point.x) ** 2 + (sim.z[i] - point.z) ** 2 <= size ** 2) slots.push(i);
          buyWeapons(menu.selected, slots);
        }
      }
      hold = undefined; renderer.setZone(null);
    },
    hover() {}, hoverEnd() {},
    lockPan(locked) { renderer.controls.enablePan = !locked; },
  });
  function setPaused(value: boolean) {
    if (result || deploy) return;
    paused = value; accumulator = 0; lastFrame = 0; input.reset();
    if (paused) audio.stop();
    pause.textContent = paused ? 'Resume' : 'Pause'; pause.setAttribute('aria-pressed', String(paused));
  }
  function updateHud() {
    find('[data-allies]').textContent = `${sim.alive[0]} Plutonians`;
    find('[data-enemies]').textContent = `${sim.alive[1]} Sectoids`;
    const reserved = buyingTrucks ? sim.vehicles.pendingCrews * CAMPAIGN_PRICES.truck : 0;
    creditsLabel.textContent = `${credits - reserved} cr`;
    card.update(sim);
  }
  const eventOptions = { signal: listeners.signal };
  find('[data-back]').addEventListener('click', options.leave, eventOptions);
  pause.addEventListener('click', () => setPaused(!paused), eventOptions);
  find('[data-center]').addEventListener('click', () => renderer.resetCamera(), eventOptions);
  for (const button of app.querySelectorAll<HTMLButtonElement>('[data-zoom]')) button.addEventListener('click', () => renderer.zoom(Number(button.dataset.zoom)), eventOptions);
  app.addEventListener('pointerdown', () => void audio.unlock(), eventOptions);
  document.addEventListener('visibilitychange', () => { if (document.hidden) setPaused(true); }, eventOptions);
  document.addEventListener('keydown', event => {
    if (event.repeat || event.target instanceof Element && event.target.closest('input,select,textarea')) return;
    if (event.code === 'Escape') options.leave();
    else if (event.code === 'KeyC') renderer.resetCamera();
    else if (deploy) return;
    else if (event.code === 'Space' && !(event.target instanceof Element && event.target.closest('button'))) { event.preventDefault(); setPaused(!paused); }
    else {
      const upgrade = UPGRADES.find(upgrade => event.code === `Digit${upgrade.key}` && level.upgrades.includes(upgrade.id));
      if (upgrade) menu.toggle(upgrade.id);
    }
  }, eventOptions);

  function animate(now: number) {
    if (disposed) return;
    const dt = lastFrame ? Math.min(.1, (now - lastFrame) / 1000) : CONFIG.step;
    lastFrame = now;
    if (deploy) {
      deploy.frame(now);
      renderer.update(sim, 1, sim.time);
      card.position(sim, renderer);
      if (now - lastHud >= 160) { updateHud(); lastHud = now; }
      frame = requestAnimationFrame(animate);
      return;
    }
    if (!paused) {
      accumulator = Math.min(accumulator + dt, CONFIG.step * 4);
      while (accumulator >= CONFIG.step) {
        sim.step(); accumulator -= CONFIG.step;
        syncEconomy();
        if (!result && sim.result !== 'running') {
          result = missionResult(sim, soldiers, credits, defeated, spent, settings);
          resultTime = now; input.reset(); pause.disabled = true;
        }
      }
      renderer.adapt(dt * 1000);
    }
    if (hold) renderer.setZone(hold.point, radius(now), menu.selected?.color ?? '#fff');
    audio.update(sim, !paused);
    renderer.update(sim, paused ? 1 : accumulator / CONFIG.step, sim.time);
    card.position(sim, renderer);
    if (now - lastHud >= 160) { updateHud(); lastHud = now; }
    if (result && now - resultTime > 900) { options.finish(result); return; }
    frame = requestAnimationFrame(animate);
  }
  if (deploy) updateHud(); else begin();
  frame = requestAnimationFrame(animate);
  return () => {
    disposed = true; cancelAnimationFrame(frame); listeners.abort(); deploy?.dispose();
    input.dispose(); menu.dispose(); audio.dispose(); renderer.dispose();
    renderer.webgl.forceContextLoss();
  };
}
