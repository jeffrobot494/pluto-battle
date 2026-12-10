/**
 * Rescore one saved observation with one or more weight files.
 *
 *   npm run ai:rescore -- --trace artifacts/ai/runs/wounded-shotgunner/<label>/trace.json --soldier shotgunner --tick 211 \
 *       --weights ai/weights/v1.json --weights ai/weights/v2.json
 *
 * --tick picks the latest model decision at or before that tick (default: every decision where the files disagree).
 * --skills <a,b> attaches skills (ai/skills/<name>.json, or paths) to the --weights just before it.
 */
import { loadModel, readJson } from '../src/ai/model-file.ts';
import { findDecision, formatRescore, rescore } from '../src/ai/rescore.ts';
import type { TraceExport } from '../src/ai/trace.ts';

async function main() {
  const argv = process.argv.slice(2);
  let tracePath = '', soldier: string | undefined, tick: number | undefined;
  const weights: string[] = [], skills: string[][] = [];
  for (let n = 0; n < argv.length; n++) {
    const a = argv[n], v = () => { const x = argv[++n]; if (x === undefined) throw new Error(`${a} needs a value`); return x; };
    if (a === '--trace') tracePath = v();
    else if (a === '--soldier') soldier = v();
    else if (a === '--tick') tick = Number(v());
    else if (a === '--weights') { weights.push(v()); skills.push([]); }
    else if (a === '--skills') { if (!weights.length) throw new Error('--skills follows the --weights it applies to'); skills[weights.length - 1] = v().split(',').filter(Boolean); }
    else throw new Error(`Unknown flag ${a}`);
  }
  if (!tracePath || !weights.length) throw new Error('Pass --trace <trace.json> and at least one --weights <file>.');
  let trace = await readJson(tracePath) as any;
  if (trace.version === 2 && trace.trace) trace = trace.trace; // a replay.json with an embedded trace
  const t = trace as TraceExport;
  const models = await Promise.all(weights.map((w, n) => loadModel(w, skills[n])));
  const label = (n: number) => `${models[n].name}-${models[n].hash.slice(0, 6)}`;
  if (tick !== undefined) {
    const { decision } = findDecision(t, soldier, tick);
    console.log(formatRescore(decision, models.map((m, n) => ({ label: label(n), result: rescore(decision, m) }))));
    return;
  }
  const s = soldier ? t.soldiers.find(x => x.name === soldier) : t.soldiers[0];
  if (!s) throw new Error(`No traced soldier ${soldier ?? ''}`);
  let shown = 0;
  for (const d of s.decisions) {
    if (!d.candidates.length) continue;
    const results = models.map((m, n) => ({ label: label(n), result: rescore(d, m) }));
    if (models.length > 1 && new Set(results.map(r => r.result.chosen)).size === 1) continue;
    console.log(formatRescore(d, results)); shown++;
  }
  console.log(models.length > 1 ? `${shown} of ${s.decisions.length} decisions change between the weight files.` : `${shown} decisions.`);
}

main().catch(e => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; });
