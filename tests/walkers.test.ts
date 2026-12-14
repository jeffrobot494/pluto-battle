import test from 'node:test';
import assert from 'node:assert/strict';
import { BattleSimulation } from '../src/simulation.ts';
import { DEFAULT_TUNING } from '../src/tuning.ts';
import { Terrain } from '../src/terrain.ts';
import { WALKER_TYPE, DRIVER, GUNNER } from '../src/vehicle-types.ts';
import { nearestWorldTarget, fireWorldTarget } from '../src/world-targets.ts';
import { VEHICLE, SOLDIER, staticWorld } from '../src/world-collision.ts';
import { stateHash, ReplayRecorder, ReplayPlayer } from '../src/replay.ts';
import { assignOwnedWalker, ownedVehicles, withVehicles } from '../src/owned-vehicles.ts';
import type { MissionArmy } from '../src/mission.ts';
import { createMission, openingArmy } from '../src/mission.ts';
import { sampleLibrary } from '../src/content.ts';
import { MissionAttempt } from '../src/mission-attempt.ts';
import { Battlefield } from '../src/ai/observation.ts';
import { initialCampaign, decodeCampaign } from '../src/campaign.ts';
import { WALKER_RANK_REQUIRED } from '../src/walker-crew.ts';

function battle(changes = {}, terrain?: Terrain) {
  const s = new BattleSimulation(0, 91, 512, { ...DEFAULT_TUNING, speed: 0, walkerMinCrewRank: 3, ...changes }, terrain);
  s.weaponsEnabled = false; return s;
}
function soldier(s: BattleSimulation, x: number, z: number, team: 0 | 1 = 0, rank = 3) {
  const id = s.spawn(team, x, z)!; assert.ok(id); s.vehicles.crewRank[s.byId.get(id)!] = rank; return id;
}
function pair(s: BattleSimulation, x = 0, z = 0, team: 0 | 1 = 0) {
  const ids = [soldier(s, x - .6, z, team), soldier(s, x + .6, z, team)];
  s.queue({ type: 'deployWalkerCrew', ids }); s.flushCommands();
  for (let n = 0; n < 20 && s.vehicles.pendingCrews; n++) s.vehicles.place(true);
  const v = s.vehicles.ride[s.byId.get(ids[0])!]; assert.ok(v >= 0, 'complete qualified pair boards');
  assert.equal(s.vehicles.type[v], WALKER_TYPE); return { v, ids };
}
function ticks(s: BattleSimulation, n: number) { for (let i = 0; i < n; i++) s.step(); }

