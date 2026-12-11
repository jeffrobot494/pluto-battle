import assert from 'node:assert/strict';
import test from 'node:test';
import { ABILITY, PLASMA } from '../src/abilities.ts';
import { JUMPJET_BIT } from '../src/equipment.ts';
import { CONFIG, WEAPON_ID } from '../src/config.ts';
import { CAMPAIGN_PRICES, sampleLibrary } from '../src/content.ts';
import type { JustTapAbilitySettings } from '../src/just-tap.ts';
import { MissionAttempt } from '../src/mission-attempt.ts';
import { ArmyPreview, deployArmy, openingArmy, prepareMission, type CountedSpawn, type MissionSoldier } from '../src/mission.ts';
import { ReplayPlayer, ReplayRecorder } from '../src/replay.ts';
import { BattleSimulation } from '../src/simulation.ts';
import { DEFAULT_TUNING } from '../src/tuning.ts';
import { UPGRADES } from '../src/upgrades.ts';

const point = (x: number, z: number) => ({ x, z, y: 0 });
const [sniper, , , truck, plasma, smoke, beam, reinforce] = UPGRADES;

for (const mode of ['free', 'fixed', 'choice'] as const) test(`Just Tap places successive legal groups in ${mode} deployment`, () => {
  const { levels: [level, choice] } = sampleLibrary();
  const missionLevel = mode === 'choice' ? choice : { ...level, spawnMode: mode };
  const army = openingArmy({ ...missionLevel.testArmy, count: 8, trucks: 0 }, missionLevel.seed);
  const prepared = prepareMission(missionLevel), { sim } = prepared;
  const preview = new ArmyPreview(prepared, army);
  const spawn: CountedSpawn = { counts: mode === 'free' ? [] : mode === 'fixed' ? [0] : missionLevel.zones.map(() => 0), zones: [] };
  const toWorld = ({ x, z }: { x: number; z: number }) => point((x / 50 - 1) * sim.grid.halfWidth, (z / 50 - 1) * sim.grid.halfDepth);
  preview.show(spawn);
  assert.equal(typeof preview.placeTapGroup(spawn, toWorld(missionLevel.groups[0].position)), 'string');
  assert.equal(typeof preview.placeTapGroup(spawn, point(sim.grid.halfWidth + 1, 0)), 'string');
  assert.equal(preview.records.size, 0);
  const center = toWorld(mode === 'choice' ? missionLevel.zones[0] : missionLevel.spawn);
  for (const count of [5, 3]) {
    const group = preview.placeTapGroup(spawn, center);
    assert.equal(typeof group === 'string' ? group : group.count, count);
    if (typeof group !== 'string') spawn.zones.push(group);
  }
  const placement = (battleSim: BattleSimulation, records: Map<number, MissionSoldier>) => [...records].map(([id, record]) => {
    const slot = battleSim.byId.get(id)!;
    return [record.id, battleSim.x[slot], battleSim.z[slot]];
  });
  const deployed = deployArmy(prepareMission(missionLevel), army, spawn);
  assert.deepEqual(placement(deployed.sim, deployed.soldiers), placement(sim, preview.records));
  assert.equal(deployed.reserve.soldiers.length, 0);
});

function battle(credits: number, reserves = 0, abilities?: JustTapAbilitySettings) {
  const sim = new BattleSimulation(0, 41, 120, { ...DEFAULT_TUNING, reinforceDelay: 0, teleportDelay: 0 });
  const soldiers = new Map<number, MissionSoldier>();
  const record = (id: number) => ({ id, name: `Soldier ${id}`, level: 1, inventory: 1 });
  const reserve = { soldiers: Array.from({ length: reserves }, (_, n) => record(n + 100)), crews: [] };
  const data = { sim, soldiers, reserve, carried: [], trucks: new Map(), truckIds: { next: 1 } };
  const attempt = new MissionAttempt(data, { soldiers: [], crews: [], credits }, { finale: false, payout: 0, nextTruck: 1, unlocks: UPGRADES.map(u => u.id) }, abilities);
  function spawn(x: number, z: number, team: 0 | 1 = 0, weapon = 0) {
    const id = sim.spawn(team, x, z, weapon);
    assert.ok(id !== null, `could not spawn at ${x}, ${z}`);
    if (team === 0) soldiers.set(id, record(id));
    return id;
  }
  return { sim, reserve, attempt, spawn };
}

