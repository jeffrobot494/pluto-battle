import { missionResult } from '../src/mission.ts';
import { ownedVehicles } from '../src/owned-vehicles.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import { WEAPON_ID } from '../src/config.ts';
import { KILL_CAUSE } from '../src/kill-cause.ts';
import { BattleSimulation } from '../src/simulation.ts';
import { DEFAULT_TUNING, type TuningValues } from '../src/tuning.ts';
import { DOZER, DOZER_TYPE, DRIVER, GUNNER, Maneuver, TRUCK } from '../src/vehicle-types.ts';

function battle(changes: Partial<TuningValues> = {}) {
  const sim = new BattleSimulation(0, 27, 128, { ...DEFAULT_TUNING, speed: 0.2, ...changes });
  sim.weaponsEnabled = false;
  return sim;
}
function spawn(sim: BattleSimulation, team: 0 | 1, x: number, z: number) {
  const id = sim.spawn(team, x, z, WEAPON_ID.rifle);
  assert.notEqual(id, null, `valid spawn at ${x}, ${z}`);
  return sim.byId.get(id!)!;
}
function tick(sim: BattleSimulation, count = 1) { for (let n = 0; n < count; n++) sim.step(); }
function active(sim: BattleSimulation) { return Array.from(sim.vehicles.active.subarray(0, sim.vehicles.count)); }
function dozers(sim: BattleSimulation, x = 0, z = 0, radius = 3, teams = 1) {
  sim.queue({ type: 'deployVehicles', x, z, radius, teams, vehicle: DOZER_TYPE });
  sim.flushCommands();
}

test('a painted zone gives each soldier a one-seat dozer at dozer health', () => {
  const sim = battle(), f = sim.vehicles;
  const crew = [spawn(sim, 0, -1.5, 0), spawn(sim, 0, 1.5, 0), spawn(sim, 0, 0, 1.4)];
  spawn(sim, 1, 20, -20);
  dozers(sim, 0, 0, 4);
  tick(sim, 120);
  assert.equal(f.count, 3);
  for (const v of active(sim)) {
    assert.equal(f.type[v], DOZER_TYPE); assert.equal(f.seatCount(v), 1);
    assert.ok(f.seat(v, DRIVER) >= 0); assert.equal(f.seat(v, GUNNER), -1);
    assert.equal(f.hp[v], sim.tuning.dozerHealth);
  }
  assert.ok(crew.every(i => f.ride[i] >= 0));
});

test('armor turns away most laser damage but little of a rocket', () => {
  const sim = battle(), f = sim.vehicles;
  spawn(sim, 0, 0, 0); spawn(sim, 1, 20, -20); dozers(sim);
  const v = active(sim)[0], full = f.hp[v];
  f.queueDamage(v, 100, 0, sim.tick + 1, 'laser'); f.applyDamage();
  assert.equal(full - f.hp[v], 100 * DOZER.armor.laser);
  const before = f.hp[v];
  f.queueDamage(v, 100, 0, sim.tick + 1, 'explosive'); f.applyDamage();
  assert.equal(before - f.hp[v], 100 * DOZER.armor.explosive);
});

test('a dozer runs a soldier over at its slow top speed and the kill is recorded as a crush', () => {
  const sim = battle(), f = sim.vehicles;
  sim.enableCasualtyTracking();
  spawn(sim, 0, 0, 0); spawn(sim, 1, 20, 20); dozers(sim);
  const v = active(sim)[0];
  f.setPose(v, 0, 0, 0); f.due[v] = Infinity; f.exitLeft[v] = 0;
  const victim = spawn(sim, 1, 0, DOZER.reach + sim.tuning.radius + 0.05);
  f.desiredYaw[v] = 0; f.desiredSpeed[v] = f.vz[v] = sim.tuning.dozerSpeed; f.mode[v] = Maneuver.Ram;
  assert.ok(sim.tuning.dozerSpeed <= sim.tuning.truckRamSpeed, 'too slow for a truck to ram');
  tick(sim, 3);
  assert.equal(f.metrics.rams, 1);
  assert.ok(sim.hp[victim] <= 0);
  assert.equal(sim.casualties.find(death => death.id === sim.id[victim])?.weapon, KILL_CAUSE.crush);
});

