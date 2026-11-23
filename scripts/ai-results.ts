/**
 * Results library (see ai/README.md): keeps ai/results/results.json and ai/results/summary.md up to date. Every model in
 * ai/weights plays the built-in AI, itself and each other model under each condition in CONDITIONS (src/ai/results.ts).
 * Only cells that are missing or out of date run: a cell is out of date when either model's weights, the simulation
 * code, or the battery changed. Battles run in parallel on worker threads at below-normal priority, and each finished
 * cell is written at once, so readers see progress. scripts/ai-watch.ts reruns this whenever something changes.
 *
 *   node --experimental-strip-types --no-warnings scripts/ai-results.ts            refresh what is out of date
 *   ... scripts/ai-results.ts --status                                             what is current, stale or missing
 *
 * Flags:
 *   --status          report and exit, running nothing
 *   --force           rerun every cell, current or not
 *   --only <name>     only cells that involve this model
 *   --jobs <n>        worker threads (default: cores - 4, at least 1)
 */
import { createHash } from 'node:crypto';
import { readdir, readFile, rename, writeFile, mkdir } from 'node:fs/promises';
import { availableParallelism, constants, setPriority } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { Worker } from 'node:worker_threads';
import { loadModel, readJson } from '../src/ai/model-file.ts';
import { maps, type RunResult } from '../src/ai/sweep.ts';
import {
  BATTERY, BATTERY_VERSION, CONDITIONS, STALL_SHARE, entryKey, isCurrent, matchups, refreshRunning, summaryMarkdown,
  type Entry, type Matchup, type ResultsFile, type SideSummary,
} from '../src/ai/results.ts';
import type { Job } from './ai-results-worker.ts';

const ROOT = resolve(import.meta.dirname, '..');
const OUT = join(ROOT, 'ai/results/results.json'), SUMMARY = join(ROOT, 'ai/results/summary.md');
const WEIGHTS = join(ROOT, 'ai/weights');

const args = process.argv.slice(2);
const has = (f: string) => args.includes(f);
const value = (f: string) => { const i = args.indexOf(f); return i < 0 ? undefined : args[i + 1]; };
const status = has('--status'), force = has('--force'), only = value('--only');
const jobs = Math.max(1, Number(value('--jobs') ?? availableParallelism() - 4));

