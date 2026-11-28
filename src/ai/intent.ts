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
import type { WorldObjectRef } from '../world-collision.ts';
import type { BattleSimulation } from '../simulation.ts';
import type { CoverAnchor } from '../cover.ts';
import { NO_WEAPON } from '../config.ts';

export interface Intent {
  aimAtWorld?: WorldObjectRef;
  moveTo: { x: number; z: number } | null; aimAt: number; fire: boolean; weapon?: number; jump?: boolean;
  /** Optional cover plan (sent only by controllers that propose cover slots). `moveTo` is then the slot's protected
   * point: the game walks there, hides (crouched when `crouch`), and when the weapon is nearly ready peeks (stands up in
   * place when `peekStand`, else steps to the peek point), fires, and hides again for the cooldown. One soldier per
   * slot: a slot another soldier holds is refused (the intent then plays as a plain move). */
  cover?: CoverIntent;
}
/** A cover slot: `anchor` indexes `terrain.cover.anchors`. `viaX/viaZ`: a corner to walk round first when the cover
 * itself stands between the soldier and its protected side. */
export interface CoverIntent { anchor: number; peekX: number; peekZ: number; crouch: boolean; peekStand: boolean; viaX?: number; viaZ?: number; spot?: CoverAnchor }
/** `anchor` of a plan on a spot the controller found itself (`spot`, e.g. from the shadow map) rather than a terrain
 * anchor. Spots are not claimed: the controller keeps its soldiers apart. The same plan is re-issued at the same point. */
export const SPOT_ANCHOR = 0x3fffffff;

/** What the simulation did with an intent; reported to the controller's observer for traces and checks. */
export type IntentEventKind =
  | 'arrived' | 'blocked' | 'fired' | 'shotBlockedTerrain' | 'shotBlockedFriendly' | 'outOfRange' | 'holdFire'
  | 'jumped' | 'targetLost' | 'damaged' | 'died' | 'cleared'
  /** Cover plans: a phase change (`coverHide`, `coverPeek`) or the plan ending (`coverRelease`, detail = COVER_RELEASE). */
  | 'coverHide' | 'coverPeek' | 'coverRelease';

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
/** Cover plan phases: walking to the protected point, hidden there, peeking (exposed; may fire). */
export const COVER_APPROACH = 0, COVER_HIDE = 1, COVER_PEEK = 2;
/** Why a cover plan ended (the `coverRelease` event detail). */
export const COVER_RELEASE = { replaced: 0, dropped: 1, died: 2, cleared: 3, knocked: 4, destroyed: 5, expired: 6, laneBlocked: 7 } as const;
/** A plan lapses this many ticks after its last (re)issue; the slot reservation lapses this long without progress. */
export const COVER_PLAN_TICKS = 180, COVER_HOLD_TICKS = 90;

