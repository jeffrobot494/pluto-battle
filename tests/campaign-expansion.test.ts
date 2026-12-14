import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BattleSimulation } from '../src/simulation.ts';
import { BattleAssets } from '../src/battle-assets.ts';
import { WEAPON_ID } from '../src/config.ts';
import { DEFAULT_TUNING } from '../src/tuning.ts';
import { parseLibrary, sampleLibrary, type Level } from '../src/content.ts';
import { acceptMission, decodeCampaign, initialCampaign } from '../src/campaign.ts';
import { CampaignStore, memoryCampaignStorage } from '../src/campaign-storage.ts';
import { defaultGameSettings } from '../src/game-settings.ts';
import { ownedVehicles, setVehicleActivity, withVehicles, type OwnedVehicle } from '../src/owned-vehicles.ts';
import { createMission, defaultVehicleSpawn, deployArmy, hatchSpawn, prepareMission } from '../src/mission.ts';
import { MissionAttempt, settleBattleAssets } from '../src/mission-attempt.ts';
import { purchaseChassis } from '../src/squad-vehicles.ts';
import { vehicleTypeOf, VEHICLE_TYPES } from '../src/vehicle-types.ts';
import { NEUTRAL_VEHICLE } from '../src/vehicles.ts';
import { installSideModels } from '../src/ai/game-controllers.ts';
import { parseModel } from '../src/ai/model.ts';

const zen = vehicleTypeOf('zenobian-tank');
const bit = (name: keyof typeof WEAPON_ID) => 1 << WEAPON_ID[name];
const flat = () => new BattleSimulation(0, 7331, 64, { ...DEFAULT_TUNING, halfWidth: 30, halfDepth: 30 });
const spawn = (sim: BattleSimulation, team: 0 | 1, x: number, z: number, weapon = 0) => {
  const id = sim.spawn(team, x, z, weapon);
  assert.ok(id);
  return id;
};
const slot = (sim: BattleSimulation, id: number) => sim.byId.get(id)!;
function people(sim: BattleSimulation, team: 0 | 1, x: number) {
  return [-1.4, -.7, 0, .7, 1.4].map(z => spawn(sim, team, x, z));
}
function chassis(id: number, type: OwnedVehicle['type'], active?: boolean, crew: number[] = []): OwnedVehicle {
  return { id, type, active, crew, team: 0 };
}

test('one operator commits a tank, the other side cannot then board it, and the driver works the cannon alone', () => {
  for (const team of [0, 1] as const) {
    const sim = flat(), fleet = sim.vehicles;
    const id = fleet.spawnEmpty(0, 0, 0, zen, { localId: 'tank' })!, v = fleet.byId.get(id)!;
    const first = people(sim, team, -1.94), other = people(sim, (1 - team) as 0 | 1, 1.94);
    assert.ok(fleet.requestBoard(id, first[0]));
    fleet.resolveBoarding();
    assert.equal(fleet.team[v], team);
    assert.equal(fleet.operational(v), true);
    assert.equal(fleet.gunner(v), slot(sim, first[0]));
    assert.ok(other.every(soldier => !fleet.requestBoard(id, soldier) && fleet.ride[slot(sim, soldier)] === -1));
    fleet.damage(id, 9999);
    const wreck = fleet.takeWreck();
    assert.deepEqual(wreck.crew, [first[0]]);
    assert.equal(fleet.pendingDestructions, 0);
    assert.ok(fleet.ride[slot(sim, first[0])] === -1 && fleet.awaitingEjection[slot(sim, first[0])]);
  }
});

