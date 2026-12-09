import { finishVolley } from './flight-helper.ts';
﻿import test from 'node:test';
import assert from 'node:assert/strict';
import { ABILITY, AbilityZones, PLASMA, ZONE_ACTIVE, ZONE_DONE, abilityCost, reinforcementCount } from '../src/abilities.ts';
import { CONFIG, WEAPON_ID } from '../src/config.ts';
import { sampleLibrary } from '../src/content.ts';
import { createMission, missionResult, openingArmy } from '../src/mission.ts';
import { BattleSimulation } from '../src/simulation.ts';
import { DEFAULT_TUNING } from '../src/tuning.ts';

/** Soldiers that stand still and hold fire unless a test lets them shoot. */
function field(...spots: [team: 0 | 1, x: number, z: number][]) {
  const sim = new BattleSimulation(0);
  sim.tuning.speed = 0;
  const slots = spots.map(([team, x, z]) => sim.byId.get(sim.spawn(team, x, z)!)!);
  for (const i of slots) { sim.nextFire[i] = 1e9; sim.nextSearch[i] = 1e9; }
  return { sim, slots };
}
function run(sim: BattleSimulation, seconds: number) {
  for (let n = Math.round(seconds / CONFIG.step); n > 0; n--) sim.step();
}

test('cost scales with zone area and reinforcements with zone size', () => {
  const t = { ...DEFAULT_TUNING, smokeCost: 0.5, reinforceDensity: 0.1 };
  assert.equal(abilityCost(t, 'smoke', 2), Math.ceil(0.5 * Math.PI * 4));
  assert.equal(abilityCost(t, 'smoke', 4), Math.ceil(0.5 * Math.PI * 16));
  assert.equal(reinforcementCount(t, 1), 1, 'a tiny zone still drops one soldier');
  assert.equal(reinforcementCount(t, 4), Math.floor(Math.PI * 16 * 0.1));
});

test('each ability cools down separately, per team', () => {
  const { sim } = field([0, -10, 0], [1, 10, 0]);
  sim.queue({ type: 'ability', ability: 'smoke', teams: 1, x: 0, z: 0, radius: 2 }); sim.flushCommands();
  sim.queue({ type: 'ability', ability: 'smoke', teams: 1, x: 0, z: 0, radius: 2 }); sim.flushCommands();
  assert.equal(sim.abilities.totalCasts, 1); assert.equal(sim.abilities.rejectedCasts, 1);
  sim.queue({ type: 'ability', ability: 'plasma', teams: 1, x: 0, z: 0, radius: 2 }); sim.flushCommands();
  sim.queue({ type: 'ability', ability: 'smoke', teams: 2, x: 0, z: 0, radius: 2 }); sim.flushCommands();
  assert.equal(sim.abilities.totalCasts, 3, 'another ability, and the other army, are not blocked');
  sim.queue({ type: 'ability', ability: 'smoke', teams: 3, x: 0, z: 0, radius: 2 }); sim.flushCommands();
  assert.equal(sim.abilities.totalCasts, 3, 'a cast by both armies needs both ready');
  sim.tuning.smokeCooldown = 1; run(sim, sim.tuning.smokeCooldown + 0.1);
  assert.ok(sim.abilities.readyTime(1, ABILITY.smoke) > sim.time, 'the cooldown was fixed when cast');
});

test('plasma is one bolt: after its delay it blasts everyone near its scattered landing spot, friend or foe, once', () => {
  const { sim, slots: [ally, enemy, outside] } = field([0, -0.5, 0], [1, 0.5, 0], [1, 6, 0]);
  sim.tuning.health = 1000;
  for (const i of [ally, enemy, outside]) sim.hp[i] = 1000;
  sim.queue({ type: 'ability', ability: 'plasma', teams: 1, x: 0, z: 0, radius: 9 }); sim.flushCommands();
  const a = sim.abilities, slot = a.slotOf(a.lastCast);
  assert.equal(a.radius[slot], PLASMA.targetRadius, 'the targeting circle is fixed, whatever size was painted');
  const scatter = Math.hypot(a.impactX[slot], a.impactZ[slot]);
  assert.ok(scatter <= PLASMA.scatter + 1e-6, `landed ${scatter} u from the aim point`);
  a.impactX[slot] = a.impactZ[slot] = 0; // pin the landing spot so both soldiers are inside the bolt
  run(sim, sim.tuning.plasmaDelay - 0.1);
  assert.equal(sim.hp[ally], 1000, 'nothing happens during the delay');
  run(sim, 0.2);
  for (const i of [ally, enemy]) assert.equal(1000 - sim.hp[i], sim.tuning.plasmaDamage, 'one full-strength hit');
  assert.equal(sim.hp[outside], 1000);
  assert.equal(sim.totalExplosions, 1);
  run(sim, sim.tuning.plasmaDuration);
  for (const i of [ally, enemy]) assert.equal(1000 - sim.hp[i], sim.tuning.plasmaDamage, 'and no damage over time after it');
});