/** Per-slot intent storage (structure of arrays), owned by the simulation. */
export class IntentBuffer {
  readonly mode: Uint8Array;
  readonly x: Float64Array;
  readonly z: Float64Array;
  readonly target: Uint32Array;
  readonly worldTargets = new Map<number, WorldObjectRef>();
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
  // ---- Cover plan (unused unless a controller sends `cover`). ----
  /** Anchor index held, or -1. */
  readonly coverAnchor: Int32Array;
  /** Protected (hide) point and peek point. */
  readonly coverX: Float64Array; readonly coverZ: Float64Array; readonly peekX: Float64Array; readonly peekZ: Float64Array;
  /** Hide crouched; peek by standing up in place rather than stepping out. */
  readonly coverCrouch: Uint8Array; readonly peekStand: Uint8Array;
  /** Corner to pass on the approach (NaN = none, or already passed). */
  readonly viaX: Float64Array; readonly viaZ: Float64Array;
  readonly coverPhase: Uint8Array;
  /** Tick this anchor's plan began (kept while it is re-issued) and tick the current phase began. */
  readonly coverSince: Int32Array; readonly phaseAt: Int32Array;
  /** Plan expiry (renewed on re-issue) and reservation expiry (renewed by progress or by being in the slot). */
  readonly coverUntil: Int32Array; readonly claimUntil: Int32Array;
  /** Shots during the current peek; peeks in a row that ended without a shot. */
  readonly peekShots: Uint8Array; readonly peekFails: Uint8Array;
  /** Anchor -> slot that claimed it (-1 = free). Stale entries are filtered by `holderOf`. */
  claimant = new Int32Array(0);
  /** The spot held when `coverAnchor` is SPOT_ANCHOR. */
  readonly coverSpot: (CoverAnchor | null)[] = [];
  /** A cover plan was ever issued: gates every per-tick cover cost, so controllers without cover play exactly as before. */
  coverUsed = false;
  constructor(capacity: number) {
    this.jump = new Uint8Array(capacity);
    this.mode = new Uint8Array(capacity); this.x = new Float64Array(capacity); this.z = new Float64Array(capacity);
    this.target = new Uint32Array(capacity); this.fire = new Uint8Array(capacity); this.weapon = new Uint8Array(capacity).fill(NO_WEAPON);
    this.decidedAt = new Int32Array(capacity).fill(-1); this.stall = new Uint8Array(capacity);
    this.redecide = new Uint8Array(capacity); this.arrived = new Uint8Array(capacity); this.best = new Float32Array(capacity).fill(Infinity);
    this.coverAnchor = new Int32Array(capacity).fill(-1);
    this.coverX = new Float64Array(capacity); this.coverZ = new Float64Array(capacity); this.peekX = new Float64Array(capacity); this.peekZ = new Float64Array(capacity);
    this.coverCrouch = new Uint8Array(capacity); this.peekStand = new Uint8Array(capacity); this.coverPhase = new Uint8Array(capacity);
    this.viaX = new Float64Array(capacity).fill(NaN); this.viaZ = new Float64Array(capacity).fill(NaN);
    this.coverSince = new Int32Array(capacity); this.phaseAt = new Int32Array(capacity);
    this.coverUntil = new Int32Array(capacity); this.claimUntil = new Int32Array(capacity);
    this.peekShots = new Uint8Array(capacity); this.peekFails = new Uint8Array(capacity);
  }
  clear(i: number) {
    this.worldTargets.delete(i);
    this.jump[i] = 0;
    this.mode[i] = HOLD; this.target[i] = 0; this.fire[i] = 0; this.weapon[i] = NO_WEAPON; this.stall[i] = 0; this.redecide[i] = 0; this.arrived[i] = 0; this.best[i] = Infinity;
    this.decidedAt[i] = -1; this.releaseCover(i);
  }
  /** Slot holding anchor `a`, or -1. A holder that died, moved on or let its reservation lapse doesn't count. */
  holderOf(a: number, hp: ArrayLike<number>, tick: number) {
    const k = a >= 0 && a < this.claimant.length ? this.claimant[a] : -1;
    return k >= 0 && this.coverAnchor[k] === a && hp[k] > 0 && tick <= this.claimUntil[k] ? k : -1;
  }
  releaseCover(i: number) {
    const a = this.coverAnchor[i];
    if (a < 0) return false;
    if (a < this.claimant.length && this.claimant[a] === i) this.claimant[a] = -1;
    this.coverAnchor[i] = -1; this.coverSpot[i] = null; this.coverPhase[i] = COVER_APPROACH; this.peekShots[i] = this.peekFails[i] = 0;
    return true;
  }
  /** After the anchors are rebuilt (cover destroyed): a plan keeps its slot if an anchor stands at the same protected
   * point, else it ends. Returns the slots whose plans ended, in slot order. */
  remapCover(anchors: readonly { x: number; z: number }[], used: number) {
    const ended: number[] = [];
    if (!this.coverUsed) return ended;
    this.claimant = new Int32Array(anchors.length).fill(-1);
    for (let i = 0; i < used; i++) {
      if (this.coverAnchor[i] < 0 || this.coverAnchor[i] === SPOT_ANCHOR) continue;
      let found = -1;
      for (let a = 0; a < anchors.length; a++) if (Math.abs(anchors[a].x - this.coverX[i]) < 1e-6 && Math.abs(anchors[a].z - this.coverZ[i]) < 1e-6) { found = a; break; }
      if (found < 0 || this.claimant[found] >= 0) { this.coverAnchor[i] = -1; this.coverPhase[i] = COVER_APPROACH; this.peekShots[i] = this.peekFails[i] = 0; ended.push(i); continue; }
      this.coverAnchor[i] = found; this.claimant[found] = i;
    }
    return ended;
  }
  /** Stores an intent. Returns false when it ended a cover plan the soldier held (replaced, dropped, or the new slot was taken). */
  set(i: number, intent: Intent, tick: number, anchorCount = 0, hp?: ArrayLike<number>) {
    const move = intent.moveTo;
    if (move && Number.isFinite(move.x) && Number.isFinite(move.z)) {
      // A new waypoint resets progress tracking; re-issuing the same one keeps it.
      if (this.mode[i] !== MOVE || Math.abs(this.x[i] - move.x) > 1e-6 || Math.abs(this.z[i] - move.z) > 1e-6) { this.stall[i] = 0; this.arrived[i] = 0; this.best[i] = Infinity; }
      this.mode[i] = MOVE; this.x[i] = move.x; this.z[i] = move.z;
    } else { this.mode[i] = HOLD; this.stall[i] = 0; }
    if (intent.aimAtWorld && (intent.aimAtWorld.kind === 4 || intent.aimAtWorld.kind === 5) && Number.isSafeInteger(intent.aimAtWorld.id) && intent.aimAtWorld.id > 0) this.worldTargets.set(i, { ...intent.aimAtWorld });
    else this.worldTargets.delete(i);
    this.jump[i] = intent.jump === undefined ? 0 : intent.jump ? 2 : 1;
    this.target[i] = intent.aimAt > 0 ? intent.aimAt >>> 0 : 0;
    this.fire[i] = intent.fire ? 1 : 0;
    this.weapon[i] = intent.weapon !== undefined && intent.weapon >= 0 && intent.weapon < NO_WEAPON ? intent.weapon : NO_WEAPON;
    this.decidedAt[i] = tick; this.redecide[i] = 0;
    const cover = intent.cover;
    if (!cover && this.coverAnchor[i] < 0) return true;
    const spot = cover?.anchor === SPOT_ANCHOR && cover.spot ? cover.spot : null;
    if (cover && move && cover.anchor >= 0 && (cover.anchor < anchorCount || spot) && Number.isFinite(cover.peekX) && Number.isFinite(cover.peekZ)) {
      if (this.claimant.length < anchorCount) { const grown = new Int32Array(anchorCount).fill(-1); grown.set(this.claimant); this.claimant = grown; }
      const holder = hp && !spot ? this.holderOf(cover.anchor, hp, tick) : -1;
      if (holder >= 0 && holder !== i) { const had = this.releaseCover(i); return !had; }
      const same = this.coverAnchor[i] === cover.anchor && (!spot || Math.abs(this.coverX[i] - move.x) < 1e-6 && Math.abs(this.coverZ[i] - move.z) < 1e-6);
      if (!same) {
        this.releaseCover(i);
        this.coverAnchor[i] = cover.anchor; if (!spot) this.claimant[cover.anchor] = i; this.coverSpot[i] = spot; this.coverPhase[i] = COVER_APPROACH;
        this.coverSince[i] = this.phaseAt[i] = tick; this.claimUntil[i] = tick + COVER_HOLD_TICKS; this.coverUsed = true;
        this.coverX[i] = move.x; this.coverZ[i] = move.z; this.peekShots[i] = this.peekFails[i] = 0;
        const via = cover.viaX !== undefined && cover.viaZ !== undefined && Number.isFinite(cover.viaX) && Number.isFinite(cover.viaZ);
        this.viaX[i] = via ? cover.viaX! : NaN; this.viaZ[i] = via ? cover.viaZ! : NaN;
      } else {
        if (!spot) this.claimant[cover.anchor] = i;
        // Re-issued while hidden or peeking: the phase loop owns the waypoint, so the walker stays put.
        if (this.coverPhase[i] === COVER_PEEK && !this.peekStand[i]) { this.x[i] = this.peekX[i]; this.z[i] = this.peekZ[i]; }
        else { this.x[i] = this.coverX[i]; this.z[i] = this.coverZ[i]; }
      }
      this.peekX[i] = cover.peekX; this.peekZ[i] = cover.peekZ; this.coverCrouch[i] = cover.crouch ? 1 : 0; this.peekStand[i] = cover.peekStand ? 1 : 0;
      this.coverUntil[i] = tick + COVER_PLAN_TICKS;
      return true;
    }
    return !this.releaseCover(i);
  }
  read(i: number): Intent {
    const intent: Intent = { aimAtWorld: this.worldTargets.get(i), moveTo: this.mode[i] === MOVE ? { x: this.x[i], z: this.z[i] } : null, aimAt: this.target[i], fire: !!this.fire[i] };
    if (this.weapon[i] !== NO_WEAPON) intent.weapon = this.weapon[i];
    if (this.coverAnchor[i] >= 0) {
      intent.moveTo = { x: this.coverX[i], z: this.coverZ[i] };
      intent.cover = { anchor: this.coverAnchor[i], peekX: this.peekX[i], peekZ: this.peekZ[i], crouch: !!this.coverCrouch[i], peekStand: !!this.peekStand[i] };
      if (this.coverSpot[i]) intent.cover.spot = this.coverSpot[i]!;
      if (Number.isFinite(this.viaX[i])) { intent.cover.viaX = this.viaX[i]; intent.cover.viaZ = this.viaZ[i]; }
    }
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