test('two independently qualified crew required; invalid commands never reserve or field half a pair', () => {
  // A low rank only disqualifies while the walker rank requirement is on (src/walker-crew.ts).
  for (const invalid of ['single', 'duplicate', ...WALKER_RANK_REQUIRED ? ['low'] : [], 'other-team']) {
    const s = battle(), a = soldier(s, -.6, 0), b = soldier(s, .6, 0, invalid === 'other-team' ? 1 : 0, invalid === 'low' ? 2 : 3);
    s.queue({ type: 'deployWalkerCrew', ids: invalid === 'single' ? [a] : invalid === 'duplicate' ? [a, a] : [a, b] }); s.flushCommands();
    assert.equal(s.vehicles.count, 0, invalid); assert.equal(s.vehicles.pendingCrews, 0, invalid);
    assert.ok(s.vehicles.canAssignTruck(s.byId.get(a)!));
  }
});
test('bulk selection pairs in selection order, ignores an odd extra and prevents competing assignments', () => {
  const s = battle(), ids = Array.from({ length: 5 }, (_, n) => soldier(s, n * 1.5, 0));
  s.vehicles.assignWalkers([ids[3], ids[1], ids[4], ids[0], ids[2]]);
  s.vehicles.assignWalkers(ids);
  soldier(s, 20, -20, 1); ticks(s, 30);
  assert.equal(s.vehicles.count, 2);
  const a = s.byId.get(ids[3])!, b = s.byId.get(ids[1])!;
  assert.equal(s.vehicles.ride[a], s.vehicles.ride[b]); assert.equal(s.vehicles.role[a], DRIVER); assert.equal(s.vehicles.role[b], GUNNER);
  assert.equal(s.vehicles.ride[s.byId.get(ids[2])!], -1);
});
test('rank requirement is a battle snapshot; mounted crew retain health and inventories and leave the infantry grid', () => {
  const s = battle(), { v, ids } = pair(s), slots = ids.map(id => s.byId.get(id)!);
  assert.equal(s.vehicles.seatCount(v), 2);
  const hp = slots.map(i => s.hp[i]);
  slots.forEach(i => s.damage(s.id[i], 500));
  assert.deepEqual(slots.map(i => s.hp[i]), hp);
  s.applyLiveTuning({ ...s.tuning, walkerMinCrewRank: 10 }); assert.equal(s.vehicles.walkerMinCrewRank, 3);
  const targeter = soldier(s, 0, -5, 1);
  const target = nearestWorldTarget(s, s.byId.get(targeter)!, 0, .7, -5, 20)!;
  assert.equal(target.ref.kind, VEHICLE); assert.equal(target.ref.id, s.vehicles.id[v]);
  assert.ok(slots.every(i => s.grid.next[i] === -1));
});
test('destruction batch returns a wounded pair unchanged, with distinct supported exits and no death blast', () => {
  const s = battle(), ids = [soldier(s, -.6, 0), soldier(s, .6, 0)];
  s.damage(ids[0], 31); s.damage(ids[1], 47);
  s.queue({ type: 'deployWalkerCrew', ids }); s.flushCommands();
  const slots = ids.map(id => s.byId.get(id)!), v = s.vehicles.ride[slots[0]], hp = slots.map(i => s.hp[i]);
  soldier(s, 15, -15, 1);
  s.queue({ type: 'explode', x: s.vehicles.x[v], y: s.vehicles.y[v] + 2, z: s.vehicles.z[v], damage: 1000, radius: 5, impulse: 12 }); s.step();
  assert.equal(s.vehicles.count, 0); assert.equal(s.totalExplosions, 1); assert.deepEqual(slots.map(i => s.hp[i]), hp);
  assert.equal(s.alive[0], 2); assert.equal(s.result, 'running');
  assert.ok(Math.hypot(s.x[slots[0]] - s.x[slots[1]], s.z[slots[0]] - s.z[slots[1]]) >= s.tuning.radius * 2);
  for (const i of slots) { assert.equal(s.vehicles.onFoot(i), true); assert.equal(s.vehicles.awaitingEjection[i], 0); }
  s.damage(ids[0], 5); assert.equal(s.hp[slots[0]], hp[0] - 5, 'ordinary later damage is not immunity');
});
test('shared hull rays hit torso and legs while preserving the open leg gap', () => {
  const s = battle(), { v } = pair(s), f = s.vehicles;
  f.setPose(v, 0, 0, 0); f.walker.initialize(v);
  assert.equal(f.castHull(0, .7, -3, 0, 0, 1, 6), 6);
  assert.ok(f.castHull(0, 2.4, -3, 0, 0, 1, 6) < 6);
  // Feet sit 1.07 to each side and are only ~0.56 tall: a low ray just inside the foot's edge hits it,
  // and the same ray at shin height passes between the legs.
  assert.ok(f.castHull(.7, .2, -3, 0, 0, 1, 6) < 6);
  assert.ok(f.castHull(.9, .7, -3, 0, 0, 1, 6) < 6);
});
test('low cover edges differ from truck movement and do not destroy cover; tall and deep obstacles are refused', () => {
  const terrain = new Terrain(28, 34, 0, []); terrain.rebuild();
  terrain.cover.add({ id: 1, kind: 'barricade', style: 'human', x: 0, z: 0, angle: 0 });
  const world = staticWorld(terrain), hp = terrain.cover.objects[0].hp;
  assert.ok(world.checkWalker(0, -2, 0, 2, { ...DEFAULT_TUNING, walkerStride: 2.4 }));
  assert.equal(world.checkDrive(0, -2, 0, 2, .52, .68), false); assert.equal(terrain.cover.objects[0].hp, hp);
  assert.equal(world.checkWalker(0, -2, 0, 2, { ...DEFAULT_TUNING, walkerCoverHeight: .2 }), false);
});
test('walking fires physical cannon bolts without firing either handheld inventory', () => {
  const s = battle({ walkerSettledSpread: 0, walkerMovingSpread: 0 }), { v, ids } = pair(s);
  // Beyond 0.65 × cannon range (16.25 at the default 25), so the walker keeps advancing.
  soldier(s, 0, -20, 1); s.weaponsEnabled = true;
  const start = s.vehicles.z[v]; ticks(s, 120);
  assert.ok(Math.abs(s.vehicles.z[v] - start) > .5);
  assert.ok(s.vehicles.metrics.shots > 0, 'walking cannon fired');
  assert.equal(s.lastFire[s.byId.get(ids[0])!], -Infinity);
  assert.ok(s.shotOrdinal[s.byId.get(ids[1])!] > 0);
});
test('rifles, snipers, rockets and truck-style effects acquire the same tagged walker hull', () => {
  for (const weapon of [0, 2, 4, 5]) {
    const s = battle(), { v } = pair(s, 0, 0, 1), id = soldier(s, 0, -6), i = s.byId.get(id)!;
    const target = nearestWorldTarget(s, i, 0, .7, -6, 20, true)!;
    assert.deepEqual(target.ref, { kind: VEHICLE, id: s.vehicles.id[v] });
    s.aimYaw[i] = 0; s.aimElevation[i] = Math.atan2(target.y - .7, 6);
    assert.ok(fireWorldTarget(s, i, target, weapon, 0, .7, -6, 20, 30, .44));
    ticks(s, 60); assert.ok(s.vehicles.hp[v] < s.tuning.walkerHealth, `effect ${weapon} damages hull`);
  }
});
test('relative foot contacts discover enemies and allies crossing between ticks', () => {
  const s = battle(), id = soldier(s, 0, 0), i = s.byId.get(id)!;
  s.previousX[i] = -1; s.x[i] = 1; s.grid.insert(i, 1, 0);
  const hits: number[] = [];
  s.collision.sweepWalkerFoot(0, 1, 0, 0, .1, 0, i => hits.push(i));
  assert.deepEqual(hits, [i]);
});
test('typed ownership migrates truck aliases once and pair release retains the same chassis', () => {
  const army: MissionArmy = { credits: 500, soldiers: [1, 2, 3].map(id => ({ id, name: `S${id}`, level: 3, inventory: 1 })), crews: [[3]], trucks: [{ id: 7, crew: [3] }] };
  const vehicles = [...ownedVehicles(army), { id: 8, type: 'walker' as const, team: 0 as const, crew: [] }];
  const assigned = assignOwnedWalker(withVehicles(army, vehicles), 8, [1, 2], 3);
  assert.equal(ownedVehicles(assigned).length, 2); assert.deepEqual(assigned.crews, [[3]]);
  assert.throws(() => assignOwnedWalker(assigned, 8, [1, 3], 3), /another vehicle/);
  // Released, the walker is hangar-crewed again from the free soldiers.
  const released = assignOwnedWalker(assigned, 8, [], 3); assert.deepEqual(ownedVehicles(released).find(v => v.id === 8)!.crew, [1, 2]);
});
test('fixed-tick walker worlds reproduce and checksum gait, hulls and crew qualifications', () => {
  const run = () => { const s = battle(); pair(s); soldier(s, 0, -20, 1); ticks(s, 120); return s; };
  const a = run(), b = run(); assert.equal(stateHash(a), stateHash(b));
  b.vehicles.walker.stepId[0]++; assert.notEqual(stateHash(a), stateHash(b));
});

