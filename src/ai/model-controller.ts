/**
 * Model controller: observe → list complete candidate actions → score each with the MLP → pick by risk band.
 * Rule "bands": take the lowest risk band (by predicted danger) that has any candidate, then the highest kill score in it.
 * Rule "net": take the highest kill − dangerWeight × danger.
 * Either way ties keep the earlier candidate (holds come first, so a tie never starts a walk).
 */
import { nearestWorldTarget } from '../world-targets.ts';
import type { BattleSimulation } from '../simulation.ts';
import { JUMPJET_BIT } from '../equipment.ts';
import { NO_WEAPON } from '../config.ts';
import type { InfantryController, Intent } from './intent.ts';
import { decisionScore, evaluateModel, riskBand, scaleInputs, type Model } from './model.ts';
import { Battlefield, KIND_CODE, type Candidate, type Observation, type SoldierMemory } from './observation.ts';

/** Cover-plan stability (models with coverSlot): leave a held spot only for a score gain above PLAN_GAIN. */
const PLAN_GAIN = 0.05;

export interface Evaluation { danger: number; kill: number; band: number; score: number; hidden: Float64Array; inputs: Float64Array }
export interface DecisionRecord { sim: BattleSimulation; observation: Observation; evaluations: Evaluation[]; chosen: number; model: Model }
export interface DecisionRecorder { record(r: DecisionRecord): void }

/** Scores every candidate and applies the decision rule. Pure: used by the controller and the rescore tool. */
export function choose(model: Model, candidates: { raw: ArrayLike<number>; opportunity?: Candidate['opportunity'] }[]) {
  const evaluations: Evaluation[] = [];
  const out = new Float64Array(2);
  let chosen = -1, bestBand = Infinity, bestKill = -Infinity, bestScore = -Infinity;
  const net = model.rule === 'net';
  candidates.forEach((c, n) => {
    const inputs = scaleInputs(model, c.raw, new Float64Array(model.inputs)), hidden = new Float64Array(model.hiddenCount);
    evaluateModel(model, inputs, hidden, out);
    const danger = out[model.dangerOutput], kill = out[model.killOutput], utility = kill + (c.opportunity?.value ?? 0);
    const band = riskBand(model, danger), score = decisionScore(model, danger, utility);
    evaluations.push({ danger, kill, band, score, hidden, inputs });
    if (net ? score > bestScore : band < bestBand || (band === bestBand && utility > bestKill)) { chosen = n; bestBand = band; bestKill = utility; bestScore = score; }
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
        commander: this.model.commander, toLine: !!this.model.commander && names.includes('kindToLine'), coverSlots: names.includes('kindCoverSlot'), longShots: names.includes('kindCoverSlot') });
      const n = sim.hp.length;
      this.memory = { recentDamage: new Float64Array(n), lastHp: new Float64Array(n), lastKind: new Int8Array(n).fill(-1) };
    }
    this.field.refresh();
  }

  decide(sim: BattleSimulation, id: number): Intent {
    if (!this.field || this.field.sim !== sim) this.prepare(sim);
    const i = sim.byId.get(id);
    if (i === undefined || sim.hp[i] <= 0) return this.hold;
    if (this.model.skillWeapons & sim.skills[i] & sim.inventory[i] & JUMPJET_BIT && sim.jumpjets.flying.has(i)) return sim.intents.read(i);
    const m = this.memory!;
    if (sim.intents.decidedAt[i] < 0) { m.recentDamage[i] = 0; m.lastHp[i] = sim.hp[i]; m.lastKind[i] = -1; }
    m.recentDamage[i] = m.recentDamage[i] * 0.9 + Math.max(0, m.lastHp[i] - sim.hp[i]);
    m.lastHp[i] = sim.hp[i];
    const observation = this.field!.observe(i, m);
    const choice = choose(this.model, observation.candidates), evaluations = choice.evaluations;
    let chosen = choice.chosen;
    const anchor = sim.intents.coverAnchor[i];
    if (anchor >= 0 && this.field!.options.coverSlots) {
      // Plan stability: the held spot's best-scoring way (fight from it, or only hide there).
      let held = -1;
      const spot = sim.intents.coverSpot[i];
      const isHeld = (k: Candidate) => !!k.cover && k.cover.anchor === anchor && (!spot || k.cover.spot === spot);
      observation.candidates.forEach((k, n) => { if (isHeld(k) && (held < 0 || evaluations[n].score > evaluations[held].score)) held = n; });
      // Choosing another way to use the same spot (fight or only hide) is not leaving it; another option must beat the
      // held spot by PLAN_GAIN (no flicker between near-equal plans). Nothing else overrules the weights.
      if (held >= 0 && held !== chosen && !isHeld(observation.candidates[chosen]) && evaluations[chosen].score < evaluations[held].score + PLAN_GAIN) chosen = held;
    }
    const c: Candidate = observation.candidates[chosen];
    if (c.opportunity) sim.assetSeeking?.commit(i, c.opportunity);
    else sim.assetSeeking?.release(id);
    m.lastKind[i] = KIND_CODE[c.kind];
    this.recorder?.record({ sim, observation, evaluations, chosen, model: this.model });
    const intent: Intent = { moveTo: c.move ? { x: c.x, z: c.z } : null, aimAt: c.aimAt ?? observation.targetId, fire: c.fire };
    if (this.model.skillWeapons & sim.skills[i] & sim.inventory[i] & JUMPJET_BIT) intent.jump = c.kind === 'jump';
    if (!c.auto && c.weapon !== NO_WEAPON) intent.weapon = c.weapon;
    if (c.cover) intent.cover = c.cover;
    if (!observation.targetId && sim.vehicles.count) {
      const target = nearestWorldTarget(sim, i, sim.x[i], sim.y[i] + sim.muzzle(i), sim.z[i], sim.longestReach(i), true);
      if (target) { intent.aimAtWorld = target.ref; intent.fire = true; }
    }
    return intent;
  }
}