test('weapon taps select the nearest eligible soldiers, breaking ties by ID and buying the affordable subset', () => {
  const { sim, attempt, spawn } = battle(2 * CAMPAIGN_PRICES.sniper + 1);
  spawn(0, 0, 0, WEAPON_ID.sniper);
  spawn(0, 1, 1);
  const dead = spawn(0, -1);
  const far = spawn(0, 9), first = spawn(2, 0), second = spawn(-2, 0), third = spawn(0, -3);
  const elevated = spawn(0, 2);
  sim.damage(dead, 1000);
  sim.step();
  sim.y[sim.byId.get(elevated)!] = 10;
  const recorder = new ReplayRecorder({}, sim);
  attempt.issue(sniper, point(0, 0), 'just-tap');
  assert.deepEqual(recorder.events[0], { at: sim.tick, kind: 'command', command: { type: 'upgrade', ids: [first, second], weapon: sniper.weapon } });
  for (const id of [dead, far, third, elevated]) assert.equal(sim.inventory[sim.byId.get(id)!] & (1 << sniper.weapon), 0);
  assert.equal(attempt.available, 1);
  attempt.issue(sniper, point(0, 0), 'just-tap');
  assert.equal(sim.totalUpgrades, 2);
});

test('a Truck tap buys one hull for its three nearest eligible soldiers and records the crew for playback', () => {
  function setup() {
    const fixture = battle(CAMPAIGN_PRICES.truck);
    const { sim, spawn } = fixture;
    spawn(20, 20, 1);
    const reserved = spawn(0, 0);
    sim.vehicles.reservedVehicle[sim.byId.get(reserved)!] = 0;
    spawn(10, 0);
    const crew = [spawn(1.2, 0), spawn(2.4, 0), spawn(3.6, 0)];
    return { ...fixture, crew };
  }
  const live = setup(), recorder = new ReplayRecorder({}, live.sim);
  live.attempt.issue(truck, point(0, 0), 'just-tap');
  assert.equal(live.sim.tick, 0);
  assert.equal(live.sim.vehicles.count, 1, 'a paused tap searches beyond the occupied crew center');
  assert.equal(live.sim.vehicles.pendingCrews, 0);
  assert.deepEqual(recorder.events[0], { at: 0, kind: 'command', command: { type: 'deployVehicleCrew', vehicle: 0, ids: live.crew } });
  const playback = setup(), player = new ReplayPlayer(recorder.finish(), playback.sim, () => {});
  player.feed();
  for (const { sim, attempt, crew } of [live, playback]) {
    for (let i = 0; i < 120 && sim.vehicles.pendingCrews; i++) sim.step();
    assert.equal(sim.vehicles.count, 1);
    assert.deepEqual([0, 1, 2].map(seat => sim.id[sim.vehicles.seat(0, seat)]), crew);
    assert.equal(attempt.available, 0);
  }
});

for (const aim of ['just-tap', 1.1] as const) test(`a paused Truck order searches outside a crowded squad (${aim})`, () => {
  const { sim, attempt, spawn } = battle(1_000_000);
  spawn(20, 20, 1);
  for (let z = -2; z <= 2; z++) for (let x = -2; x <= 2; x++) spawn(x, z);
  assert.equal(attempt.issue(truck, point(0, 0), aim), true);
  assert.equal(sim.tick, 0);
  assert.ok(sim.vehicles.count > 0, 'open ground outside the formation is searched before resuming');
  assert.equal(sim.vehicles.pendingCrews, 0);
  for (const upgrade of UPGRADES.filter(u => u.kind === 'vehicle')) assert.equal(attempt.status(upgrade), '');
  assert.equal(attempt.available, 1_000_000 - sim.vehicles.count * CAMPAIGN_PRICES.truck);
});

