/**
 * Rescoring: re-run the decision rule on a saved observation (a traced decision) with other weights, without
 * replaying the fight. Shows exactly which candidate each weight file prefers and why.
 */
import { FEATURE_COUNT, FEATURE_INDEX } from './features.ts';
import { choose } from './model-controller.ts';
import type { Model } from './model.ts';
import type { TracedDecision, TraceExport } from './trace.ts';

export function rawFeatures(features: Record<string, number>) {
  const raw = new Float64Array(FEATURE_COUNT);
  for (const [name, v] of Object.entries(features)) {
    const n = FEATURE_INDEX.get(name);
    if (n === undefined) throw new Error(`Saved observation names unknown feature "${name}"`);
    raw[n] = v;
  }
  return raw;
}

export interface Rescored {
  chosen: number;
  rows: { kind: string; note: string; danger: number; kill: number; band: number; score: number; hidden: Record<string, number> }[];
  net: boolean;
}

export function rescore(decision: TracedDecision, model: Model): Rescored {
  if (!decision.candidates.length) throw new Error(`Decision at tick ${decision.tick} has no candidates (not a model decision)`);
  const { evaluations, chosen } = choose(model, decision.candidates.map(c => ({ raw: rawFeatures(c.features) })));
  return {
    chosen, net: model.rule === 'net',
    rows: decision.candidates.map((c, n) => {
      const e = evaluations[n], hidden: Record<string, number> = {};
      model.hiddenNames.forEach((h, k) => { if (e.hidden[k]) hidden[h] = +e.hidden[k].toFixed(4); });
      return { kind: c.kind, note: c.note, danger: e.danger, kill: e.kill, band: e.band, score: e.score, hidden };
    }),
  };
}

/** Finds a traced decision by soldier name and tick (the latest decision at or before `tick`). */
export function findDecision(trace: TraceExport, soldier: string | undefined, tick: number) {
  const s = soldier ? trace.soldiers.find(x => x.name === soldier) : trace.soldiers[0];
  if (!s) throw new Error(`No traced soldier ${soldier ?? ''} (traced: ${trace.soldiers.map(x => x.name).join(', ') || 'none'})`);
  let found: TracedDecision | undefined;
  for (const d of s.decisions) if (d.tick <= tick && d.candidates.length) found = d;
  if (!found) throw new Error(`${s.name} has no model decision at or before tick ${tick}`);
  return { soldier: s.name, decision: found };
}

export function formatRescore(decision: TracedDecision, results: { label: string; result: Rescored }[]) {
  const lines = [`tick ${decision.tick} at (${decision.x}, ${decision.z}) hp ${decision.hp} target ${decision.targetName ?? '-'}; recorded choice #${decision.chosen} ${decision.candidates[decision.chosen]?.note ?? ''}`];
  const head = results.map(r => r.label.padEnd(24)).join('');
  lines.push(`${'#  candidate'.padEnd(34)}${head}`);
  decision.candidates.forEach((c, n) => {
    const cells = results.map(r => {
      const row = r.result.rows[n], mark = r.result.chosen === n ? '*' : ' ';
      return `${mark}d ${row.danger.toFixed(3)} k ${row.kill.toFixed(3)} ${r.result.net ? `s ${row.score.toFixed(2)}` : `b${row.band}`}`.padEnd(24);
    }).join('');
    lines.push(`${String(n).padEnd(3)}${`${c.kind}: ${c.note}`.slice(0, 30).padEnd(31)}${cells}`);
  });
  const picks = results.map(r => `${r.label} → #${r.result.chosen} ${decision.candidates[r.result.chosen].note}`);
  lines.push(...picks);
  if (new Set(results.map(r => r.result.chosen)).size > 1) lines.push('CHOICE CHANGES between weight files.');
  return lines.join('\n') + '\n';
}
