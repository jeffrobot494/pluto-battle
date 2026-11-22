import inspector from 'node:inspector';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const source = resolve(process.argv[2] ?? '.'), tag = process.argv[3] ?? 'current';
const { BattleSimulation } = await import(pathToFileURL(join(source, 'src/simulation.ts')));
const { prepareTerrain } = await import(pathToFileURL(join(source, 'src/navigation.ts')));
const { DEFAULT_TUNING } = await import(pathToFileURL(join(source, 'src/tuning.ts')));
const { CONFIG } = await import(pathToFileURL(join(source, 'src/config.ts')));
const tuning = { ...DEFAULT_TUNING, count: 500, columns: 23 };
const prepared = prepareTerrain(tuning, 2, 'canyon');
const sim = new BattleSimulation(500, 74319, CONFIG.capacity, tuning, prepared.terrain, prepared.navigation);
sim.hp.fill(1e8, 0, sim.used);
for (let tick = 0; tick < 240; tick++) sim.step();
const session = new inspector.Session(); session.connect();
const post = (name, args = {}) => new Promise((resolve, reject) => session.post(name, args, (error, data) => error ? reject(error) : resolve(data)));
await post('Profiler.enable'); await post('Profiler.setSamplingInterval', { interval: 1000 }); await post('Profiler.start');
const start = performance.now();
for (let tick = 0; tick < 600; tick++) sim.step();
const msPerStep = (performance.now() - start) / 600;
const { profile } = await post('Profiler.stop'); session.disconnect();
const nodes = new Map(profile.nodes.map(n => [n.id, { ...n, self: 0, total: 0 }]));
for (const n of nodes.values()) for (const id of n.children ?? []) nodes.get(id).parent = n.id;
let duration = 0;
for (let i = 0; i < profile.samples.length; i++) {
  const dt = profile.timeDeltas[i] ?? 1000; duration += dt;
  let n = nodes.get(profile.samples[i]); n.self += dt;
  while (n) { n.total += dt; n = nodes.get(n.parent); }
}
const functions = [...nodes.values()].filter(n => n.self || n.total).map(n => ({ name: n.callFrame.functionName || '(anonymous)',
  file: n.callFrame.url.split('/').slice(-2).join('/'), line: n.callFrame.lineNumber + 1,
  selfPct: 100 * n.self / duration, totalPct: 100 * n.total / duration })).sort((a, b) => b.selfPct - a.selfPct).slice(0, 40);
// Count query types separately, after the timed/profiled section.
const calls = {};
for (const [object, names] of [[sim, ['safeMove', 'gatherMoveNeighbors']], [sim.terrain, ['canStand', 'canTraverse']], [sim.terrain.cover, ['clearSweep', 'raycast']]])
  for (const name of names) { if (!object[name]) continue; const original = object[name].bind(object); object[name] = (...args) => { calls[name] = (calls[name] ?? 0) + 1; return original(...args); }; }
for (let tick = 0; tick < 60; tick++) sim.step();
const report = { source, msPerStep, objects: sim.terrain.cover.objects.length, callsPerTick: Object.fromEntries(Object.entries(calls).map(([key, n]) => [key, n / 60])), functions };
await mkdir('artifacts', { recursive: true });
await writeFile(`artifacts/cover-profile-${tag}.cpuprofile`, JSON.stringify(profile));
await writeFile(`artifacts/cover-profile-${tag}.json`, JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
