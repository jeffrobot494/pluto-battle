/**
 * Infantry control for ordinary battles: each side is either the game's built-in (legacy) behaviour or a model.
 * Soldiers spawned mid-battle follow their side, because the choice is made per team rather than per soldier.
 */
import type { BattleSimulation } from '../simulation.ts';
import type { InfantryController } from './intent.ts';
import { ModelController } from './model-controller.ts';
import type { Model } from './model.ts';

/** Routes each soldier to its team's controller. */
export class TeamController implements InfantryController {
  readonly name: string;
  readonly decisionInterval: number;
  readonly sides: [InfantryController | null, InfantryController | null];
  constructor(sides: [InfantryController | null, InfantryController | null]) {
    this.sides = sides;
    const any = sides[0] ?? sides[1];
    if (!any) throw new Error('TeamController needs at least one side');
    this.decisionInterval = any.decisionInterval;
    this.name = sides.map(s => s?.name ?? 'legacy').join(' | ');
  }
  prepare(sim: BattleSimulation) { this.sides[0]?.prepare?.(sim); if (this.sides[1] !== this.sides[0]) this.sides[1]?.prepare?.(sim); }
  decide(sim: BattleSimulation, id: number) {
    const slot = sim.byId.get(id), side = slot === undefined ? null : this.sides[sim.team[slot]];
    return (side ?? (this.sides[0] ?? this.sides[1])!).decide(sim, id);
  }
}

/** Installs the chosen models (null = legacy) on a fresh battle. Returns the controller, or null for all-legacy. */
export function installSideModels(sim: BattleSimulation, models: readonly [Model | null, Model | null]) {
  const [a, b] = models;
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