test('all three tanks use configured armor and fire one cannon projectile each cycle', () => {
  for (const [type, rockets] of [[zen, 6], [zen + 1, 8], [zen + 2, 10]]) {
    const sim = flat(), f = sim.vehicles;
    const battleId = f.spawnEmpty(0, 0, 0, type, { localId: 'tank' })!, v = f.byId.get(battleId)!;
    const kind = VEHICLE_TYPES[type], reach = kind.radius + .45;
    // A single crew member drives and fires.
    assert.ok(f.requestBoard(battleId, spawn(sim, 0, reach, 0)));
    f.resolveBoarding();
    assert.equal(f.seat(v, 1), -1);
    const enemy = spawn(sim, 1, 0, sim.tuning[kind.turret!.range] - 7);
    sim.waitingForGo[slot(sim, enemy)] = 1; sim.inventory[slot(sim, enemy)] = 0;
    const x = f.x[v], z = f.z[v];
    for (let tick = 0; tick < 180 && f.metrics.shots === 0; tick++) sim.step();
    assert.equal(f.metrics.shots, 1);
    assert.equal(sim.projectiles.weapon[0], kind.turret!.effect);
    assert.ok(Math.hypot(f.x[v] - x, f.z[v] - z) > 0);
    for (let hit = 1; hit <= rockets; hit++) {
      f.queueDamage(v, 150, 0, undefined, 'explosive'); f.applyDamage();
      assert.equal(f.byId.has(battleId), hit < rockets);
    }
  }
});

test('a contested pickup survives multiple deaths under one ID and a spent rocket cannot drop', () => {
  const sim = flat(), assets = sim.enableBattleAssets([
    { id: 'snipers', kind: 'sniper', x: 0, z: 0, count: 1 },
    { id: 'rockets', kind: 'rocket', x: 0, z: 0, count: 1 },
  ]);
  const a = spawn(sim, 0, -.41, 0), b = spawn(sim, 1, .41, 0);
  assert.equal(assets.take(a, 'rack:snipers'), true);
  assert.equal(assets.take(b, 'rack:snipers'), false);
  const token = assets.carried(a, 'sniper')!;
  sim.damage(a, 1000);
  assert.ok(assets.take(b, `drop:${token.id}`));
  sim.damage(b, 1000);
  const c = spawn(sim, 0, .41, 0);
  assert.ok(assets.take(c, `drop:${token.id}`));
  assert.equal(assets.carried(c, 'sniper'), token);
  assert.ok(assets.take(c, 'rack:rockets'));
  sim.spendRocket(slot(sim, c));
  sim.damage(c, 1000);
  assert.deepEqual([...assets.pickups.values()].map(p => [p.kind, p.count]), [['sniper', 1]]);
  assert.equal(assets.spent.length, 1);
});

test('either army autonomously approaches a nearby upgrade and crews a tank', () => {
  for (const team of [0, 1] as const) {
    const sim = flat(), enemy = (1 - team) as 0 | 1;
    const a = sim.enableBattleAssets([{ id: 'rack', kind: 'sniper', count: 1, x: -9, z: -3 }]);
    const id = sim.vehicles.spawnEmpty(0, 0, 0, zen, { localId: 'tank' })!;
    people(sim, team, -4.0);
    const scout = spawn(sim, team, -11, -3), sentry = spawn(sim, enemy, 26, 24);
    sim.waitingForGo[slot(sim, sentry)] = 1;
    for (let tick = 0; tick < 240 && (a.pickups.size || sim.vehicles.team[sim.vehicles.byId.get(id)!] === NEUTRAL_VEHICLE); tick++) sim.step();
    assert.ok(!a.pickups.size);
    assert.ok(sim.inventory[slot(sim, scout)] & bit('sniper'));
    assert.equal(sim.vehicles.team[sim.vehicles.byId.get(id)!], team);
  }
});

