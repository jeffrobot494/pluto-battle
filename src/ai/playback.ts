/**
 * Browser-side playback of v2 scenario replays (no DOM, so Node tests can drive it too).
 *
 * - `openScenarioReplay` rebuilds the exact run: scenario, settings, controllers and the embedded weight file
 *   (its content hash must match the recorded one).
 * - `ScenarioPlayback` wraps `sim.step` so any loop that steps the sim also runs the scenario's hooks, and compares
 *   each checkpoint hash with the recorded one (first divergent checkpoint = `desyncTick`).
 * - `DecisionLog` keeps every decision of the run with its candidates and both scores, plus execution events,
 *   indexed by soldier id and tick, and compares them with the trace embedded in the replay.
 */
import { COMBAT_VERSION } from '../projectiles.ts';
import type { BattleSimulation } from '../simulation.ts';
import { FEATURES } from './features.ts';
import type { Intent, InfantryObserver, IntentEventKind } from './intent.ts';
import { ModelController, type DecisionRecord, type DecisionRecorder } from './model-controller.ts';
import { parseModel, type Model } from './model.ts';
import type { ScenarioReplay } from './replay-v2.ts';
import { ScenarioRun } from './scenario.ts';

export interface LoggedCandidate {
  kind: string; note: string; move: boolean; x: number; z: number; fire: boolean;
  danger: number; kill: number; band: number;
  /** Decision score (higher wins); present for "net" weights. */
  score?: number;
  /** Non-zero raw features; only kept for named (scenario) soldiers. */
  features?: Record<string, number>;
}
export interface LoggedDecision {
  tick: number; id: number; x: number; z: number; hp: number;
  target: number; enemies: number;
  /** Index into `candidates` of the chosen one; -1 for scripted soldiers (intent only). */
  chosen: number;
  /** Ordered as the decision rule ranks them (bands: lowest band, then highest kill; net: highest score). The chosen one is first. */
  candidates: LoggedCandidate[];
  ruledOut: { kind: string; reason: string }[];
  /** Total candidates before trimming (unnamed army soldiers keep only the top few). */
  considered: number;
  intent: { moveTo: [number, number] | null; aimAt: number; fire: boolean };
}
export interface LoggedEvent { tick: number; kind: IntentEventKind | 'hit' | 'hitBy'; detail?: number; other?: number }
export interface SoldierLog { id: number; name: string; team: number; named: boolean; decisions: LoggedDecision[]; events: LoggedEvent[] }
export interface Flag { tick: number; id: number; label: string; kind: 'exposure' | 'shot' | 'kill' | 'death' | 'blocked' | 'check' | 'mismatch' | 'start' }

/** Unnamed army soldiers keep this many top-ranked candidates per decision. */
const ARMY_CANDIDATES = 3;
/** Stop logging unnamed soldiers' decisions past this many (memory guard for 500 vs 500). */
const ARMY_DECISION_CAP = 150_000;
const r4 = (v: number) => Math.round(v * 1e4) / 1e4;

export class DecisionLog implements InfantryObserver, DecisionRecorder {
  readonly soldiers = new Map<number, SoldierLog>();
  armyDecisions = 0;
  truncated = false;
  private readonly run: ScenarioRun;
  private readonly named = new Set<number>();

  constructor(run: ScenarioRun) {
    this.run = run;
    for (const s of run.scenario.soldiers) { const id = run.ids.get(s.name); if (id !== undefined) this.named.add(id); }
  }

  soldier(id: number): SoldierLog {
    let s = this.soldiers.get(id);
    if (!s) {
      const slot = this.run.sim.byId.get(id);
      this.soldiers.set(id, s = { id, name: this.run.label(id), team: slot === undefined ? -1 : this.run.sim.team[slot], named: this.named.has(id), decisions: [], events: [] });
    }
    return s;
  }

