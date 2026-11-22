import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';

// Fixed simulation work, isolated Node workers, no browser/GPU/profiler or frame-rate claim.
if (process.argv[2] === '--worker') {
  const source = resolve(process.argv[3]);
  const load = name => import(pathToFileURL(join(source, `src/${name}.ts`)));
  const { BattleSimulation } = await load('simulation');
  const { prepareTerrain } = await load('navigation');
  const { DEFAULT_TUNING } = await load('tuning');
  const { CONFIG } = await load('config');
  const tuning = { ...DEFAULT_TUNING, count: 500, columns: 23 };
  const prepared = prepareTerrain(tuning, 2, 'canyon');
  const sim = new BattleSimulation(500, 74319, CONFIG.capacity, tuning, prepared.terrain, prepared.navigation);
  sim.hp.fill(1e8, 0, sim.used);
  for (let n = 0; n < 240; n++) sim.step();
  const start = performance.now();
  for (let n = 0; n < 600; n++) sim.step();
  console.log(JSON.stringify({ msPerStep: (performance.now() - start) / 600,
    cover: sim.terrain.cover.objects.length, live: Array.from(sim.alive), shots: sim.totalShots }));
} else {
  if (!process.argv[2] || !process.argv[3]) throw new Error('Usage: node scripts/benchmark-cover-cpu.mjs <before snapshot> <after snapshot>');
  const sources = process.argv.slice(2, 4).map(p => resolve(p)), measurements = [];
  for (let pair = 0; pair < 3; pair++) for (const side of pair % 2 ? [1, 0] : [0, 1]) {
    const result = JSON.parse(execFileSync(process.execPath, ['--experimental-strip-types', '--no-warnings',
      import.meta.filename, '--worker', sources[side]], { encoding: 'utf8', timeout: 120000 }));
    if (result.cover !== 20 || result.live.some(n => n !== 500)) throw new Error('CPU workload changed');
    measurements.push({ pair, side: side ? 'after' : 'before', ...result });
    console.log(JSON.stringify(measurements.at(-1)));
  }
  if (new Set(measurements.map(m => m.shots)).size !== 1) throw new Error('CPU workload firing differs');
  const summarize = side => {
    const values = measurements.filter(m => m.side === side).map(m => m.msPerStep).sort((a, b) => a - b);
    return { medianMsPerStep: values[1], range: [values[0], values[2]] };
  };
  const before = summarize('before'), after = summarize('after');
  const report = { sources, warmupTicks: 240, measuredTicks: 600, measurements, before, after,
    changePercent: (after.medianMsPerStep / before.medianMsPerStep - 1) * 100,
    rangesOverlap: before.range[0] <= after.range[1] && after.range[0] <= before.range[1],
    note: 'Node simulation CPU cost only, not a browser frame-rate or phone acceptance result.' };
  mkdirSync('artifacts', { recursive: true });
  writeFileSync('artifacts/cover-optimization-cpu.json', JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
}