test('trained profiles score nearby racks with their existing inputs and respect danger and Go orders', () => {
  const model = parseModel(JSON.parse(readFileSync('ai/weights/v7.json', 'utf8')));
  for (const team of [0, 1] as const) {
    const sim = flat(), assets = sim.enableBattleAssets([{ id: 'sniper', kind: 'sniper', x: -9, z: 0, count: 1 }]);
    const soldier = spawn(sim, team, -11, 0), enemy = spawn(sim, (1 - team) as 0 | 1, 26, 24);
    const i = slot(sim, soldier);
    sim.waitingForGo[i] = sim.waitingForGo[slot(sim, enemy)] = 1;
    installSideModels(sim, [model, model]);
    for (let n = 0; n < 30; n++) sim.step();
    assert.equal(assets.pickups.size, 1);
    sim.waitingForGo[i] = 0;
    for (let n = 0; n < 100 && assets.pickups.size; n++) sim.step();
    assert.equal(assets.pickups.size, 0);
    assert.ok(sim.inventory[i] & bit('sniper'));
    const urgent = flat(), exposed = spawn(urgent, team, 0, 0);
    spawn(urgent, (1 - team) as 0 | 1, 2, 0);
    urgent.enableBattleAssets([{ id: 'rocket', kind: 'rocket', x: 0, z: 1.5, count: 1 }]);
    assert.equal(urgent.assetSeeking?.suggest(slot(urgent, exposed)), undefined);
  }
});

test('typed and legacy crew preferences migrate once; losses bench the newest active hull', () => {
  const save = initialCampaign();
  save.army.soldiers = save.army.soldiers.slice(0, 3); save.nextTruck = 6; save.revision = 1;
  save.army = withVehicles(save.army, [chassis(1, 'zenobian-tank'), chassis(4, 'walker', undefined, [1, 2]), chassis(5, 'dozer', false)]);
  let roundTrip = save;
  for (let n = 0; n < 3; n++) {
    roundTrip = decodeCampaign(JSON.stringify(roundTrip));
    assert.deepEqual(ownedVehicles(roundTrip.army).map(v => [v.id, v.active]), [[1, true], [4, true], [5, false]]);
  }
  assert.throws(() => setVehicleActivity(save.army, 5, true), /needs 1 operators. 0 available/);
  save.army.soldiers.pop();
  // Losses free a seat only by death: the walker keeps its crew and the tank waits for a free soldier.
  assert.deepEqual(ownedVehicles(save.army).map(v => v.active), [undefined, true, false]);
  save.equipment.push('truck');
  const bought = purchaseChassis({ ...save, army: { ...save.army, soldiers: [] } }, 'truck');
  assert.ok(!ownedVehicles(bought.army).find(v => v.id === 6)?.active, 'with nobody to crew it, a new chassis waits inactive');
  assert.throws(() => purchaseChassis(save, 'zenobian-tank' as 'truck'), /unavailable/);
  const old = initialCampaign();
  old.nextTruck = 12; old.revision = 1;
  old.army = { ...old.army, vehicles: undefined, trucks: [{ id: 11, crew: [1, 2] }], crews: [[3, 4, 5]] };
  const parsed = decodeCampaign(JSON.stringify(old));
  assert.equal(parsed.nextTruck, 12);
  assert.deepEqual(ownedVehicles(parsed.army).map(v => [v.id, v.type, v.active, v.crew.length]), [[11, 'truck', true, 1]], 'a migrated truck is hangar-crewed');
  const crewsOnly = decodeCampaign(JSON.stringify({ ...old, army: { ...old.army, trucks: undefined } }));
  assert.deepEqual(ownedVehicles(crewsOnly.army).map(v => v.id), [1]);
});

test('large fleets round trip without a storage cap and stolen tanks held by enemy crews are lost', () => {
  const save = initialCampaign();
  save.revision = 1; save.nextTruck = 3001;
  save.army = withVehicles(save.army, Array.from({ length: 3000 }, (_, i) => chassis(i + 1, 'zenobian-tank')));
  const reloaded = decodeCampaign(JSON.stringify(save));
  assert.equal(ownedVehicles(reloaded.army).length, 3000);
  // One operator per tank: every soldier can crew one.
  assert.equal(ownedVehicles(reloaded.army).filter(v => v.active).length, save.army.soldiers.length);
  assert.equal(reloaded.nextTruck, 3001);

  const sim = flat(), fleet = sim.vehicles;
  sim.enableBattleAssets();
  const id = fleet.spawnEmpty(0, 0, 0, zen, { ownedId: 1 })!;
  assert.ok(fleet.requestBoard(id, people(sim, 1, 1.95)[2]));
  fleet.resolveBoarding();
  const carried = [chassis(1, 'zenobian-tank', true), chassis(2, 'walker', false)];
  for (const won of [true, false]) {
    const result = settleBattleAssets(sim, [], [], carried, new Map([[id, 1]]), 3, won, false);
    assert.deepEqual(result.vehicles.map(v => v.id), [2]);
    assert.deepEqual(result.acquired, {});
  }
});