test('plasma landing spots are seeded: the same in a rerun, different between casts, all within the scatter', () => {
  const spots = () => {
    const { sim } = field([0, -20, 0], [1, 20, 0]);
    sim.tuning.plasmaCooldown = 0;
    const out: number[] = [];
    for (let n = 0; n < 12; n++) {
      sim.queue({ type: 'ability', ability: 'plasma', teams: 1, x: 3, z: -2, radius: 1 }); sim.flushCommands();
      const slot = sim.abilities.slotOf(sim.abilities.lastCast);
      out.push(sim.abilities.impactX[slot] - 3, sim.abilities.impactZ[slot] + 2);
    }
    return out;
  };
  const first = spots();
  assert.deepEqual(spots(), first);
  for (let n = 0; n < first.length; n += 2) assert.ok(Math.hypot(first[n], first[n + 1]) <= PLASMA.scatter + 1e-6);
  assert.ok(new Set(first).size > 12, 'casts land in different places');
});

test('smoke hides the soldiers inside and stops them shooting out', () => {
  const { sim, slots: [shooter, hidden] } = field([0, 0, 0], [1, 0, 6]);
  sim.tuning.smokeDelay = 0; sim.tuning.smokeDuration = 5;
  sim.queue({ type: 'ability', ability: 'smoke', teams: 2, x: 0, z: 6, radius: 2 }); sim.flushCommands();
  sim.nextFire[shooter] = sim.nextFire[hidden] = 0; sim.nextSearch[shooter] = sim.nextSearch[hidden] = 0;
  const shots = sim.totalShots;
  run(sim, 3);
  assert.equal(sim.totalShots, shots, 'neither side fires');
  run(sim, 4);
  assert.ok(sim.totalShots > shots, 'firing resumes once the smoke clears');
});

test('active smoke blocks crossing rays, including angled and tangent rays, at the nearest cloud', () => {
  const zones = new AbilityZones(0);
  const far = zones.add(ABILITY.smoke, 1, 4, 0, 1, 0, 0, 1);
  const near = zones.add(ABILITY.smoke, 2, 0, 0, 1, 0, 0, 1);
  assert.equal(zones.raycastSmoke(-4, 0, 1, 0, 12), 12, 'pending smoke does not block');
  zones.state[far] = zones.state[near] = ZONE_ACTIVE;
  assert.equal(zones.raycastSmoke(-4, 0, 1, 0, 12), 3);
  assert.equal(zones.raycastSmoke(8, 0, -1, 0, 12), 3, 'blocks in both directions');
  assert.ok(Math.abs(zones.raycastSmoke(-4, 0, 0.6, 0, 12) - 5) < 1e-8, '3D rays preserve distance along the ray');
  assert.equal(zones.raycastSmoke(-4, 1, 1, 0, 12), 4, 'tangent touches the cloud');
  assert.equal(zones.raycastSmoke(-4, 1.01, 1, 0, 12), 12, 'a near miss stays clear');
  assert.equal(zones.raycastSmoke(-4, 0, -1, 0, 12), 12, 'clouds behind the shooter do not block');
  assert.equal(zones.raycastSmoke(-4, 0, 1, 0, 2), 2, 'clouds beyond the target do not block');
  assert.equal(zones.raycastSmoke(0, 0, 0, 0, 12), 0, 'a vertical ray inside smoke is blocked');
  zones.state[far] = zones.state[near] = ZONE_DONE;
  assert.equal(zones.raycastSmoke(-4, 0, 1, 0, 12), 12, 'lingering visuals do not block');
});