test('a blocked Truck order reports deployment in progress and releases credits when it expires', () => {
  const { sim, attempt, spawn } = battle(1_000_000);
  sim.applyLiveTuning({ ...sim.tuning, truckPlacementDistance: .5, truckPlacementRetry: .5 });
  sim.weaponsEnabled = false;
  spawn(0, 0);
  for (let n = 0; n < 10; n++) spawn(Math.sin(n * Math.PI / 5) * 1.1, Math.cos(n * Math.PI / 5) * 1.1, 1);
  assert.equal(attempt.issue(truck, point(0, 0), 'just-tap'), true);
  assert.equal(sim.vehicles.count, 0);
  assert.equal(sim.vehicles.pendingCrews, 1);
  for (const upgrade of UPGRADES.filter(u => u.kind === 'vehicle')) assert.equal(attempt.status(upgrade), 'Deploying');
  assert.equal(attempt.available, 1_000_000 - CAMPAIGN_PRICES.truck);
  for (let tick = 0; tick < 40; tick++) sim.step();
  attempt.settle();
  assert.equal(sim.vehicles.pendingCrews, 0);
  assert.equal(attempt.available, 1_000_000);
  for (const upgrade of UPGRADES.filter(u => u.kind === 'vehicle')) assert.equal(attempt.status(upgrade), '');
});

for (const reserves of [17, 40]) test(`reinforcement taps request up to 25 of ${reserves} reserves at radius five`, () => {
  const { sim, attempt, reserve, spawn } = battle(500, reserves);
  spawn(20, 20, 1);
  spawn(-20, -20);
  const balance = attempt.available;
  attempt.issue(reinforce, point(sim.grid.halfWidth + 1, 0), 'just-tap');
  assert.equal(sim.abilities.totalCasts, 0);
  assert.equal(attempt.available, balance);
  assert.equal(reserve.soldiers.length, reserves);
  attempt.issue(reinforce, point(0, 0), 'just-tap');
  assert.equal(sim.abilities.totalCasts, 1);
  const count = Math.min(25, reserves), id = sim.abilities.lastCast, zone = sim.abilities.slotOf(id);
  assert.equal(sim.abilities.radius[zone], 5);
  assert.deepEqual(sim.abilities.drops.get(id)?.map(drop => drop.tag), Array.from({ length: count }, (_, n) => n + 100));
  assert.equal(reserve.soldiers.length, reserves - count);
  assert.equal(attempt.available, balance - attempt.quote(reinforce, 5));
  attempt.issue(reinforce, point(0, 0), 'just-tap');
  assert.equal(sim.abilities.totalCasts, 1);
  sim.step();
  attempt.settle();
  assert.equal(reserve.soldiers.length, reserves - count);
  assert.equal(sim.abilities.landed.get(id)?.filter(drop => drop.id).length, count);
});

test('just-tap abilities keep paid radius and special targeting rules scoped to the selected action', () => {
  const { sim, attempt, spawn } = battle(500);
  spawn(0, 0, 1);
  spawn(2, 0);
  const balance = attempt.available;
  attempt.issue(beam, point(0, 0), 'just-tap');
  const id = sim.abilities.lastCast;
  assert.equal(sim.abilities.radius[sim.abilities.slotOf(id)], 5);
  sim.step();
  attempt.settle();
  assert.equal(sim.abilities.results.get(id)?.ok, false);
  assert.equal(attempt.available, balance);
  assert.ok(sim.abilities.readyTime(1, ABILITY.teleport) > sim.time, 'the existing failed-beam cooldown still applies');
  attempt.issue(smoke, point(0, 0), 2);
  assert.equal(sim.abilities.radius[sim.abilities.slotOf(sim.abilities.lastCast)], 2);
});

