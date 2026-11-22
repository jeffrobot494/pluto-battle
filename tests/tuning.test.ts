import test from 'node:test';
import assert from 'node:assert/strict';
import { BattleSimulation } from '../src/simulation.ts';
import { CONFIG } from '../src/config.ts';
import { DEFAULT_TUNING, TUNING, deploymentError, expandDeployment } from '../src/tuning.ts';

test('tuning controls validate legal formations and reject invalid values', () => {
  assert.equal(TUNING.length, Object.keys(DEFAULT_TUNING).length);
  assert.equal(new Set(TUNING.map(d => d.key)).size, TUNING.length);
  assert.equal(deploymentError(DEFAULT_TUNING), null);
  for (const values of [
    { ...DEFAULT_TUNING, radius: 0.5 }, { ...DEFAULT_TUNING, halfWidth: 6, columns: 20 },
    { ...DEFAULT_TUNING, halfDepth: 8 }, { ...DEFAULT_TUNING, seed: NaN },
    { ...DEFAULT_TUNING, columns: 2.5 }, { ...DEFAULT_TUNING, count: 5001 },
    { ...DEFAULT_TUNING, keepCorpses: 0.5 },
  ]) assert.ok(deploymentError(values));
});

test('5,000 soldiers per side deploy, occupy the grid and advance within expanded buffers', () => {
  const values = { ...DEFAULT_TUNING, count: 5000, columns: 100, halfWidth: 60, halfDepth: 60 };
  assert.equal(deploymentError(values), null);
  assert.ok(deploymentError({ ...values, count: 5001 }));
  assert.ok(deploymentError({ ...values, columns: 10 }));
  assert.throws(() => new BattleSimulation(5000, 74319, 2048, values), /within capacity/);
  const sim = new BattleSimulation(values.count, 74319, CONFIG.capacity, values);
  assert.deepEqual(Array.from(sim.alive), [5000, 5000]);
  assert.equal(sim.byId.size, 10000);
  const start = sim.z[9999];
  sim.weaponsEnabled = false;
  for (let tick = 0; tick < 3; tick++) sim.step();
  assert.ok(sim.z[9999] > start);
  for (let i = 0; i < sim.used; i++) {
    assert.ok(Number.isFinite(sim.x[i]) && Number.isFinite(sim.z[i]));
    assert.ok(Math.abs(sim.x[i]) + sim.radius[i] <= values.halfWidth);
    assert.ok(Math.abs(sim.z[i]) + sim.radius[i] <= values.halfDepth);
    assert.equal(sim.grid.cell[i], sim.grid.row(sim.z[i]) * sim.grid.columns + sim.grid.column(sim.x[i]));
  }
});

test('increasing army size fits formations automatically and preserves space on smaller deployments', () => {
  let values = { ...DEFAULT_TUNING };
  assert.deepEqual(expandDeployment(values), values);
  for (const count of [501, 1000, 2500, 5000]) {
    const expanded = expandDeployment({ ...values, count });
    assert.equal(deploymentError(expanded), null);
    assert.ok(expanded.halfWidth >= values.halfWidth && expanded.halfDepth >= values.halfDepth);
    assert.equal(expanded.columnSpacing, values.columnSpacing);
    assert.equal(expanded.rowSpacing, values.rowSpacing);
    values = expanded;
  }
  assert.deepEqual(expandDeployment({ ...values, count: 100 }), { ...values, count: 100 });
  const wide = { ...DEFAULT_TUNING, count: 5000, columns: 128, columnSpacing: 4, rowSpacing: 4 };
  assert.equal(deploymentError(expandDeployment(wide)), null);
  assert.equal(deploymentError({ ...DEFAULT_TUNING, halfWidth: 256, halfDepth: 256 }), null);
  assert.ok(deploymentError({ ...DEFAULT_TUNING, halfDepth: 256.5 }));
  const overlap = expandDeployment({ ...DEFAULT_TUNING, count: 5000, rowSpacing: 0.25 });
  assert.match(deploymentError(overlap)!, /overlapping/);
});

test('custom radius, formation and battlefield dimensions retain solid collision', () => {
  const values = { ...DEFAULT_TUNING, count: 64, columns: 8, radius: 0.4, halfWidth: 12, halfDepth: 22, frontline: 8, range: 4, speed: 6 };
  assert.equal(deploymentError(values), null);
  const sim = new BattleSimulation(64, 74319, 2048, values); sim.weaponsEnabled = false;
  assert.equal(sim.grid.halfWidth, 12); assert.equal(sim.grid.halfDepth, 22); assert.equal(sim.rifle.range, 4);
  for (let n = 0; n < 480; n++) sim.step();
  for (let i = 0; i < sim.used; i++) {
    assert.ok(Math.abs(sim.x[i]) + sim.radius[i] <= 12);
    assert.ok(Math.abs(sim.z[i]) + sim.radius[i] <= 22);
    for (let j = i + 1; j < sim.used; j++) assert.ok(Math.hypot(sim.x[i] - sim.x[j], sim.z[i] - sim.z[j]) >= sim.radius[i] + sim.radius[j] - 1e-6);
  }
});

test('live tuning rescales living health and cooldowns without applying deployment changes', () => {
  const sim = new BattleSimulation(2); sim.damage(sim.id[0], 25); sim.damage(sim.id[1], 1000);
  const before = sim.nextFire[0];
  sim.applyLiveTuning({ ...DEFAULT_TUNING, health: 200, damage: 25, fireInterval: 0.92, range: 18, speed: 5, radius: 0.4, halfWidth: 40 });
  assert.equal(sim.hp[0], 150); assert.equal(sim.hp[1], 0);
  assert.equal(sim.rifle.damage, 25); assert.equal(sim.rifle.range, 18); assert.equal(sim.tuning.speed, 5);
  assert.ok(Math.abs(sim.nextFire[0] - before * 2) < 1e-10);
  assert.equal(sim.tuning.radius, DEFAULT_TUNING.radius); assert.equal(sim.grid.halfWidth, DEFAULT_TUNING.halfWidth);
});

test('renumbering unit IDs cannot change crowd steering', () => {
  const original = new BattleSimulation(100), renumbered = new BattleSimulation(100);
  original.weaponsEnabled = renumbered.weaponsEnabled = false;
  renumbered.byId.clear();
  for (let i = 0; i < renumbered.used; i++) { renumbered.id[i]++; renumbered.byId.set(renumbered.id[i], i); }
  renumbered.nextId++;
  // Combat spread deliberately keys on stable IDs; isolate steering from that separate stream.
  for (let n = 0; n < 1200; n++) { original.step(); renumbered.step(); }
  assert.equal(renumbered.result, original.result);
  assert.deepEqual(renumbered.x, original.x); assert.deepEqual(renumbered.z, original.z);
  assert.deepEqual(renumbered.hp, original.hp); assert.equal(renumbered.totalShots, original.totalShots);
});