test('victory conserves weapons and vehicles, saves once across a retry, and reloads a full-health empty tank', async () => {
  const library = sampleLibrary(), campaign = library.campaigns[0];
  campaign.published = true;
  const settings = defaultGameSettings(), content = { library, settings };
  const storeMemory = memoryCampaignStorage();
  let rejectNext = false;
  const storage = { read: storeMemory.read, swap: async (expected: string | null, value: string) => {
    if (rejectNext) { rejectNext = false; throw new Error('interrupted'); }
    return storeMemory.swap(expected, value);
  } };
  const store = await CampaignStore.open(storage, content);
  await store.commit(save => {
    save.army.soldiers = save.army.soldiers.slice(0, 44);
    save.army.soldiers[0].inventory |= bit('shotgun');
    save.army = withVehicles(save.army, [chassis(1, 'zenobian-tank'), chassis(2, 'dozer'), chassis(3, 'truck', false)]);
    return { ...save, nextTruck: 4 };
  });
  const save = store.save, level = library.levels[0];
  const battle = createMission(level, save.army, level.spawn), sim = battle.sim, fleet = sim.vehicles;
  const attempt = new MissionAttempt(battle, save.army, { finale: false, nextTruck: 4, payout: 20, unlocks: [] });
  assert.equal(battle.trucks.size, 2);
  const [[damaged], [destroyed]] = [...battle.trucks];
  fleet.damage(damaged, 73); fleet.damage(destroyed, 9999);
  for (let n = 0; n < 6; n++) fleet.spawnEmpty(18, -25 + n * 3, 0, zen, { localId: `neutral-${n}` });
  // Vehicle crews start aboard; the pickup test needs soldiers on foot.
  const [[fallen], [survivor]] = [...battle.soldiers].filter(([id]) => fleet.onFoot(slot(sim, id)));
  const at = slot(sim, survivor), x = sim.x[at], z = sim.z[at];
  sim.battleAssets = new BattleAssets(sim, [{ id: 'rockets', kind: 'rocket', x, z, count: 3 }]);
  // A sniper token crosses to a survivor. The shotgun returns as stock after its owner falls.
  const enemy = sim.id.find((_, i) => sim.team[i] === 1 && sim.hp[i] > 0)!;
  const target = slot(sim, enemy);
  sim.inventory[target] |= bit('sniper'); sim.x[target] = x; sim.z[target] = z;
  sim.damage(enemy, 999); sim.damage(fallen, 999);
  const sniper = [...sim.battleAssets.pickups.values()].find(p => p.kind === 'sniper')!;
  assert.ok(sim.battleAssets.take(survivor, sniper.id));
  const defeat = settleBattleAssets(sim, [{ battleId: survivor, soldier: { ...battle.soldiers.get(survivor)!, inventory: sim.inventory[at] } }],
    [], battle.carried, battle.trucks, 4, false, true);
  assert.deepEqual(defeat.stock, {});
  assert.equal(defeat.soldiers[0].inventory & bit('sniper'), 0);
  assert.deepEqual(defeat.vehicles.map(v => v.id), [3]);
  sim.result = 'plutonians';
  const result = attempt.finish();
  assert.equal(attempt.finish(), result);
  assert.deepEqual(result.acquired, { 'zenobian-tank': 6, rocket: 3, sniper: 1 });
  assert.deepEqual(result.stockRecovery, { rocket: 3, shotgun: 1 });
  assert.equal(result.nextTruck, 10);
  assert.equal(ownedVehicles(result.army).length, 8);
  const ref = { campaignId: campaign.id, levelId: level.id };
  const commit = () => store.commit(save => acceptMission(save, content, ref, result).next, 'test-accept');
  rejectNext = true;
  await assert.rejects(commit(), /interrupted/);
  assert.deepEqual(store.save.equipmentStock ?? {}, {});
  await commit();
  await assert.rejects(commit(), /cannot be accepted/);
  const reloaded = (await CampaignStore.open(storage, content)).save;
  assert.deepEqual(reloaded.equipmentStock, { rocket: 3, shotgun: 1 });
  const next = deployArmy(prepareMission(library.levels[1]), reloaded.army, hatchSpawn(), undefined, reloaded.nextTruck);
  const [originalHull] = [...next.trucks].find(([, id]) => id === 1)!;
  const originalSlot = next.sim.vehicles.byId.get(originalHull)!;
  assert.equal(next.sim.vehicles.hp[originalSlot], 900, 'the damaged owned chassis returns at full health');
  const [firstHull] = [...next.trucks].find(([, id]) => id === 4)!;
  const v = next.sim.vehicles.byId.get(firstHull)!;
  assert.equal(next.sim.vehicles.hp[v], 900);
  assert.notEqual(next.sim.vehicles.seat(v, 0), -1, 'the reloaded tank starts crewed');
  const crews = ownedVehicles(reloaded.army).filter(v => v.active).reduce((n, v) => n + v.crew.length, 0);
  assert.equal(next.reserve.soldiers.length, reloaded.army.soldiers.length - crews);
});

