/**
 * Infantry control for ordinary battles. Each soldier follows an AI profile: the game's built-in (legacy) behaviour, or
 * a model, with or without weapon skills. The sandbox picks one profile per side; missions pick one per soldier (the
 * player's by rank, the enemy's by level).
 */
import { ALL_SKILLS, type BattleSimulation } from '../simulation.ts';
import type { InfantryController } from './intent.ts';
import { ModelController } from './model-controller.ts';
import type { Model } from './model.ts';
import type { DropSoldier } from '../abilities.ts';

/**
 * One AI profile, ready to install. `model` null = built-in. `skills`: the soldier is trained in every weapon it carries
 * (the model must carry those skills; see ai/skills). Skills without a model do nothing.
 */
export interface SoldierAi { model: Model | null; skills: boolean }

/** Routes each soldier to the controller chosen for it, falling back to its team's. */
export class TeamController implements InfantryController {
  readonly name: string;
  readonly decisionInterval: number;
  readonly sides: [InfantryController | null, InfantryController | null];
  private readonly controllers: InfantryController[];
  private readonly bySoldier: Map<number, InfantryController>;
  private readonly fallback: InfantryController;
  constructor(sides: [InfantryController | null, InfantryController | null], bySoldier: ReadonlyMap<number, InfantryController> = new Map(), arrivalFallback?: InfantryController) {
    this.sides = sides; this.bySoldier = new Map(bySoldier);
    this.controllers = [...new Set([...sides, ...bySoldier.values()].filter((c): c is InfantryController => !!c))];
    const fallback = this.controllers[0] ?? arrivalFallback;
    if (!fallback) throw new Error('TeamController needs at least one controller');
    this.fallback = fallback;
    this.decisionInterval = fallback.decisionInterval;
    this.name = bySoldier.size ? this.controllers.map(c => c.name).join(' + ') : sides.map(s => s?.name ?? 'legacy').join(' | ');
  }
  prepare(sim: BattleSimulation) { for (const c of this.controllers) c.prepare?.(sim); }
  assign(id: number, controller: InfantryController) {
    this.bySoldier.set(id, controller);
    if (!this.controllers.includes(controller)) this.controllers.push(controller);
  }
  decide(sim: BattleSimulation, id: number) {
    const slot = sim.byId.get(id);
    const c = this.bySoldier.get(id) ?? (slot === undefined ? null : this.sides[sim.team[slot]]) ?? this.fallback;
    return c.decide(sim, id);
  }
}

/** Installs one profile per side (null model = built-in) on a fresh battle. Returns the controller, or null for all-legacy. */
export function installSideModels(sim: BattleSimulation, models: readonly [Model | null, Model | null], skills: readonly [boolean, boolean] = [false, false]) {
  const [a, b] = models;
  sim.setSkillTeams((a && skills[0] ? 1 : 0) | (b && skills[1] ? 2 : 0));
  if (!a && !b) { sim.setInfantryController(null, 0); return null; }
  const teams = (a ? 1 : 0) | (b ? 2 : 0);
  // One controller (and one shared battlefield summary) when both sides run the same weights.
  if (!a || !b || a.hash === b.hash) {
    const controller = new ModelController((a ?? b)!);
    sim.setInfantryController(controller, teams);
    return controller;
  }
  const controller = new TeamController([new ModelController(a), new ModelController(b)]);
  sim.setInfantryController(controller, teams);
  return controller;
}

/**
 * Installs a profile per soldier on a fresh battle. `profileOf(slot)` picks each current soldier's profile (an index
 * into `profiles`); soldiers spawned later get their side's `sideDefault`. Soldiers sharing weights share one controller.
 * Returns the controller, or null when everyone is built-in.
 */
export function installSoldierAi(sim: BattleSimulation, profiles: readonly SoldierAi[], profileOf: (slot: number) => number, sideDefault: readonly [number, number], arrivalProfile?: (drop: DropSoldier) => number) {
  const controllers = new Map<string, ModelController>();
  const controllerOf = (p: SoldierAi) => {
    if (!p.model) return null;
    let c = controllers.get(p.model.hash);
    if (!c) controllers.set(p.model.hash, c = new ModelController(p.model));
    return c;
  };
  const sides = sideDefault.map(n => controllerOf(profiles[n])) as [ModelController | null, ModelController | null];
  const bySoldier = new Map<number, ModelController>(), choice = new Int32Array(sim.used);
  let anyModel = !!(sides[0] || sides[1]);
  for (let i = 0; i < sim.used; i++) {
    const c = controllerOf(profiles[choice[i] = profileOf(i)]);
    if (c) { anyModel = true; if (c !== sides[sim.team[i]]) bySoldier.set(sim.id[i], c); }
  }
  // Prepare profiles that may be used by a returning soldier arriving in a pod.
  const dropControllers = arrivalProfile ? profiles.map(controllerOf) : [];
  anyModel ||= dropControllers.some(Boolean);
  const skilled = (p: SoldierAi) => !!p.model && p.skills;
  sim.setSkillTeams((skilled(profiles[sideDefault[0]]) ? 1 : 0) | (skilled(profiles[sideDefault[1]]) ? 2 : 0));
  if (!anyModel) { sim.setInfantryController(null, 0); return null; }
  const only = controllers.size === 1 && !bySoldier.size ? [...controllers.values()][0] : null;
  const controller = only ?? new TeamController(sides, bySoldier, dropControllers.find(controller => controller !== null) ?? undefined);
  sim.setInfantryController(controller, (sides[0] ? 1 : 0) | (sides[1] ? 2 : 0));
  for (let i = 0; i < sim.used; i++) {
    const p = profiles[choice[i]];
    sim.setSoldierControlled(i, !!p.model);
    sim.skills[i] = skilled(p) ? ALL_SKILLS : 0;
  }
  if (arrivalProfile) sim.configureDrop = (slot, drop) => {
    const profile = arrivalProfile(drop);
    const picked = dropControllers[profile], id = sim.id[slot];
    if (picked && controller instanceof TeamController) controller.assign(id, picked);
    sim.setSoldierControlled(slot, !!picked);
    sim.skills[slot] = skilled(profiles[profile]) ? ALL_SKILLS : 0;
  };
  return controller;
}
