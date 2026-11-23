import test from 'node:test';
import assert from 'node:assert/strict';
import { BattleSimulation } from '../src/simulation.ts';
import { CONFIG, WEAPON_ID } from '../src/config.ts';
import { Terrain } from '../src/terrain.ts';
import { Projectiles, COMBAT_VERSION, coneAngle, estimatedHitFraction, interceptTime, spreadDirection } from '../src/projectiles.ts';
import { ReplayRecorder, ReplayPlayer, stateHash, validReplay } from '../src/replay.ts';
function duel(distance = 6, weapon = WEAPON_ID.rifle as number, seed = 74319, terrain?: Terrain) {
  const sim = new BattleSimulation(0, seed, CONFIG.capacity, undefined, terrain);
  const a = sim.spawn(0, 0, 0, weapon)!, b = sim.spawn(1, 0, distance)!;
  const i = sim.byId.get(a)!, j = sim.byId.get(b)!;
  sim.tuning.speed = 0; sim.nextFire.fill(1000); sim.nextSearch.fill(1000);
  sim.target[i] = b; sim.nextFire[i] = 0;
  return { sim, i, j, a, b };
}
function drain(sim: BattleSimulation, ticks = 180) {
  sim.nextFire.fill(1000);
  for (let n = 0; n < ticks && sim.projectiles.count; n++) sim.step();
  assert.equal(sim.projectiles.count, 0);
}
function bolt(sim: BattleSimulation, owner: number, x: number, y: number, z: number, dx = 0, dy = 0, dz = 1, speed = 48, range = 10.5) {
  assert.ok(sim.projectiles.add(x, y, z, dx, dy, dz, speed, range, 9, owner, 0, WEAPON_ID.rifle));
}
test('ordinary guns launch now and damage only when the bolt arrives', () => {
  const { sim, j } = duel(); sim.step();
  assert.equal(sim.totalShots, 1); assert.equal(sim.projectiles.count, 1); assert.equal(sim.hp[j], 100);
  sim.step(); assert.equal(sim.hp[j], 100);
  drain(sim); assert.equal(sim.hp[j], 91); assert.equal(sim.totalProjectileHits, 1);
});
test('changing direction after launch can dodge a non-homing bolt', () => {
  const { sim, i, j } = duel(9); sim.step();
  const direction = [sim.projectiles.dx[0], sim.projectiles.dy[0], sim.projectiles.dz[0]];
  sim.tuning.speed = 6;
  sim.setInfantryController({ name: 'dodge', decisionInterval: 1, decide: () => ({ moveTo: { x: 5, z: 9 }, aimAt: 0, fire: false }) }, 2);
  sim.nextFire[i] = 1000;
  for (let n = 0; n < 3; n++) { sim.step(); assert.deepEqual([sim.projectiles.dx[0], sim.projectiles.dy[0], sim.projectiles.dz[0]], direction); }
  drain(sim); assert.equal(sim.hp[j], 100); assert.ok(sim.x[j] > 1);
});
test('misses continue beyond the intended target and can hit another enemy', () => {
  const { sim, i, j } = duel(4); sim.nextFire[i] = 1000;
  sim.grid.remove(j); sim.x[j] = 2; sim.grid.insert(j, sim.x[j], sim.z[j]);
  const rear = sim.byId.get(sim.spawn(1, 0, 8)!)!; sim.nextFire[rear] = 1000;
  bolt(sim, sim.id[i], 0, 0.7, 0.44);
  drain(sim); assert.equal(sim.hp[j], 100); assert.equal(sim.hp[rear], 91);
});
test('range expiry cannot damage an enemy beyond maximum travel distance', () => {
  const { sim, i, j } = duel(12); sim.nextFire[i] = 1000;
  bolt(sim, sim.id[i], 0, 0.7, 0.44, 0, 0, 1, 90, 10);
  drain(sim); assert.equal(sim.hp[j], 100); assert.equal(sim.totalProjectileHits, 0);
});

test('a real maximum-range miss stays in flight visibly beyond its intended target', () => {
  const { sim, i, j } = duel(10.4, WEAPON_ID.rifle, 1); sim.step(); sim.nextFire[i] = 1000;
  let beyondTicks = 0, farthest = 0;
  for (let n = 0; n < 180 && sim.projectiles.count; n++) {
    sim.step();
    if (sim.projectiles.count) {
      farthest = Math.max(farthest, sim.projectiles.z[0]);
      if (sim.projectiles.z[0] > sim.z[j] + 2) beyondTicks++;
    }
  }
  assert.equal(sim.hp[j], 100, 'the seeded shot really misses');
  assert.ok(farthest > 20, 'the missed bolt travels well beyond engagement range');
  assert.ok(beyondTicks >= 12, 'the overrun lasts long enough to see at normal speed');
  assert.equal(sim.projectiles.count, 0, 'it still has a finite travel limit');
});