for (const team of [0, 1] as const) test(`an actual descending foot strikes team ${team} once and a held foot cannot repeat damage`, () => {
  const s = battle(), { v } = pair(s), f = s.vehicles;
  const victim = soldier(s, 8, -8, team), i = s.byId.get(victim)!;
  if (!team) soldier(s, 0, -20, 1);
  s.step();
  const k = v * 2, w = f.walker;
  s.x[i] = s.previousX[i] = w.goalX[k]; s.z[i] = s.previousZ[i] = w.goalZ[k]; s.grid.insert(i, s.x[i], s.z[i]);
  const hp = s.hp[i];
  for (let n = 0; n < 120 && s.hp[i] === hp; n++) s.step();
  assert.equal(s.hp[i], hp - s.tuning.walkerStompDamage);
  const strikes = w.metrics.strikes;
  s.tuning.walkerSpeed = s.tuning.walkerTurnRate = 0;
  ticks(s, 120); assert.equal(s.hp[i], hp - s.tuning.walkerStompDamage); assert.equal(w.metrics.strikes, strikes);
});

test('model observations count one cannon and hull instead of the two handheld crew loadouts', () => {
  const s = battle(), { v } = pair(s), f = s.vehicles;
  const field = new Battlefield(s, { strength: true }); field.refresh();
  const expected = s.tuning.walkerCannonDamage / s.tuning.walkerCannonInterval;
  assert.ok(Math.abs(field.threatAt(1, f.x[v], f.z[v]) - expected) < 0.001);
  const gunner = f.seat(v, GUNNER); s.inventory[gunner] = 0xff;
  s.tick += 6; field.refresh(); assert.ok(Math.abs(field.threatAt(1, f.x[v], f.z[v]) - expected) < .001);
});