test('a dozer shoves an ally aside instead of running them over', () => {
  const sim = battle(), f = sim.vehicles;
  spawn(sim, 0, 0, 0); spawn(sim, 1, 20, 20); dozers(sim);
  const v = active(sim)[0];
  f.setPose(v, 0, 0, 0); f.due[v] = Infinity; f.exitLeft[v] = 0;
  const ally = spawn(sim, 0, 0, DOZER.reach + sim.tuning.radius + 0.05);
  f.desiredYaw[v] = 0; f.desiredSpeed[v] = f.vz[v] = sim.tuning.dozerSpeed; f.mode[v] = Maneuver.Ram;
  tick(sim, 30);
  assert.equal(f.metrics.rams, 0);
  assert.equal(sim.hp[ally], sim.tuning.health);
});

test('the dozer footprint is wider than a truck: it blocks a soldier spawn a truck would allow', () => {
  const sim = battle(), f = sim.vehicles;
  spawn(sim, 0, 0, 0); spawn(sim, 1, 20, 20); dozers(sim);
  const v = active(sim)[0];
  f.setPose(v, 0, 0, 0); f.vx[v] = f.vz[v] = f.desiredSpeed[v] = 0; f.due[v] = Infinity;
  const side = (TRUCK.radius + DOZER.radius) / 2 + sim.tuning.radius;
  assert.ok(side > TRUCK.radius + sim.tuning.radius);
  assert.ok(f.ground.blocksFoot(side, f.y[v], 0, sim.tuning.radius));
});

test('a replacement driver can board from just outside the enlarged blade', () => {
  const sim = battle(), f = sim.vehicles;
  const driver = spawn(sim, 0, 0, 0);
  spawn(sim, 1, 20, -20);
  dozers(sim);
  const v = active(sim)[0];
  f.setPose(v, 0, 0, 0);
  sim.damage(sim.id[driver], 1000);
  const recruit = spawn(sim, 0, 0, DOZER.reach + sim.tuning.radius + 0.05);
  f.recruit(v);
  assert.equal(f.reservation(v, DRIVER), recruit);
  tick(sim);
  assert.equal(f.seat(v, DRIVER), recruit);
});

test('an unarmed dozer driver goes after the enemy and crushes them', () => {
  const sim = battle({ health: 20 }), f = sim.vehicles;
  sim.enableCasualtyTracking();
  spawn(sim, 0, 0, 0); dozers(sim);
  const v = active(sim)[0];
  f.setPose(v, 0, 0, 0); f.due[v] = 0;
  for (const [x, z] of [[0, 9], [1.4, 10], [-1.4, 10.5]]) { const i = spawn(sim, 1, x, z); sim.inventory[i] = 0; }
  sim.weaponsEnabled = true;
  tick(sim, 600);
  const crushed = sim.casualties.filter(death => death.team === 1 && death.weapon === KILL_CAUSE.crush).length;
  assert.ok(crushed >= 1, `crushed ${crushed}`);
  assert.equal(f.metrics.shots, 0);
});


test('mission results retain a dozer as a typed chassis with its driver', () => {
  const sim = battle(), driver = spawn(sim, 0, 0, 0);
  spawn(sim, 1, 20, -20); dozers(sim);
  const v = active(sim)[0]; assert.ok(v >= 0);
  sim.vehicles.persistentId[v] = 41; sim.result = 'plutonians';
  const record = { id: 9, name: 'Driver', level: 1, inventory: 1 };
  const result = missionResult(sim, new Map([[sim.id[driver], record]]), 100, 0, 0);
  assert.equal(result.army.vehicleVersion, 2);
  assert.deepEqual(ownedVehicles(result.army), [{ id: 41, type: 'dozer', team: 0, crew: [9], active: true }]);
});