for (const weapon of Object.values(WEAPON_ID)) test(`smoke blocks weapon ${weapon} between outside soldiers despite cached visibility`, () => {
  const { sim, slots: [a, b] } = field([0, -1.5, 0], [1, 1.5, 0]);
  sim.tuning.smokeDelay = 0; sim.tuning.smokeDuration = 1;
  sim.queue({ type: 'ability', ability: 'smoke', teams: 1, x: 0, z: 0, radius: 0.5 }); sim.flushCommands();
  for (const [i, target] of [[a, b], [b, a]]) {
    sim.inventory[i] = 1 << weapon; sim.target[i] = sim.id[target]; sim.visible[i] = 1; sim.nextFire[i] = 0;
  }
  run(sim, 0.5);
  assert.equal(sim.abilities.smoked[a] + sim.abilities.smoked[b], 0, 'both soldiers are outside');
  assert.equal(sim.totalShots, 0); assert.equal(sim.totalRockets, 0);
  assert.equal(sim.shots.cursor, 0); assert.equal(sim.events.cursor, 0);
  assert.equal(sim.hp[a], 100); assert.equal(sim.hp[b], 100);
  assert.equal(sim.collision.hasLineOfSight(-1.5, 0.7, 0, 1.5, 0.7, 0), false);
  run(sim, 0.6);
  assert.ok(sim.totalShots > 0, 'firing resumes after expiration');
});

test('smoke leaves shots beside it and before it clear, and starts blocking only after its delay', () => {
  for (const [ax, bx, z, delay, expected] of [
    [-3, 3, 1.1, 0, 1], [-4, -2, 0, 0, 1], [-3, 3, 0, 1, 1], [-3, 3, 0, 0, 0],
  ]) {
    const { sim, slots: [a, b] } = field([0, ax, z], [1, bx, z]);
    sim.tuning.smokeDelay = delay;
    sim.queue({ type: 'ability', ability: 'smoke', teams: 2, x: 0, z: 0, radius: 1 }); sim.flushCommands();
    sim.target[a] = sim.id[b]; sim.visible[a] = 1; sim.nextFire[a] = 0;
    sim.step();
    assert.equal(sim.totalShots, expected);
    finishVolley(sim);
    assert.equal(sim.hp[b], 100 - expected * sim.rifle.damage);
  }
});

test('new smoke stops a rocket already in flight at the cloud boundary', () => {
  const { sim, slots: [a, b] } = field([0, -6, 0], [1, 6, 0]);
  sim.inventory[a] = 1 << WEAPON_ID.rocket; sim.target[a] = sim.id[b]; sim.nextFire[a] = 0;
  sim.step(); assert.equal(sim.rockets.count, 1);
  sim.tuning.smokeDelay = 0;
  sim.queue({ type: 'ability', ability: 'smoke', teams: 2, x: 0, z: 0, radius: 1 }); sim.flushCommands();
  run(sim, 1);
  assert.equal(sim.rockets.count, 0); assert.equal(sim.totalExplosions, 1);
  assert.equal(sim.hp[b], 100, 'the rocket cannot reach the soldier beyond the cloud');
  assert.ok(Math.abs(sim.rockets.x[0] + 1) < 1e-5, 'impact is at the near boundary');
});

test('a teleport beams out the casters inside, and fails totally with an enemy inside', () => {
  const { sim, slots: [a, b, , far] } = field([0, 0, 0], [0, 1, 0], [1, 20, 0], [0, -20, 0]);
  sim.queue({ type: 'ability', ability: 'teleport', teams: 1, x: 0.5, z: 0, radius: 2 }); sim.flushCommands();
  const zone = sim.abilities.lastCast, ids = [sim.id[a], sim.id[b]];
  run(sim, sim.tuning.teleportDelay + 0.1);
  assert.deepEqual(sim.abilities.results.get(zone), { ok: true, evacuated: 2 });
  assert.deepEqual(sim.abilities.evacuated.map(e => e.id).sort(), ids.sort());
  assert.equal(sim.alive[0], 1); assert.equal(sim.totalDeaths, 0, 'nobody died');
  assert.equal(sim.byId.has(ids[0]), true, 'until the slot is reused, the id still points at the empty slot');

  sim.abilities.readyAt.fill(0);
  const enemy = sim.byId.get(sim.spawn(1, -20, 1)!)!; sim.nextFire[enemy] = 1e9; sim.nextSearch[enemy] = 1e9;
  sim.queue({ type: 'ability', ability: 'teleport', teams: 1, x: -20, z: 0.5, radius: 2 }); sim.flushCommands();
  const failing = sim.abilities.lastCast;
  run(sim, sim.tuning.teleportDelay + 0.1);
  assert.deepEqual(sim.abilities.results.get(failing), { ok: false, evacuated: 0 });
  assert.ok(sim.hp[far] > 0, 'the ally stays');
  assert.ok(sim.abilities.readyTime(1, ABILITY.teleport) > sim.time, 'the cooldown is still spent');
});