/** Hash of every source file the sweep battles import, found by following relative imports from src/ai/sweep.ts. */
export async function codeKey() {
  const seen = new Set<string>(), queue = [join(ROOT, 'src/ai/sweep.ts')], hash = createHash('sha256');
  while (queue.length) {
    const file = queue.shift()!;
    if (seen.has(file)) continue;
    seen.add(file);
    const text = (await readFile(file, 'utf8')).replace(/\r\n/g, '\n');
    for (const m of text.matchAll(/(?:from|import)\s*\(?\s*'(\.{1,2}\/[^']+\.ts)'/g)) queue.push(resolve(dirname(file), m[1]));
  }
  for (const file of [...seen].sort()) hash.update(file.slice(ROOT.length).replace(/\\/g, '/')).update('\0').update((await readFile(file, 'utf8')).replace(/\r\n/g, '\n'));
  return { key: hash.digest('hex'), files: [...seen].sort() };
}

async function modelFiles() {
  const names = (await readdir(WEIGHTS)).filter(f => f.endsWith('.json')).map(f => f.slice(0, -5));
  return names.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
}
async function tags(): Promise<Record<string, string>> {
  const text = await readFile(join(ROOT, 'src/ai-catalog.ts'), 'utf8'), block = text.match(/MODEL_TAGS[^{]*\{([\s\S]*?)\}/)?.[1] ?? '';
  return Object.fromEntries([...block.matchAll(/(\w+):\s*'([^']*)'/g)].map(m => [m[1], m[2]]));
}

async function save(file: ResultsFile) {
  file.status.updatedAt = new Date().toISOString();
  await mkdir(dirname(OUT), { recursive: true });
  await writeFile(OUT + '.tmp', JSON.stringify(file, null, 1)); await rename(OUT + '.tmp', OUT);
  await writeFile(SUMMARY, summaryMarkdown(file, await tags()) + '\n');
}

function summarise(runs: RunResult[], side: 'candidate' | 'opponent'): SideSummary {
  const kinds: Record<string, number> = {};
  for (const r of runs) for (const [k, n] of Object.entries(r.behaviour[side].kinds)) kinds[k] = (kinds[k] ?? 0) + n;
  const mean = (xs: (number | null)[]) => { const v = xs.filter((x): x is number => x !== null); return v.length ? +(v.reduce((a, b) => a + b, 0) / v.length).toFixed(3) : null; };
  const sum = (f: (r: RunResult) => number) => runs.reduce((a, r) => a + f(r), 0);
  return {
    dead: sum(r => r[side].dead), survivors: sum(r => r[side].survivors), woundedSaved: sum(r => r[side].woundedSaved), woundedLost: sum(r => r[side].woundedLost),
    hits: sum(r => r.behaviour[side].hits), decisions: sum(r => r.behaviour[side].decisions), kinds,
    cohesion: mean(runs.map(r => r.behaviour[side].cohesion)), advance: mean(runs.map(r => r.behaviour[side].advance)),
    cohesionLater: mean(runs.map(r => r.behaviour[side].cohesionLater)), gunShare: mean(runs.map(r => r.behaviour[side].gunShare)),
  };
}

async function main() {
  const names = await modelFiles(), models: Record<string, string> = {};
  for (const n of names) models[n] = (await loadModel(join(WEIGHTS, n + '.json'))).hash;
  const code = await codeKey();
  let file: ResultsFile;
  try { file = await readJson(OUT) as ResultsFile; } catch { file = { format: 'pluto-ai-results', battery: BATTERY_VERSION, current: { codeKey: '', models: {} }, status: { running: false, startedAt: null, updatedAt: new Date().toISOString(), pending: [], message: '' }, entries: {} }; }
  file.current = { codeKey: code.key, models }; file.battery = BATTERY_VERSION;
  // Forget cells for models that no longer exist.
  for (const [k, e] of Object.entries(file.entries)) if (!(e.a in models) || (e.b !== 'legacy' && e.b !== 'self' && !(e.b in models))) delete file.entries[k];

  const cells = CONDITIONS.flatMap(c => matchups(names).map(m => ({ m, c, key: entryKey(m, c.key) })));
  const todo = cells.filter(x => (!only || x.m.a === only || x.m.b === only) && (force || !file.entries[x.key] || !isCurrent(file, file.entries[x.key])));
  if (status) {
    const current = cells.filter(x => file.entries[x.key] && isCurrent(file, file.entries[x.key])).length;
    console.log(`${current} of ${cells.length} cells current; ${cells.length - current} to run. Code key ${code.key.slice(0, 12)} over ${code.files.length} files.`);
    if (refreshRunning(file)) console.log(`A refresh is running (pid ${file.status.pid}): ${file.status.message}`);
    for (const x of cells.filter(x => !file.entries[x.key] || !isCurrent(file, file.entries[x.key]))) console.log(`  ${file.entries[x.key] ? 'stale  ' : 'missing'} ${x.key}`);
    return;
  }
  if (refreshRunning(file) && file.status.pid !== process.pid) {
    try { process.kill(file.status.pid!, 0); console.log(`Another refresh is running (pid ${file.status.pid}). Stop it first.`); return; } catch { /* dead: take over */ }
  }
  if (!todo.length) { file.status = { ...file.status, running: false, pending: [], message: 'All cells current.' }; await save(file); console.log('All cells current.'); return; }

  try { setPriority(0, constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* not allowed: run at normal priority */ }
  const started = Date.now();
  file.status = { running: true, pid: process.pid, startedAt: new Date().toISOString(), updatedAt: '', pending: todo.map(x => x.key), message: `Running ${todo.length} cells on ${jobs} threads.` };
  await save(file);
  console.log(`${todo.length} cells to run (${todo.length * maps(BATTERY.maps).length * 2} battles) on ${jobs} threads.`);

  // One job per battle, cell by cell in order, so early cells finish first.
  type Cell = { m: Matchup; key: string; condition: string; runs: RunResult[]; expected: number; started: number };
  const queue: Job[] = [], byJob = new Map<number, Cell>();
  let id = 0;
  for (const x of todo) {
    const cell: Cell = { m: x.m, key: x.key, condition: x.c.key, runs: [], expected: 0, started: 0 };
    for (const [archetype, terrainSeed] of maps(BATTERY.maps)) for (const swapped of [false, true]) {
      const job: Job = {
        id: id++, candidate: join(WEIGHTS, x.m.a + '.json'), opponent: x.m.b === 'self' ? 'self' : x.m.b === 'legacy' ? null : join(WEIGHTS, x.m.b + '.json'),
        archetype, terrainSeed, swapped, perTeam: x.c.perTeam, time: BATTERY.time, seed: BATTERY.seed,
        weapons: x.c.weapons, every: x.c.every, specialists: 'both', train: 'none', wounded: BATTERY.wounded, wallClock: BATTERY.wallClock, tuning: BATTERY.tuning,
      };
      queue.push(job); byJob.set(job.id, cell); cell.expected++;
    }
  }

  let done = 0, failed = false;
  const finish = async (cell: Cell) => {
    const runs = cell.runs.sort((a, b) => a.label.localeCompare(b.label)), contact = runs.map(r => r.firstContact).filter((x): x is number => x !== null);
    const soldiers = runs[0].candidate.soldiers + runs[0].opponent.soldiers;
    const entry: Entry = {
      ...cell.m, condition: cell.condition, battery: BATTERY_VERSION, codeKey: code.key, aHash: models[cell.m.a],
      bHash: cell.m.b === 'legacy' ? 'legacy' : cell.m.b === 'self' ? models[cell.m.a] : models[cell.m.b],
      finishedAt: new Date().toISOString(), wallSeconds: +((Date.now() - cell.started) / 1000).toFixed(1), runs: runs.length,
      wins: runs.filter(r => r.candidate.survivors > r.opponent.survivors).length, losses: runs.filter(r => r.candidate.survivors < r.opponent.survivors).length,
      draws: runs.filter(r => r.candidate.survivors === r.opponent.survivors).length,
      stalls: runs.filter(r => r.candidate.dead + r.opponent.dead < STALL_SHARE * soldiers).length, timedOut: runs.filter(r => r.timedOut).length,
      firstContact: contact.length ? +(contact.reduce((a, b) => a + b, 0) / contact.length).toFixed(1) : null,
      meanSeconds: +(runs.reduce((a, r) => a + r.seconds, 0) / runs.length).toFixed(1),
      sideA: summarise(runs, 'candidate'), sideB: summarise(runs, 'opponent'), digests: Object.fromEntries(runs.map(r => [r.label, r.digest])),
    };
    file.entries[cell.key] = entry;
    file.status.pending = file.status.pending.filter(k => k !== cell.key);
    file.status.message = `${todo.length - file.status.pending.length} of ${todo.length} cells done.`;
    await save(file);
    console.log(`${cell.key.padEnd(24)} ${entry.wins}-${entry.losses}-${entry.draws}${entry.stalls ? `, ${entry.stalls} stalled` : ''}${entry.timedOut ? `, ${entry.timedOut} TIMED OUT` : ''}  (${entry.wallSeconds}s)`);
  };

  const heartbeat = setInterval(() => { save(file).catch(() => {}); }, 15_000);
  await Promise.all(Array.from({ length: Math.min(jobs, queue.length) }, () => new Promise<void>((resolveWorker, rejectWorker) => {
    const worker = new Worker(new URL('./ai-results-worker.ts', import.meta.url));
    const next = () => {
      const job = queue.shift();
      if (!job) { worker.terminate().then(() => resolveWorker()); return; }
      const cell = byJob.get(job.id)!;
      cell.started ||= Date.now();
      worker.postMessage(job);
    };
    worker.on('message', async (msg: { id: number; result?: RunResult; error?: string }) => {
      const cell = byJob.get(msg.id)!;
      if (msg.error) { console.error(`${cell.key}: ${msg.error}`); failed = true; queue.length = 0; next(); return; }
      cell.runs.push(msg.result!); done++;
      if (cell.runs.length === cell.expected) await finish(cell);
      next();
    });
    worker.on('error', rejectWorker);
    next();
  })));
  clearInterval(heartbeat);
  file.status = { ...file.status, running: false, pending: failed ? file.status.pending : [], message: failed ? 'Stopped on an error.' : `Ran ${todo.length} cells (${done} battles) in ${Math.round((Date.now() - started) / 1000)} s.` };
  await save(file);
  console.log(file.status.message);
  if (failed) process.exitCode = 1;
}

main().catch(e => { console.error(e instanceof Error ? e.stack : e); process.exitCode = 1; });
