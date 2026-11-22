import { writeFile, mkdir } from 'node:fs/promises';
import { prepareTerrain } from '../src/navigation.ts';
import { BattleSimulation } from '../src/simulation.ts';
import { DEFAULT_TUNING } from '../src/tuning.ts';
import { CONFIG } from '../src/config.ts';

// CPU step cost, not GPU or frame-rate acceptance. Both workloads retain all 1,000 soldiers.
const tuning = { ...DEFAULT_TUNING, count: 500, columns: 23, health: 1000 };
const rows = [];
for (let pair = 0; pair < 3; pair++) for (const density of pair % 2 ? [1, 0] : [0, 1]) {
  const prepared = prepareTerrain(tuning, 2, 'canyon', { density, placements: [] });
  const sim = new BattleSimulation(500, 74319, CONFIG.capacity, tuning, prepared.terrain, prepared.navigation);
  sim.hp.fill(1e6);
  for (let n = 0; n < 200; n++) sim.step();
  const start = performance.now();
  for (let n = 0; n < 600; n++) sim.step();
  const msPerStep = (performance.now() - start) / 600;
  rows.push({ pair, density, objects: sim.terrain.cover.objects.length, msPerStep, alive: Array.from(sim.alive), shots: sim.totalShots, activeProjectiles: sim.projectiles.count });
}
const median = v => [...v].sort((a, b) => a - b)[1];
const report = { units: 1000, terrainSeed: 2, battleSeed: 74319, warmupTicks: 200, measuredTicks: 600, pairs: rows,
  medianMsWithout: median(rows.filter(r => !r.density).map(r => r.msPerStep)), medianMsWith: median(rows.filter(r => r.density).map(r => r.msPerStep)),
  note: 'Simulation CPU only; scenery changes routes and firing opportunities. Desktop observation, not a frame-rate or device acceptance result.' };
await mkdir('artifacts', { recursive: true });
await writeFile('artifacts/cover-performance.json', JSON.stringify(report, null, 2)); console.log(JSON.stringify(report, null, 2));