test('a drop pod blasts the landing site, then its soldiers stand up with their gear', () => {
  const { sim, slots: [near] } = field([1, 0.8, 0], [1, 15, 0], [0, -15, 0]);
  const sniper = 1 << WEAPON_ID.sniper;
  sim.queue({ type: 'ability', ability: 'reinforce', teams: 1, x: 0, z: 0, radius: 3,
    drop: [{ team: 0, inventory: sniper, tag: 7 }, { team: 0, tag: 8 }, { team: 0, tag: 9 }] });
  sim.flushCommands();
  const zone = sim.abilities.lastCast, explosions = sim.totalExplosions, alive = sim.alive[0];
  run(sim, sim.tuning.reinforceDelay - 0.1);
  assert.equal(sim.alive[0], alive, 'nobody lands early');
  run(sim, 0.2);
  assert.equal(sim.totalExplosions, explosions + 1);
  assert.ok(sim.hp[near] < sim.tuning.health, 'the blast hurts whoever stands under it');
  const landed = sim.abilities.landed.get(zone)!;
  assert.deepEqual(landed.map(l => l.tag), [7, 8, 9]);
  assert.ok(landed.every(l => l.id > 0));
  assert.equal(sim.alive[0], alive + 3);
  assert.equal(sim.inventory[sim.byId.get(landed[0].id)!], sniper);
  assert.equal(sim.weapon[sim.byId.get(landed[0].id)!], WEAPON_ID.sniper);
});

test('ability casts replay identically', () => {
  const play = () => {
    const sim = new BattleSimulation(20, 5);
    for (let n = 0; n < 900; n++) {
      if (n === 60) sim.queue({ type: 'ability', ability: 'plasma', teams: 1, x: 0, z: 0, radius: 6 });
      if (n === 90) sim.queue({ type: 'ability', ability: 'smoke', teams: 2, x: 4, z: 8, radius: 4 });
      if (n === 120) sim.queue({ type: 'ability', ability: 'reinforce', teams: 1, x: -6, z: -10, radius: 3, drop: [{ team: 0, tag: 0 }, { team: 0, tag: 1 }] });
      sim.step();
    }
    return [sim.alive[0], sim.alive[1], sim.totalShots, sim.totalDeaths, ...Array.from(sim.hp.subarray(0, sim.used))].join(',');
  };
  assert.equal(play(), play());
});

test('soldiers beamed out come home unpromoted with their gear; nobody beamed out counts as dead', () => {
  const level = sampleLibrary().levels[0];
  level.testArmy.count = 4;
  const army = openingArmy(level.testArmy, level.seed);
  const { sim, soldiers } = createMission(level, army, level.spawn);
  sim.tuning.speed = 0;
  const [beamed, ...rest] = [...soldiers.keys()];
  const slot = sim.byId.get(beamed)!, x = sim.x[slot], z = sim.z[slot];
  for (const other of rest) { const i = sim.byId.get(other)!; if (Math.hypot(sim.x[i] - x, sim.z[i] - z) < 1) sim.x[i] += 3; }
  sim.queue({ type: 'ability', ability: 'teleport', teams: 1, x, z, radius: 0.4 }); sim.flushCommands();
  run(sim, sim.tuning.teleportDelay + 0.1);
  assert.equal(sim.abilities.evacuated.length, 1);
  for (let i = 0; i < sim.used; i++) if (sim.team[i] === 1) sim.damage(sim.id[i], 1000);
  sim.step();
  const result = missionResult(sim, soldiers, 0, 0, 0);
  const home = result.army.soldiers.find(s => s.id === soldiers.get(beamed)!.id);
  assert.ok(home, 'the beamed soldier survives the mission');
  assert.equal(home.level, soldiers.get(beamed)!.level, 'and is not promoted');
  assert.equal(home.inventory, sim.abilities.evacuated[0].inventory);
});
