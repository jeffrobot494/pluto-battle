import { BattleSimulation } from '../src/simulation.ts';
import { Terrain } from '../src/terrain.ts';
import { DEFAULT_TUNING } from '../src/tuning.ts';
import { mkdir, writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';

export function walkerWorkload(perSide, mixed = true, mode = 'firefight') {
  const terrain = new Terrain(28, 42, 0, []); terrain.rebuild();
  if (mode === 'cover') for (let n = 0; n < 12; n++) terrain.cover.add({ id: n + 1, kind: 'barricade', style: 'human', x: (n - 5.5) * 3.2, z: 0, angle: 0 });
  const sim = new BattleSimulation(0, 7711, 2048, { ...DEFAULT_TUNING, walkerMinCrewRank: 2, speed: 1.5 }, terrain);
  const fleet = sim.vehicles, crews = [[], []];
  for (const team of [0, 1]) {
    const sign = team ? -1 : 1;
    let count = 0;
    for (let n = 0; n < perSide; n++) {
      const x = (n % 12 - 5.5) * 3.2, z = sign * (4 + Math.floor(n / 12) * 3.2), ids = [];
      for (const side of [-1, 1]) {
        const id = sim.spawn(team, x + side * .6, z); assert.ok(id); count++;
        fleet.crewRank[sim.byId.get(id)] = 2; ids.push(id);
      }
      crews[team].push(ids);
    }
    if (mixed) for (let n = 0; n < 4; n++) {
      const ids = [];
      for (let k = 0; k < 3; k++) { const id = sim.spawn(team, 21 + (k - 1) * .7, sign * (4 + n * 3.2)); assert.ok(id); ids.push(id); count++; }
      fleet.deployCrews([ids]);
    }
    for (let n = 0; count < 500; n++, count++) assert.ok(sim.spawn(team, (n % 40 - 19.5) * .65, sign * (20 + Math.floor(n / 40) * .7)));
    fleet.deployCrews(crews[team], undefined, 1);
  }
  for (let n = 0; n < 40 && fleet.pendingCrews; n++) fleet.place(true);
  // Placement retries have a tick deadline; allow bounded retry progress without combat.
  const enabled = sim.weaponsEnabled; sim.weaponsEnabled = false;
  for (let n = 0; n < 60 && fleet.pendingCrews; n++) sim.step();
  sim.weaponsEnabled = enabled;
  assert.equal(Array.from(fleet.active.subarray(0, fleet.count)).filter(v => fleet.type[v] === 1).length, perSide * 2);
  if (mode === 'stomps') {
    sim.weaponsEnabled = false; sim.step(); sim.weaponsEnabled = enabled;
    const victims = [0, 1].map(team => Array.from({ length: sim.used }, (_, i) => i).filter(i => sim.hp[i] > 0 && sim.team[i] === team && fleet.onFoot(i)));
    for (let n = 0; n < fleet.count; n++) {
      const v = fleet.active[n]; if (fleet.type[v] !== 1) continue;
      const i = victims[n % 2 ? fleet.team[v] : 1 - fleet.team[v]].shift(); if (i === undefined) continue;
      const k = v * 2; sim.x[i] = sim.previousX[i] = fleet.walker.goalX[k]; sim.z[i] = sim.previousZ[i] = fleet.walker.goalZ[k]; sim.y[i] = sim.previousY[i] = 0; sim.grid.insert(i, sim.x[i], sim.z[i]);
    }
  }
  return sim;
}

if (process.argv[1]?.endsWith('walker-benchmark.mjs')) {
  const reports = [];
  for (const mode of (process.env.WALKER_MODES ?? 'firefight,cover,stomps').split(',')) for (const count of (process.env.WALKER_COUNTS ?? '1,12,24,48').split(',').map(Number)) {
    const sim = walkerWorkload(count, true, mode), f = sim.vehicles, openingMounted = Array.from(f.ride.subarray(0, sim.used)).filter(v => v >= 0).length;
    sim.hp.fill(10000, 0, sim.used);
    for (let n = 0; n < f.count; n++) f.hp[f.active[n]] = 10000;
    const samples = [], ticks = Number(process.env.WALKER_TICKS ?? 360);
    for (let n = 0; n < ticks; n++) { const start = performance.now(); sim.step(); if (n >= 60) samples.push(performance.now() - start); }
    samples.sort((a, b) => a - b);
    const meanMs = samples.reduce((a, b) => a + b, 0) / samples.length;
    const before = sim.totalExplosions, hp = Array.from(sim.hp.subarray(0, sim.used)), dead = Array.from(f.active.subarray(0, f.count)).filter(v => f.type[v] === 1);
    const formerCrew = dead.flatMap(v => [f.seat(v, 0), f.seat(v, 1)]);
    sim.weaponsEnabled = false;
    for (const v of dead) f.damage(f.id[v], 1e9);
    const exitStart = performance.now(); for (let n = 0; n < 20 && (f.pendingDestructions || f.walker.exits.length); n++) sim.step();
    assert.equal(f.walker.exits.length, 0); assert.equal(f.pendingDestructions, 0); assert.equal(sim.totalExplosions, before);
    assert.ok(formerCrew.every(i => sim.hp[i] === hp[i]), 'mass exits preserve every crew member’s health');
    const report = { mode, perSide: count, rosterPerSide: 500, mounted: openingMounted, onFoot: 1000 - openingMounted, mixedTrucks: 8, ticks, meanMs, p95Ms: samples[Math.floor(samples.length * .95)], p99Ms: samples[Math.floor(samples.length * .99)], measuredUnpacedHz: 1000 / meanMs,
      projectileHighWater: sim.projectiles.highWater, saturation: sim.projectiles.saturated, walker: f.walker.metrics, route: f.metrics.fieldExpansions, massExitMs: performance.now() - exitStart, pendingExits: f.walker.exits.length, peakVehicles: f.metrics.peakTrucks };
    assert.ok(dead.every(v => [0, 1].every(role => f.seat(v, role) < 0)));
    reports.push(report); console.log(JSON.stringify(report));
  }
  await mkdir('artifacts', { recursive: true });
  await writeFile('artifacts/walker-simulation-benchmark.json', JSON.stringify({ note: 'Desktop Node fixed-tick workload. This is not rendered FPS or physical-phone acceptance.', reports }, null, 2));
}
