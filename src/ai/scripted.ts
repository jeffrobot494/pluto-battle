/**
 * Scripted infantry controller: follows a per-soldier list of steps through the same intent interface the model uses.
 * Used for scenario opponents and for validating a scenario's geometry before any weights exist.
 */
import type { BattleSimulation } from '../simulation.ts';
import type { InfantryController, Intent } from './intent.ts';

/** A condition evaluated against the live battle. Names refer to scenario soldier names. */
export type Condition =
  | { tick: number }
  | { beforeTick: number }
  | { arrived: true }
  | { distanceBelow: [string, string, number] }
  | { distanceAbove: [string, string, number] }
  | { lineOfSight: [string, string] }
  | { noLineOfSight: [string, string] }
  | { dead: string }
  | { alive: string }
  | { any: Condition[] }
  | { all: Condition[] };

export interface ScriptStep {
  label?: string;
  /** Waypoint to walk to; omit (or `hold: true`) to stand still. */
  moveTo?: [number, number];
  hold?: boolean;
  /** Soldier name, 'nearest' (nearest living enemy), or omitted for no target. */
  aimAt?: string;
  fire?: boolean;
  /** The step lasts until this holds (the last step lasts forever). Omitted = until arrived (moves) or forever (holds). */
  until?: Condition;
}

export interface NameTable { idOf(name: string): number | undefined; nameOf(id: number): string | undefined }

const MUZZLE = 0.7;

export function slotOfName(sim: BattleSimulation, names: NameTable, name: string) {
  const id = names.idOf(name);
  return id === undefined ? -1 : sim.byId.get(id) ?? -1;
}

/** Line of fire between two soldiers' muzzles, ignoring other soldiers. */
export function clearLine(sim: BattleSimulation, a: number, b: number) {
  return sim.collision.hasLineOfSight(sim.x[a], sim.y[a] + MUZZLE, sim.z[a], sim.x[b], sim.y[b] + MUZZLE, sim.z[b]);
}

export function nearestEnemy(sim: BattleSimulation, slot: number) {
  let best = -1, bestD = Infinity;
  for (let j = 0; j < sim.used; j++) {
    if (sim.hp[j] <= 0 || sim.team[j] === sim.team[slot]) continue;
    const d = (sim.x[j] - sim.x[slot]) ** 2 + (sim.z[j] - sim.z[slot]) ** 2;
    if (d < bestD) { bestD = d; best = j; }
  }
  return best;
}

export function evaluate(sim: BattleSimulation, names: NameTable, c: Condition, self = -1, waypoint?: [number, number]): boolean {
  const slot = (n: string) => slotOfName(sim, names, n);
  const dist = (a: string, b: string) => {
    const i = slot(a), j = slot(b);
    return i < 0 || j < 0 ? Infinity : Math.hypot(sim.x[i] - sim.x[j], sim.z[i] - sim.z[j]);
  };
  if ('tick' in c) return sim.tick >= c.tick;
  if ('beforeTick' in c) return sim.tick < c.beforeTick;
  // Uses the game's own arrival flag, so a script step ends exactly when the execution layer reports `arrived`.
  if ('arrived' in c) return self >= 0 && !!waypoint && !!sim.intents.arrived[self] && Math.hypot(sim.intents.x[self] - waypoint[0], sim.intents.z[self] - waypoint[1]) < 1e-6;
  if ('distanceBelow' in c) return dist(c.distanceBelow[0], c.distanceBelow[1]) < c.distanceBelow[2];
  if ('distanceAbove' in c) { const d = dist(c.distanceAbove[0], c.distanceAbove[1]); return d !== Infinity && d > c.distanceAbove[2]; }
  if ('lineOfSight' in c || 'noLineOfSight' in c) {
    const [a, b] = 'lineOfSight' in c ? c.lineOfSight : c.noLineOfSight, i = slot(a), j = slot(b);
    const seen = i >= 0 && j >= 0 && sim.hp[i] > 0 && sim.hp[j] > 0 && clearLine(sim, i, j);
    return 'lineOfSight' in c ? seen : !seen;
  }
  if ('dead' in c) { const i = slot(c.dead); return i < 0 || sim.hp[i] <= 0; }
  if ('alive' in c) { const i = slot(c.alive); return i >= 0 && sim.hp[i] > 0; }
  if ('any' in c) return c.any.some(x => evaluate(sim, names, x, self, waypoint));
  if ('all' in c) return c.all.every(x => evaluate(sim, names, x, self, waypoint));
  throw new Error(`Unknown condition ${JSON.stringify(c)}`);
}

export class ScriptedController implements InfantryController {
  readonly name = 'scripted';
  readonly decisionInterval: number;
  readonly scripts = new Map<number, ScriptStep[]>();
  readonly cursor = new Map<number, number>();
  readonly names: NameTable;
  /** Fallback for soldiers without a script: hold and shoot the nearest enemy. */
  static readonly DEFAULT: ScriptStep[] = [{ hold: true, aimAt: 'nearest', fire: true }];
  constructor(names: NameTable, decisionInterval = 6) { this.names = names; this.decisionInterval = decisionInterval; }

  assign(id: number, steps: ScriptStep[]) { this.scripts.set(id, steps); this.cursor.set(id, 0); }
  stepOf(id: number) { const steps = this.scripts.get(id) ?? ScriptedController.DEFAULT; return steps[Math.min(this.cursor.get(id) ?? 0, steps.length - 1)]; }

  decide(sim: BattleSimulation, id: number): Intent {
    const steps = this.scripts.get(id) ?? ScriptedController.DEFAULT, slot = sim.byId.get(id)!;
    let n = this.cursor.get(id) ?? 0;
    while (n < steps.length - 1) {
      const s = steps[n], until = s.until ?? (s.moveTo && !s.hold ? { arrived: true as const } : null);
      if (!until || !evaluate(sim, this.names, until, slot, s.moveTo)) break;
      n++;
    }
    this.cursor.set(id, n);
    const s = steps[n];
    let aim = 0;
    if (s.aimAt === 'nearest') { const j = nearestEnemy(sim, slot); aim = j >= 0 ? sim.id[j] : 0; }
    else if (s.aimAt) { const j = slotOfName(sim, this.names, s.aimAt); aim = j >= 0 && sim.hp[j] > 0 ? sim.id[j] : 0; }
    return { moveTo: s.moveTo && !s.hold ? { x: s.moveTo[0], z: s.moveTo[1] } : null, aimAt: aim, fire: !!s.fire };
  }
}