test('authored anchors are deterministic and mixed fleets fit all 15 levels with full reserves', () => {
  const library = parseLibrary(readFileSync('content/library.json', 'utf8'));
  const defaults = JSON.parse(readFileSync('content/tuning-defaults.json', 'utf8'));
  const save = initialCampaign();
  for (const level of library.levels) {
    assert.ok(level.vehicleSpawn, level.name);
    const generated = defaultVehicleSpawn(level, defaults)!;
    assert.ok(Math.hypot(level.vehicleSpawn.x - generated.x, level.vehicleSpawn.z - generated.z) < .0001);
    for (const stock of [[], [chassis(1, 'zenobian-tank')], [chassis(1, 'terran-tank'), chassis(2, 'sectoid-tank'),
      chassis(3, 'zenobian-tank'), chassis(4, 'walker'), chassis(5, 'truck'), chassis(6, 'dozer')]]) {
      const army = withVehicles(save.army, stock);
      const battle = deployArmy(prepareMission(level, defaults), army, hatchSpawn());
      assert.equal(battle.trucks.size, stock.length, `${level.name} ${battle.assignmentIssues}`);
      const crews = ownedVehicles(army).filter(v => v.active).reduce((n, v) => n + v.crew.length, 0);
      assert.equal(battle.reserve.soldiers.length, army.soldiers.length - crews, 'everyone but the seated crews waits in reserve');
      assert.equal(battle.assignmentIssues.length, 0, level.name);
    }
  }
  const bad = structuredClone(library.levels[0]);
  bad.weaponRacks = [{ id: 'x', kind: 'rocket', x: 0, z: 0, count: 0 }];
  assert.throws(() => parseLibrary(JSON.stringify({ version: 1, levels: [bad], campaigns: [] })), /could not be read/);
  const noGround: Level = { ...library.levels[0], spawnMargin: 40, width: 25, length: 25,
    groups: [{ ...library.levels[0].groups[0], position: { x: 50, z: 50 }, count: 2 }], vehicleSpawn: undefined };
  const held = deployArmy(prepareMission(noGround, defaults), withVehicles(save.army, [chassis(1, 'terran-tank')]), hatchSpawn());
  assert.equal(held.reserve.vehicles?.length, 1);
  assert.match(held.assignmentIssues[0], /stayed aboard/);
});
