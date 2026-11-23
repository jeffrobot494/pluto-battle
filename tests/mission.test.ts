import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { WEAPON_ID } from '../src/config.ts';
import { parseLibrary, sampleLibrary } from '../src/content.ts';
import { ArmyPreview, createMission, deployArmy, missionResult, openingArmy, prepareMission, startPositions } from '../src/mission.ts';
import { DEFAULT_TUNING, parseTuningDefaults, validValue, type TuningKey } from '../src/tuning.ts';

test('missions start from the saved tuning defaults, and the shipped defaults file is valid', () => {
  const file = readFileSync('content/tuning-defaults.json', 'utf8');
  assert.equal(JSON.parse(file).version, 1);
  for (const [key, value] of Object.entries(parseTuningDefaults(file))) assert.ok(validValue(key as TuningKey, value!), key);
  const defaults = parseTuningDefaults(JSON.stringify({ version: 1, values: { health: 240, rocketDamage: 5000, unknown: 3, halfWidth: 40 } }));
  assert.deepEqual(defaults, { health: 240, halfWidth: 40 }, 'out-of-range and unknown values fall back to the factory defaults');
  const { levels: [level] } = sampleLibrary();
  const army = openingArmy(level.testArmy, level.seed);
  const { sim } = createMission(level, army, level.spawn, undefined, defaults);
  assert.equal(sim.tuning.health, 240);
  assert.ok(sim.hp.slice(0, sim.used).every((hp, i) => hp === 240 * sim.healthScale[i]), 'everyone starts at full health: the base for enemies, more for ranked soldiers');
  assert.equal(sim.tuning.halfWidth, level.width / 2, 'the level still sets its own size');
  assert.equal(createMission(level, army, level.spawn).sim.tuning.health, DEFAULT_TUNING.health);
});

test('an authored mission deploys exact army sizes and independently equipped enemy groups', () => {
  const { levels: [level] } = sampleLibrary();
  level.testArmy.count = 18;
  level.testArmy.equipment.shotgun = 50;
  level.groups[0].count = 7;
  level.groups[0].equipment.sniper = 100;
  level.groups[1].count = 13;
  const army = openingArmy(level.testArmy, level.seed);
  const { sim } = createMission(level, army, level.spawn);
  assert.deepEqual([...sim.alive], [18, 20]);
  assert.equal(army.soldiers.filter(soldier => soldier.inventory & (1 << WEAPON_ID.shotgun)).length, 9);
  assert.equal([...sim.inventory.slice(0, sim.used)].filter((mask, i) => sim.team[i] === 1 && mask & (1 << WEAPON_ID.sniper)).length, 7);
  const retry = createMission(level, army, level.spawn).sim;
  assert.deepEqual(retry.x, sim.x);
  assert.deepEqual(retry.z, sim.z);
  assert.deepEqual(retry.inventory, sim.inventory);
});

test('campaign advancement deploys the exact survivors with promotions and remaining equipment', () => {
  const { levels: [first, second] } = sampleLibrary();
  first.testArmy.count = 10;
  first.testArmy.level = 9;
  const army = openingArmy(first.testArmy, first.seed);
  const { sim, soldiers } = createMission(first, army, first.spawn);
  const [fallen, upgraded] = soldiers.keys();
  sim.damage(fallen, 1000);
  sim.queue({ type: 'upgrade', ids: [upgraded], weapon: WEAPON_ID.sniper });
  sim.flushCommands();
  for (let i = 0; i < sim.used; i++) if (sim.team[i] === 1) sim.damage(sim.id[i], 1000);
  sim.step();
  const result = missionResult(sim, soldiers, 150, 50, 30);
  assert.equal(result.outcome, 'plutonians');
  assert.equal(result.army.credits, 150);
  assert.deepEqual(result.army.soldiers.map(soldier => soldier.id), army.soldiers.slice(1).map(soldier => soldier.id));
  assert.ok(result.army.soldiers.every(soldier => soldier.level === 10));
  assert.equal(result.army.soldiers[0].inventory, (1 << WEAPON_ID.rifle) | (1 << WEAPON_ID.sniper));
  assert.equal(army.soldiers[1].inventory, 1 << WEAPON_ID.rifle);
  const deployment = createMission(second, result.army, second.zones[1]);
  assert.deepEqual([...deployment.sim.alive], [9, 75]);
  assert.deepEqual([...deployment.soldiers.values()], result.army.soldiers);
  const [firstId] = deployment.soldiers.keys();
  assert.equal(deployment.sim.inventory[deployment.sim.byId.get(firstId)!], result.army.soldiers[0].inventory);
});

test('the library round-trips authored settings and rejects dangling campaign references', () => {
  const library = sampleLibrary();
  const [first, second] = library.levels;
  library.campaigns[0].levels = [second.id, first.id];
  second.testArmy.trucks = 25;
  assert.deepEqual(parseLibrary(JSON.stringify(library)), library);
  library.levels.pop();
  assert.throws(() => parseLibrary(JSON.stringify(library)), /missing level/);
});

test('the content library shipped with the game is valid', () => {
  const raw = readFileSync(new URL('../content/library.json', import.meta.url), 'utf8');
  assert.doesNotThrow(() => parseLibrary(raw));
});

