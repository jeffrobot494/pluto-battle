import test from 'node:test';
import assert from 'node:assert/strict';
import { BattleSimulation } from '../src/simulation.ts';
import { defaultGameSettings, parseGameSettings } from '../src/game-settings.ts';
import { sampleLibrary } from '../src/content.ts';
import { ArmyPreview, deployArmy, openingArmy, prepareMission, type CountedSpawn } from '../src/mission.ts';
import { ReplayPlayer, ReplayRecorder, stateHash } from '../src/replay.ts';

function duel(near = false, controlled = false) {
  const sim = new BattleSimulation(0, 7);
  const a = sim.spawn(0, 0, near ? 3 : 20)!, b = sim.spawn(1, 0, near ? -3 : -20)!;
  const i = sim.byId.get(a)!, j = sim.byId.get(b)!;
  sim.hp[i] = sim.hp[j] = 10000;
  sim.waitingForGo[i] = sim.waitingForGo[j] = 1;
  if (controlled) sim.setInfantryController({ name: 'Move without firing', decisionInterval: 1,
    decide: () => ({ moveTo: { x: 8, z: 0 }, aimAt: 0, fire: false }) }, 1);
  return { sim, a, b, i, j };
}

test('Go orders default on, migrate old settings, round-trip off, and reject non-booleans', () => {
  const settings = defaultGameSettings(); assert.equal(settings.squadGoOrders, true);
  delete settings.squadGoOrders;
  assert.equal(parseGameSettings(JSON.stringify(settings)).squadGoOrders, true);
  settings.squadGoOrders = false;
  assert.equal(parseGameSettings(JSON.stringify(settings)).squadGoOrders, false);
  assert.throws(() => parseGameSettings(JSON.stringify({ ...settings, squadGoOrders: 'false' })));
});

for (const controlled of [false, true]) test(`waiting troops stay still but defend themselves (${controlled ? 'model' : 'built-in'} AI)`, () => {
  const { sim, i } = duel(true, controlled), x = sim.x[i], z = sim.z[i];
  for (let n = 0; n < 180; n++) sim.step();
  assert.equal(sim.x[i], x); assert.equal(sim.z[i], z);
  assert.ok(sim.shotOrdinal[i] > 0, 'Waiting soldiers fire even when their model would withhold fire.');
});

test('Go releases only the ordered living player troops, once, and normal movement resumes', () => {
  const { sim, a, b, i, j } = duel(), start = sim.z[i];
  sim.weaponsEnabled = false;
  for (let n = 0; n < 30; n++) sim.step();
  assert.equal(sim.z[i], start);
  sim.queue({ type: 'squadGo', ids: [a, b, -1] }); sim.step();
  assert.equal(sim.waitingForGo[i], 0); assert.equal(sim.waitingForGo[j], 1);
  assert.ok(sim.z[i] < start);
  sim.queue({ type: 'squadGo', ids: [a] }); sim.step();
  assert.equal(sim.waitingForGo[i], 0);
});

function deployed(enabled: boolean, go: boolean | undefined) {
  const settings = { ...defaultGameSettings(), squadGoOrders: enabled };
  const level = { ...sampleLibrary().levels[0], spawnMode: 'free' as const };
  const army = openingArmy({ ...level.testArmy, count: 8, trucks: 0 }, level.seed);
  const preview = new ArmyPreview(prepareMission(level, {}, settings), army);
  const spawn: CountedSpawn = { counts: [], zones: [] }; preview.show(spawn);
  const point = { x: (level.spawn.x / 50 - 1) * level.width / 2, z: (level.spawn.z / 50 - 1) * level.length / 2, y: 0 };
  const zone = preview.placeIdentifiedGroup(spawn, point, [1, 2, 3], 'alpha');
  assert.notEqual(typeof zone, 'string'); if (typeof zone === 'string') throw new Error(zone);
  if (go !== undefined) zone.go = go;
  spawn.zones.push(zone);
  const loose = preview.placeIdentifiedGroup(spawn, point, [4, 5]);
  assert.notEqual(typeof loose, 'string'); if (typeof loose === 'string') throw new Error(loose);
  spawn.zones.push(loose);
  return deployArmy(prepareMission(level, {}, settings), army, JSON.parse(JSON.stringify(spawn)), { settings, model: () => null });
}

test('deployment holds squads only; auto-Go, setting off, and legacy recordings keep normal behavior', () => {
  for (const [enabled, go, waiting] of [[true, false, 3], [true, true, 0], [false, false, 0], [true, undefined, 0]] as const) {
    const battle = deployed(enabled, go);
    assert.equal([...battle.sim.waitingForGo].filter(Boolean).length, waiting);
    assert.equal(battle.squadOrders.size, waiting ? 1 : 0);
    for (const [id, record] of battle.soldiers) if (record.id > 3) assert.equal(battle.sim.waitingForGo[battle.sim.byId.get(id)!], 0);
  }
});

test('Go commands record and replay deterministically, including the waiting state hash', () => {
  const { sim, a } = duel();
  const recorder = new ReplayRecorder({ purpose: 'squad Go test' }, sim);
  for (let n = 0; n < 240; n++) {
    if (n === 90) sim.queue({ type: 'squadGo', ids: [a] });
    sim.step();
  }
  const replay = JSON.parse(JSON.stringify(recorder.finish()));
  const playback = duel().sim, player = new ReplayPlayer(replay, playback, () => {});
  for (let n = 0; n < 240; n++) playback.step();
  assert.ok(player.checkedHashes > 0); assert.equal(player.desyncTick, null);
  assert.equal(stateHash(playback), stateHash(sim));
});

test('waiting crew hold their truck in place until their squad receives Go', () => {
  const sim = new BattleSimulation(0, 27), crew = [0, 1, 2].map(x => sim.spawn(0, x - 1, 12)!);
  sim.spawn(1, 0, -20); sim.weaponsEnabled = false;
  sim.queue({ type: 'deployTruckCrew', ids: crew }); sim.flushCommands();
  assert.equal(sim.vehicles.count, 1);
  const f = sim.vehicles, v = f.active[0], x = f.x[v], z = f.z[v];
  for (const id of crew) sim.waitingForGo[sim.byId.get(id)!] = 1;
  for (let n = 0; n < 60; n++) sim.step();
  assert.equal(f.x[v], x); assert.equal(f.z[v], z);
  sim.queue({ type: 'squadGo', ids: crew });
  for (let n = 0; n < 180; n++) sim.step();
  assert.ok(Math.hypot(f.x[v] - x, f.z[v] - z) > .1);
});

test('a reused soldier slot does not inherit the dead soldier’s wait order', () => {
  const { sim, a, i } = duel();
  sim.damage(a, 100000);
  sim.time = 3;
  const replacement = sim.spawn(0, 0, 20)!;
  assert.equal(sim.byId.get(replacement), i);
  assert.equal(sim.waitingForGo[i], 0);
});
