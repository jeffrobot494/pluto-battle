/**
 * The infantry controller boundary (see ai/README.md). A controller decides; the simulation executes.
 *
 * `decide(battlefield, soldierId)` returns `{ moveTo, aimAt, fire }`:
 * - `moveTo`: a short waypoint on reachable ground, or null to hold position.
 * - `aimAt`: the stable soldier ID to track (0 = none). The game follows the live target between decisions.
 * - `fire`: whether to pull the trigger when the game's weapon, range, terrain, friendly-blocking and cooldown rules allow.
 * - `weapon` (optional): the weapon to fire (WEAPON_ID). Left out, or not carried (a spent rocket), the game picks as it
 *   always has (`selectWeapon`), so controllers that never name one behave exactly as before.
 *
 * Controllers must be deterministic: no Math.random, no wall-clock time. Ties break on stable order.
 */
import type { BattleSimulation } from '../simulation.ts';
import { NO_WEAPON } from '../config.ts';

export interface Intent { moveTo: { x: number; z: number } | null; aimAt: number; fire: boolean; weapon?: number; jump?: boolean }

/** What the simulation did with an intent; reported to the controller's observer for traces and checks. */
export type IntentEventKind =
  | 'arrived' | 'blocked' | 'fired' | 'shotBlockedTerrain' | 'shotBlockedFriendly' | 'outOfRange' | 'holdFire'
  | 'jumped' | 'targetLost' | 'damaged' | 'died' | 'cleared';

export interface InfantryController {
  readonly name: string;
  /** Ticks between scheduled decisions (staggered by soldier ID). */
  readonly decisionInterval: number;
  /** Called once per tick before any decision that tick, from a consistent tick boundary (before movement). */
  prepare?(sim: BattleSimulation): void;
  decide(sim: BattleSimulation, soldierId: number): Intent;
}

/** Receives every executed-intent event and every hit, for traces, scorecards and checks. */
export interface InfantryObserver {
  event(sim: BattleSimulation, slot: number, kind: IntentEventKind, detail?: number): void;
  /** Soldier `shooter` (slot, or -1 for explosions/vehicles) queued `damage` on soldier `victim` (slot). */
  hit?(sim: BattleSimulation, shooter: number, victim: number, damage: number, weapon: number): void;
  decided?(sim: BattleSimulation, slot: number, intent: Intent): void;
}

export const HOLD = 0, MOVE = 1;

/** Per-slot intent storage (structure of arrays), owned by the simulation. */
export class IntentBuffer {
  readonly mode: Uint8Array;
  readonly x: Float64Array;
  readonly z: Float64Array;
  readonly target: Uint32Array;
  readonly fire: Uint8Array;
  /** Weapon the intent asks for (NO_WEAPON = the game chooses). */
  readonly weapon: Uint8Array;
  /** 0 = legacy automatic hopping, 1 = walk/hold, 2 = explicit jump. */
  readonly jump: Uint8Array;
  /** Tick of the decision that produced the current intent (-1 = none yet). */
  readonly decidedAt: Int32Array;
  /** Consecutive ticks the move got no closer to the waypoint than its best so far. */
  readonly stall: Uint8Array;
  /** Ask for a decision at the next available slot (blocked waypoint, dead target). */
  /** Asks for an early decision: 1 = blocked walker, 2 = target lost (served first). */
  readonly redecide: Uint8Array;
  readonly arrived: Uint8Array;
  /** Closest distance to the current waypoint reached so far. */
  readonly best: Float32Array;
  constructor(capacity: number) {
    this.jump = new Uint8Array(capacity);
    this.mode = new Uint8Array(capacity); this.x = new Float64Array(capacity); this.z = new Float64Array(capacity);
    this.target = new Uint32Array(capacity); this.fire = new Uint8Array(capacity); this.weapon = new Uint8Array(capacity).fill(NO_WEAPON);
    this.decidedAt = new Int32Array(capacity).fill(-1); this.stall = new Uint8Array(capacity);
    this.redecide = new Uint8Array(capacity); this.arrived = new Uint8Array(capacity); this.best = new Float32Array(capacity).fill(Infinity);
  }
  clear(i: number) {
    this.jump[i] = 0; this.mode[i] = HOLD; this.target[i] = 0; this.fire[i] = 0; this.weapon[i] = NO_WEAPON; this.stall[i] = 0; this.redecide[i] = 0; this.arrived[i] = 0; this.best[i] = Infinity;
    this.decidedAt[i] = -1;
  }
  set(i: number, intent: Intent, tick: number) {
    const move = intent.moveTo;
    if (move && Number.isFinite(move.x) && Number.isFinite(move.z)) {
      // A new waypoint resets progress tracking; re-issuing the same one keeps it.
      if (this.mode[i] !== MOVE || Math.abs(this.x[i] - move.x) > 1e-6 || Math.abs(this.z[i] - move.z) > 1e-6) { this.stall[i] = 0; this.arrived[i] = 0; this.best[i] = Infinity; }
      this.mode[i] = MOVE; this.x[i] = move.x; this.z[i] = move.z;
    } else { this.mode[i] = HOLD; this.stall[i] = 0; }
    this.jump[i] = intent.jump === undefined ? 0 : intent.jump ? 2 : 1;
    this.target[i] = intent.aimAt > 0 ? intent.aimAt >>> 0 : 0;
    this.fire[i] = intent.fire ? 1 : 0;
    this.weapon[i] = intent.weapon !== undefined && intent.weapon >= 0 && intent.weapon < NO_WEAPON ? intent.weapon : NO_WEAPON;
    this.decidedAt[i] = tick; this.redecide[i] = 0;
  }
  read(i: number): Intent {
    const intent: Intent = { moveTo: this.mode[i] === MOVE ? { x: this.x[i], z: this.z[i] } : null, aimAt: this.target[i], fire: !!this.fire[i] };
    if (this.weapon[i] !== NO_WEAPON) intent.weapon = this.weapon[i];
    if (this.jump[i]) intent.jump = this.jump[i] === 2;
    return intent;
  }
}

/** Dispatches to per-soldier controllers (the runner assigns scripted and model controllers by soldier). */
export class ControllerRouter implements InfantryController {
  readonly name = 'router';
  readonly decisionInterval: number;
  readonly byId = new Map<number, InfantryController>();
  readonly fallback: InfantryController;
  readonly members: InfantryController[];
  constructor(fallback: InfantryController, others: InfantryController[] = []) {
    this.fallback = fallback; this.members = [fallback, ...others.filter(c => c !== fallback)];
    this.decisionInterval = fallback.decisionInterval;
  }
  assign(id: number, controller: InfantryController) { this.byId.set(id, controller); if (!this.members.includes(controller)) this.members.push(controller); }
  controllerOf(id: number) { return this.byId.get(id) ?? this.fallback; }
  prepare(sim: BattleSimulation) { for (const c of this.members) c.prepare?.(sim); }
  decide(sim: BattleSimulation, id: number) { return this.controllerOf(id).decide(sim, id); }
  intervalOf(id: number) { return this.controllerOf(id).decisionInterval; }
}