test('a controller can name a tagged hull and can hold fire without the generic target path overriding it', () => {
  const s = battle(), { v } = pair(s, 0, 0, 1), id = soldier(s, 0, -6), i = s.byId.get(id)!;
  const intent = { moveTo: null, aimAt: 0, aimAtWorld: { kind: VEHICLE, id: s.vehicles.id[v] }, fire: false };
  s.setInfantryController({ name: 'tagged test', decisionInterval: 1, decide: () => intent }, 1);
  s.weaponsEnabled = true; ticks(s, 20); assert.equal(s.shotOrdinal[i], 0);
  intent.fire = true; ticks(s, 60); assert.ok(s.shotOrdinal[i] > 0);
  assert.equal(s.intents.worldTargets.get(i)?.kind, VEHICLE);
});

test('mission deployment fields a typed chassis with its crew aboard and retains its crew preference', () => {
  const level = sampleLibrary().levels[0];
  const army = openingArmy({ ...level.testArmy, count: 8, level: 3, trucks: 0, walkers: 25 }, level.seed);
  const vehicle = ownedVehicles(army)[0]; assert.equal(vehicle.type, 'walker');
  const made = createMission(level, army, level.spawn, undefined, { walkerMinCrewRank: 3 });
  const active = Array.from(made.sim.vehicles.active.subarray(0, made.sim.vehicles.count)).find(v => made.sim.vehicles.type[v] === 1 && made.sim.vehicles.persistentId[v] === vehicle.id);
  assert.notEqual(active, undefined);
  assert.equal(made.sim.vehicles.team[active!], 0);
  assert.equal(made.soldiers.get(made.sim.id[made.sim.vehicles.seat(active!, 0)])?.id, vehicle.crew[0], 'the hangar driver drives');
  const attempt = new MissionAttempt(made, army, { finale: false, payout: 0, nextTruck: 5, unlocks: [] });
  made.sim.result = 'plutonians';
  const result = attempt.finish(); assert.equal(attempt.finish(), result, 'results commit once');
  assert.deepEqual(ownedVehicles(result.army).find(v => v.type === 'walker'), vehicle);
  assert.equal(result.army.soldiers.length, army.soldiers.length);
});

test('typed save migration is idempotent and rejects shared crew and duplicate chassis identities', () => {
  const save = initialCampaign(); save.revision = 1; save.nextSoldier = 4; save.nextTruck = 3;
  // Crewed vehicles belong to the crew's squad; any other crew is returned to stock on load (src/squad-vehicles.ts).
  save.squads = [{ id: 'a', name: 'Alpha', leader: 1, members: [1, 2, 3] }];
  save.army = withVehicles({ credits: 100, crews: [], soldiers: [1, 2, 3].map(id => ({ id, level: 3, name: `S${id}`, inventory: 1 })) }, [
    { id: 1, type: 'walker', team: 0, crew: [1, 2], squadId: 'a' }, { id: 2, type: 'truck', team: 0, crew: [3], squadId: 'a' },
  ]);
  assert.deepEqual(decodeCampaign(JSON.stringify(decodeCampaign(JSON.stringify(save)))).army, save.army);
  const corrupt = structuredClone(save); corrupt.army.vehicles![1].crew = [1];
  assert.throws(() => decodeCampaign(JSON.stringify(corrupt)), /could not be read/);
  corrupt.army.vehicles![1].crew = [3]; corrupt.army.vehicles![1].id = 1;
  assert.throws(() => decodeCampaign(JSON.stringify(corrupt)), /could not be read/);
});

test('walker deployment commands replay identically with four simulation ticks per render interval', () => {
  const setup = () => { const s = battle(); const ids = [soldier(s, -.6, 0), soldier(s, .6, 0)]; soldier(s, 0, -18, 1); return { s, ids }; };
  const { s, ids } = setup(), recorder = new ReplayRecorder({}, s);
  s.queue({ type: 'deployWalkerCrew', ids }); s.flushCommands(); ticks(s, 240);
  const replay = recorder.finish(), other = setup().s, player = new ReplayPlayer(replay, other, () => {});
  for (let frame = 0; frame < 60; frame++) ticks(other, 4);
  assert.equal(player.desyncTick, null); assert.equal(player.checkedHashes, 4); assert.equal(stateHash(other), stateHash(s));
});

