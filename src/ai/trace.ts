/**
 * Decision trace. Watched soldiers get every decision in full (all candidates with named raw features, scaled inputs,
 * hidden activations, both outputs and band, plus what was ruled out) and every execution event in between.
 * Other soldiers get a short ring buffer of recent decisions when `ringAll` is set. Linked to replays by tick and id.
 */
import type { BattleSimulation } from '../simulation.ts';
import { FEATURES } from './features.ts';
import type { Intent, InfantryObserver, IntentEventKind } from './intent.ts';
import type { DecisionRecord, DecisionRecorder } from './model-controller.ts';
import type { ScenarioRun } from './scenario.ts';

export interface TracedCandidate {
  kind: string; note: string; move: boolean; x: number; z: number; fire: boolean;
  danger: number; kill: number; band: number; score?: number;
  features: Record<string, number>; hidden: Record<string, number>;
}
export interface TracedDecision {
  tick: number; id: number; x: number; z: number; hp: number; target: number; targetName: string | null;
  enemies: string[]; allies: number;
  chosen: number; candidates: TracedCandidate[]; ruledOut: { kind: string; reason: string }[];
  /** For scripted/legacy soldiers: the intent only. */
  intent?: { moveTo: [number, number] | null; aimAt: number; fire: boolean };
}
export interface TracedEvent { tick: number; kind: IntentEventKind | 'hit' | 'hitBy'; detail?: number | string; other?: string }
export interface SoldierTrace { name: string; id: number; decisions: TracedDecision[]; events: TracedEvent[] }
export interface RingEntry { tick: number; kind: string; note: string; danger: number; kill: number; x: number; z: number }
export interface TraceExport {
  version: 1; model: { name: string; hash: string } | null; featureNames: string[];
  soldiers: SoldierTrace[]; ring: Record<string, RingEntry[]>;
}

const RING_SIZE = 24;
const r4 = (v: number) => Math.round(v * 1e4) / 1e4;

export class DecisionTrace implements InfantryObserver, DecisionRecorder {
  readonly run: ScenarioRun;
  readonly ringAll: boolean;
  private readonly watched = new Map<number, SoldierTrace>();
  private readonly ring = new Map<number, RingEntry[]>();
  private model: { name: string; hash: string } | null = null;
  private readonly names: string[];

  constructor(run: ScenarioRun, traced: string[], options: { ringAll?: boolean } = {}) {
    this.run = run; this.ringAll = !!options.ringAll; this.names = traced;
    for (const name of traced) {
      const id = run.ids.get(name);
      if (id === undefined) throw new Error(`--trace: no soldier named ${name} in ${run.scenario.name}`);
      this.watched.set(id, { name, id, decisions: [], events: [] });
    }
  }

  record(r: DecisionRecord) {
    const { sim, observation: o, evaluations, chosen, model } = r;
    this.model ??= { name: model.name, hash: model.hash };
    const w = this.watched.get(o.id);
    if (w) {
      w.decisions.push({
        tick: o.tick, id: o.id, x: r4(o.x), z: r4(o.z), hp: r4(o.hp), target: o.targetId, targetName: o.targetId ? this.run.label(o.targetId) : null,
        enemies: o.enemies.map(j => `${this.run.label(sim.id[j])}@${Math.hypot(sim.x[j] - o.x, sim.z[j] - o.z).toFixed(1)}`), allies: o.allies.length,
        chosen, ruledOut: o.ruledOut.map(x => ({ kind: x.kind, reason: x.reason })),
        candidates: o.candidates.map((c, n) => {
          const e = evaluations[n], features: Record<string, number> = {}, hidden: Record<string, number> = {};
          FEATURES.forEach((f, k) => { if (c.raw[k] !== 0) features[f.name] = r4(c.raw[k]); });
          model.hiddenNames.forEach((h, k) => { if (e.hidden[k] !== 0) hidden[h] = r4(e.hidden[k]); });
          return { kind: c.kind, note: c.note, move: c.move, x: r4(c.x), z: r4(c.z), fire: c.fire, danger: r4(e.danger), kill: r4(e.kill), band: e.band, ...(model.rule === 'net' ? { score: r4(e.score) } : {}), features, hidden };
        }),
      });
    } else if (this.ringAll) {
      const c = o.candidates[chosen], e = evaluations[chosen];
      let list = this.ring.get(o.id);
      if (!list) this.ring.set(o.id, list = []);
      list.push({ tick: o.tick, kind: c.kind, note: c.note, danger: r4(e.danger), kill: r4(e.kill), x: r4(c.x), z: r4(c.z) });
      if (list.length > RING_SIZE) list.shift();
    }
  }

  event(sim: BattleSimulation, slot: number, kind: IntentEventKind, detail?: number) {
    const w = this.watched.get(sim.id[slot]);
    if (w) w.events.push({ tick: sim.tick, kind, detail: detail === undefined ? undefined : r4(detail) });
  }

  hit(sim: BattleSimulation, shooter: number, victim: number, damage: number) {
    const a = shooter >= 0 ? this.watched.get(sim.id[shooter]) : undefined, b = this.watched.get(sim.id[victim]);
    a?.events.push({ tick: sim.tick, kind: 'hit', detail: r4(damage), other: this.run.label(sim.id[victim]) });
    b?.events.push({ tick: sim.tick, kind: 'hitBy', detail: r4(damage), other: shooter >= 0 ? this.run.label(sim.id[shooter]) : 'blast' });
  }

  decided(sim: BattleSimulation, slot: number, intent: Intent) {
    // Non-model controllers: keep the bare intent so scripted and legacy runs still have a decision list.
    const w = this.watched.get(sim.id[slot]);
    if (!w) return;
    const last = w.decisions[w.decisions.length - 1];
    if (last && last.tick === sim.tick && !last.intent) return;
    w.decisions.push({
      tick: sim.tick, id: sim.id[slot], x: r4(sim.x[slot]), z: r4(sim.z[slot]), hp: r4(sim.hp[slot]), target: intent.aimAt,
      targetName: intent.aimAt ? this.run.label(intent.aimAt) : null, enemies: [], allies: 0, chosen: -1, candidates: [], ruledOut: [],
      intent: { moveTo: intent.moveTo ? [r4(intent.moveTo.x), r4(intent.moveTo.z)] : null, aimAt: intent.aimAt, fire: intent.fire },
    });
  }

  soldier(name: string) { return [...this.watched.values()].find(w => w.name === name); }
  get tracedNames() { return this.names; }

  export(): TraceExport {
    const ring: Record<string, RingEntry[]> = {};
    for (const [id, list] of this.ring) ring[this.run.label(id)] = list;
    return { version: 1, model: this.model, featureNames: FEATURES.map(f => f.name), soldiers: [...this.watched.values()], ring };
  }
}
