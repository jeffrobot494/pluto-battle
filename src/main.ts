/// <reference types="vite/client" />
// Loads saved settings from RUN before any module below reads them.
import './rundot-storage.ts';
import './style.css';
import { CONFIG } from './config.ts';
import { BattleSimulation } from './simulation.ts';
import { BattleRenderer } from './renderer.ts';
import { loadTuning, saveTuning, deploymentError, expandDeployment, effectiveTurretRange, TURRET_RANGE_ERROR, type TuningDefaults } from './tuning.ts';
import { TuningPanel } from './tuning-panel.ts';
import { BattleAudio, SOUND_EFFECTS } from './audio.ts';
import { music } from './music.ts';
import { audioPreferences } from './audio-preferences.ts';
import { ARMY_ITEMS, copyEquipment, equipmentPercent, loadEquipment, saveEquipment, validateEquipment, type EquipmentSettings } from './equipment.ts';
import type { Command } from './simulation.ts';
import { EquipmentTab } from './equipment-panel.ts';
import { prepareTerrain } from './navigation.ts';
import { archetypeById, pickArchetype } from './terrain-archetypes.ts';
import { biomeById } from './biomes.ts';
import { PerformanceCapture } from './performance-capture.ts';
import type { TruckTraceReport } from './truck-trace.ts';
import { serializeTruckTrace } from './truck-trace-export.ts';
import { BENCHMARK_SCENARIOS, VehicleBenchmark, benchmarkTuning, liftBenchmarkLimits, usesTrucks, type BenchmarkScenario } from './vehicle-benchmark.ts';
import { BattleInput, type GroundPoint } from './battle-input.ts';
import { UpgradeMenu } from './upgrade-menu.ts';
import { SoldierCard } from './soldier-card.ts';
import { BattleRoster, Roster, loadRoster, saveRoster } from './soldiers.ts';
import { SoldierList, SoldiersTab } from './soldiers-panel.ts';
import { ReplayPlayer, ReplayRecorder, validReplay, type Replay, type ReplayEvent } from './replay.ts';
import { pickPovSoldier, type PovStats } from './replay-pov.ts';
import { PovCamera } from './pov-camera.ts';
import { isMissionReplay } from './mission-replay.ts';
import { downloadJson } from './save-file.ts';
import { isScenarioReplay, type ScenarioReplay } from './ai/replay-v2.ts';
import { ScenarioAnalysis, ScenarioPlayback, openScenarioReplay, type OpenedReplay } from './ai/playback.ts';
import { DecisionInspector } from './ai-inspector.ts';
import { SoldierAiTab, loadSoldierAi, modelsOf, skillsOf, type SoldierAiChoice } from './soldier-ai-panel.ts';
import { installSideModels } from './ai/game-controllers.ts';
import { createFlag } from './ai/flag.ts';
import { detectPlatform } from './platform.ts';
import { parseModel, type Model } from './ai/model.ts';
import { ABILITY, castRadius, reinforcementCount, type DropSoldier } from './abilities.ts';
import { NEUTRAL_ZONE_COLOR, TARGET_KEY, UPGRADE_TARGETS, UPGRADES, upgradeForKey, zoneRadius, type AbilityUpgrade, type InfantryUpgrade, type UpgradeId, type UpgradeTarget, type UpgradeTargetId } from './upgrades.ts';
import { groundType, TRUCK_TYPE, vehicleKeyOf, vehicleTypeOf, type VehicleKey } from './vehicle-types.ts';

const icons = {
  pause: '<svg viewBox="0 0 20 20" fill="currentColor"><path d="M5 4h3v12H5zm7 0h3v12h-3z"/></svg>',
  play: '<svg viewBox="0 0 20 20" fill="currentColor"><path d="m6 3 11 7-11 7z"/></svg>',
  restart: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M4.6 5a7 7 0 1 1-1.3 7M4 1v5h5"/></svg>',
  map: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5"><path d="m2 15 5-9 3 5 2-3 6 7z"/><circle cx="14.5" cy="4.5" r="1.6"/></svg>',
  focus: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M7 3H3v4m10-4h4v4M3 13v4h4m10-4v4h-4"/><circle cx="10" cy="10" r="2.5"/></svg>',
  stats: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M2 14h3l3-9 4 12 3-8h3"/></svg>',
  sound: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M3 8h3l4-4v12l-4-4H3zM13 7a5 5 0 0 1 0 6m3-9a9 9 0 0 1 0 12"/></svg>',
  muted: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M3 8h3l4-4v12l-4-4H3zM13 7l6 6m0-6-6 6"/></svg>',
};

interface SimulatorOptions { unlocks: ReadonlySet<UpgradeId>; back: () => void; backLabel?: string }