test('only choice deployment needs a saved zone, and free deployment ignores older preset zones', () => {
  const library = sampleLibrary(), [level, choice] = library.levels;
  assert.deepEqual(startPositions(level), [level.spawn]);
  assert.deepEqual(startPositions(choice), choice.zones);
  level.spawnMode = 'free';
  assert.deepEqual(startPositions(level), []);
  level.zones = [];
  assert.deepEqual(parseLibrary(JSON.stringify(library)).levels[0].zones, []);
  choice.zones = [];
  assert.throws(() => parseLibrary(JSON.stringify(library)), /library could not be read/);
});

test('free deployment fills drawn zones in order and keeps clear of the enemy', async () => {
  const { claimZones, enemyClearance, freeSpawnNodes, insideClearance, zoneCapacity } = await import('../src/mission.ts');
  const { levels: [level] } = sampleLibrary();
  level.spawnMode = 'free';
  const free = freeSpawnNodes(level), world = (p: number, size: number) => (p / 50 - 1) * size / 2;
  assert.ok(free.x.every((x, i) => !insideClearance(level, x, free.z[i])));
  assert.ok(enemyClearance(level).every(circle => circle.radius > 8));
  const zones = [{ x: 40, z: 80, radius: 4, count: 0 }, { x: 42, z: 76, radius: 3, count: 0 }];
  zones.forEach((zone, i) => {
    zone.count = zoneCapacity(free, world(zone.x, level.width), world(zone.z, level.length), zone.radius, claimZones(level, free, zones.slice(0, i)));
  });
  assert.ok(zones.every(zone => zone.count > 0));
  level.testArmy.count = zones[0].count + zones[1].count;
  const army = openingArmy(level.testArmy, level.seed);
  const { sim, soldiers } = createMission(level, army, zones);
  assert.equal(sim.alive[0], level.testArmy.count);
  const slots = [...soldiers.keys()].map(id => sim.byId.get(id)!);
  let n = 0;
  for (const zone of zones) for (let i = 0; i < zone.count; i++, n++)
    assert.ok(Math.hypot(sim.x[slots[n]] - world(zone.x, level.width), sim.z[slots[n]] - world(zone.z, level.length)) <= zone.radius + 1e-6);
  // Zones may hold fewer soldiers than the army: the rest sit out and come back unchanged.
  const larger = openingArmy({ ...level.testArmy, count: level.testArmy.count + 5 }, level.seed);
  const partial = createMission(level, larger, zones);
  assert.equal(partial.sim.alive[0], level.testArmy.count);
  assert.deepEqual(partial.reserve.soldiers, larger.soldiers.slice(level.testArmy.count));
  partial.sim.result = 'sectoids';
  const after = missionResult(partial.sim, partial.soldiers, 0, 0, 0, undefined, partial.reserve).army.soldiers;
  for (const soldier of partial.reserve.soldiers) assert.deepEqual(after.find(s => s.id === soldier.id), soldier);
  assert.throws(() => createMission(level, larger, []), /at least one soldier/);
  assert.throws(() => createMission(level, openingArmy({ ...level.testArmy, count: level.testArmy.count - 1 }, level.seed), zones), /army has only/);

  const drawnPlan = { counts: [], zones };
  const preview = new ArmyPreview(prepareMission(level), army);
  assert.equal(preview.show({ counts: [], zones: [] }), 0);
  assert.equal(preview.failure, undefined);
  assert.equal(preview.show(drawnPlan), army.soldiers.length);
  assert.equal(createMission(level, army, { counts: [1, 0], zones: [] }).sim.alive[0], 1);
  level.zones = [];
  assert.equal(createMission(level, army, drawnPlan).sim.alive[0], army.soldiers.length);
});

test('the deploy phase shows the enemy the battle fights, and previews the army where the battle places it', () => {
  const { levels: [level] } = sampleLibrary();
  level.spawnMode = 'free';
  level.testArmy.count = 12;
  const army = openingArmy(level.testArmy, level.seed);
  const scouted = prepareMission(level);
  const enemy = (sim: typeof scouted.sim) => [...Array(sim.used).keys()].filter(i => sim.team[i] === 1 && sim.hp[i] > 0).map(i => [sim.x[i], sim.z[i], sim.inventory[i]]);
  const before = enemy(scouted.sim);
  assert.equal(scouted.sim.alive[0], 0);
  const preview = new ArmyPreview(scouted, army);
  const zones = [{ x: 40, z: 80, radius: 3, count: 5 }];
  assert.equal(preview.show(zones), 5, 'a partly drawn plan shows only the soldiers deployed so far');
  assert.equal(scouted.sim.alive[0], 5);
  zones.push({ x: 44, z: 82, radius: 3, count: 7 });
  assert.equal(preview.show(zones), 12);
  assert.equal(scouted.sim.alive[0], 12, 'showing again replaces the last preview');
  assert.deepEqual([...preview.records.values()], army.soldiers);
  const previewed = [...preview.records.keys()].map(id => { const i = scouted.sim.byId.get(id)!; return [scouted.sim.x[i], scouted.sim.z[i]]; });
  const battle = deployArmy(prepareMission(level), army, zones);
  assert.deepEqual(enemy(battle.sim), before);
  assert.deepEqual([...battle.soldiers.keys()].map(id => { const i = battle.sim.byId.get(id)!; return [battle.sim.x[i], battle.sim.z[i]]; }), previewed);
  preview.clear();
  assert.equal(scouted.sim.alive[0], 0);
  assert.deepEqual(enemy(scouted.sim), before);
});