test('a walker crosses a low barricade with supported feet and leaves the cover intact', () => {
  const terrain = new Terrain(28, 34, 0, []); terrain.rebuild();
  const s = battle({}, terrain), { v } = pair(s, 0, -3), f = s.vehicles;
  terrain.cover.add({ id: 1, kind: 'barricade', style: 'human', x: 0, z: 0, angle: 0 });
  const hp = terrain.cover.objects[0].hp;
  // Far enough that the walker does not halt at its 0.65 × cannon-range stand-off before the barricade.
  soldier(s, 0, 30, 1); f.setPose(v, 0, -3, 0); f.walker.initialize(v); f.desiredYaw[v] = 0;
  let crossed = false;
  for (let n = 0; n < 500; n++) {
    s.step();
    if (f.z[v] > 1.4 && Math.abs(f.x[v]) < .9) crossed = true;
    for (let leg = 0; leg < 2; leg++) {
      const k = v * 2 + leg;
      if (f.walker.footY[k] < 0.01) assert.ok(s.collision.static.canOccupy(f.walker.footX[k], f.walker.footZ[k], .27));
    }
  }
  assert.ok(crossed, `crossed the cover lane (ended at ${f.x[v]}, ${f.z[v]})`); assert.equal(terrain.cover.objects[0].hp, hp);
});

test('a small blast touching a foot damages the shared hull and never the crew', () => {
  const s = battle(), { v, ids } = pair(s), w = s.vehicles.walker, k = v * 2;
  soldier(s, 10, 10, 1);
  s.queue({ type: 'explode', x: w.footX[k], y: w.footY[k] + .1, z: w.footZ[k], radius: .3, damage: 30, impulse: 0 });
  s.step(); assert.equal(s.vehicles.hp[v], s.tuning.walkerHealth - 30);
  assert.ok(ids.every(id => s.hp[s.byId.get(id)!] === 100));
});

test('crowded edge-of-map destruction yields space without injuring crew or nearby soldiers', () => {
  const s = battle(), { v, ids } = pair(s), f = s.vehicles;
  // As close to the corner as a walker can stand: one body radius in, so both feet land on the map.
  f.setPose(v, s.grid.halfWidth - 1.6, s.grid.halfDepth - 1.6, 0); f.walker.initialize(v);
  const x = f.x[v], z = f.z[v];
  f.damage(f.id[v], 1e6);
  for (let px = x - 4; px <= s.grid.halfWidth - .3; px += .6) for (let pz = z - 4; pz <= s.grid.halfDepth - .3; pz += .6) s.spawn(1, px, pz);
  const health = Array.from(s.hp.subarray(0, s.used)); s.step();
  assert.equal(f.pendingDestructions, 0); assert.ok(ids.every(id => f.onFoot(s.byId.get(id)!)));
  assert.deepEqual(Array.from(s.hp.subarray(0, s.used)), health);
  for (const id of ids) { const i = s.byId.get(id)!; assert.ok(Math.abs(s.x[i]) <= s.grid.halfWidth - s.radius[i]); assert.ok(Math.abs(s.z[i]) <= s.grid.halfDepth - s.radius[i]); }
});

test('legacy and registry deployment commands produce identical battles', () => {
  for (const crew of [false, true]) {
    const old = battle(), current = battle();
    for (const s of [old, current]) { soldier(s, -.6, 0); soldier(s, .6, 0); soldier(s, 20, -20, 1); }
    old.queue(crew ? { type: 'deployWalkerCrew', ids: [1, 2] } : { type: 'deployWalkers', teams: 1, x: 0, z: 0, radius: 5 });
    current.queue(crew ? { type: 'deployVehicleCrew', vehicle: WALKER_TYPE, ids: [1, 2] }
      : { type: 'deployVehicles', vehicle: WALKER_TYPE, teams: 1, x: 0, z: 0, radius: 5 });
    old.flushCommands(); current.flushCommands();
    for (let n = 0; n < 120; n++) { old.step(); current.step(); assert.equal(stateHash(current), stateHash(old)); }
  }
});

test('registry deployment rejects unknown vehicle kinds', () => {
  const s = battle(); soldier(s, 0, 0);
  for (const vehicle of [-1, .5, 99, NaN]) {
    s.queue({ type: 'deployVehicleCrew', vehicle, ids: [1] });
    s.queue({ type: 'deployVehicles', vehicle, teams: 1, x: 0, z: 0, radius: 5 });
  }
  s.flushCommands(); assert.equal(s.vehicles.count, 0); assert.equal(s.vehicles.pendingCrews, 0);
});