export async function mountSandbox(host: HTMLElement, simulator?: SimulatorOptions) {
  const aiTools = !simulator && (await detectPlatform()) !== 'mobile';
  const allowed = (id: UpgradeId) => !simulator || simulator.unlocks.has(id);
  const itemAllowed = (slot: number) => ARMY_ITEMS.some(item => item.slot === slot && (item.id === 'rifle' || allowed(item.id)));
  function effectiveEquipment(values: EquipmentSettings) {
    const equipment = copyEquipment(values);
    if (simulator) for (const army of equipment) for (const item of ARMY_ITEMS) {
      if (item.id !== 'rifle' && !allowed(item.id)) army[item.id] = 0;
    }
    return equipment;
  }
  function saveLoadout(values: EquipmentSettings) {
    if (!simulator) { saveEquipment(values); return; }
    const preferences = loadEquipment();
    for (const team of [0, 1] as const) for (const item of ARMY_ITEMS) {
      if (item.id === 'rifle' || allowed(item.id)) preferences[team][item.id] = equipmentPercent(values[team], item.id);
    }
    saveEquipment(preferences);
  }
  function commandAllowed(command: Command) {
    if (command.type === 'squadGo') return true;
    if (command.type === 'ability') return allowed(command.ability) && (command.drop ?? []).every(drop => ARMY_ITEMS.every(item =>
      !((drop.inventory ?? 1) & (1 << item.slot)) || itemAllowed(item.slot)));
    if (command.type === 'deployWalkers' || command.type === 'deployWalkerCrew') return allowed('walker');
    if (command.type === 'deployTrucks' || command.type === 'deployTruckCrew') return allowed(vehicleKeyOf(groundType(command.vehicle)));
    if (command.type === 'explode') return false;
    return command.type === 'spawn' ? itemAllowed(command.weapon ?? 0) : itemAllowed(command.weapon);
  }
  host.innerHTML = `
    <main id="battle-app">
      <div id="viewport"></div><div class="vignette" aria-hidden="true"></div>
      <header class="top-bar">
        <div class="brand"><span class="planet-mark" aria-hidden="true"></span><h1>PLUTO<span>MASS COMBAT</span></h1><span class="prototype-label">PROTOTYPE 001</span></div>
        <div class="sector"><span class="sector-cross" aria-hidden="true">✣</span><div><span id="map-name">TEST RANGE</span><small id="map-region">FLAT FIXTURE</small></div></div>
      </header>
      <section class="army-hud" aria-label="Army status">
        <div class="army plutonians"><div class="army-label"><span class="team-symbol">Ⅰ</span><div>PLUTONIANS<small>EXPEDITIONARY CORPS</small></div></div><div class="army-count"><strong id="pluto-count">100</strong><span>ACTIVE</span></div><div class="strength-track"><div id="pluto-strength"></div></div></div>
        <div class="battle-readout"><span id="state-label"><i></i> LIVE BATTLE</span><time id="battle-time">00:00</time><span class="versus">VS</span></div>
        <div class="army sectoids"><div class="army-label"><span class="team-symbol">Ⅲ</span><div>SECTOIDS<small>HOSTILE WAR PARTY</small></div></div><div class="army-count"><strong id="sectoid-count">100</strong><span>ACTIVE</span></div><div class="strength-track"><div id="sectoid-strength"></div></div></div>
      </section>
      <div class="field-label" aria-hidden="true"><span class="coordinate-line"></span><span>07 / ALIEN SURFACE</span><small>NO ORDERS REQUIRED.</small></div>
      <div class="view-controls" aria-label="Camera controls"><button id="zoom-in" aria-label="Zoom in" title="Zoom in">+</button><span></span><button id="zoom-out" aria-label="Zoom out" title="Zoom out">−</button></div>
      <section id="outcome" class="outcome" hidden aria-live="polite"><span>ENGAGEMENT COMPLETE</span><h2 id="outcome-title"></h2><p id="outcome-description"></p><button id="play-again">New battle, new map <span>↗</span></button> <button id="watch-replay">Watch replay <span>▶</span></button> <button id="watch-pov">Through a soldier's eyes <span>◉</span></button></section>
      <div id="replay-taps" class="replay-taps" aria-hidden="true"></div>
      <section id="replay-bar" class="replay-bar" hidden aria-label="Replay controls"><span class="replay-badge">● REPLAY</span><span id="replay-progress">00:00 / 00:00</span><span class="replay-speeds">${[0.5, 1, 2, 4, 8].map(s => `<button data-speed="${s}" aria-pressed="${s === 1}">${s}×</button>`).join('')}</span><button id="replay-camera" aria-pressed="true">Player camera</button><button id="replay-pov" aria-pressed="false" hidden>Soldier view</button><span id="replay-pov-label"></span><button id="replay-exit">Exit replay</button><span id="replay-sync" role="status"></span><span id="replay-key"></span></section>
      <div id="paused-notice" class="paused-notice" hidden>SIMULATION PAUSED</div>
      <button id="explosion-toggle" class="explosion-toggle" aria-pressed="false" aria-describedby="explosion-status"><span aria-hidden="true">✳</span> Test explosions <small>OFF</small></button>
      <p id="explosion-status" class="explosion-status" role="status" hidden>Click or tap ground to detonate · drag to pan</p>
      <footer class="bottom-bar">
        <div class="battle-note"><span class="status-light"></span><div id="engagement-label">ARMIES ADVANCING<small>100 vs 100 · AUTOMATIC ENGAGEMENT</small></div></div>
        <nav class="battle-controls" aria-label="Battle controls">
          <button id="pause" class="primary" aria-label="Pause battle">${icons.pause}<span>Pause</span></button>
          <button id="restart" aria-label="Restart on this map" title="Restart on this map (R)">${icons.restart}<span>Restart</span></button>
          <button id="new-map" aria-label="New battle on a new map" title="New battle on a new map (N)">${icons.map}<span>New map</span></button>
          <button id="center">${icons.focus}<span>Center view</span></button>
          <button id="sound-mute" aria-label="Mute sound effects" aria-pressed="false">${icons.sound}</button>
        </nav>
        <button id="diagnostics-toggle" class="performance-badge" aria-expanded="false" aria-controls="diagnostics" title="Performance and battle settings (D)">${icons.stats}<strong id="fps-label">—</strong><span>FPS</span></button>
      </footer>
      <div class="input-hint">TAP SELECT <span>·</span> HOLD ZONE <span>·</span> DRAG PAN <span>·</span> RIGHT-DRAG ORBIT <span>·</span> SCROLL / PINCH ZOOM <span>·</span> 1–9 UPGRADES <span>·</span> S ARMY</div>
      <details id="sound-panel" class="sound-panel">
        <summary>${icons.sound}<span>Sound effects</span><span id="sound-state">TAP TO ENABLE</span><span class="sound-chevron" aria-hidden="true">⌃</span></summary>
        <div class="sound-settings">
          <p id="sound-status" role="status">Tap or press a key to enable audio.</p>
          ${SOUND_EFFECTS.map(({ id, label, volume }) => `<div class="sound-control"><div class="sound-label"><label for="volume-${id}">${label}</label><output id="level-${id}" for="volume-${id}">${volume}%</output></div><div class="sound-slider"><input id="volume-${id}" type="range" min="0" max="100" step="1" value="${volume}"/><button id="preview-${id}" aria-label="Preview ${label.toLowerCase()}" title="Preview ${label.toLowerCase()}">${icons.play}</button></div></div>`).join('')}
          <p class="sound-help">0% mutes an effect. Levels save automatically.</p>
        </div>
      </details>
      <aside id="diagnostics" hidden aria-label="Performance and battle settings">
        <div class="panel-heading"><span>FIELD DIAGNOSTICS</span><button id="close-diagnostics" aria-label="Close diagnostics">×</button></div>
        <dl id="metrics"></dl>
        <div class="settings truck-trace-actions"><button id="truck-trace-toggle">Record trucks</button><button id="truck-trace-save" disabled>Save truck trace</button><button id="truck-trace-save-full" disabled>Save full trace</button></div>
        <p id="truck-trace-status" role="status">Record driving decisions and flag trucks that stop for 2 seconds.</p>
        <div class="settings"><label for="deployment">Deployment preset <select id="deployment"><option value="custom" disabled>Custom · tuning panel</option><option value="100">100 vs 100</option><option value="250">250 vs 250</option><option value="500">500 vs 500</option></select></label><label for="quality">Visual quality <select id="quality"><option value="balanced">Adaptive · up to 1.5× pixels</option><option value="low">Low · up to 1× pixels</option></select></label><button id="apply-battle">Deploy preset ${icons.restart}</button></div>
        <p>Restart replays this map; New map (N) rolls a different landscape. Target: 60 FPS at 500 vs 500 on Pixel 10. Physical-phone validation pending.</p>
        <div class="settings"><label for="benchmark-scenario">Benchmark workload <select id="benchmark-scenario">${BENCHMARK_SCENARIOS.map(({ id, label }) => `<option value="${id}">${label}</option>`).join('')}</select></label><button id="benchmark-start">Benchmark 500 vs 500 · 15 min</button><button id="benchmark-save" disabled>Save benchmark report</button></div>
        <p id="benchmark-status" role="status">5-minute warmup, then 10-minute recording. Keep the page visible.</p>
        <div class="settings"><button id="replay-watch-last">Watch last replay</button><button id="replay-save">Save replay file</button><button id="replay-load-button">Load replay file</button><input id="replay-load" type="file" accept=".json,application/json" hidden></div>
        <p id="replay-status" role="status">Every battle is recorded. Replays play back on this device only (prototype).</p>
      </aside>
      <div id="error" hidden role="alert"></div>
    </main>`;

  const $ = <T extends HTMLElement = HTMLElement>(selector: string) => host.querySelector<T>(selector)!;
  let tuning = loadTuning();
  let tuningPanel: TuningPanel;
  let equipment = effectiveEquipment(loadEquipment());
  let equipmentTab: EquipmentTab;
  let soldiersTab: SoldiersTab | undefined;
  let soldierAiTab: SoldierAiTab | undefined;
  let renderer: BattleRenderer;
  try { renderer = new BattleRenderer($('#viewport'), tuning); }
  catch (error) { $('#error').hidden = false; $('#error').textContent = `The battlefield could not start. Enable WebGL and reload. ${error instanceof Error ? error.message : ''}`; throw error; }

  const audio = new BattleAudio(updateSoundStatus);
  music.setContext('mission');
  const soundPanel = $<HTMLDetailsElement>('#sound-panel');
  const muteButton = $<HTMLButtonElement>('#sound-mute');
  updateSoundStatus();

  function updateSoundStatus() {
    const state = audio.state;
    muteButton.disabled = state === 'unavailable';
    muteButton.setAttribute('aria-pressed', String(audio.muted));
    muteButton.setAttribute('aria-label', audio.muted ? 'Unmute audio' : 'Mute audio');
    muteButton.innerHTML = audio.muted || muteButton.disabled ? icons.muted : icons.sound;
    $('#sound-state').textContent = state === 'running' ? 'ON' : state === 'unavailable' ? 'UNAVAILABLE' : 'TAP TO ENABLE';
    $('#sound-status').textContent = state === 'running' ? 'Battle audio on. Preview a sound to tune its level.'
      : state === 'unavailable' ? 'Audio is unavailable in this browser. The battle can still run.'
        : 'Tap or press a key to enable audio.';
  }
  muteButton.addEventListener('click', () => {
    audio.setMuted(!audio.muted);
    if (!audio.muted) void audio.unlock();
  });
  for (const { id } of SOUND_EFFECTS) {
    const slider = $<HTMLInputElement>(`#volume-${id}`), level = $<HTMLOutputElement>(`#level-${id}`);
    slider.value = String(audio.getVolume(id)); level.value = `${slider.value}%`;
    slider.addEventListener('input', () => { audio.setVolume(id, Number(slider.value)); level.value = `${slider.value}%`; });
    $(`#preview-${id}`).addEventListener('click', () => { void audio.preview(id); });
  }
  const unsubscribeMixer = audioPreferences.subscribe(() => {
    for (const { id } of SOUND_EFFECTS) {
      $<HTMLInputElement>(`#volume-${id}`).value = String(audio.getVolume(id));
      $<HTMLOutputElement>(`#level-${id}`).value = `${audio.getVolume(id)}%`;
    }
  });
  // Browsers require a user gesture before the automatically running battle can make sound.
  const audioEvents = new AbortController();
  const unlockAudio = () => { if (!document.hidden) void audio.unlock(); };
  document.addEventListener('pointerdown', unlockAudio, { capture: true, signal: audioEvents.signal });
  document.addEventListener('keydown', unlockAudio, { capture: true, signal: audioEvents.signal });
  soundPanel.addEventListener('toggle', () => { if (soundPanel.open) { toggleDiagnostics(false); tuningPanel?.toggle(false); } });

  let perTeam = tuning.count, seed = tuning.seed;
  const parameters = new URLSearchParams(simulator ? '' : location.search);
  const flatFixture = parameters.get('flat') === '1';
  function freshSeed(previous?: number) {
    const next = crypto.getRandomValues(new Uint32Array(1))[0];
    return next === previous ? (next + 1) >>> 0 : next;
  }
  // `?map=<archetype>` pins every battle to one landscape type.
  const forcedArchetype = archetypeById(parameters.get('map') ?? '')?.id;
  // `?biome=<id>` dresses sandbox battles in a biome (biomes.ts): palette, props and enemy look. Replays stay bare.
  const forcedBiome = biomeById(parameters.get('biome') ?? undefined);
  function sandboxTerrain(values: typeof tuning, mapSeed: number) {
    const value = prepareTerrain(values, mapSeed, forcedArchetype, undefined, [], forcedBiome?.cover ?? [], forcedBiome?.maxPerKind, forcedBiome?.sharedCover);
    if (forcedBiome) { value.terrain.biome = forcedBiome.id; if (forcedBiome.palette) value.terrain.palette = forcedBiome.palette; }
    return value;
  }
  /** A fresh seed whose landscape type differs from the current one, so rerolls always look new. */
  function freshMapSeed() {
    const current = prepared?.terrain.archetype;
    let next = freshSeed(terrainSeed);
    for (let i = 0; !forcedArchetype && i < 24 && pickArchetype(next).id === current; i++) next = freshSeed(terrainSeed);
    return next;
  }
  let terrainSeed = parameters.has('terrain') ? Number(parameters.get('terrain')) >>> 0 : freshSeed();
  let prepared: ReturnType<typeof prepareTerrain> | null = null;
  prepared = flatFixture ? null : sandboxTerrain(tuning, terrainSeed);
  let sim = new BattleSimulation(perTeam, seed, CONFIG.capacity, tuning, prepared?.terrain, prepared?.navigation, equipment), paused = false, accumulator = 0, endAge = 0;
  if (simulator) sim.allowCommand = commandAllowed;
  /** Who drives each side's infantry in this battle (Soldier AI tab; null = built-in behaviour). */
  /** Mobile is for sandbox play: the Soldier AI tab stays (built-in by default), but AI training tools like flagging are hidden. */
  let activeAi: SoldierAiChoice = loadSoldierAi(), activeModels: [Model | null, Model | null] = modelsOf(activeAi);
  installSideModels(sim, activeModels, skillsOf(activeAi));
  /** A replay's controllers: the weight files travel inside the replay, so playback never depends on what is bundled now. */
  function replayModels(replay: Replay): [Model | null, Model | null] {
    const sides = replay.header.soldierAi ?? [null, null];
    return [0, 1].map(n => { const s = sides[n]; return s ? parseModel(s.file) : null; }) as [Model | null, Model | null];
  }
  // Plutonians are drafted at random from the persistent soldier pool every battle.
  const roster = loadRoster(); saveRoster(roster);
  let battleRoster = new BattleRoster(roster, sim), rosterDirty = false;
  function updateRankAppearance() {
    renderer.setSoldierRanks(sim, id => battleRoster.soldier(id)?.level ?? 0);
  }
  updateRankAppearance();
  // Replays (prototype): every battle records its inputs; the viewer re-runs them through the same sim.
  let recorder: ReplayRecorder | null = null, player: ReplayPlayer | ScenarioPlayback | null = null, lastReplay: Replay | null = null;
  /** A v2 scenario replay under inspection: the visible playback plus a headless analysis run that logs every decision. */
  let scenarioView: { opened: OpenedReplay; analysis: ScenarioAnalysis; playback: ScenarioPlayback } | null = null;
  /** The player's own settings while a replay borrows the recorded ones. */
  let replayBackup: { tuning: typeof tuning; equipment: EquipmentSettings } | null = null;
  function startRecording() {
    recorder = new ReplayRecorder({
      version: 1, perTeam, seed, terrainSeed, flat: flatFixture, archetype: forcedArchetype,
      tuning: { ...sim.tuning }, equipment: copyEquipment(sim.equipment), roster: roster.serialize(),
      ...(activeModels[0] || activeModels[1] ? { soldierAi: activeModels.map((m, side) => m && { name: activeAi.models[side] ?? m.name, hash: m.hash, file: m.file, ...(skillsOf(activeAi)[side] ? { skills: true as const } : {}) }) } : {}),
      recordedAt: new Date().toISOString(), screen: { width: innerWidth, height: innerHeight },
    }, sim);
  }
  function finishRecording() {
    if (recorder && recorder.sim.tick > 0) lastReplay = recorder.finish();
    recorder = null;
  }
  /** A throwaway roster for playback, so replayed deaths and promotions never touch the player's soldiers. */
  function replayRoster(replay: Replay) {
    const copy = new Roster(); if (!copy.restore(replay.header.roster)) copy.reset(); return copy;
  }
  startRecording();
  function flushRoster() {
    const died = battleRoster.recordDeaths() > 0, ended = battleRoster.recordOutcome();
    if (ended) updateRankAppearance();
    if (died || ended) rosterDirty = true;
    if (rosterDirty) { saveRoster(roster); rosterDirty = false; }
  }
  let explosionTesting = false;
  const canDetonate = () => !paused && !document.hidden && sim.result === 'running';

  // Ability zone: grows from a held ground point; on release the armed action applies inside it.
  let zone: { point: GroundPoint; start: number; released: number; radius: number; color: string } | null = null;
  const ZONE_FADE_MS = 320;
  function zoneColor() { return upgradeMenu?.selected?.color ?? NEUTRAL_ZONE_COLOR; }
  function maxZoneRadius() { return Math.hypot(sim.grid.halfWidth, sim.grid.halfDepth) * 2; }
  /** The held zone's size; plasma keeps its fixed targeting circle. */
  function heldRadius(now: number) {
    const held = zoneRadius((now - zone!.start) / 1000, maxZoneRadius(), tuning.zoneSpeed), upgrade = upgradeMenu?.selected;
    return upgrade?.kind === 'ability' ? castRadius(upgrade.ability, held) : held;
  }
  function updateZone(now: number) {
    if (!zone) return;
    if (!zone.released) { zone.radius = heldRadius(now); zone.color = zoneColor(); }
    const fade = zone.released ? 1 - (now - zone.released) / ZONE_FADE_MS : 1;
    if (fade <= 0) { zone = null; renderer.setZone(null); return; }
    // The release flashes slightly wider so the moment of activation reads clearly.
    renderer.setZone(zone.point, zone.radius * (zone.released ? 1 + (1 - fade) * 0.06 : 1), zone.color, fade);
  }

  /** Gives `upgrade` to the target army's soldiers in the zone; returns how many gained the item. */
  function upgradeArea(upgrade: InfantryUpgrade, point: { x: number; z: number }, radius: number, target: UpgradeTarget = upgradeMenu.target) {
    if (!allowed(upgrade.id) || sim.result !== 'running') return 0;
    let count = 0;
    for (const team of target.teams) {
      count += sim.upgradeCandidates(team, point.x, point.z, radius, upgrade.weapon);
      sim.queue({ type: 'upgradeArea', team, x: point.x, z: point.z, radius, weapon: upgrade.weapon });
    }
    if (paused) { sim.flushCommands(); soldierCard.update(sim); }
    return count;
  }
  function upgradeSoldier(upgrade: InfantryUpgrade, id: number) {
    const i = sim.byId.get(id);
    if (!allowed(upgrade.id) || i === undefined || sim.result !== 'running' || sim.hp[i] <= 0) return;
    sim.queue({ type: 'upgrade', ids: [id], weapon: upgrade.weapon });
    if (paused) sim.flushCommands();
  }
  function deployWalkers(point: { x: number; z: number }, radius: number, target = upgradeMenu.target) {
    if (!allowed('walker') || sim.result !== 'running') return false;
    sim.queue({ type: 'deployWalkers', teams: teamMask(target), x: point.x, z: point.z, radius });
    if (paused) sim.flushCommands();
    return true;
  }
  /** Trucks, or another ground vehicle kind (`vehicle`, a type id). */
  function deployTrucks(point: { x: number; z: number }, radius: number, target = upgradeMenu.target, vehicle = TRUCK_TYPE) {
    if (!allowed(vehicleKeyOf(vehicle)) || sim.result !== 'running') return false;
    if (vehicle === TRUCK_TYPE && (effectiveTurretRange(tuning) === null || sim.vehicles.range === null)) return false;
    const teams = teamMask(target);
    sim.queue({ type: 'deployTrucks', teams, x: point.x, z: point.z, radius, ...(vehicle === TRUCK_TYPE ? {} : { vehicle }) });
    if (paused) sim.flushCommands();
    return true;
  }
  function deployVehicle(id: UpgradeId, point: { x: number; z: number }, radius: number, target = upgradeMenu.target) {
    return id === 'walker' ? deployWalkers(point, radius, target) : deployTrucks(point, radius, target, vehicleTypeOf(id as VehicleKey));
  }
  const teamMask = (target: UpgradeTarget) => target.teams.reduce<number>((mask, team) => mask | (1 << team), 0);
  /** Seconds until `upgrade` can be cast again by the target army (or both). */
  function abilityCooldown(upgrade: AbilityUpgrade, target = upgradeMenu.target) {
    return sim.abilities.readyTime(teamMask(target), ABILITY[upgrade.ability]) - sim.time;
  }
  /**
   * Casts an ability for the target army (both: one zone cast by both). Free in the sandbox, but cooldowns apply.
   * Reinforcements are fresh soldiers with default gear, split across the target teams, since the sandbox has no reserve.
   */
  function castAbility(upgrade: AbilityUpgrade, point: { x: number; z: number }, radius: number, target = upgradeMenu.target) {
    if (!allowed(upgrade.id) || sim.result !== 'running') return false;
    const left = abilityCooldown(upgrade, target);
    if (left > 0) return false;
    const drop: DropSoldier[] | undefined = upgrade.ability !== 'reinforce' ? undefined
      : Array.from({ length: reinforcementCount(tuning, radius) }, (_, n) => ({ team: target.teams[n % target.teams.length], tag: n }));
    sim.queue({ type: 'ability', ability: upgrade.ability, teams: teamMask(target), x: point.x, z: point.z, radius, drop });
    sim.flushCommands();
    return true;
  }
  function selectSoldier(id: number) {
    renderer.selectedId = id; renderer.selectedVehicleId = 0; soldierCard.show(id); soldierCard.update(sim); soldierCard.position(sim, renderer);
  }
  function selectVehicle(id: number) {
    renderer.selectedId = 0; renderer.selectedVehicleId = id; soldierCard.show(0, id); soldierCard.update(sim); soldierCard.position(sim, renderer);
  }
  function onTap(clientX: number, clientY: number) {
    if (explosionTesting) {
      if (canDetonate()) { const point = renderer.pickGround(clientX, clientY, sim); if (point) explode(point); }
      return;
    }
    const upgrade = upgradeMenu.selected;
    if (upgrade) {
      if (upgrade.id === 'walker') {
        const picked = renderer.pickSoldier(clientX, clientY, sim);
        const point = picked >= 0 ? { x: sim.x[picked], z: sim.z[picked] } : renderer.pickGround(clientX, clientY, sim);
        if (!point || !allowed('walker') || sim.result !== 'running') return;
        const candidates: number[] = [], teams = teamMask(upgradeMenu.target);
        for (let i = 0; i < sim.used; i++) {
          if ((teams & (1 << sim.team[i])) && sim.vehicles.canAssignWalker(i)
            && (sim.x[i] - point.x) ** 2 + (sim.z[i] - point.z) ** 2 <= 3 ** 2) candidates.push(i);
        }
        candidates.sort((a, b) => (a === picked ? -1 : b === picked ? 1 :
          (sim.x[a] - point.x) ** 2 + (sim.z[a] - point.z) ** 2 - (sim.x[b] - point.x) ** 2 - (sim.z[b] - point.z) ** 2) || sim.id[a] - sim.id[b]);
        const first = candidates[0];
        if (first === undefined) return;
        const ids = candidates.filter(i => sim.team[i] === sim.team[first]).slice(0, 2).map(i => sim.id[i]);
        if (ids.length !== 2) return;
        sim.queue({ type: 'deployWalkerCrew', ids });
        sim.flushCommands();
        return;
      }
      if (upgrade.kind === 'weapon' || upgrade.kind === 'gear') {
        const slot = renderer.pickSoldier(clientX, clientY, sim);
        if (slot >= 0) upgradeSoldier(upgrade, sim.id[slot]);
      }
      return;
    }
    const truck = renderer.pickVehicle(clientX, clientY, sim);
    if (truck >= 0) { selectVehicle(sim.vehicles.id[truck]); return; }
    const slot = renderer.pickSoldier(clientX, clientY, sim);
    if (slot < 0) { selectSoldier(0); return; }
    selectSoldier(sim.id[slot]);
  }
  const input = new BattleInput(renderer.webgl.domElement, {
    pick: (x, y) => renderer.pickGround(x, y, sim),
    tap: onTap,
    holdStart(point) { zone = { point, start: performance.now(), released: 0, radius: 0, color: zoneColor() }; updateZone(performance.now()); },
    holdEnd(commit) {
      if (!zone) return;
      const now = performance.now(), upgrade = upgradeMenu.selected;
      zone.radius = heldRadius(now); zone.color = zoneColor();
      if (commit && upgrade) {
        if (upgrade.kind === 'ability') castAbility(upgrade, zone.point, zone.radius);
        else if (upgrade.kind === 'vehicle') deployVehicle(upgrade.id, zone.point, zone.radius);
        else upgradeArea(upgrade, zone.point, zone.radius);
      }
      // A canceled hold just disappears; a released one fades out.
      if (commit) zone.released = now; else { zone = null; renderer.setZone(null); }
    },
    hover(x, y) { renderer.setExplosionPreview(explosionTesting && canDetonate() ? renderer.pickGround(x, y, sim) : null, tuning.explosionRadius); },
    hoverEnd() { renderer.setExplosionPreview(null, tuning.explosionRadius); },
    lockPan(locked) { renderer.controls.enablePan = !locked; },
  });
  const upgradeMenu = new UpgradeMenu($('#battle-app'), upgrade => {
    if (upgrade) selectSoldier(0);
    renderer.webgl.domElement.classList.toggle('upgrade-cursor', !!upgrade);
    if (zone && !zone.released) zone.color = zoneColor();
  }, allowed);
  upgradeMenu.setTruckRange(sim.vehicles.range);
  /** The battle so far as a replay, when this battle can be re-run: live and recording, or a v1 replay playing back. */
  const flaggableReplay = () => player instanceof ReplayPlayer ? (player.sim === sim ? player.replay : null) : recorder && recorder.sim === sim ? recorder.finish() : null;
  const soldierCard = new SoldierCard($('#battle-app'), () => selectSoldier(0), id => battleRoster.soldier(id), !aiTools ? undefined : {
    canFlag: () => !!(player instanceof ReplayPlayer ? player.sim === sim : recorder && recorder.sim === sim),
    onOpen: () => setPaused(true),
    onSave: (id, note) => {
      const replay = flaggableReplay();
      if (!replay) return;
      const flag = createFlag(replay, sim, id, note);
      void downloadJson(JSON.stringify(flag), `pluto-flag-${new Date().toISOString().slice(0, 10)}-t${flag.tick}-s${id}.json`)
        .then(where => { $('#replay-status').textContent = `Flag saved to ${where}`; });
    },
  });
  const soldierList = new SoldierList($('#battle-app'), id => selectSoldier(id));
  function resetRoster() {
    roster.reset(); saveRoster(roster); rosterDirty = false;
    // Fresh recruits take the places of the soldiers already on the field (and their stats, before the first tick).
    battleRoster = new BattleRoster(roster, sim);
    if (recorder && sim.tick === 0) startRecording();
    updateRankAppearance();
    soldierCard.update(sim); soldierList.update(battleRoster);
  }
  function explode(point: GroundPoint) {
    sim.queue({ type: 'explode', ...point, radius: tuning.explosionRadius, damage: tuning.explosionDamage, impulse: tuning.explosionImpulse });
  }
  function setExplosionTesting(value: boolean) {
    explosionTesting = value; input.cancel(); renderer.setExplosionPreview(null, tuning.explosionRadius);
    $('#explosion-toggle').setAttribute('aria-pressed', String(value));
    $('#explosion-toggle small').textContent = value ? 'ON' : 'OFF';
    $('#explosion-status').hidden = !value;
    renderer.webgl.domElement.classList.toggle('explosion-cursor', value);
  }
  $('#explosion-toggle').addEventListener('click', () => setExplosionTesting(!explosionTesting));
  audio.reset(sim); updateMapLabel();
  let previousTime = 0, lastHudUpdate = -Infinity, hidden = document.hidden, frameHandle = 0;
  let simMs = 0, renderMs = 0, lastElapsed = 16.67, frames = 0, slowFrames = 0;
  let lastSimMs = 0, lastRenderMs = 0;
  const intervals = new Float32Array(360), samples: number[] = [];
  let intervalCursor = 0, intervalCount = 0;
  let droppedSimulationSeconds = 0;
  const capture = new PerformanceCapture(status => { $('#benchmark-status').textContent = status; $<HTMLButtonElement>('#benchmark-save').disabled = !capture.report; $('#benchmark-start').textContent = capture.active ? 'Stop benchmark' : 'Benchmark 500 vs 500 · 15 min'; });
  let benchmarkFixture: VehicleBenchmark | null = null;
  let savedTruckTrace: TruckTraceReport | null = null;
  let simulationHz = 0, hzTime = 0, hzTicks = 0;
  const plutoCount = $('#pluto-count'), sectoidCount = $('#sectoid-count'), battleTime = $('#battle-time');
  const plutoStrength = $('#pluto-strength'), sectoidStrength = $('#sectoid-strength');
  const stateLabel = $('#state-label'), outcome = $('#outcome'), pauseButton = $('#pause');

  function toggleDiagnostics(force?: boolean) {
    const open = force ?? $('#diagnostics').hidden; $('#diagnostics').hidden = !open;
    $('#diagnostics-toggle').setAttribute('aria-expanded', String(open));
    if (open) { soundPanel.open = false; tuningPanel?.toggle(false); updateHud(); }
  }
  function setPaused(value: boolean) {
    if (value) stopBenchmark('Benchmark stopped: battle paused.');
    paused = value; accumulator = 0;
    previousTime = 0;
    input.cancel(); hzTime = hzTicks = simulationHz = 0;
    if (value) audio.stop();
    const label = value ? simulator && sim.tick === 0 ? 'Start simulation' : 'Resume' : 'Pause';
    pauseButton.innerHTML = `${value ? icons.play : icons.pause}<span>${label}</span>`;
    pauseButton.setAttribute('aria-label', simulator ? label : value ? 'Resume battle' : 'Pause battle');
    $('#paused-notice').hidden = !value || sim.result !== 'running'; updateHud();
  }
  function restart(count?: number, nextSeed?: number, nextTerrainSeed?: number, benchmark?: BenchmarkScenario, replay?: Replay, area = 1) {
    if (simulator && (benchmark || replay)) return false;
    renderer.setPov(null);
    if (!replay && replayBackup) endReplayMode();
    if (!replay && equipmentTab && !equipmentTab.valid) { tuningPanel.showPage(equipmentTab.id); return false; }
    stopBenchmark('Benchmark stopped: new battle.');
    finishRecording();
    if (replay) {
      replayBackup ??= { tuning: { ...tuning }, equipment: copyEquipment(equipment) };
      tuning = { ...replay.header.tuning }; equipment = copyEquipment(replay.header.equipment);
    }
    liftBenchmarkLimits(benchmark ? area : 1);
    const candidate = benchmark ? benchmarkTuning(tuning, benchmark, area) : { ...tuning };
    if (count !== undefined) { candidate.count = count; candidate.columns = Math.ceil(Math.sqrt(count)); Object.assign(candidate, expandDeployment(candidate)); }
    if (nextSeed !== undefined) candidate.seed = nextSeed;
    if (!benchmark) tuning = candidate;
    if (deploymentError(candidate)) { tuningPanel.sync(tuning, sim.tuning); tuningPanel.toggle(true); return false; }
    perTeam = candidate.count; seed = candidate.seed;
    terrainSeed = replay ? replay.header.terrainSeed : nextTerrainSeed === undefined ? freshMapSeed() : nextTerrainSeed >>> 0;
    prepared = (replay ? replay.header.flat : flatFixture) ? null : replay ? prepareTerrain(candidate, terrainSeed, replay.header.archetype) : sandboxTerrain(candidate, terrainSeed);
    stopTruckTrace();
    flushRoster();
    sim = new BattleSimulation(perTeam, seed, CONFIG.capacity, candidate, prepared?.terrain, prepared?.navigation, equipment); accumulator = 0; endAge = 0;
    if (simulator) sim.allowCommand = commandAllowed;
    activeAi = replay ? { models: [0, 1].map(n => replay.header.soldierAi?.[n]?.name ?? null), skills: [0, 1].map(n => !!replay.header.soldierAi?.[n]?.skills) } as SoldierAiChoice : soldierAiTab?.choice ?? loadSoldierAi();
    activeModels = replay ? replayModels(replay) : modelsOf(activeAi);
    installSideModels(sim, activeModels, skillsOf(activeAi));
    upgradeMenu.setTruckRange(sim.vehicles.range);
    battleRoster = new BattleRoster(replay ? replayRoster(replay) : roster, sim); updateRankAppearance(); soldiersTab?.refresh();
    if (replay) beginReplayMode(replay); else startRecording();
    setExplosionTesting(false);
    input.reset(); zone = null; renderer.setZone(null); selectSoldier(0); upgradeMenu.select(null);
    audio.reset(sim);
    updateMapLabel();
    intervalCount = intervalCursor = frames = slowFrames = 0; simMs = renderMs = 0;
    previousTime = 0; droppedSimulationSeconds = 0;
    if (!replay) { saveTuning(tuning); saveLoadout(equipment); }
    tuningPanel.sync(tuning, sim.tuning); equipmentTab.sync(equipment, sim.equipment, perTeam); soldierAiTab?.sync(activeAi);
    $<HTMLSelectElement>('#deployment').value = [100, 250, 500].includes(perTeam) ? String(perTeam) : 'custom';
    outcome.hidden = true; setPaused(!!simulator); updateHud();
    return true;
  }
  const replayBar = $('#replay-bar'), replayTaps = $('#replay-taps');
  function beginReplayMode(replay: Replay) {
    closeScenario();
    const previous = player;
    player = new ReplayPlayer(replay, sim, showReplayTap);
    if (previous) { player.speed = previous.speed; player.followCamera = previous.followCamera; }
    replayBar.hidden = false; $('#replay-key').textContent = ''; replayTaps.replaceChildren();
    toggleDiagnostics(false); updateReplayBar();
  }
  /** Back to the player's own settings; the caller then starts a normal battle. */
  function endReplayMode() {
    closeScenario();
    player = null; replayBar.hidden = true; replayTaps.replaceChildren();
    if (replayBackup) { tuning = replayBackup.tuning; equipment = replayBackup.equipment; replayBackup = null; }
  }
  function watchReplay(replay?: Replay) {
    if (!player) finishRecording();
    const chosen = replay ?? (player instanceof ReplayPlayer ? player.replay : null) ?? lastReplay;
    if (!chosen) { $('#replay-status').textContent = 'No replay yet. Play a battle first.'; return false; }
    return restart(undefined, chosen.header.seed, chosen.header.terrainSeed, undefined, chosen);
  }
  // ---- Soldier's-eye replays: re-run the battle headlessly, pick the busiest survivor, watch through their eyes ----
  /** The last pick, kept so watching the same replay again needs no second pass. */
  let povPick: { replay: Replay; stats: PovStats } | null = null, povBusy = false;
  function povLabel(s: PovStats) {
    const name = battleRoster.soldier(s.id)?.name ?? `#${s.id}`;
    const facts = [`${s.kills} kill${s.kills === 1 ? '' : 's'}`, `${Math.round(s.damageDealt)} dmg dealt`, `${Math.round(s.damageTaken)} taken`, `${Math.round(s.targetedSeconds)}s under fire`];
    if (s.blastsNear) facts.push(`${s.blastsNear} blast${s.blastsNear === 1 ? '' : 's'} nearby`);
    return `◉ ${name.toUpperCase()} · ${facts.join(' · ')}`;
  }
  async function watchThroughEyes() {
    if (povBusy) return;
    if (!player) finishRecording();
    const chosen = (player instanceof ReplayPlayer ? player.replay : null) ?? lastReplay;
    if (!chosen) { $('#replay-status').textContent = 'No replay yet. Play a battle first.'; return; }
    const button = $<HTMLButtonElement>('#watch-pov'), label = button.innerHTML;
    if (povPick?.replay !== chosen) {
      povBusy = true; button.disabled = true;
      try {
        const result = await pickPovSoldier(chosen, 0, f => { button.textContent = `Finding a soldier… ${Math.round(f * 100)}%`; });
        console.info('[pov] pick', { ms: Math.round(result.ms), desyncTick: result.desyncTick, top: result.ranked.slice(0, 5) });
        if (!result.best) { $('#outcome-description').textContent = 'No Plutonian survived this battle.'; return; }
        povPick = { replay: chosen, stats: result.best };
      } finally { povBusy = false; button.disabled = false; button.innerHTML = label; }
    }
    if (!watchReplay(chosen)) return;
    renderer.setPov(new PovCamera(povPick.stats.id)); updateReplayBar();
  }
  function showReplayTap(tap: Extract<ReplayEvent, { kind: 'tap' }>) {
    if (tap.x === undefined || tap.y === undefined) { $('#replay-key').textContent = tap.label; return; }
    const dot = document.createElement('div'); dot.className = 'replay-tap';
    dot.style.left = `${tap.x * 100}%`; dot.style.top = `${tap.y * 100}%`;
    const label = document.createElement('span'); label.textContent = tap.label; dot.append(label);
    replayTaps.append(dot); setTimeout(() => dot.remove(), 1600);
  }
  function updateReplayBar() {
    if (!player) return;
    $('#replay-progress').textContent = `${elapsedLabel(sim.tick * CONFIG.step)} / ${elapsedLabel(player.endTick * CONFIG.step)}${player.finished ? ' · END' : ''}`;
    for (const button of replayBar.querySelectorAll<HTMLButtonElement>('[data-speed]')) button.setAttribute('aria-pressed', String(Number(button.dataset.speed) === player.speed));
    $('#replay-camera').setAttribute('aria-pressed', String(player.followCamera));
    $('#replay-camera').textContent = player.followCamera ? 'Player camera' : 'Free camera';
    const pov = povPick && player instanceof ReplayPlayer && player.replay === povPick.replay ? povPick : null, watching = !!pov && renderer.povId === pov.stats.id;
    $('#replay-pov').hidden = !pov; $('#replay-pov').setAttribute('aria-pressed', String(watching));
    $('#replay-camera').hidden = watching;
    $('#replay-pov-label').textContent = watching ? povLabel(pov.stats) : '';
    const sync = $('#replay-sync');
    sync.textContent = player.desyncTick !== null ? `DESYNC at ${elapsedLabel(player.desyncTick * CONFIG.step)}` : player.checkedHashes ? `in sync · ${player.checkedHashes} checks` : '';
    sync.classList.toggle('desync', player.desyncTick !== null);
  }
  // ---- v2 scenario replays: the decision inspector ---------------------------------------------------------
  const inspector = new DecisionInspector($('#battle-app'), {
    seek: tick => seekScenario(tick),
    step: ticks => { if (scenarioView) { scenarioView.playback.advanceTo(sim.tick + ticks); accumulator = 0; setPaused(true); updateHud(); } },
    togglePause: () => setPaused(!paused),
    select: id => selectSoldier(id),
  });
  function openScenario(replay: ScenarioReplay) {
    if (simulator) return false;
    let opened: OpenedReplay;
    try { opened = openScenarioReplay(replay); } catch (error) { $('#replay-status').textContent = `Scenario replay could not open: ${error instanceof Error ? error.message : error}`; return false; }
    if (!player) finishRecording();
    scenarioView = { opened, analysis: new ScenarioAnalysis(opened), playback: new ScenarioPlayback(opened) };
    showScenario(scenarioView.playback);
    selectSoldier(inspector.defaultSoldier());
    setPaused(true);
    return true;
  }
  /** Puts a scenario playback on screen (a fresh one when seeking backwards), like restart() does for a battle. */
  function showScenario(playback: ScenarioPlayback) {
    const view = scenarioView!, selected = renderer.selectedId;
    stopBenchmark('Benchmark stopped: scenario replay.');
    finishRecording();
    replayBackup ??= { tuning: { ...tuning }, equipment: copyEquipment(equipment) };
    view.playback = playback;
    sim = playback.sim; tuning = { ...sim.tuning }; accumulator = 0; endAge = 0;
    perTeam = Math.max(1, sim.alive[0], sim.alive[1]); seed = view.opened.replay.seed;
    stopTruckTrace(); flushRoster();
    upgradeMenu.setTruckRange(sim.vehicles.range);
    // A throwaway roster: scenario deaths never touch the player's soldiers.
    const scratch = new Roster(); scratch.reset();
    battleRoster = new BattleRoster(scratch, sim); updateRankAppearance();
    const previous = player;
    player = playback; recorder = null;
    if (previous) playback.speed = previous.speed;
    replayBar.hidden = false; $('#replay-key').textContent = `SCENARIO ${view.opened.replay.scenario.name}`; replayTaps.replaceChildren();
    toggleDiagnostics(false);
    setExplosionTesting(false);
    input.reset(); zone = null; renderer.setZone(null); upgradeMenu.select(null);
    audio.reset(sim); updateMapLabel();
    intervalCount = intervalCursor = frames = slowFrames = 0; simMs = renderMs = 0; previousTime = 0; droppedSimulationSeconds = 0;
    tuningPanel.sync(tuning, sim.tuning);
    outcome.hidden = true;
    inspector.show(view.analysis, playback);
    selectSoldier(selected);
    updateReplayBar(); updateHud();
  }
  /** Jumps to `tick`: forward by stepping, backward by re-running from the start (the run is deterministic). */
  function seekScenario(tick: number) {
    if (!scenarioView) return;
    if (tick < sim.tick) showScenario(new ScenarioPlayback(scenarioView.opened));
    scenarioView.playback.advanceTo(tick);
    accumulator = 0; setPaused(true); updateHud();
  }
  function closeScenario() { if (scenarioView) { scenarioView = null; inspector.hide(); } }
  /** Same map, fresh battle. */
  const restartMap = () => restart(undefined, undefined, terrainSeed);
  /** New battle randomness and terrain; Restart intentionally preserves both seeds. */
  const newMap = () => restart(undefined, freshSeed(seed));
  function updateMapLabel() {
    const t = sim.terrain, holder = t.defender === 0 ? 'PLUTONIANS HOLD THE HEIGHTS' : t.defender === 1 ? 'SECTOIDS HOLD THE HEIGHTS' : '';
    $('#map-name').textContent = t.name.toUpperCase();
    $('#map-region').textContent = [t.region.toUpperCase(), holder].filter(Boolean).join(' · ');
  }
  function elapsedLabel(seconds: number) { return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`; }

  function performanceSnapshot() {
    samples.length = intervalCount;
    let sum = 0;
    for (let i = 0; i < intervalCount; i++) { samples[i] = intervals[i]; sum += intervals[i]; }
    samples.sort((a, b) => a - b);
    return {
      fps: intervalCount ? 1000 / (sum / intervalCount) : 0,
      p95: samples[Math.floor(Math.max(0, intervalCount - 1) * 0.95)] ?? 0,
      p99: samples[Math.floor(Math.max(0, intervalCount - 1) * 0.99)] ?? 0,
      simMs, renderMs, frames, slowFrames,
      drawCalls: renderer.webgl.info.render.calls, triangles: renderer.webgl.info.render.triangles,
      activeEffects: renderer.activeEffects, geometries: renderer.webgl.info.memory.geometries,
      textures: renderer.webgl.info.memory.textures,
      live: sim.alive[0] + sim.alive[1], capacity: sim.capacity,
      pixelRatio: renderer.webgl.getPixelRatio(), lastElapsed,
      terrainSeed, terrainArchetype: sim.terrain.archetype, terrainRamps: sim.terrain.ramps.length, terrainGenerationMs: sim.terrain.generationMs, terrainRepairs: sim.terrain.repairs,
      navigationBuildMs: sim.navigation?.buildMs ?? 0, navigationExpansions: sim.navigation?.expansions ?? 0,
      navigationPending: sim.navigation?.fields.filter(f => f.building).length ?? 0,
      rayQueries: sim.terrain.rayQueries, rayCells: sim.terrain.rayCells,
      renderScale: renderer.resolutionScale, simulationTick: sim.tick, droppedSimulationSeconds,
      blockedUnits: sim.blockedUnits,
      projectiles: sim.projectiles.count, projectileHighWater: sim.projectiles.highWater,
      projectileSaturation: sim.projectiles.saturated, projectileHits: sim.totalProjectileHits, projectileImpacts: sim.totalProjectileImpacts,
      simulationHz, tick: sim.tick, airborne: sim.airborne, activeBodies: sim.activeBodies,
      explosionCandidates: sim.explosionCandidates, collisionChecks: sim.collisionChecks,
      explosions: sim.totalExplosions, activeExplosions: renderer.activeExplosions, overwrittenExplosionEffects: sim.explosions.overwritten,
      trucks: sim.vehicles.count, pendingCrews: sim.vehicles.pendingCrews, vehicleWork: { ...sim.vehicles.metrics },
    };
  }

  function updateHud() {
    music.setContext(sim.result !== 'running' && !player ? 'ui' : 'mission');
    const simStatus = host.querySelector('[data-sim-status]');
    if (simStatus) simStatus.textContent = sim.result !== 'running' ? 'Simulation complete' : paused ? sim.tick ? 'Simulation paused' : 'Ready to simulate' : 'Simulation running';
    if (sim.result !== 'running' && sim.vehicles.trace) stopTruckTrace();
    upgradeMenu.setAbilityCooldowns(u => abilityCooldown(u));
    // Deaths reset levels at once (in memory); the roster is saved when the battle ends or is left.
    const died = battleRoster.recordDeaths() > 0, ended = battleRoster.recordOutcome();
    if (ended) updateRankAppearance();
    if (died || ended) { rosterDirty = true; soldiersTab?.refresh(); }
    if (sim.result !== 'running') flushRoster();
    soldierCard.update(sim); soldierList.update(battleRoster); updateReplayBar();
    plutoCount.textContent = String(sim.alive[0]); sectoidCount.textContent = String(sim.alive[1]); battleTime.textContent = elapsedLabel(sim.battleTime);
    $('#explosion-status').textContent = sim.result !== 'running' ? 'Battle ended · restart to test explosions' : paused ? 'Paused · resume to test explosions' : 'Click or tap ground to detonate · drag to pan';
    if (paused || sim.result !== 'running') renderer.setExplosionPreview(null, tuning.explosionRadius);
    plutoStrength.style.width = `${Math.min(100, sim.alive[0] / perTeam * 100)}%`; sectoidStrength.style.width = `${Math.min(100, sim.alive[1] / perTeam * 100)}%`;
    stateLabel.innerHTML = `<i></i> ${sim.result !== 'running' ? 'BATTLE ENDED' : paused ? 'PAUSED' : 'LIVE BATTLE'}`;
    stateLabel.classList.toggle('is-paused', paused || sim.result !== 'running');
    $('#engagement-label').innerHTML = `${sim.result !== 'running' ? 'ENGAGEMENT COMPLETE' : sim.totalShots > 0 ? 'WEAPONS FREE' : 'ARMIES ADVANCING'}<small>${perTeam} vs ${perTeam} · AUTOMATIC ENGAGEMENT</small>`;
    if (sim.result !== 'running') {
      outcome.hidden = false;
      $('#outcome-title').textContent = sim.result === 'draw' ? 'Mutual destruction.' : sim.result === 'plutonians' ? 'Plutonians hold the field.' : 'Sectoids hold the field.';
      $('#outcome-description').textContent = `${sim.alive[0] + sim.alive[1]} survivors · ${sim.totalShots.toLocaleString()} shots fired · ${elapsedLabel(sim.battleTime)}`;
      $('#paused-notice').hidden = true;
    }
    const stats = performanceSnapshot(); $('#fps-label').textContent = stats.fps ? String(Math.round(stats.fps)) : '—';
    $('#diagnostics-toggle').classList.toggle('slow', stats.fps > 0 && stats.fps < 50);
    if (!$('#diagnostics').hidden) {
      updateTruckTraceControls();
      const entries = [
        ['Frame p95 / p99', `${stats.p95.toFixed(1)} / ${stats.p99.toFixed(1)} ms`],
        ['Simulation / frame', `${stats.simMs.toFixed(2)} ms`], ['Render submission', `${stats.renderMs.toFixed(2)} ms`],
        ['Draw calls / triangles', `${stats.drawCalls} / ${(stats.triangles / 1000).toFixed(1)}k`],
        ['Live units / effects', `${stats.live} / ${stats.activeEffects}`], ['Unit capacity', `${stats.capacity}`],
        ['Geometry / textures', `${stats.geometries} / ${stats.textures}`], ['Pixel ratio', `${stats.pixelRatio.toFixed(2)}×`],
        ['Simulation rate', `${stats.simulationHz.toFixed(1)} Hz`], ['Airborne / moving bodies', `${stats.airborne} / ${stats.activeBodies}`],
        ['Blast candidates / contacts', `${stats.explosionCandidates} / ${stats.collisionChecks}`],
        ['Explosions / visible', `${stats.explosions} / ${stats.activeExplosions}`], ['Overwritten blast visuals', String(stats.overwrittenExplosionEffects)],
        ['Frames > 33.4 ms', `${stats.slowFrames} / ${stats.frames}`],
        ['Terrain seed / map', `${stats.terrainSeed} / ${stats.terrainArchetype}`], ['Ramps / repairs', `${stats.terrainRamps} / ${stats.terrainRepairs}`], ['Terrain / navigation build', `${stats.terrainGenerationMs.toFixed(1)} / ${stats.navigationBuildMs.toFixed(1)} ms`],
        ['Navigation nodes / pending', `${stats.navigationExpansions} / ${stats.navigationPending}`],
        ['Render scale / lost sim time', `${Math.round(stats.renderScale * 100)}% / ${stats.droppedSimulationSeconds.toFixed(2)}s`],
        ['Blocked > 2 seconds', `${stats.blockedUnits}`],
        ['Trucks / crews waiting', `${stats.trucks} / ${stats.pendingCrews}`],
        ['Truck decisions / longest wait', `${stats.vehicleWork.decisions} / ${(stats.vehicleWork.maxQueueDelay * 1000).toFixed(0)} ms`],
        ['Truck contacts / rams', `${stats.vehicleWork.contacts} / ${stats.vehicleWork.rams}`],
      ];
      $('#metrics').innerHTML = entries.map(([label, value]) => `<div><dt>${label}</dt><dd>${value}</dd></div>`).join('');
    }
  }

  $('#pause').addEventListener('click', () => setPaused(!paused));
  $('#restart').addEventListener('click', () => restartMap());
  $('#new-map').addEventListener('click', () => newMap());
  $('#play-again').addEventListener('click', () => newMap());
  $('#center').addEventListener('click', () => renderer.resetCamera());
  $('#zoom-in').addEventListener('click', () => renderer.zoom(1.2));
  $('#zoom-out').addEventListener('click', () => renderer.zoom(1 / 1.2));
  $('#diagnostics-toggle').addEventListener('click', () => toggleDiagnostics());
  $('#close-diagnostics').addEventListener('click', () => toggleDiagnostics(false));
  $('#quality').addEventListener('change', () => renderer.setQuality($('#quality') instanceof HTMLSelectElement && $<HTMLSelectElement>('#quality').value === 'low' ? 'low' : 'balanced'));
  /** `area` multiplies the benchmark battlefield's area past the Tuning limits; capture scripts only. */
  function startBenchmark(warmup = 300, duration = 600, scenario: BenchmarkScenario = 'infantry', area = 1) {
    if (!(area >= 1 && area <= 8)) return false;
    if (!BENCHMARK_SCENARIOS.some(({ id }) => id === scenario)) return false;
    if (usesTrucks(scenario) && effectiveTurretRange(tuning) === null) { $('#benchmark-status').textContent = TURRET_RANGE_ERROR; return false; }
    if (!restart(undefined, seed, terrainSeed, scenario, undefined, area)) return false;
    recorder = null; // Benchmarks write health directly, which a replay cannot reproduce.
    sim.hp.fill(1e8, 0, sim.used);
    benchmarkFixture = new VehicleBenchmark(scenario);
    capture.start(terrainSeed, seed, sim.tuning, warmup, duration, scenario);
    $('#benchmark-start').textContent = 'Stop benchmark'; return true;
  }
  function finishBenchmark() {
    benchmarkFixture = null;
    sim.weaponsEnabled = true;
    for (let i = 0; i < sim.used; i++) sim.hp[i] = Math.min(sim.hp[i], sim.maxHealth(i));
    $('#benchmark-start').textContent = 'Benchmark 500 vs 500 · 15 min';
    $<HTMLButtonElement>('#benchmark-save').disabled = !capture.report;
  }
  function stopBenchmark(reason?: string) { if (capture.active) { capture.cancel(reason); finishBenchmark(); } }
  $('#benchmark-start').addEventListener('click', () => {
    if (capture.active) stopBenchmark();
    else startBenchmark(300, 600, $<HTMLSelectElement>('#benchmark-scenario').value as BenchmarkScenario);
  });
  $('#benchmark-save').addEventListener('click', () => {
    if (capture.report) downloadJson(JSON.stringify(capture.report, null, 2), `pluto-1000-${capture.report.scenario}-${terrainSeed}.json`);
  });
  $('#watch-replay').addEventListener('click', () => watchReplay());
  $('#watch-pov').addEventListener('click', () => { void watchThroughEyes(); });
  $('#replay-pov').addEventListener('click', () => {
    if (!povPick) return;
    renderer.setPov(renderer.povId ? null : new PovCamera(povPick.stats.id)); updateReplayBar();
  });
  $('#replay-watch-last').addEventListener('click', () => watchReplay());
  $('#replay-exit').addEventListener('click', () => newMap());
  $('#replay-camera').addEventListener('click', () => { if (player) { player.followCamera = !player.followCamera; updateReplayBar(); } });
  for (const button of replayBar.querySelectorAll<HTMLButtonElement>('[data-speed]')) button.addEventListener('click', () => { if (player) { player.speed = Number(button.dataset.speed); updateReplayBar(); } });
  $('#replay-save').addEventListener('click', () => {
    // Mid-battle, this saves the battle so far and keeps recording.
    const replay = (player instanceof ReplayPlayer ? player.replay : null) ?? (recorder && recorder.sim.tick > 0 ? recorder.finish() : lastReplay);
    if (!replay) { $('#replay-status').textContent = 'No replay yet. Play a battle first.'; return; }
    void downloadJson(JSON.stringify(replay), `pluto-replay-${replay.header.recordedAt.replace(/[:.]/g, '-')}.json`)
      .then(where => { $('#replay-status').textContent = `Replay saved to ${where}`; });
  });
  $('#replay-load-button').addEventListener('click', () => $<HTMLInputElement>('#replay-load').click());
  $<HTMLInputElement>('#replay-load').addEventListener('change', async event => {
    const input = event.currentTarget as HTMLInputElement, file = input.files?.[0]; input.value = '';
    if (!file) return;
    try {
      const data: unknown = JSON.parse(await file.text());
      if (isScenarioReplay(data)) openScenario(data); else if (validReplay(data)) watchReplay(data);
      else if (isMissionReplay(data)) $('#replay-status').textContent = 'That is a mission replay. Open it from a level editor playtest (press D).';
      else $('#replay-status').textContent = 'That replay is unsupported or uses older combat rules. Record a new replay with aimed projectiles.';
    } catch { $('#replay-status').textContent = 'That replay file could not be read.'; }
  });
  /** What a tap hit, in words a viewer can read. */
  function tapLabel(target: EventTarget | null) {
    if (!(target instanceof Element)) return 'screen';
    if (target === renderer.webgl.domElement) return 'battlefield';
    const element = target.closest('button, summary, select, input, label, [role="button"], [role="tab"]') ?? target;
    const text = element.getAttribute('aria-label') || element.textContent?.trim().replace(/\s+/g, ' ') || element.id || element.tagName.toLowerCase();
    return text.slice(0, 40);
  }
  document.addEventListener('pointerdown', event => { recorder?.tap(tapLabel(event.target), event.clientX / innerWidth, event.clientY / innerHeight); }, { capture: true, signal: audioEvents.signal });
  document.addEventListener('keydown', event => { if (!event.repeat) recorder?.tap(`key ${event.key === ' ' ? 'Space' : event.key}`); }, { capture: true, signal: audioEvents.signal });
  // Dev route: `?replay=<url>` opens a saved replay file.
  const replayUrl = parameters.get('replay');
  if (replayUrl) fetch(replayUrl).then(response => response.json()).then((data: unknown) => { if (isScenarioReplay(data)) openScenario(data); else if (validReplay(data)) watchReplay(data); else throw new Error('not a replay'); })
    .catch(error => { $('#error').hidden = false; $('#error').textContent = `Replay could not load: ${error instanceof Error ? error.message : error}`; });

  function truckTraceReport() { return sim.vehicles.trace?.report() ?? savedTruckTrace; }
  function updateTruckTraceControls() {
    const trace = sim.vehicles.trace;
    const button = $<HTMLButtonElement>('#truck-trace-toggle');
    button.textContent = trace ? 'Stop recording' : 'Record trucks';
    button.disabled = !trace && sim.result !== 'running';
    const canSave = Boolean(trace || savedTruckTrace);
    $<HTMLButtonElement>('#truck-trace-save').disabled = !canSave;
    $<HTMLButtonElement>('#truck-trace-save-full').disabled = !canSave;
    const status = $('#truck-trace-status');
    const message = trace ? `${paused ? 'Recording paused' : 'Recording'} · ${trace.trackedCount} tracked · ${trace.stoppedCount} stopped`
      : savedTruckTrace ? `Trace ready · ${savedTruckTrace.trucks.length} tracked · ${savedTruckTrace.stoppedTruckIds.length} stopped at end`
      : 'Record driving decisions and flag trucks that stop for 2 seconds.';
    if (status.textContent !== message) status.textContent = message;
  }
  function startTruckTrace() {
    if (sim.result !== 'running') return false;
    savedTruckTrace = null;
    sim.vehicles.startTrace();
    updateTruckTraceControls();
    return true;
  }
  function stopTruckTrace() {
    if (sim.vehicles.trace) savedTruckTrace = sim.vehicles.stopTrace();
    updateTruckTraceControls();
    return savedTruckTrace;
  }
  $('#truck-trace-toggle').addEventListener('click', () => {
    if (sim.vehicles.trace) stopTruckTrace();
    else startTruckTrace();
  });
  function saveTruckTrace(full: boolean) {
    const report = truckTraceReport();
    if (report) downloadJson(serializeTruckTrace(report, full), `pluto-trucks-${report.map}-${report.terrainSeed}-tick-${report.throughTick}${full ? '-full' : ''}.json`);
  }
  $('#truck-trace-save').addEventListener('click', () => saveTruckTrace(false));
  $('#truck-trace-save-full').addEventListener('click', () => saveTruckTrace(true));
  $('#apply-battle').addEventListener('click', () => {
    const count = Number($<HTMLSelectElement>('#deployment').value);
    if (Number.isFinite(count)) restart(count, undefined, terrainSeed);
  });
  // In-mission settings live as tabs of the tuning panel (TUNING groups or TuningPage tabs), never as separate panels.
  equipmentTab = new EquipmentTab(equipment, tuning.count, values => { equipment = effectiveEquipment(values); saveLoadout(equipment); },
    simulator ? id => id === 'rifle' || allowed(id) : undefined);
  equipmentTab.updateRifle(sim.rifle);
  soldiersTab = new SoldiersTab(roster, resetRoster, () => soldierList.toggle(true, battleRoster));
  soldierAiTab = new SoldierAiTab(loadSoldierAi());
  tuningPanel = new TuningPanel($('#battle-app'), tuning, values => {
    stopBenchmark('Benchmark stopped: tuning changed.');
    tuning = values; sim.applyLiveTuning(tuning);
    saveTuning({ ...tuning, range: sim.rifle.range, rocketRange: sim.rocket.range, turretRangePosition: sim.tuning.turretRangePosition });
    tuningPanel.sync(tuning, sim.tuning);
    upgradeMenu.setTruckRange(sim.vehicles.range, effectiveTurretRange(tuning) === null);
    equipmentTab.updateCount(tuning.count); equipmentTab.updateRifle(sim.rifle); updateHud();
  }, () => restartMap(), [equipmentTab, soldiersTab, soldierAiTab], import.meta.env.DEV && !simulator ? saveTuningDefaults : undefined);
  /** Dev server only (vite.config.ts): merges one tab's values into content/tuning-defaults.json, which missions use. */
  async function saveTuningDefaults(values: TuningDefaults) {
    const response = await fetch('/api/tuning-defaults', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ values }) });
    if (!response.ok) throw new Error(`${response.status} ${await response.text()}`);
    return (await response.json() as { path: string }).path;
  }
  function closeOtherPanels() { if (!tuningPanel.element.hidden) { soundPanel.open = false; toggleDiagnostics(false); } }
  function openTuning() { tuningPanel.toggle(); closeOtherPanels(); }
  function openEquipment() { if (tuningPanel.isPageOpen(equipmentTab.id)) tuningPanel.toggle(false); else tuningPanel.showPage(equipmentTab.id); closeOtherPanels(); }
  tuningPanel.toggleButton.addEventListener('click', closeOtherPanels);
  const mobileHud = matchMedia('(max-width: 600px), (max-width: 960px) and (max-height: 600px) and (pointer: coarse)');
  const battleApp = $('#battle-app');
  function layoutHud() {
    battleApp.classList.toggle('mobile-hud', mobileHud.matches);
    if (simulator) return;
    if (mobileHud.matches) {
      muteButton.before(tuningPanel.toggleButton);
      soundPanel.open = false;
      if (explosionTesting) setExplosionTesting(false);
    } else {
      tuningPanel.element.before(tuningPanel.toggleButton);
    }
  }
  layoutHud();
  mobileHud.addEventListener('change', layoutHud, { signal: audioEvents.signal });
  $<HTMLSelectElement>('#deployment').value = [100, 250, 500].includes(perTeam) ? String(perTeam) : 'custom';
  document.addEventListener('keydown', event => {
    const typing = event.target instanceof Element && event.target.closest('input, select, textarea');
    const upgrade = typing || event.repeat ? undefined : upgradeForKey(event.code);
    if (upgrade) { upgradeMenu.toggle(upgrade.id); return; }
    if (!typing && !event.repeat && event.code === `Key${TARGET_KEY}`) { upgradeMenu.cycleTarget(); return; }
    if (event.code !== 'Escape' && event.target instanceof Element && event.target.closest('input, select, button, summary')) return;
    if (event.code === 'Escape' && typing) return;
    if (event.code === 'Space') { event.preventDefault(); setPaused(!paused); }
    if (event.code === 'KeyR') restartMap();
    if (event.code === 'KeyN') newMap();
    if (event.code === 'KeyD' && !simulator) toggleDiagnostics();
    if (event.code === 'KeyT') openTuning();
    if (event.code === 'KeyE') openEquipment();
    if (event.code === 'KeyC') renderer.resetCamera();
    if (event.code === 'Escape' && soldierList.open) { soldierList.toggle(false); return; }
    if (event.code === 'Escape') { toggleDiagnostics(false); soundPanel.open = false; tuningPanel.toggle(false); upgradeMenu.select(null); selectSoldier(0); }
  }, { signal: audioEvents.signal });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { stopBenchmark('Benchmark stopped: page hidden.'); flushRoster(); }
    hidden = document.hidden; previousTime = 0; accumulator = 0;
    input.reset(); hzTime = hzTicks = simulationHz = 0;
    if (hidden) audio.stop();
  }, { signal: audioEvents.signal });

  function frame(now: number) {
    frameHandle = requestAnimationFrame(frame);
    if (hidden) { previousTime = 0; return; }
    const elapsed = previousTime ? (now - previousTime) / 1000 : CONFIG.step; previousTime = now;
    lastElapsed = elapsed * 1000;
    if (elapsed > 0 && elapsed < 1) { intervals[intervalCursor++ % intervals.length] = elapsed * 1000; intervalCount = Math.min(intervalCount + 1, intervals.length); frames++; if (elapsed > 0.0334) slowFrames++; }
    const start = performance.now();
    if (capture.active) sim.weaponsEnabled = !capture.movementPhase;
    // After the result, bodies and blast effects keep settling while the battle clock stays fixed.
    // A replay holds on its last recorded frame instead of inventing what happened next.
    const advancing = (sim.result === 'running' || sim.activeBodies > 0 || sim.time - sim.endedAt < CONFIG.corpseLifetime) && !(player && sim.tick >= player.endTick);
    if (!paused && advancing) {
      droppedSimulationSeconds += Math.max(0, elapsed - 0.1);
      const speed = player?.speed ?? 1;
      accumulator += Math.min(elapsed, 0.1) * speed;
      let steps = 0;
      while (accumulator >= CONFIG.step && steps < 4 * Math.max(1, speed)) {
        if (player && sim.tick >= player.endTick) { accumulator = 0; break; }
        benchmarkFixture?.beforeStep(sim);
        sim.step(); accumulator -= CONFIG.step; steps++; hzTicks++;
      }
      if (accumulator >= CONFIG.step) { const remaining = accumulator % CONFIG.step; droppedSimulationSeconds += accumulator - remaining; accumulator = remaining; }
      hzTime += elapsed;
      if (hzTime >= 1) { simulationHz = hzTicks / hzTime; hzTime = hzTicks = 0; }
    } else if (!paused) endAge += Math.min(elapsed, 0.1);
    const afterSim = performance.now();
    audio.update(sim, !paused);
    if (!paused) renderer.adapt(lastElapsed);
    updateZone(now);
    // Taps and inputs that arrived while the battle was paused or over still play back.
    if (player) { player.feed(); if (!renderer.povId) player.applyCamera(renderer, sim.tick + (paused || !advancing ? 0 : accumulator / CONFIG.step)); }
    else recorder?.camera(renderer);
    renderer.update(sim, paused || !advancing ? 1 : accumulator / CONFIG.step, sim.time + endAge);
    soldierCard.position(sim, renderer);
    if (scenarioView) {
      // The analysis run logs the whole fight in slices of a few milliseconds so the page stays responsive.
      const a = scenarioView.analysis, budget = performance.now() + 6;
      while (!a.done && performance.now() < budget) a.advance(15);
      inspector.update(sim, renderer.selectedId, paused, renderer, renderer.webgl.domElement);
    }
    lastSimMs = afterSim - start; lastRenderMs = performance.now() - afterSim;
    simMs = simMs * 0.9 + lastSimMs * 0.1; renderMs = renderMs * 0.9 + lastRenderMs * 0.1;
    if (capture.active) {
      capture.sample(now, { simMs: lastSimMs, renderMs: lastRenderMs, droppedSimulationSeconds, renderScale: renderer.resolutionScale,
        live: sim.alive[0] + sim.alive[1], simulationTick: sim.tick, drawCalls: renderer.webgl.info.render.calls,
        trucks: sim.vehicles.count, vehicleWork: sim.vehicles.metrics, openingDeployment: benchmarkFixture?.openingDeployment ?? null });
      if (!capture.active) { finishBenchmark(); setPaused(true); }
    }
    if (now - lastHudUpdate > 200) { updateHud(); lastHudUpdate = now; }
  }

  // Developer hooks for repeatable QA and future command-driven integrations.
  const api = {
    ready: true,
    get sim() { return sim; }, renderer, audio,
    get paused() { return paused; }, setPaused, restart,
    get terrainSeed() { return terrainSeed; }, restartMap, newMap,
    get map() { const t = sim.terrain; return { archetype: t.archetype, name: t.name, region: t.region, defender: t.defender, repairs: t.repairs, ramps: t.ramps.length }; },
    replay() { tuning = { ...sim.tuning }; return restart(undefined, seed, terrainSeed); },
    startBenchmark,
    get lastReplay() { return player instanceof ReplayPlayer ? player.replay : recorder && recorder.sim.tick > 0 ? recorder.finish() : lastReplay; },
    watchReplay, openScenario, seekScenario,
    get scenarioInspection() { return scenarioView && { tick: sim.tick, analysedTo: scenarioView.analysis.tick, analysisDone: scenarioView.analysis.done, desyncTick: scenarioView.playback.desyncTick, analysisDesyncTick: scenarioView.analysis.playback.desyncTick, traceChecked: scenarioView.analysis.traceChecked, traceMismatch: scenarioView.analysis.traceMismatch }; },
    get replayPlayback() { return player && { tick: sim.tick, endTick: player.endTick, finished: player.finished, desyncTick: player.desyncTick, checkedHashes: player.checkedHashes, speed: player.speed }; },
    setReplaySpeed(speed: number) { if (player) player.speed = speed; },
    startTruckTrace, stopTruckTrace, truckTraceReport,
    get benchmark() { return { active: capture.active, report: capture.report }; },
    get explosionTesting() { return explosionTesting; }, setExplosionTesting,
    explode,
    get upgrade() { return upgradeMenu.selected?.id ?? null; },
    selectUpgrade(id: UpgradeId | null) { upgradeMenu.select(id); },
    get upgradeTarget() { return upgradeMenu.target.id; },
    setUpgradeTarget(id: UpgradeTargetId) { upgradeMenu.setTarget(id); },
    /** Upgrades an area for `target` (default: the rail's current target). */
    upgradeArea(id: UpgradeId, x: number, z: number, radius: number, target?: UpgradeTargetId) {
      const u = UPGRADES.find(u => u.id === id), t = target ? UPGRADE_TARGETS.find(t => t.id === target) : upgradeMenu.target;
      return u && t ? u.kind === 'vehicle' ? +deployVehicle(u.id, { x, z }, radius, t) : u.kind === 'ability' ? +castAbility(u, { x, z }, radius, t) : upgradeArea(u, { x, z }, radius, t) : 0;
    },
    get selectedSoldier() { return soldierCard.selectedId; },
    get selectedVehicle() { return soldierCard.selectedVehicleId; },
    roster, get battleRoster() { return battleRoster; }, resetRoster,
    openSoldierList(open = true) { soldierList.toggle(open, battleRoster); },
    selectSoldier,
    get zone() { return zone && { ...zone.point, radius: zone.radius, released: !!zone.released, color: zone.color }; },
    /** Screen coordinates of a soldier for gesture tests. */
    soldierScreen(id: number) { const i = sim.byId.get(id); if (i === undefined) return null; renderer.update(sim, 1, sim.time); const rect = renderer.webgl.domElement.getBoundingClientRect(); const p = renderer.soldierScreen(sim, i, CONFIG.soldier.height * 0.55); return p && { x: rect.left + p.x, y: rect.top + p.y }; },
    get tuning() { return { ...tuning }; },
    get equipment() { return copyEquipment(equipment); },
    setEquipment(values: EquipmentSettings) {
      if (!validateEquipment(values)) return false;
      equipment = effectiveEquipment(values); saveLoadout(equipment); equipmentTab.sync(equipment, sim.equipment, tuning.count); return true;
    },
    performance: performanceSnapshot,
    get timings() { return { simMs, renderMs, lastSimMs, lastRenderMs }; },
    step(count = 1) {
      for (let i = 0; i < count; i++) sim.step();
      audio.update(sim, false);
      renderer.update(sim, 1, sim.time); updateHud();
    },
  };
  if (!simulator || import.meta.env.DEV || import.meta.env.MODE === 'browser-test') Object.assign(window, { __battle: api });
  if (simulator) {
    const shell = document.createElement('main');
    shell.className = 'simulator-shell';
    shell.innerHTML = `<header class="campaign-heading"><div><p>Sandbox</p><h1>Simulator</h1></div><button type="button" data-sim-back>Back to Ship</button></header>
      <div class="simulator-status"><span data-sim-status></span><div data-sim-tuning></div></div>`;
    shell.querySelector('[data-sim-back]')!.textContent = simulator.backLabel ?? 'Back to Ship';
    shell.querySelector('[data-sim-back]')!.addEventListener('click', simulator.back);
    host.replaceChildren(shell);
    shell.append(battleApp);
    shell.querySelector('[data-sim-tuning]')!.append(tuningPanel.toggleButton);
    const preset = $<HTMLSelectElement>('#deployment');
    preset.setAttribute('aria-label', 'Deployment preset');
    pauseButton.after(preset, $('#apply-battle'));
    $('#apply-battle').textContent = 'Apply';
    setPaused(true);
  }
  updateHud(); frameHandle = requestAnimationFrame(frame);
  function dispose() {
    unsubscribeMixer();
    flushRoster(); cancelAnimationFrame(frameHandle); audioEvents.abort(); input.dispose(); audio.dispose(); renderer.dispose();
    renderer.webgl.forceContextLoss();
    if (Reflect.get(window, '__battle') === api) Reflect.deleteProperty(window, '__battle');
  }
  window.addEventListener('pagehide', event => { if (!event.persisted) dispose(); }, { signal: audioEvents.signal });
  if (import.meta.hot && !simulator) import.meta.hot.dispose(dispose);
  return dispose;
}
