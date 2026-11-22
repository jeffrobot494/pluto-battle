/**
 * Model controller: observe → list complete candidate actions → score each with the MLP → pick by risk band.
 * Rule "bands": take the lowest risk band (by predicted danger) that has any candidate, then the highest kill score in it.
 * Rule "net": take the highest kill − dangerWeight × danger.
 * Either way ties keep the earlier candidate (holds come first, so a tie never starts a walk).
 */
import type { BattleSimulation } from '../simulation.ts';
import { NO_WEAPON } from '../config.ts';
import type { InfantryController, Intent } from './intent.ts';
import { decisionScore, evaluateModel, riskBand, scaleInputs, type Model } from './model.ts';
import { Battlefield, KIND_CODE, type Candidate, type Observation, type SoldierMemory } from './observation.ts';
import { FEATURE_INDEX } from './features.ts';
const SLOT_HIDDEN = FEATURE_INDEX.get('slotHidden')!, ROCKET_INCOMING = FEATURE_INDEX.get('rocketIncoming')!;

/** Cover-plan stability (models with coverSlot): keep a slot plan at least PLAN_HOLD ticks (0.8 s) unless a trigger
 * fires (slot no longer protects, a damage spike, a rocket on the way); after that leave it only for a score gain
 * above PLAN_GAIN. */
const PLAN_HOLD = 48, PLAN_GAIN = 0.05, SPIKE = 0.2;

export interface Evaluation { danger: number; kill: number; band: number; score: number; hidden: Float64Array; inputs: Float64Array }
export interface DecisionRecord { sim: BattleSimulation; observation: Observation; evaluations: Evaluation[]; chosen: number; model: Model }
export interface DecisionRecorder { record(r: DecisionRecord): void }

/** Scores every candidate and applies the decision rule. Pure: used by the controller and the rescore tool. */
export function choose(model: Model, candidates: { raw: ArrayLike<number> }[]) {
  const evaluations: Evaluation[] = [];
  const out = new Float64Array(2);
  let chosen = -1, bestBand = Infinity, bestKill = -Infinity, bestScore = -Infinity;
  const net = model.rule === 'net';
  candidates.forEach((c, n) => {
    const inputs = scaleInputs(model, c.raw, new Float64Array(model.inputs)), hidden = new Float64Array(model.hiddenCount);
    evaluateModel(model, inputs, hidden, out);
    const danger = out[model.dangerOutput], kill = out[model.killOutput], band = riskBand(model, danger), score = decisionScore(model, danger, kill);
    evaluations.push({ danger, kill, band, score, hidden, inputs });
    if (net ? score > bestScore : band < bestBand || (band === bestBand && kill > bestKill)) { chosen = n; bestBand = band; bestKill = kill; bestScore = score; }
  });
  return { evaluations, chosen };
}

export class ModelController implements InfantryController {
  readonly name: string;
  /** 12 ticks = five decisions per second (the plan's starting rate). */
  decisionInterval = 12;
  readonly model: Model;
  recorder?: DecisionRecorder;
  field: Battlefield | null = null;
  private memory: SoldierMemory | null = null;
  private readonly hold: Intent = { moveTo: null, aimAt: 0, fire: false };

  constructor(model: Model, decisionInterval = 12) {
    this.model = model; this.decisionInterval = decisionInterval; this.name = `model:${model.name}`;
  }

  prepare(sim: BattleSimulation) {
    if (!this.field || this.field.sim !== sim) {
      const names = this.model.inputNames;
      this.field = new Battlefield(sim, { strength: names.includes('strengthShare'), fallBack: names.includes('kindFallBack'), skillWeapons: this.model.skillWeapons,
        commander: this.model.commander, toLine: !!this.model.commander && names.includes('kindToLine'), coverSlots: names.includes('kindCoverSlot') });
      const n = sim.hp.length;
      this.memory = { recentDamage: new Float64Array(n), lastHp: new Float64Array(n), lastKind: new Int8Array(n).fill(-1) };
    }
    this.field.refresh();
  }

  decide(sim: BattleSimulation, id: number): Intent {
    if (!this.field || this.field.sim !== sim) this.prepare(sim);
    const i = sim.byId.get(id);
    if (i === undefined || sim.hp[i] <= 0) return this.hold;
    const m = this.memory!;
    if (sim.intents.decidedAt[i] < 0) { m.recentDamage[i] = 0; m.lastHp[i] = sim.hp[i]; m.lastKind[i] = -1; }
    m.recentDamage[i] = m.recentDamage[i] * 0.9 + Math.max(0, m.lastHp[i] - sim.hp[i]);
    m.lastHp[i] = sim.hp[i];
    const observation = this.field!.observe(i, m);
    const choice = choose(this.model, observation.candidates), evaluations = choice.evaluations;
    let chosen = choice.chosen;
    const anchor = sim.intents.coverAnchor[i];
    if (anchor >= 0 && this.field!.options.coverSlots) {
      // Plan stability: stay on the held slot unless it has gone bad or something clearly better has turned up.
      const held = observation.candidates.findIndex(k => k.cover?.anchor === anchor);
      if (held >= 0 && held !== chosen) {
        const k = observation.candidates[held].raw, age = sim.tick - sim.intents.coverSince[i];
        const trigger = k[SLOT_HIDDEN] < 0.5 || k[ROCKET_INCOMING] > 0 || m.recentDamage[i] > SPIKE * sim.tuning.health;
        if (!trigger && (age < PLAN_HOLD || evaluations[chosen].score < evaluations[held].score + PLAN_GAIN)) chosen = held;
      }
    }
    const c: Candidate = observation.candidates[chosen];
    m.lastKind[i] = KIND_CODE[c.kind];
    this.recorder?.record({ sim, observation, evaluations, chosen, model: this.model });
    const intent: Intent = { moveTo: c.move ? { x: c.x, z: c.z } : null, aimAt: observation.targetId, fire: c.fire };
    if (!c.auto && c.weapon !== NO_WEAPON) intent.weapon = c.weapon;
    if (c.cover) intent.cover = c.cover;
    return intent;
  }
}