test('configured Just Tap casts carry their own radius and strength through playback', () => {
  const settings = { plasmaDamage: 12, smokeRadius: 3.5, smokeDuration: 12.5, reinforceRadius: 4, reinforceCount: 7, teleportRadius: 1 };
  const setup = (abilities?: JustTapAbilitySettings) => {
    const fixture = battle(500, 30, abilities);
    const { sim, spawn } = fixture;
    sim.tuning.plasmaDelay = 0;
    sim.tuning.speed = 0;
    const ally = sim.byId.get(spawn(0, 0))!;
    const enemy = sim.byId.get(spawn(20, 20, 1))!;
    for (const slot of [ally, enemy]) sim.nextSearch[slot] = Infinity;
    return { ...fixture, ally };
  };
  const live = setup(settings), { sim, attempt, reserve, ally } = live;
  const recorder = new ReplayRecorder({}, sim);
  const openingHealth = sim.hp[ally], balance = attempt.available;
  attempt.issue(plasma, point(0, 0), 'just-tap');
  attempt.issue(smoke, point(-10, 0), 'just-tap');
  attempt.issue(reinforce, point(-20, 0), 'just-tap');
  attempt.issue(beam, point(-10, -10), 'just-tap');
  assert.equal(attempt.available, balance - [plasma, smoke, reinforce, beam].reduce((sum, ability, i) => sum + attempt.quote(ability, [PLASMA.targetRadius, 3.5, 4, 1][i]), 0));
  assert.deepEqual([...sim.abilities.radius.slice(0, 4)], [PLASMA.targetRadius, 3.5, 4, 1], 'plasma keeps its fixed targeting circle');
  // The bolt scatters: the configured 12 HP lands on the ally only if the ally stands inside the blast.
  const reach = Math.hypot(sim.abilities.impactX[0] - sim.x[ally], sim.abilities.impactZ[0] - sim.z[ally], 0.5 - CONFIG.soldier.height / 2);
  const expected = reach <= PLASMA.boltRadius ? 12 : 0;
  assert.equal(sim.abilities.endAt[1] - sim.abilities.resolveAt[1], 12.5);
  assert.equal(reserve.soldiers.length, 23);

  const replay = setup();
  const player = new ReplayPlayer(recorder.finish(), replay.sim, () => {});
  player.feed();
  for (let i = 0; i < 250; i++) { sim.step(); replay.sim.step(); }
  assert.ok(Math.abs(openingHealth - sim.hp[ally] - expected) < 0.25);
  assert.deepEqual(replay.sim.hp, sim.hp);
  assert.deepEqual(replay.sim.abilities.endAt, sim.abilities.endAt);

  const manual = setup(settings);
  manual.attempt.issue(smoke, point(0, 0), 2);
  assert.equal(manual.sim.abilities.radius[0], 2);
  assert.equal(manual.sim.abilities.endAt[0] - manual.sim.abilities.resolveAt[0], DEFAULT_TUNING.smokeDuration);
});


test('Jumpjets purchases preserve rifles, charge once, and survive mission reporting and replay', () => {
  const upgrade = UPGRADES.find(u => u.id === 'jumpjets')!;
  for (const aim of ['just-tap', 3] as const) {
    const setup = () => {
      const fixture = battle(CAMPAIGN_PRICES.jumpjets);
      const id = fixture.spawn(0, 0);
      fixture.spawn(15, 15, 1);
      return { ...fixture, id };
    };
    const live = setup(), recorder = new ReplayRecorder({}, live.sim);
    live.attempt.issue(upgrade, point(0, 0), aim);
    const slot = live.sim.byId.get(live.id)!;
    assert.equal(live.sim.inventory[slot], JUMPJET_BIT | (1 << WEAPON_ID.rifle));
    assert.equal(live.attempt.available, 0);
    live.attempt.issue(upgrade, point(0, 0), aim);
    assert.equal(live.sim.totalUpgrades, 1);
    const playback = setup(), player = new ReplayPlayer(recorder.finish(), playback.sim, () => {});
    player.feed();
    live.sim.result = playback.sim.result = 'plutonians';
    const result = live.attempt.finish();
    assert.deepEqual(playback.attempt.finish(), result);
    assert.equal(result.army.soldiers[0].inventory, JUMPJET_BIT | (1 << WEAPON_ID.rifle));
    assert.deepEqual(result.report!.gear.find(item => item.item === 'Jumpjets'), {
      item: 'Jumpjets', bought: 1, retained: 1, consumed: 0, lost: 0, kills: null,
    });
  }
});