  record(r: DecisionRecord) {
    const { observation: o, evaluations, chosen } = r, named = this.named.has(o.id);
    if (!named) { if (this.armyDecisions >= ARMY_DECISION_CAP) { this.truncated = true; return; } this.armyDecisions++; }
    const net = r.model.rule === 'net';
    const order = o.candidates.map((_, n) => n).sort((a, b) => (a === chosen ? -1 : b === chosen ? 1
      : net ? evaluations[b].score - evaluations[a].score || a - b
      : evaluations[a].band - evaluations[b].band || evaluations[b].kill - evaluations[a].kill || a - b));
    const keep = named ? order : order.slice(0, ARMY_CANDIDATES);
    const c = o.candidates[chosen];
    this.soldier(o.id).decisions.push({
      tick: o.tick, id: o.id, x: r4(o.x), z: r4(o.z), hp: r4(o.hp), target: o.targetId, enemies: o.enemies.length,
      chosen: 0, considered: o.candidates.length,
      ruledOut: named ? o.ruledOut.map(x => ({ kind: x.kind, reason: x.reason })) : [],
      intent: { moveTo: c.move ? [r4(c.x), r4(c.z)] : null, aimAt: c.aimAt ?? o.targetId, fire: c.fire },
      candidates: keep.map(n => {
        const k = o.candidates[n], e = evaluations[n];
        const out: LoggedCandidate = { kind: k.kind, note: k.note, move: k.move, x: r4(k.x), z: r4(k.z), fire: k.fire, danger: r4(e.danger), kill: r4(e.kill), band: e.band };
        if (net) out.score = r4(e.score);
        if (named) { const f: Record<string, number> = {}; FEATURES.forEach((d, j) => { if (k.raw[j] !== 0) f[d.name] = r4(k.raw[j]); }); out.features = f; }
        return out;
      }),
    });
  }

  event(sim: BattleSimulation, slot: number, kind: IntentEventKind, detail?: number) {
    const id = sim.id[slot];
    if (!this.named.has(id) && this.truncated) return;
    this.soldier(id).events.push({ tick: sim.tick, kind, detail: detail === undefined ? undefined : r4(detail) });
  }

  hit(sim: BattleSimulation, shooter: number, victim: number, damage: number) {
    const a = shooter >= 0 ? sim.id[shooter] : 0, b = sim.id[victim];
    if (a && (this.named.has(a) || !this.truncated)) this.soldier(a).events.push({ tick: sim.tick, kind: 'hit', detail: r4(damage), other: b });
    if (this.named.has(b) || !this.truncated) this.soldier(b).events.push({ tick: sim.tick, kind: 'hitBy', detail: r4(damage), other: a });
  }

  decided(sim: BattleSimulation, slot: number, intent: Intent) {
    // Scripted soldiers: keep the bare intent so their side of the fight is readable too.
    const s = this.soldier(sim.id[slot]), last = s.decisions[s.decisions.length - 1];
    if (last && last.tick === sim.tick) return;
    s.decisions.push({
      tick: sim.tick, id: sim.id[slot], x: r4(sim.x[slot]), z: r4(sim.z[slot]), hp: r4(sim.hp[slot]), target: intent.aimAt, enemies: 0,
      chosen: -1, considered: 0, candidates: [], ruledOut: [],
      intent: { moveTo: intent.moveTo ? [r4(intent.moveTo.x), r4(intent.moveTo.z)] : null, aimAt: intent.aimAt, fire: intent.fire },
    });
  }

