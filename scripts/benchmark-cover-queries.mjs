// Cover query microbenchmark: identical rays, ground sweeps and blast queries replayed against two source trees.
// Usage: node --experimental-strip-types --no-warnings scripts/benchmark-cover-queries.mjs <before root> <after root> [pairs]
// Each measurement is a fresh Node process; order alternates per pair. Node CPU only, not a frame-rate result.
import { execFileSync } from 'node:child_process';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';

if (process.argv[2] === '--worker') {
  const root = resolve(process.argv[3]);
  const load = name => import(pathToFileURL(join(root, `src/${name}.ts`)));
  const { prepareTerrain } = await load('navigation');
  const { DEFAULT_TUNING } = await load('tuning');
  const cover = prepareTerrain({ ...DEFAULT_TUNING, count: 500, columns: 23 }, 2, 'canyon').terrain.cover;
  const objects = cover.objects;
  let seed = 12345;
  const rand = () => (seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32;
  // Queries aimed at or near cover, so the exact piece tests run rather than the empty-region rejection.
  const N = 60000, rays = new Float64Array(N * 7), sweeps = new Float64Array(N * 4), blasts = new Float64Array(N / 10 * 3);
  for (let n = 0; n < N; n++) {
    const o = objects[Math.floor(rand() * objects.length)], yaw = rand() * Math.PI * 2, d = 2 + rand() * 10;
    const x = o.x + Math.cos(yaw) * d, z = o.z + Math.sin(yaw) * d, aim = yaw + Math.PI + (rand() - 0.5) * 0.6, pitch = (rand() - 0.5) * 0.3;
    rays.set([x, o.base + 0.2 + rand() * 1.4, z, Math.cos(aim) * Math.cos(pitch), Math.sin(pitch), Math.sin(aim) * Math.cos(pitch), n % 2 ? 0.025 : 0], n * 7);
    const s = 0.5 + rand() * 2.5;
    sweeps.set([o.x + Math.cos(yaw) * s, o.z + Math.sin(yaw) * s, o.x + Math.cos(yaw) * s + (rand() - 0.5), o.z + Math.sin(yaw) * s + (rand() - 0.5)], n * 4);
    if (n % 10 === 0) blasts.set([o.x + (rand() - 0.5) * 4, o.base + 0.5, o.z + (rand() - 0.5) * 4], n / 10 * 3);
  }
  const sink = { push(k, i, d) { checksum += d; } };
  let checksum = 0;
  const time = (label, reps, run) => { run(); const start = performance.now(); for (let r = 0; r < reps; r++) run(); return [label, (performance.now() - start) / reps]; };
  const results = Object.fromEntries([
    time('raycastMs', 5, () => { for (let n = 0; n < N; n++) { const o = n * 7; checksum += cover.raycast(rays[o], rays[o + 1], rays[o + 2], rays[o + 3], rays[o + 4], rays[o + 5], 14, rays[o + 6]); } }),
    time('sweepMs', 5, () => { for (let n = 0; n < N; n++) { const o = n * 4; checksum += cover.clearSweep(sweeps[o], sweeps[o + 1], sweeps[o + 2], sweeps[o + 3], 0.29) ? 1 : 0; } }),
    time('blastMs', 5, () => { for (let n = 0; n < N / 10; n++) { const o = n * 3; cover.blastContacts(blasts[o], blasts[o + 1], blasts[o + 2], 4, sink); } }),
  ]);
  console.log(JSON.stringify({ ...results, objects: objects.length, checksum }));
} else {
  const sources = [process.argv[2], process.argv[3]].map(p => resolve(p)), pairs = Number(process.argv[4] ?? 5), runs = [];
  for (let pair = 0; pair < pairs; pair++) for (const side of pair % 2 ? [1, 0] : [0, 1]) {
    const result = JSON.parse(execFileSync(process.execPath, ['--experimental-strip-types', '--no-warnings', import.meta.filename, '--worker', sources[side]], { encoding: 'utf8' }));
    runs.push({ side: side ? 'after' : 'before', ...result }); console.log(JSON.stringify(runs.at(-1)));
  }
  if (new Set(runs.map(r => r.checksum)).size !== 1) throw new Error('Query answers differ between sources');
  const median = (side, key) => { const v = runs.filter(r => r.side === side).map(r => r[key]).sort((a, b) => a - b); return v[Math.floor(v.length / 2)]; };
  const range = (side, key) => { const v = runs.filter(r => r.side === side).map(r => r[key]); return [Math.min(...v), Math.max(...v)].map(x => +x.toFixed(2)); };
  for (const key of ['raycastMs', 'sweepMs', 'blastMs']) {
    const b = median('before', key), a = median('after', key);
    console.log(`${key}: before ${b.toFixed(2)} ${JSON.stringify(range('before', key))}  after ${a.toFixed(2)} ${JSON.stringify(range('after', key))}  change ${((a / b - 1) * 100).toFixed(1)}%`);
  }
}
