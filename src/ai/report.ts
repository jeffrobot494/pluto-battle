/** Readable summaries of scorecards and traces, and candidate-vs-baseline comparisons. */
import { CONFIG } from '../config.ts';
import type { Scorecard } from './scenario.ts';
import type { DecisionTrace, TracedDecision } from './trace.ts';

const sec = (tick: number | null) => tick === null ? '-' : `${(tick * CONFIG.step).toFixed(2)}s`;

export function describeDecision(d: TracedDecision) {
  if (d.intent) return `${sec(d.tick)} ${d.intent.moveTo ? `move ${d.intent.moveTo.map(v => v.toFixed(2)).join(',')}` : 'hold'}${d.intent.fire ? ' fire' : ''}${d.targetName ? ` @${d.targetName}` : ''}`;
  const c = d.candidates[d.chosen];
  const alts = d.candidates.map((x, n) => n === d.chosen ? null : `${x.kind}(${x.danger.toFixed(2)}/${x.kill.toFixed(2)})`).filter(Boolean).join(' ');
  return `${sec(d.tick)} (${d.x.toFixed(1)},${d.z.toFixed(1)}) ${c.note} [d ${c.danger.toFixed(2)} k ${c.kill.toFixed(2)} ${c.score !== undefined ? `s ${c.score.toFixed(2)}` : `b${c.band}`}]${d.targetName ? ` @${d.targetName}` : ''} | ${alts}`;
}

export function formatCard(card: Scorecard & { controllerLabel?: string; revision?: string }, trace?: DecisionTrace) {
  const lines: string[] = [];
  lines.push(`== ${card.scenario}  [${card.controllerLabel ?? card.controllers.candidate} vs ${card.controllers.opponent}]  rev ${card.revision ?? '?'}`);
  lines.push(`result ${card.result}${card.timedOut ? ' (time limit)' : ''} after ${card.seconds}s   digest ${card.digest}`);
  const passed = card.checks.filter(c => c.status === 'pass').length;
  if (card.checks.length) {
    lines.push(`checks ${passed}/${card.checks.length}`);
    for (const c of card.checks) lines.push(`  ${c.status === 'pass' ? 'PASS' : 'FAIL'} ${c.name} (${c.type}) at ${c.seconds ?? '-'}s: ${c.detail}`);
  }
  for (const role of ['candidate', 'opponent'] as const) {
    const s = card.sides[role];
    lines.push(`${role.padEnd(9)} ${s.survivors}/${s.soldiers} alive, ${s.kills} kills, dealt ${s.damageDealt}, took ${s.damageTaken}, first hit ${sec(s.firstEffectiveShot)}`);
  }
  const named = card.soldiers.filter(m => !m.name.startsWith('army'));
  for (const m of named) {
    lines.push(`  ${m.name.padEnd(12)} ${m.role.padEnd(9)} ${m.controller.padEnd(18)} ${m.alive ? `alive ${m.hp}hp` : `dead ${sec(m.diedAt)}`}  shots ${m.shots} hits ${m.hits} kills ${m.kills} dealt ${m.damageDealt} took ${m.damageTaken} decisions ${m.decisions} blocked ${m.blocked} shotBlocked ${m.shotBlocked} reversals ${m.reversals}`);
  }
  if (trace) for (const name of trace.tracedNames) {
    const w = trace.soldier(name);
    if (!w) continue;
    const counts = new Map<string, number>();
    for (const d of w.decisions) { const k = d.intent ? (d.intent.moveTo ? 'move' : 'hold') : d.candidates[d.chosen].kind; counts.set(k, (counts.get(k) ?? 0) + 1); }
    lines.push(`trace ${name}: ${w.decisions.length} decisions (${[...counts].map(([k, n]) => `${k} ${n}`).join(', ')}), ${w.events.length} events`);
    // Changes of plan only, so the story reads quickly.
    let prev = '';
    for (const d of w.decisions) {
      const key = d.intent ? JSON.stringify(d.intent) : `${d.candidates[d.chosen].kind}|${d.candidates[d.chosen].note}`;
      if (key === prev) continue;
      prev = key;
      lines.push(`  ${describeDecision(d)}`);
    }
  }
  return lines.join('\n') + '\n';
}

export interface ComparisonRow {
  scenario: string; candidate: RowSide; baseline?: RowSide;
}
interface RowSide { label: string; result: string; checks: string; passed: number; total: number; survivors: number; soldiers: number; kills: number; damageTaken: number; damageDealt: number }
export interface Comparison { rows: ComparisonRow[]; totals: { candidate: Totals; baseline?: Totals } }
interface Totals { passed: number; total: number; survivors: number; kills: number; damageTaken: number; damageDealt: number }

const side = (c: Scorecard & { controllerLabel?: string }): RowSide => {
  const passed = c.checks.filter(x => x.status === 'pass').length;
  return {
    label: c.controllerLabel ?? c.controllers.candidate, result: c.result, checks: `${passed}/${c.checks.length}`, passed, total: c.checks.length,
    survivors: c.sides.candidate.survivors, soldiers: c.sides.candidate.soldiers, kills: c.sides.candidate.kills,
    damageTaken: c.sides.candidate.damageTaken, damageDealt: c.sides.candidate.damageDealt,
  };
};
const total = (list: RowSide[]): Totals => list.reduce((t, s) => ({
  passed: t.passed + s.passed, total: t.total + s.total, survivors: t.survivors + s.survivors, kills: t.kills + s.kills,
  damageTaken: +(t.damageTaken + s.damageTaken).toFixed(2), damageDealt: +(t.damageDealt + s.damageDealt).toFixed(2),
}), { passed: 0, total: 0, survivors: 0, kills: 0, damageTaken: 0, damageDealt: 0 });

export function compareCards(list: { scenario: string; candidate: Scorecard; baseline?: Scorecard }[]): Comparison {
  const rows = list.map(x => ({ scenario: x.scenario, candidate: side(x.candidate), baseline: x.baseline ? side(x.baseline) : undefined }));
  const baselines = rows.map(r => r.baseline).filter((b): b is RowSide => !!b);
  return { rows, totals: { candidate: total(rows.map(r => r.candidate)), baseline: baselines.length ? total(baselines) : undefined } };
}

export function formatComparison(c: Comparison) {
  const fmt = (s: RowSide | Totals | undefined) => !s ? '' : `${'checks' in s ? s.checks : `${s.passed}/${s.total}`} chk  ${s.survivors} alive  ${s.kills} k  dealt ${s.damageDealt}  took ${s.damageTaken}`;
  const lines = ['== Comparison (candidate side)'];
  const w = Math.max(10, ...c.rows.map(r => r.scenario.length));
  lines.push(`${'scenario'.padEnd(w)}  ${(c.rows[0]?.candidate.label ?? 'candidate').padEnd(48)}  ${c.rows[0]?.baseline?.label ?? ''}`);
  for (const r of c.rows) lines.push(`${r.scenario.padEnd(w)}  ${fmt(r.candidate).padEnd(48)}  ${fmt(r.baseline)}`);
  lines.push(`${'TOTAL'.padEnd(w)}  ${fmt(c.totals.candidate).padEnd(48)}  ${fmt(c.totals.baseline)}`);
  return lines.join('\n') + '\n';
}