  /** The decision in force at `tick` (latest at or before it). */
  decisionAt(id: number, tick: number): { decision: LoggedDecision; index: number } | null {
    const list = this.soldiers.get(id)?.decisions;
    if (!list?.length) return null;
    let lo = 0, hi = list.length - 1, found = -1;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (list[mid].tick <= tick) { found = mid; lo = mid + 1; } else hi = mid - 1; }
    return found < 0 ? null : { decision: list[found], index: found };
  }

  /** Events of soldier `id` in [from, to). */
  eventsBetween(id: number, from: number, to: number) {
    return (this.soldiers.get(id)?.events ?? []).filter(e => e.tick >= from && e.tick < to);
  }

  /** Moments worth jumping to for one soldier: first decision, first exposure, first shot, kills, blocks, death. */
  flags(id: number): Flag[] {
    const s = this.soldiers.get(id);
    if (!s) return [];
    const out: Flag[] = [];
    if (s.decisions.length) out.push({ tick: s.decisions[0].tick, id, label: 'first decision', kind: 'start' });
    const first = (kinds: string[]) => s.events.find(e => kinds.includes(e.kind));
    const exposed = first(['hitBy']), shot = first(['fired']), hit = s.events.find(e => e.kind === 'hit' && this.isEnemy(id, e.other));
    // A decision usually precedes the exposure; jump to the one that led into it.
    if (exposed) out.push({ tick: this.leadIn(id, exposed.tick), id, label: `first exposure (hit by ${this.run.label(exposed.other ?? 0)})`, kind: 'exposure' });
    if (shot) out.push({ tick: this.leadIn(id, shot.tick), id, label: 'first shot', kind: 'shot' });
    if (hit) out.push({ tick: this.leadIn(id, hit.tick), id, label: `first hit on ${this.run.label(hit.other ?? 0)}`, kind: 'shot' });
    const blocked = first(['blocked']);
    if (blocked) out.push({ tick: this.leadIn(id, blocked.tick), id, label: 'first blocked move', kind: 'blocked' });
    const died = first(['died']);
    if (died) out.push({ tick: this.leadIn(id, died.tick), id, label: 'death', kind: 'death' });
    return out.sort((a, b) => a.tick - b.tick);
  }

  /** The tick of the decision in force just before `tick`, so jumping there shows the choice and its outcome. */
  private leadIn(id: number, tick: number) { return this.decisionAt(id, tick - 1)?.decision.tick ?? Math.max(0, tick - 12); }
  private isEnemy(id: number, other?: number) { return other !== undefined && other !== 0 && this.soldiers.get(other)?.team !== this.soldiers.get(id)?.team; }
}

export interface OpenedReplay { replay: ScenarioReplay; model: Model | null; opponentModel?: Model | null; warnings: string[] }

/** Validates the replay's weights (content hash) and returns what is needed to build runs from it. */
export function openScenarioReplay(replay: ScenarioReplay): OpenedReplay {
  if (replay.combatVersion !== COMBAT_VERSION) throw new Error('This replay uses an incompatible combat version. Record a new replay with current projectile rules.');
  const warnings: string[] = [];
  let model: Model | null = null;
  if (replay.weights) {
    model = parseModel(replay.weights.file, replay.weights.path);
    if (model.hash !== replay.weights.hash) warnings.push(`weight hash ${model.hash.slice(0, 12)} differs from recorded ${replay.weights.hash.slice(0, 12)}`);
  } else if (replay.controllers.candidate === 'model' || replay.controllers.opponent === 'model') throw new Error('Replay uses the model controller but carries no weights.');
  let opponentModel: Model | null = null;
  if (replay.opponentWeights) {
    opponentModel = parseModel(replay.opponentWeights.file, replay.opponentWeights.path);
    if (opponentModel.hash !== replay.opponentWeights.hash) warnings.push(`opponent weight hash ${opponentModel.hash.slice(0, 12)} differs from recorded ${replay.opponentWeights.hash.slice(0, 12)}`);
  }
  return { replay, model, opponentModel, warnings };
}

/** A fresh run of the replay's scenario with its recorded settings and controllers. */
export function buildRun(opened: OpenedReplay, decisions?: DecisionLog | ((run: ScenarioRun) => DecisionLog)) {
  const { replay, model, opponentModel } = opened;
  const scenario = { ...replay.scenario, tuning: { ...replay.scenario.tuning, ...replay.settings } };
  const controller = model ? new ModelController(model, replay.decisionInterval) : undefined;
  const opponentController = opponentModel ? new ModelController(opponentModel, replay.decisionInterval) : undefined;
  const run = new ScenarioRun(scenario, replay.controllers, { model: controller, opponentModel: opponentController });
  const log = typeof decisions === 'function' ? decisions(run) : decisions;
  if (log) { if (controller) controller.recorder = log; if (opponentController) opponentController.recorder = log; run.listeners.push(log); }
  return { run, controller, log };
}

/** Steps a run through the sim's own `step` so the game loop drives the scenario; checks recorded checkpoints. */
export class ScenarioPlayback {
  readonly opened: OpenedReplay;
  readonly run: ScenarioRun;
  readonly sim: BattleSimulation;
  readonly endTick: number;
  speed = 1;
  followCamera = false;
  desyncTick: number | null = null;
  checkedHashes = 0;
  private readonly expected = new Map<number, number>();