test('a real aimed miss can strike an enemy beyond the original firing range', () => {
  const { sim, j } = duel(10.4, WEAPON_ID.rifle, 8); sim.step();
  const p = sim.projectiles, distance = (18 - p.z[0]) / p.dz[0];
  const rear = sim.byId.get(sim.spawn(1, p.x[0] + p.dx[0] * distance, 18)!)!;
  drain(sim);
  assert.equal(sim.hp[j], 100);
  assert.equal(sim.hp[rear], 91, 'overrun retains physical collision and damage');
});

test('longer projectile travel does not extend weapon engagement range', () => {
  // Just past the rifle's long-shot reach (range 10.5 x longShot 2).
  const { sim } = duel(22); sim.step();
  assert.equal(sim.totalShots, 0); assert.equal(sim.projectiles.count, 0);
});
test('a rock intercepts bolts and produces impact effects', () => {
  const terrain = new Terrain(28, 34, 0, [{ x: 0, z: 3, radius: 0.7, base: 0, height: 2, angle: 0 }]); terrain.rebuild();
  const { sim, i, j } = duel(6, WEAPON_ID.rifle, 74319, terrain); sim.nextFire[i] = 1000;
  bolt(sim, sim.id[i], 0, 0.7, 0.44);
  drain(sim); assert.equal(sim.hp[j], 100); assert.equal(sim.totalProjectileImpacts, 1);
  assert.equal(sim.shots.kind[(sim.shots.cursor - 1) % sim.shots.capacity], 1);
});
for (const blocking of [true, false]) test('in-flight ally interception, friendly blocking ' + blocking, () => {
  const { sim, i, j } = duel(6); sim.nextFire[i] = 1000; sim.friendlyBlocking = blocking;
  const ally = sim.byId.get(sim.spawn(0, 0, 3)!)!; sim.nextFire[ally] = 1000;
  bolt(sim, sim.id[i], 0, 0.7, 0.44);
  drain(sim); assert.equal(sim.hp[ally], 100); assert.equal(sim.hp[j], blocking ? 100 : 91);
});
test('relative sweep catches a soldier crossing between tick endpoints', () => {
  const { sim, i, j } = duel(4); sim.nextFire[i] = 1000;
  sim.grid.remove(j); sim.x[j] = -0.8; sim.grid.insert(j, sim.x[j], sim.z[j]);
  sim.tuning.speed = 96;
  sim.setInfantryController({ name: 'cross', decisionInterval: 1, decide: () => ({ moveTo: { x: 0.8, z: 4 }, aimAt: 0, fire: false }) }, 2);
  bolt(sim, sim.id[i], 0, 0.7, 3.2, 0, 0, 1, 96);
  sim.step(); assert.ok(sim.x[j] > 0.6); assert.equal(sim.hp[j], 91);
});
test('high projectile speed cannot tunnel through a capsule', () => {
  const { sim, i, j } = duel(6); sim.nextFire[i] = 1000;
  bolt(sim, sim.id[i], 0, 0.7, 0.44, 0, 0, 1, 1200);
  sim.step(); assert.equal(sim.hp[j], 91);
});
test('a dead shooter retains attribution and can kill the last enemy', () => {
  const { sim, j, a } = duel(6); sim.enableCasualtyTracking(); sim.hp[j] = 9;
  sim.step(); sim.damage(a, 1000); assert.equal(sim.result, 'running');
  drain(sim); assert.equal(sim.result, 'draw'); assert.equal(sim.hp[j], 0);
  assert.equal(sim.casualties.find(c => c.id === sim.id[j])?.source, a);
});
test('shotgun launches five pellets; each physical hit deals nine damage', () => {
  const { sim, j } = duel(3, WEAPON_ID.shotgun); sim.step();
  assert.equal(sim.projectiles.count, 5); assert.equal(sim.totalShots, 1);
  assert.ok(new Set(Array.from(sim.projectiles.dx.slice(0, 5))).size > 1);
  assert.ok(Array.from(sim.projectiles.damage.slice(0, 5)).every(v => v === 9));
  drain(sim); assert.ok(sim.hp[j] >= 55 && sim.hp[j] < 100); assert.equal((100 - sim.hp[j]) % 9, 0);
});
test('pool saturation does not partially fire or consume cooldown or shot randomness', () => {
  const { sim, i, j } = duel(3, WEAPON_ID.shotgun);
  for (let n = 0; n < sim.projectiles.capacity - 4; n++) bolt(sim, sim.id[i], 15, 2, 0, 0, 0, 1, 0);
  const before = sim.nextFire[i], ordinal = sim.shotOrdinal[i];
  const fired = (sim as unknown as { fire(i: number, j: number): boolean }).fire(i, j);
  assert.equal(fired, false); assert.equal(sim.nextFire[i], before); assert.equal(sim.shotOrdinal[i], ordinal);
  assert.equal(sim.projectiles.count, sim.projectiles.capacity - 4); assert.equal(sim.projectiles.saturated, 1);
});
test('pool compaction retains the swapped bolt identity and trajectory', () => {
  const p = new Projectiles(2); p.add(0, 1, 2, 0, 0, 1, 48, 10, 9, 1, 0, 0);
  p.add(3, 4, 5, 1, 0, 0, 90, 20, 60, 2, 1, 2, 33); p.travelled[1] = 7; p.remove(0);
  assert.equal(p.count, 1);
  assert.equal(p.travelled[0], 7, 'visual flight history follows the swapped bolt');
  assert.deepEqual([p.x[0], p.y[0], p.z[0], p.dx[0], p.speed[0], p.remaining[0], p.damage[0], p.owner[0], p.team[0], p.weapon[0], p.ownerVehicle[0]], [3, 4, 5, 1, 90, 20, 60, 2, 1, 2, 33]);
});
test('spread is seeded, normalized, bounded and uniform in solid angle', () => {
  let cosSum = 0; const out = { x: 0, y: 0, z: 0 }, angle = 0.2;
  for (let n = 0; n < 2000; n++) {
    const a = { ...spreadDirection(out, 0, 0, 1, angle, 42, 7, n, 0, 0) };
    assert.deepEqual(spreadDirection(out, 0, 0, 1, angle, 42, 7, n, 0, 0), a);
    assert.ok(Math.abs(Math.hypot(a.x, a.y, a.z) - 1) < 1e-10); assert.ok(a.z >= Math.cos(angle)); cosSum += a.z;
  }
  assert.ok(Math.abs(cosSum / 2000 - (1 + Math.cos(angle)) / 2) < 0.0005);
  const v = spreadDirection(out, 0.01, Math.sqrt(1 - 0.0001), 0, angle, 1, 2, 3, 0, 0);
  assert.ok(Math.abs(Math.hypot(v.x, v.y, v.z) - 1) < 1e-10);
});
test('motion worsens accuracy and sniper aim settles more slowly', () => {
  assert.ok(coneAngle(0, 0) > coneAngle(0, 1)); assert.ok(coneAngle(2, 0.35) > coneAngle(2, 0.6));
  assert.ok(estimatedHitFraction(0, 10, 0) < estimatedHitFraction(0, 10, 1));
});
test('fixed long-range seeds produce real hits and real misses', () => {
  let hit = 0, miss = 0;
  for (let seed = 1; seed <= 80; seed++) { const { sim, j } = duel(10.4, WEAPON_ID.rifle, seed); sim.step(); drain(sim); if (sim.hp[j] < 100) hit++; else miss++; }
  assert.ok(hit > 15 && miss > 5, 'hits ' + hit + ', misses ' + miss);
});
test('intercept predicts crossing targets and handles unreachable targets', () => {
  const t = interceptTime(0, 0, 10, 3, 0, 0, 48, 1);
  assert.ok(Math.abs(Math.hypot(3 * t, 10) - 48 * t) < 1e-8);
  assert.equal(interceptTime(0, 0, 10, 0, 0, 100, 48, 1), 0);
});
test('replays hash in-flight combat and reject old combat rules', () => {
  const { sim } = duel(); sim.step();
  const before = stateHash(sim); sim.projectiles.dx[0] += 0.01; assert.notEqual(stateHash(sim), before);
  const hash = stateHash(sim); sim.shotOrdinal[0]++; assert.notEqual(stateHash(sim), hash);
  assert.equal(validReplay({ header: { version: 1, perTeam: 0 }, events: [], endTick: 1 }), false);
  assert.throws(() => new ReplayPlayer({ header: { version: 1 }, events: [], endTick: 0, outcome: 'running' }, sim, () => {}), /incompatible combat version/);
  const recorder = new ReplayRecorder<{ version: number; perTeam: number; combatVersion?: number }>({ version: 1, perTeam: 0 }, sim);
  assert.equal(recorder.finish().header.combatVersion, COMBAT_VERSION);
});

test('new smoke breaks sight but does not absorb a bolt already in flight', () => {
  const { sim, j } = duel(6); sim.step();
  sim.tuning.smokeDelay = 0;
  sim.queue({ type: 'ability', ability: 'smoke', teams: 2, x: 0, z: 3, radius: 1 });
  sim.flushCommands(); drain(sim);
  assert.equal(sim.hp[j], 91);
});
test('a dying shooter and its replacement never share projectile ownership', () => {
  const { sim, i, a } = duel(6); sim.step(); sim.damage(a, 1000);
  sim.time = 3;
  const replacement = sim.spawn(0, 8, 8)!;
  assert.equal(sim.byId.get(replacement), i); assert.notEqual(replacement, a);
  assert.equal(sim.projectiles.owner[0], a);
});

test('a point-blank enemy inside the visual barrel does not prevent firing', () => {
  const { sim, j } = duel(0.6); sim.step();
  assert.equal(sim.totalShots, 1); assert.equal(sim.hp[j], 100);
  drain(sim); assert.equal(sim.hp[j], 91);
});