  constructor(opened: OpenedReplay, log?: (run: ScenarioRun) => DecisionLog) {
    this.opened = opened;
    this.run = buildRun(opened, log).run;
    this.sim = this.run.sim;
    this.endTick = opened.replay.endTick;
    for (const c of opened.replay.checkpoints) this.expected.set(c.tick, c.hash);
    const step = this.sim.step.bind(this.sim), run = this.run;
    this.sim.step = () => {
      if (this.sim.tick >= this.endTick) return;
      run.beforeStep(); step(); run.afterStep();
      const hash = this.expected.get(this.sim.tick);
      if (hash !== undefined) {
        this.checkedHashes++;
        const got = run.checkpoints[run.checkpoints.length - 1];
        if ((!got || got.tick !== this.sim.tick || got.hash !== hash) && this.desyncTick === null) this.desyncTick = this.sim.tick;
      }
    };
  }
  get finished() { return this.sim.tick >= this.endTick; }
  /** Steps headless up to `tick` (forward only). */
  advanceTo(tick: number) { const end = Math.min(tick, this.endTick); while (this.sim.tick < end) this.sim.step(); }
  /** Scenario runs have no recorded inputs or camera. */
  feed() {}
  applyCamera(_view?: unknown, _tick?: number) {}
}

/**
 * The full-run analysis behind the inspector: a second, headless run with a DecisionLog, stepped in slices so the
 * page stays responsive. Its own checkpoint comparison tells whether this browser reproduces the recorded run.
 */
export class ScenarioAnalysis {
  readonly playback: ScenarioPlayback;
  readonly log: DecisionLog;
  /** Embedded-trace comparison: decisions checked and the first that differs. */
  traceChecked = 0;
  traceMismatch: { tick: number; name: string; detail: string } | null = null;
  private traceCursor = new Map<string, number>();

  constructor(opened: OpenedReplay) {
    let log!: DecisionLog;
    this.playback = new ScenarioPlayback(opened, run => (log = new DecisionLog(run)));
    this.log = log;
  }
  get tick() { return this.playback.sim.tick; }
  get done() { return this.playback.finished || this.playback.run.done; }
  /** Advances by at most `ticks`; returns true when finished. */
  advance(ticks: number) {
    this.playback.advanceTo(this.tick + ticks);
    this.compareTrace();
    return this.done;
  }

  /** Check-result flags from the recorded scorecard. */
  checkFlags(): Flag[] {
    const card = this.playback.opened.replay.scorecard;
    return (card?.checks ?? []).filter(c => c.tick !== null).map(c => ({ tick: Math.max(0, c.tick! - 12), id: 0, label: `${c.status === 'fail' ? '✗' : '✓'} ${c.name}`, kind: 'check' as const }));
  }

  /** Compares logged decisions with the embedded trace (same tick, same soldier): chosen candidate and both scores. */
  private compareTrace() {
    const trace = this.playback.opened.replay.trace;
    if (!trace || this.traceMismatch) return;
    for (const s of trace.soldiers) {
      const mine = this.log.soldiers.get(s.id)?.decisions ?? [];
      let n = this.traceCursor.get(s.name) ?? 0;
      for (; n < s.decisions.length && s.decisions[n].tick <= this.tick; n++) {
        const t = s.decisions[n], m = mine.find(d => d.tick === t.tick);
        this.traceChecked++;
        if (!m) { this.traceMismatch = { tick: t.tick, name: s.name, detail: 'no decision at this tick in playback' }; return; }
        if (t.chosen < 0) continue;
        const want = t.candidates[t.chosen], got = m.candidates[m.chosen];
        if (!got || want.kind !== got.kind || Math.abs(want.danger - got.danger) > 1e-3 || Math.abs(want.kill - got.kill) > 1e-3) {
          this.traceMismatch = { tick: t.tick, name: s.name, detail: `trace chose ${want.kind} (${want.danger}/${want.kill}), playback ${got?.kind} (${got?.danger}/${got?.kill})` };
          return;
        }
      }
      this.traceCursor.set(s.name, n);
    }
  }
}
