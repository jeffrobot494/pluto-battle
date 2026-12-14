import { VEHICLE_TYPES } from '../vehicle-types.ts';
import { ballisticsFor, estimatedHitFraction } from '../projectiles.ts';
/**
 * The battlefield snapshot and per-soldier observation. The shared part (threat map, team counts) is rebuilt from
 * every living unit at decision time; each soldier then pulls exact details on nearby enemies and allies from the
 * spatial grid and measures a bounded list of complete candidate actions. The model only scores what is listed here.
 */
import type { BattleSimulation } from '../simulation.ts';
import type { CoverAnchor, CoverObject } from '../cover.ts';
import { shadowMapOf } from './shadow-map.ts';
import { CONFIG, NO_WEAPON, WEAPONS, WEAPON_ID } from '../config.ts';
import { FEATURE_COUNT, FEATURE_INDEX, HORIZON, kindFeature, type CandidateKind } from './features.ts';
import type { AssetOpportunity } from '../asset-seeking.ts';
import { JUMPJET_BIT } from '../equipment.ts';
import { JUMPJET_FLIGHT_TIME, jumpPoint } from '../jumpjets.ts';
import { COVER_APPROACH, MOVE, SPOT_ANCHOR, type CoverIntent } from './intent.ts';
import { Commander, type CommanderConfig } from './commander.ts';

const MUZZLE = 0.7;
/** Allies a soldier weighs for crowding, screening and lanes: the nearest `LOCAL_ALLIES` within `ALLY_RADIUS` (physical
 * neighbours). Enemies are never limited: every soldier knows every enemy (see gather). */
const LOCAL_ALLIES = 8, ALLY_RADIUS = 6;
const RING = [{ r: 1.8, n: 8, phase: 0 }, { r: 3.0, n: 8, phase: Math.PI / 8 }];
const THREAT_CELL = 2, THREAT_REFRESH = 6;
const F = (name: string) => FEATURE_INDEX.get(name)!;
const I = {
  hp: F('hp'), recentDamage: F('recentDamage'), cooldown: F('cooldown'), outranged: F('outranged'), enemyShare: F('enemyShare'), alliesNear: F('alliesNear'),
  travelTime: F('travelTime'), fires: F('fires'), shotNow: F('shotNow'), shotFromDest: F('shotFromDest'), rangeRatio: F('rangeRatio'),
  damageShare: F('damageShare'), timeToShot: F('timeToShot'), targetThreat: F('targetThreat'), exposureNow: F('exposureNow'),
  exposureDest: F('exposureDest'), exposureRoute: F('exposureRoute'), threatCut: F('threatCut'), coverDest: F('coverDest'),
  friendlyInLane: F('friendlyInLane'), elevation: F('elevation'), farThreat: F('farThreat'), isCurrent: F('isCurrent'), progress: F('progress'),
  closingThreat: F('closingThreat'), strengthShare: F('strengthShare'), hpEdge: F('hpEdge'), routeProgress: F('routeProgress'), stalled: F('stalled'), shotLead: F('shotLead'),
  hpVsAllies: F('hpVsAllies'), screened: F('screened'),
  squadOdds: F('squadOdds'), lineOver: F('lineOver'), lineProgress: F('lineProgress'), squadPress: F('squadPress'), squadFallBack: F('squadFallBack'),
  autoWeapon: F('autoWeapon'), trained: F('trained'), nearestSpacing: F('nearestSpacing'), spacingNow: F('spacingNow'), nearestReach: F('nearestReach'), blastExtra: F('blastExtra'), blastAllies: F('blastAllies'),
  slotHidden: F('slotHidden'), slotFlank: F('slotFlank'), slotDurability: F('slotDurability'), slotBlast: F('slotBlast'), slotCrowd: F('slotCrowd'),
  coverIdle: F('coverIdle'), rocketIncoming: F('rocketIncoming'), inSlot: F('inSlot'), tradeLoss: F('tradeLoss'),
};
/** Cover spots (v7): at most SLOT_COUNT offered, from within SLOT_RADIUS first; cover objects are indexed in SLOT_CELL
 * buckets. SLOT_FLANK: enemies more than its angle off a spot's protected side are on its blind side. */
const SLOT_COUNT = 6, SLOT_RADIUS = 12, SLOT_CELL = 4, SLOT_FLANK = Math.cos(50 * Math.PI / 180);
/**
 * Cover spots (v7): every spot the shadow map finds that hides from some of the fire is offered, priced by its features
 * (slotHidden, slotFlank, ...); the weights decide, nothing filters. Up to SLOT_EVAL nearest are measured; with none
 * within SLOT_RADIUS the search widens to SLOT_FAR.
 */
const SLOT_EVAL = 12, SLOT_FAR = 24;
/** Allies keep this far apart on shadow spots. */
const SPOT_GAP = 0.7;
/** With long shots (whose reach puts nearly every soldier in danger) only standing in the open is withdrawn: moving up
 * or across to better shots stays open to the scores, which charge the walk through exposureRoute. */
/** A side-peek slot hides this far (u) short of the peek point when that spot is as hidden as the anchor. */
const SIDE_HIDE = 0.7;
/** Highest point of a crouched body that a shooter aims at (the 0.95 aim point scaled by crouched stature). */
const CROUCH_TOP = 0.95 * (CONFIG.soldier.height - 0.47) / CONFIG.soldier.height;
/** Share of a peeking soldier enemies can hit, against lanes that see it whole (simulation.fitPeek fits each peek to its
 * target): leaning round an edge, or risen over low cover with head and shoulders showing. Measured: see v7 notes. */
const LEAN_SHOWS = 0.3, RISE_SHOWS = 0.3;
const WEAPON_FEATURE = ['wpnRifle', 'wpnHeavy', 'wpnSniper', 'wpnShotgun', 'wpnRocket'].map(F);
/** Per-soldier training flags, set on every option (by WEAPON_ID; the heavy laser is a developer fixture with no skill). */
const TRAINED_FEATURE = [F('trainedRifle'), -1, F('trainedSniper'), F('trainedShotgun'), F('trainedRocket')];
/** Strength map: a soldier counts at points it could fire on within ENGAGE_LEAD seconds of walking (reach + speed × lead); the horizon, so it agrees with closingThreat. */
const ENGAGE_LEAD = HORIZON;

export interface Candidate {
  kind: CandidateKind; move: boolean; x: number; z: number; fire: boolean;
  /** Weapon it fires (NO_WEAPON when it does not), and whether that is the game's own pick (the intent then names none). */
  weapon: number; auto: boolean;
  /** Raw (unscaled) feature values in registry order (features.ts). */
  raw: Float64Array;
  /** Short human note for traces, e.g. "cover W 1.8u". */
  note: string;
  /** coverSlot options: the slot plan sent with the intent. */
  cover?: CoverIntent;
  /** Soldier ID to aim at instead of the observation's target (a slot whose peek sees another enemy). */
  aimAt?: number;
  opportunity?: AssetOpportunity;
}
export interface RuledOut { kind: CandidateKind; reason: string; x?: number; z?: number }
export interface Observation {
  tick: number; slot: number; id: number; team: number; x: number; z: number; hp: number;
  target: number; targetId: number; enemies: number[]; allies: number[];
  candidates: Candidate[]; ruledOut: RuledOut[];
}

/** Per-soldier memory the observation needs across decisions (kept by the controller). */
export interface SoldierMemory { recentDamage: Float64Array; lastHp: Float64Array; lastKind: Int8Array }

export const COMBAT_OBSERVATION_VERSION = 2;

export interface ObservationCost { shared: number; candidates: number; raycasts: number; decisions: number; wideScans: number; cells: number }

const DIRS = ['E', 'NE', 'N', 'NW', 'W', 'SW', 'S', 'SE'];
const dirName = (dx: number, dz: number) => DIRS[((Math.round(Math.atan2(dz, dx) / (Math.PI / 4)) % 8) + 8) % 8];

/** What the observation builds beyond the original set; enabled per weight file so older weights see exactly what they were written for. */
export interface ObservationOptions {
  strength?: boolean; fallBack?: boolean;
  /** Weapons the model carries a skill for (bit per WEAPON_ID). Soldiers trained in one get weapon choices; 0 = none, as before. */
  skillWeapons?: number;
  /** Commander layer settings (absent: none); `toLine` adds its candidates. */
  commander?: CommanderConfig | null; toLine?: boolean;
  /** Propose coverSlot candidates and measure the cover features (weights naming kindCoverSlot). */
  coverSlots?: boolean;
  /** Long shots count (v7): guns reach range * longShot, and beyond the effective range a shot's damage (ours and theirs)
   * falls off as the hit chance does, (range / d)^2. Within the effective range nothing changes. */
  longShots?: boolean;
}

export class Battlefield {
  readonly sim: BattleSimulation;
  readonly options: ObservationOptions;
  /** Shared threat map: for team t, the best enemy DPS whose weapon reaches each cell center (no lane test), summed over enemies. */
  readonly threat: [Float32Array, Float32Array];
  /** Strength maps, indexed by the team that owns the soldiers: summed DPS and summed HP of soldiers who could engage each cell soon. */
  readonly engageDps: [Float32Array, Float32Array];
  readonly engageHp: [Float32Array, Float32Array];
  readonly columns: number; readonly rows: number;
  private refreshedAt = -Infinity;
  aliveShare: [number, number] = [0.5, 0.5];
  readonly commander: Commander | null;
  readonly cost: ObservationCost = { shared: 0, candidates: 0, raycasts: 0, decisions: 0, wideScans: 0, cells: 0 };
  profile = false;
  // Scratch
  private readonly enemies: number[] = []; private enemyD2 = new Float64Array(0);
  private readonly allyBuf = new Int32Array(LOCAL_ALLIES); private readonly allyDist = new Float64Array(LOCAL_ALLIES);
  private allyCount = 0;
  private reach = new Float64Array(0);
  /** Where each soldier stood when the map was last built (so nearby enemies can be subtracted exactly). */
  private readonly snapX: Float64Array; private readonly snapZ: Float64Array; private readonly snapReach: Float64Array; private readonly mapped: Uint8Array;
  /** Cover anchor buckets (SLOT_CELL grid), rebuilt when the anchors change. */
  private anchorRevision = -1; private anchorBuckets: number[][] = []; private anchorColumns = 0; private anchorRows = 0;
  /** Cover object by ID (rebuilt with the anchor buckets; objects are replaced only by a reindex, which rebuilds anchors). */
  private coverById = new Map<number, CoverObject>();

  constructor(sim: BattleSimulation, options: ObservationOptions = {}) {
    this.sim = sim; this.options = options;
    this.commander = options.commander ? new Commander(sim, options.commander) : null;
    this.columns = Math.ceil(sim.terrain.halfWidth * 2 / THREAT_CELL); this.rows = Math.ceil(sim.terrain.halfDepth * 2 / THREAT_CELL);
    const cells = this.columns * this.rows;
    this.threat = [new Float32Array(cells), new Float32Array(cells)];
    this.engageDps = [new Float32Array(cells), new Float32Array(cells)]; this.engageHp = [new Float32Array(cells), new Float32Array(cells)];
    const n = sim.hp.length;
    this.snapX = new Float64Array(n); this.snapZ = new Float64Array(n); this.snapReach = new Float64Array(n); this.mapped = new Uint8Array(n);
  }

  /** Rebuilds the shared summaries (every THREAT_REFRESH ticks). Called from the tick boundary before movement. */
  refresh() {
    const sim = this.sim;
    if (sim.tick - this.refreshedAt < THREAT_REFRESH) return;
    const start = this.profile ? performance.now() : 0;
    this.refreshedAt = sim.tick;
    this.threat[0].fill(0); this.threat[1].fill(0);
    if (this.options.strength) for (const m of [...this.engageDps, ...this.engageHp]) m.fill(0);
    const alive = [0, 0], hw = sim.terrain.halfWidth, hd = sim.terrain.halfDepth;
    this.mapped.fill(0);
    for (let e = 0; e < sim.used; e++) {
      if (sim.hp[e] <= 0) continue;
      if (sim.vehicles.ride[e] >= 0 && VEHICLE_TYPES[sim.vehicles.type[sim.vehicles.ride[e]]].ridersHidden || sim.vehicles.awaitingEjection[e]) continue;
      alive[sim.team[e]]++;
      // Long-shot models map fire out to long-shot reach, at its hit chance (longDpsFor); others to effective range.
      const reach = this.options.longShots ? sim.longestReach(e) : sim.longestRange(e);
      if (reach <= 0) continue;
      this.mapped[e] = 1; this.snapX[e] = sim.x[e]; this.snapZ[e] = sim.z[e]; this.snapReach[e] = reach;
      const grid = this.threat[1 - sim.team[e]], ex = sim.x[e], ez = sim.z[e];
      const c0 = Math.max(0, Math.floor((ex - reach + hw) / THREAT_CELL)), c1 = Math.min(this.columns - 1, Math.floor((ex + reach + hw) / THREAT_CELL));
      const r0 = Math.max(0, Math.floor((ez - reach + hd) / THREAT_CELL)), r1 = Math.min(this.rows - 1, Math.floor((ez + reach + hd) / THREAT_CELL));
      for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
        const cx = (c + 0.5) * THREAT_CELL - hw, cz = (r + 0.5) * THREAT_CELL - hd, d = Math.hypot(cx - ex, cz - ez);
        if (d <= reach) grid[r * this.columns + c] += this.mapDps(e, d);
      }
      if (!this.options.strength) continue;
      // Strength: the DPS of the soldier's longest weapon and its HP over every cell within reach + lead.
      const far = sim.longestRange(e) + sim.speedOf(e) * ENGAGE_LEAD, team = sim.team[e], dps = dpsFor(sim, e, sim.longestRange(e)), hp = sim.hp[e], ed = this.engageDps[team], eh = this.engageHp[team];
      const s0 = Math.max(0, Math.floor((ex - far + hw) / THREAT_CELL)), s1 = Math.min(this.columns - 1, Math.floor((ex + far + hw) / THREAT_CELL));
      const t0 = Math.max(0, Math.floor((ez - far + hd) / THREAT_CELL)), t1 = Math.min(this.rows - 1, Math.floor((ez + far + hd) / THREAT_CELL));
      const far2 = far * far;
      for (let r = t0; r <= t1; r++) {
        const cz = (r + 0.5) * THREAT_CELL - hd - ez, dz2 = cz * cz;
        for (let c = s0; c <= s1; c++) {
          const cx = (c + 0.5) * THREAT_CELL - hw - ex;
          if (cx * cx + dz2 <= far2) { const k = r * this.columns + c; ed[k] += dps; eh[k] += hp; }
        }
      }
    }
    // Enclosed riders contribute the mounted hull and cannon once.
    const fleet = sim.vehicles;
    for (const v of fleet.controlled) {
      const kind = VEHICLE_TYPES[fleet.type[v]], gun = kind.turret;
      if (!kind.ridersHidden || !gun) continue;
      const team = fleet.team[v], ex = fleet.x[v], ez = fleet.z[v], reach = sim.tuning[gun.range];
      const dps = fleet.operational(v) ? sim.tuning[gun.damage] / sim.tuning[gun.interval] : 0;
      for (let role = 0; role < fleet.seatCount(v); role++) if (fleet.seat(v, role) >= 0) alive[team]++;
      const far = reach + sim.tuning[kind.drive?.speed ?? 'walkerSpeed'] * sim.movementScale * ENGAGE_LEAD;
      for (let r = Math.max(0, Math.floor((ez - far + hd) / THREAT_CELL)); r <= Math.min(this.rows - 1, Math.floor((ez + far + hd) / THREAT_CELL)); r++) {
        for (let c = Math.max(0, Math.floor((ex - far + hw) / THREAT_CELL)); c <= Math.min(this.columns - 1, Math.floor((ex + far + hw) / THREAT_CELL)); c++) {
          const d = Math.hypot((c + 0.5) * THREAT_CELL - hw - ex, (r + 0.5) * THREAT_CELL - hd - ez), k = r * this.columns + c;
          if (d <= reach) this.threat[1 - team][k] += dps;
          if (this.options.strength && d <= far) { this.engageDps[team][k] += dps; this.engageHp[team][k] += fleet.hp[v]; }
        }
      }
    }
    const total = alive[0] + alive[1] || 1;
    this.aliveShare = [alive[1] / total, alive[0] / total];
    this.commander?.refresh();
    if (this.profile) this.cost.shared += performance.now() - start;
  }

  private mapDps(e: number, d: number) { return this.options.longShots ? longDpsFor(this.sim, e, d) : dpsFor(this.sim, e, d); }

  private cellOf(x: number, z: number) {
    const c = Math.max(0, Math.min(this.columns - 1, Math.floor((x + this.sim.terrain.halfWidth) / THREAT_CELL)));
    const r = Math.max(0, Math.min(this.rows - 1, Math.floor((z + this.sim.terrain.halfDepth) / THREAT_CELL)));
    return [c, r];
  }
  cellCenter(x: number, z: number) {
    const [c, r] = this.cellOf(x, z);
    return [(c + 0.5) * THREAT_CELL - this.sim.terrain.halfWidth, (r + 0.5) * THREAT_CELL - this.sim.terrain.halfDepth];
  }
  /** Square-law share of local strength for `team` at a point (0.5 = even; 1 when no enemy could engage it). */
  strengthShare(team: number, x: number, z: number) {
    const [c, r] = this.cellOf(x, z), k = r * this.columns + c;
    const own = this.engageDps[team][k] * this.engageHp[team][k], them = this.engageDps[1 - team][k] * this.engageHp[1 - team][k];
    return own + them > 0 ? own / (own + them) : 1;
  }
  threatAt(team: number, x: number, z: number) {
    const [c, r] = this.cellOf(x, z);
    return this.threat[team][r * this.columns + c];
  }

  /** Every living, unsmoked enemy (nearest first) and the nearest LOCAL_ALLIES allies within ALLY_RADIUS. */
  private gather(i: number) {
    const sim = this.sim, grid = sim.grid, x = sim.x[i], z = sim.z[i], team = sim.team[i];
    this.allyCount = 0; this.allyDist.fill(Infinity);
    const allyCounts = grid.teamCounts[team], ally2 = ALLY_RADIUS * ALLY_RADIUS;
    const ac0 = grid.column(x - ALLY_RADIUS), ac1 = grid.column(x + ALLY_RADIUS), ar0 = grid.row(z - ALLY_RADIUS), ar1 = grid.row(z + ALLY_RADIUS);
    for (let r = ar0; r <= ar1; r++) for (let c = ac0; c <= ac1; c++) {
      const cell = r * grid.columns + c;
      this.cost.cells++;
      if (!allyCounts[cell]) continue;
      for (let j = grid.heads[cell]; j >= 0; j = grid.next[j]) {
        if (j === i || sim.hp[j] <= 0 || sim.team[j] !== team) continue;
        insert(this.allyBuf, this.allyDist, LOCAL_ALLIES, j, (sim.x[j] - x) ** 2 + (sim.z[j] - z) ** 2, ally2);
      }
    }
    // Enemies: every living, unsmoked enemy on the map, nearest first. Awareness is the same for every soldier and every
    // AI; which of them matter (reach, sight) is decided per option from weapon reach and line of sight, never a radius.
    const list = this.enemies; list.length = 0;
    for (let j = 0; j < sim.used; j++) if (sim.hp[j] > 0 && sim.team[j] !== team && sim.vehicles.onFoot(j) && !sim.abilities.smoked[j]) list.push(j);
    if (this.enemyD2.length < sim.hp.length) this.enemyD2 = new Float64Array(sim.hp.length);
    for (const j of list) this.enemyD2[j] = (sim.x[j] - x) ** 2 + (sim.z[j] - z) ** 2;
    list.sort((p, q) => this.enemyD2[p] - this.enemyD2[q] || p - q);
    while (this.allyCount < LOCAL_ALLIES && this.allyDist[this.allyCount] < Infinity) this.allyCount++;
  }

  private visible(ax: number, ay: number, az: number, bx: number, by: number, bz: number, ha = MUZZLE, hb = MUZZLE) {
    this.cost.raycasts++;
    return this.sim.collision.hasLineOfSight(ax, ay + ha, az, bx, by + hb, bz);
  }

  /** Anchor indices within `radius` of (x, z), in index order. */
  private anchorsNear(x: number, z: number, radius: number) {
    const cover = this.sim.terrain.cover, anchors = cover.anchors, hw = this.sim.terrain.halfWidth, hd = this.sim.terrain.halfDepth;
    if (this.anchorRevision !== cover.anchorRevision) {
      this.anchorRevision = cover.anchorRevision;
      this.anchorColumns = Math.max(1, Math.ceil(hw * 2 / SLOT_CELL)); this.anchorRows = Math.max(1, Math.ceil(hd * 2 / SLOT_CELL));
      this.anchorBuckets = Array.from({ length: this.anchorColumns * this.anchorRows }, () => []);
      for (let a = 0; a < anchors.length; a++) this.anchorBuckets[this.anchorCell(anchors[a].x, anchors[a].z)].push(a);
      this.coverById = new Map(cover.objects.map(o => [o.id, o]));
    }
    const out: number[] = [], r2 = radius * radius;
    const c0 = Math.max(0, Math.floor((x - radius + hw) / SLOT_CELL)), c1 = Math.min(this.anchorColumns - 1, Math.floor((x + radius + hw) / SLOT_CELL));
    const r0 = Math.max(0, Math.floor((z - radius + hd) / SLOT_CELL)), r1 = Math.min(this.anchorRows - 1, Math.floor((z + radius + hd) / SLOT_CELL));
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++)
      for (const a of this.anchorBuckets[r * this.anchorColumns + c]) if ((anchors[a].x - x) ** 2 + (anchors[a].z - z) ** 2 <= r2) out.push(a);
    return out.sort((a, b) => a - b);
  }
  private anchorCell(x: number, z: number) {
    const c = Math.max(0, Math.min(this.anchorColumns - 1, Math.floor((x + this.sim.terrain.halfWidth) / SLOT_CELL)));
    const r = Math.max(0, Math.min(this.anchorRows - 1, Math.floor((z + this.sim.terrain.halfDepth) / SLOT_CELL)));
    return r * this.anchorColumns + c;
  }

  /** Ally standing in the lane from (px,pz) to slot t (local allies only). A 2D planning heuristic over the
   * observation's ally list, not a collision query; real lanes use sim.collision.checkFireLane (see world-collision.md). */
  private laneBlocked(px: number, pz: number, t: number) {
    const sim = this.sim, dx = sim.x[t] - px, dz = sim.z[t] - pz, len2 = dx * dx + dz * dz, reach = sim.tuning.radius + 0.12;
    if (len2 < 1e-9) return false;
    for (let n = 0; n < this.allyCount; n++) {
      const k = this.allyBuf[n], u = ((sim.x[k] - px) * dx + (sim.z[k] - pz) * dz) / len2;
      if (u <= 0 || u >= 1) continue;
      const qx = px + dx * u - sim.x[k], qz = pz + dz * u - sim.z[k];
      if (qx * qx + qz * qz < reach * reach) return true;
    }
    return false;
  }

  observe(i: number, memory: SoldierMemory): Observation {
    const sim = this.sim, start = this.profile ? performance.now() : 0;
    this.cost.decisions++;
    this.gather(i);
    const x = sim.x[i], z = sim.z[i], y = sim.y[i], team = sim.team[i], hp = Math.max(1, sim.hp[i]);
    const enemies = this.enemies.slice(), allies = Array.from(this.allyBuf.subarray(0, this.allyCount));
    // Snipers take a far enemy in reach (sim.sniperTarget) rather than the riflemen's nearest one. It may lie beyond the
    // local five; it then replaces the farthest of them, so it has a reach entry and counts toward exposure.
    const far = sim.inventory[i] & (1 << WEAPON_ID.sniper) ? sim.sniperTarget(i) : -1;
    if (far >= 0 && !enemies.includes(far)) enemies.push(far);
    if (this.reach.length < enemies.length) this.reach = new Float64Array(sim.hp.length + 1);
    const long = !!this.options.longShots;
    for (let n = 0; n < enemies.length; n++) this.reach[n] = long ? sim.longestReach(enemies[n]) : sim.longestRange(enemies[n]);
    const dps = long ? (j: number, d: number) => longDpsFor(sim, j, d) : (j: number, d: number) => dpsFor(sim, j, d);
    const gunReach = (w: number) => long ? sim.reachOf(w) : sim.weaponFor(w).range;
    const it = sim.intents, cooldown = Math.max(0, sim.nextFire[i] - sim.time), speed = sim.speedOf(i);
    const myReach = sim.longestRange(i), canShoot = sim.inventory[i] !== 0;

    // ---- Target: the current target is kept unless another enemy offers a shot it does not. ----
    let target = far, best = Infinity;
    const current = it.target[i] ? sim.byId.get(it.target[i]) ?? -1 : -1;
    if (far < 0) for (let n = 0; n < enemies.length; n++) {
      const j = enemies[n], d = Math.hypot(sim.x[j] - x, sim.z[j] - z), w = sim.selectWeapon(i, Math.hypot(d, sim.y[j] - y));
      const shot = w !== NO_WEAPON && d <= gunReach(w) && this.visible(x, y, z, sim.x[j], sim.y[j], sim.z[j]);
      const score = (shot ? 0 : 100) + d - (j === current ? 1.5 : 0);
      if (score < best) { best = score; target = j; }
    }

    // ---- Exposure helpers ----
    // Cover-aware models also count a lane to the head (shots aim at 0.7, 0.95 or 0.4 of stature), so low cover
    // that hides only the chest of a standing soldier is not taken for full cover.
    const head = this.options.coverSlots ? 0.95 : 0;
    const dpsAtPoint = (px: number, pz: number, out: Float64Array, ignoreLos = false, height = MUZZLE, py = sim.terrain.heightAt(px, pz)) => {
      let lanes = 0, reachable = 0;
      for (let n = 0; n < enemies.length; n++) {
        const j = enemies[n], d = Math.hypot(sim.x[j] - px, sim.z[j] - pz, sim.y[j] - py);
        out[n] = 0;
        if (d > this.reach[n]) continue;
        const v = dps(j, d);
        if (v <= 0) continue;
        reachable += v;
        if (ignoreLos || this.visible(sim.x[j], sim.y[j], sim.z[j], px, py, pz, sim.muzzle(j), height)
          || head && height === MUZZLE && this.visible(sim.x[j], sim.y[j], sim.z[j], px, py, pz, sim.muzzle(j), head)) { out[n] = v; lanes += v; }
      }
      return { lanes, reachable, py };
    };
    const tIndex = target >= 0 ? enemies.indexOf(target) : -1;
    const targetHp = target >= 0 ? Math.max(1, sim.hp[target]) : 1;
    const shotFrom = (px: number, py: number, pz: number, weapon = NO_WEAPON) => {
      if (target < 0 || !canShoot) return { shot: false, w: NO_WEAPON, d: Infinity, range: 0 };
      const d = Math.hypot(sim.x[target] - px, sim.z[target] - pz, sim.y[target] - py), w = weapon !== NO_WEAPON ? weapon : sim.selectWeapon(i, d);
      if (w === NO_WEAPON) return { shot: false, w, d, range: 0 };
      const range = sim.weaponFor(w).range;
      const shot = d <= gunReach(w) && this.visible(px, py, pz, sim.x[target], sim.y[target], sim.z[target], MUZZLE, sim.muzzle(target)) && !this.laneBlocked(px, pz, target);
      return { shot, w, d, range };
    };

    const here = new Float64Array(enemies.length), there = new Float64Array(enemies.length), mid = new Float64Array(enemies.length);
    const now = dpsAtPoint(x, z, here);
    const exposureNow = now.lanes * HORIZON / hp;
    const shotHere = shotFrom(x, y, z);
    const outranged = target >= 0 && sim.longestRange(target) > myReach ? 1 : 0;
    const enemyShare = this.aliveShare[team];
    const recent = memory.recentDamage[i];

    const candidates: Candidate[] = [], ruledOut: RuledOut[] = [];
    const reachable = (px: number, pz: number) => sim.collision.static.canOccupy(px, pz, sim.tuning.radius) && sim.collision.static.checkMovement(x, z, px, pz, sim.tuning.radius);
    const crowded = (px: number, pz: number) => {
      for (let n = 0; n < this.allyCount; n++) { const k = this.allyBuf[n]; if ((sim.x[k] - px) ** 2 + (sim.z[k] - pz) ** 2 < 0.6 * 0.6) return true; }
      return false;
    };
    // Distance along the walkable route to the nearest firing position (the team's navigation field), capped so an unready field or unreachable cell reads as no progress.
    const field = sim.navigation?.fields[team];
    const routeHereRaw = field?.ready ? field.distance[sim.terrain.cell(x, z)] : NaN;
    const routeKnown = Number.isFinite(routeHereRaw), routeHere = routeKnown ? routeHereRaw : 0;
    const routeDistance = (px: number, pz: number) => {
      if (!routeKnown) return 0;
      const d = field!.distance[sim.terrain.cell(px, pz)];
      return Number.isFinite(d) ? d : routeHere;
    };
    const lastKind = memory.lastKind[i];
    const executing = it.mode[i] === MOVE && !it.arrived[i] && it.decidedAt[i] >= 0;
    const blockedNow = executing && it.redecide[i] === 1;
    // Survival: own health against the allies around, and which of them are fresher (they can take the fire first).
    // Health is capped at each soldier's full health, so a scenario's extra-tough ally does not make a healthy soldier read as wounded.
    // A veteran's extra Health stat does count: it can take more fire.
    const health = (k: number) => Math.min(sim.hp[k], sim.maxHealth(k));
    let allyHp = 0;
    for (let n = 0; n < this.allyCount; n++) allyHp += health(this.allyBuf[n]);
    const hpVsAllies = this.allyCount ? health(i) - allyHp / this.allyCount : 0;
    const fresher = (k: number) => health(k) > health(i) + 10;
    const screenedAt = (px: number, pz: number) => {
      let count = 0, screened = 0;
      for (let n = 0; n < enemies.length; n++) {
        const j = enemies[n], dx = px - sim.x[j], dz = pz - sim.z[j], len2 = dx * dx + dz * dz;
        if (len2 > (this.reach[n] + sim.speedOf(j) * HORIZON) ** 2 || len2 < 1e-6) continue;
        count++;
        for (let m = 0; m < this.allyCount; m++) {
          const k = this.allyBuf[m];
          if (!fresher(k)) continue;
          const u = ((sim.x[k] - sim.x[j]) * dx + (sim.z[k] - sim.z[j]) * dz) / len2;
          if (u <= 0.05 || u >= 0.95) continue;
          const qx = sim.x[j] + dx * u - sim.x[k], qz = sim.z[j] + dz * u - sim.z[k];
          if (qx * qx + qz * qz < 1) { screened++; break; }
        }
      }
      return count ? screened / count : 0;
    };

    const squad = this.commander?.squadFor(i) ?? null, aheadNow = squad ? this.commander!.lineAhead(i, x, z) : 0;
    const skilled = !!this.options.skillWeapons;
    const trainedMask = skilled ? sim.skills[i] & this.options.skillWeapons! & sim.inventory[i] : 0;
    const trainedJets = !!(trainedMask & JUMPJET_BIT);
    const carriesRocket = (sim.inventory[i] & (1 << WEAPON_ID.rocket)) !== 0;
    // A rocket fired from (px, py, pz) at t bursts on the first soldier in its path (often an ally in front), else on t.
    // Returns the enemies caught beyond one, and the allies caught (the shooter included, standing at px, pz).
    const blastAround = (px: number, py: number, pz: number, t: number): [number, number] => {
      const dx = sim.x[t] - px, dz = sim.z[t] - pz, len = Math.hypot(dx, dz) || 1, ux = dx / len, uz = dz / len;
      let hit = t, along = len;
      for (let k = 0; k < sim.used; k++) {
        if (k === i || k === t || sim.hp[k] <= 0) continue;
        const a = (sim.x[k] - px) * ux + (sim.z[k] - pz) * uz;
        if (a <= 0 || a >= along || Math.abs((sim.x[k] - px) * uz - (sim.z[k] - pz) * ux) > sim.radius[k]) continue;
        hit = k; along = a;
      }
      const bx = sim.x[hit], by = sim.y[hit], bz = sim.z[hit], r2 = sim.tuning.rocketRadius ** 2;
      let foes = 0, friends = (px - bx) ** 2 + (pz - bz) ** 2 + (py - by) ** 2 <= r2 ? 1 : 0;
      for (let k = 0; k < sim.used; k++) {
        if (k === i || sim.hp[k] <= 0 || (sim.x[k] - bx) ** 2 + (sim.z[k] - bz) ** 2 + (sim.y[k] - by) ** 2 > r2) continue;
        if (sim.team[k] === team) friends++; else foes++;
      }
      return [Math.max(0, foes - 1), friends];
    };
    // Nearest enemy on foot to a waypoint (trained soldiers only). `enemies` is nearest-first from the soldier, so the
    // scan stops once an enemy stands farther from the soldier than the best distance plus the walk.
    const nearestFrom = (px: number, py: number, pz: number) => {
      const walk = Math.hypot(px - x, pz - z);
      let best = Infinity;
      nearestNow = -1;
      for (const j of enemies) {
        if (Math.sqrt(this.enemyD2[j]) - walk > best) break;
        const d = Math.hypot(sim.x[j] - px, sim.z[j] - pz, sim.y[j] - py);
        if (d < best) { best = d; nearestNow = j; }
      }
      return Number.isFinite(best) ? best : 2 * myReach;
    };
    let nearestNow = -1;
    const spacingNow = trainedMask && myReach > 0 ? nearestFrom(x, y, z) / myReach : 0;
    const nearestReach = trainedMask && myReach > 0 && nearestNow >= 0 ? sim.longestRange(nearestNow) / myReach : 0;
    const build = (kind: CandidateKind, move: boolean, px: number, pz: number, fire: boolean, note: string, weapon = NO_WEAPON): Candidate => {
      const raw = new Float64Array(FEATURE_COUNT);
      const jumping = kind === 'jump';
      const travel = jumping ? JUMPJET_FLIGHT_TIME : move ? Math.hypot(px - x, pz - z) / speed : 0;
      const dest = move ? dpsAtPoint(px, pz, there) : { ...now };
      if (!move) there.set(here);
      const py = dest.py;
      const shot = move || weapon !== NO_WEAPON ? shotFrom(px, py, pz, weapon) : shotHere;
      const fireable = fire && shot.w !== NO_WEAPON;
      const gun = shot.w !== NO_WEAPON ? sim.weaponFor(shot.w) : null;
      // When could the first shot land, and how much can this action deal within the horizon?
      let timeToShot = Infinity, damage = 0, tKill = Infinity;
      if (fireable && shot.shot && gun) {
        timeToShot = Math.max(travel, cooldown);
        if (timeToShot <= HORIZON) {
          const shots = shot.w === WEAPON_ID.rocket ? 1 : 1 + Math.floor((HORIZON - timeToShot) / gun.interval);
          damage = shots * gun.damage * (long ? falloff(shot.d, gun.range) : 1);
          const needed = Math.ceil(targetHp / gun.damage);
          if (needed <= shots && shot.d <= gun.range) tKill = timeToShot + (needed - 1) * gun.interval;
        }
      }
      // Route: midpoint sample over the walking time. The target is left out where this action would already be shooting it.
      let route = 0;
      if (move && travel > 0) {
        const mx = (x + px) / 2, mz = (z + pz) / 2, m = dpsAtPoint(mx, mz, mid);
        let lanes = m.lanes;
        if (tIndex >= 0 && fireable && cooldown <= travel / 2 + 0.05) {
          const d = Math.hypot(sim.x[target] - mx, sim.z[target] - mz), w = weapon !== NO_WEAPON ? weapon : sim.selectWeapon(i, d);
          // Shooting back discounts the target's fire, by the shot's worth with long shots.
          if (w !== NO_WEAPON && d <= gunReach(w)) lanes -= mid[tIndex] * (long ? falloff(d, sim.weaponFor(w).range) : 1);
        }
        route = lanes * travel / hp;
      }
      if (jumping) {
        const plan = sim.jumpjets.plan(i, px, pz)!;
        route = 0;
        for (const progress of [1 / 6, 0.5, 5 / 6]) {
          const p = jumpPoint(plan, progress);
          route += dpsAtPoint(p.x, p.z, mid, false, MUZZLE, p.y).lanes * JUMPJET_FLIGHT_TIME / (3 * hp);
        }
      }
      const targetDps = tIndex >= 0 ? there[tIndex] : 0;
      const cut = tKill < Infinity ? targetDps * Math.max(0, HORIZON - Math.max(0, tKill - travel) - 0.1) / hp : 0;
      // Threat from enemies beyond the nearby set, from the shared map.
      // Subtract the nearby enemies exactly as the map counted them (at the cell center), so only the others remain.
      const [cx, cz] = this.cellCenter(px, pz);
      let localReach = 0;
      for (let n = 0; n < enemies.length; n++) {
        const j = enemies[n];
        if (!this.mapped[j]) continue;
        const d = Math.hypot(this.snapX[j] - cx, this.snapZ[j] - cz);
        if (d <= this.snapReach[j]) localReach += this.mapDps(j, d);
      }
      const far = Math.max(0, this.threatAt(team, px, pz) - localReach - 1e-3) * HORIZON / hp;
      // Enemies that are out of reach of the waypoint now but could walk into reach before the horizon ends.
      let closing = 0;
      for (let n = 0; n < enemies.length; n++) {
        const j = enemies[n], d = Math.hypot(sim.x[j] - px, sim.z[j] - pz), gap = d - this.reach[n];
        if (gap <= 0 || gap >= sim.speedOf(j) * HORIZON) continue;
        if (!this.visible(sim.x[j], sim.y[j], sim.z[j], px, py, pz)) continue;
        closing += dps(j, this.reach[n]) * (HORIZON - gap / sim.speedOf(j));
      }
      let near = 0;
      for (let n = 0; n < this.allyCount; n++) { const k = this.allyBuf[n]; if ((sim.x[k] - px) ** 2 + (sim.z[k] - pz) ** 2 < 16) near++; }
      if (trainedJets) raw[F('trainedJumpjets')] = 1;
      if (jumping) {
        raw[F('jumpEscapeGain')] = Math.max(0, exposureNow - dest.lanes * HORIZON / hp - route);
        raw[F('jumpShotGain')] = !shotHere.shot && shotHere.d <= shotHere.range && shot.shot ? 1 : 0;
        raw[F('jumpRouteSaved')] = !shotHere.shot && routeKnown && speed > 0 ? Math.max(0, (routeHere - routeDistance(px, pz)) / speed - JUMPJET_FLIGHT_TIME) : 0;
      }
      raw[I.hp] = sim.hp[i]; raw[I.recentDamage] = recent; raw[I.cooldown] = cooldown; raw[I.outranged] = outranged;
      raw[I.enemyShare] = enemyShare; raw[I.alliesNear] = near;
      raw[FEATURE_INDEX.get(kindFeature(kind))!] = 1;
      raw[I.travelTime] = travel; raw[I.fires] = fireable ? long && shot.shot ? falloff(shot.d, shot.range) : 1 : 0;
      // With long shots, a shot is worth its hit chance against one at effective range (1 within it).
      raw[I.shotNow] = shotHere.shot ? long ? falloff(shotHere.d, shotHere.range) : 1 : 0;
      raw[I.shotFromDest] = shot.shot ? long ? falloff(shot.d, shot.range) : 1 : 0;
      raw[I.rangeRatio] = target >= 0 && shot.range > 0 ? shot.d / shot.range : 2;
      raw[I.damageShare] = Math.min(1, damage / targetHp);
      const distanceToTarget = target >= 0 ? Math.hypot(sim.x[target] - px, sim.y[target] - py, sim.z[target] - pz) : 0;
      const flight = gun ? distanceToTarget / ballisticsFor(shot.w).speed : 0;
      const still = move ? 0 : sim.aimStill[i];
      const chance = gun ? estimatedHitFraction(shot.w, distanceToTarget, still, target >= 0 ? sim.radius[target] : CONFIG.soldier.radius, sim.aimScale[i]) : 0;
      raw[F('expectedHit')] = chance;
      raw[F('projectileTravel')] = flight;
      raw[F('aimSettled')] = gun ? Math.min(1, still / (ballisticsFor(shot.w).settleTime || 1)) : 0;
      const expectedShots = gun && fireable && shot.shot && timeToShot + flight <= HORIZON
        ? (shot.w === WEAPON_ID.rocket ? 1 : 1 + Math.floor((HORIZON - timeToShot - flight) / gun.interval)) : 0;
      raw[F('expectedDamageShare')] = gun ? Math.min(1, expectedShots * gun.damage * chance / targetHp) : 0;

      raw[I.timeToShot] = Math.min(timeToShot, HORIZON);
      raw[I.targetThreat] = targetDps * HORIZON / hp;
      raw[I.exposureNow] = exposureNow; raw[I.exposureDest] = dest.lanes * HORIZON / hp; raw[I.exposureRoute] = route; raw[I.threatCut] = cut;
      raw[I.coverDest] = dest.reachable > 0 ? 1 - dest.lanes / dest.reachable : 1;
      raw[I.friendlyInLane] = target >= 0 && this.laneBlocked(px, pz, target) ? 1 : 0;
      raw[I.elevation] = target >= 0 ? py - sim.y[target] : 0;
      raw[I.farThreat] = far; raw[I.closingThreat] = closing / hp;
      raw[I.strengthShare] = this.options.strength ? this.strengthShare(team, px, pz) : 0;
      raw[I.hpEdge] = target >= 0 ? sim.hp[i] - sim.hp[target] : 0;
      // Who fires first: the target once the walk enters its reach (and its cooldown ends), against this action's first shot.
      let theirs = HORIZON;
      if (tIndex >= 0 && there[tIndex] > 0) {
        const d0 = Math.hypot(sim.x[target] - x, sim.z[target] - z), d1 = Math.hypot(sim.x[target] - px, sim.z[target] - pz), reachT = this.reach[tIndex];
        const entry = !move || here[tIndex] > 0 || d0 <= reachT ? 0 : travel * Math.min(1, Math.max(0, (d0 - reachT) / Math.max(1e-6, d0 - d1)));
        theirs = Math.min(HORIZON, Math.max(entry, Math.max(0, sim.nextFire[target] - sim.time)));
      }
      raw[I.shotLead] = theirs - Math.min(timeToShot, HORIZON);
      const sameSpot = move ? executing && Math.hypot(it.x[i] - px, it.z[i] - pz) < 0.6 : it.mode[i] !== MOVE || !!it.arrived[i];
      raw[I.isCurrent] = it.decidedAt[i] >= 0 && lastKind === KIND_CODE[kind] && sameSpot ? 1 : 0;
      raw[I.routeProgress] = routeHere - routeDistance(px, pz);
      raw[I.stalled] = move && blockedNow && Math.hypot(it.x[i] - px, it.z[i] - pz) < 0.6 ? 1 : 0;
      raw[I.hpVsAllies] = hpVsAllies; raw[I.screened] = screenedAt(px, pz);
      raw[I.progress] = target >= 0 ? Math.hypot(sim.x[target] - x, sim.z[target] - z) - Math.hypot(sim.x[target] - px, sim.z[target] - pz) : 0;
      if (squad) {
        const ahead = this.commander!.lineAhead(i, px, pz);
        raw[I.squadOdds] = squad.odds; raw[I.lineOver] = Math.max(0, ahead); raw[I.lineProgress] = Math.abs(aheadNow) - Math.abs(ahead);
        raw[I.squadPress] = squad.posture === 'press' ? 1 : 0; raw[I.squadFallBack] = squad.posture === 'fallBack' ? 1 : 0;
      } else if (this.commander) raw[I.squadOdds] = 0.5;
      if (trainedMask) {
        for (let w = 0; w < TRAINED_FEATURE.length; w++) if (TRAINED_FEATURE[w] >= 0 && trainedMask & (1 << w)) raw[TRAINED_FEATURE[w]] = 1;
        raw[I.nearestSpacing] = myReach > 0 ? nearestFrom(px, py, pz) / myReach : 0;
        raw[I.spacingNow] = spacingNow; raw[I.nearestReach] = nearestReach;
      }
      if (skilled && fireable) {
        raw[WEAPON_FEATURE[shot.w]] = 1; raw[I.autoWeapon] = weapon === NO_WEAPON ? 1 : 0;
        raw[I.trained] = trainedMask & (1 << shot.w) ? 1 : 0;
        if (carriesRocket && target >= 0) [raw[I.blastExtra], raw[I.blastAllies]] = blastAround(px, py, pz, target);
      }
      return { kind, move, x: px, z: pz, fire: fireable, weapon: fireable ? shot.w : NO_WEAPON, auto: weapon === NO_WEAPON, raw, note };
    };
    // A trained soldier also weighs each firing option with its other weapons. Trained in the weapon the game would pick:
    // every other weapon it carries (when not to use it); otherwise the trained weapons it carries (when to use them).
    const add = (kind: CandidateKind, move: boolean, px: number, pz: number, fire: boolean, note: string) => {
      const c = build(kind, move, px, pz, fire, note);
      candidates.push(c);
      if (!trainedMask || !c.fire) return c;
      const others = (trainedMask & (1 << c.weapon) ? sim.inventory[i] : trainedMask) & ~(1 << c.weapon);
      for (let w = 0; w < WEAPONS.length; w++) if (others & (1 << w)) candidates.push(build(kind, move, px, pz, true, `${note} [${WEAPON_NAMES[w]}]`, w));
      return c;
    };

    candidates.push(build('holdIdle', false, x, z, false, 'hold, trigger released'));
    if (target < 0) ruledOut.push({ kind: 'holdShoot', reason: 'no enemy nearby' });
    else if (!canShoot) ruledOut.push({ kind: 'holdShoot', reason: 'no weapon' });
    else add('holdShoot', false, x, z, true, `hold, shoot ${sim.id[target]}`);

    // ---- Fall back (v4): behind the nearest fresher ally, away from the main threat; and back along the route, away from the enemy. ----
    const fallBack = (main: number) => {
      let behind = -1, bestD = Infinity;
      for (let n = 0; n < this.allyCount; n++) {
        const k = this.allyBuf[n];
        if (!fresher(k)) continue;
        // The ally must be nearer the threat than we are, or stepping behind it means walking toward the enemy.
        if (Math.hypot(sim.x[k] - sim.x[main], sim.z[k] - sim.z[main]) > Math.hypot(x - sim.x[main], z - sim.z[main]) + 1) continue;
        const d = this.allyDist[n];
        if (d < bestD) { bestD = d; behind = k; }
      }
      let placed = false;
      if (behind >= 0) {
        const ax = sim.x[behind] - sim.x[main], az = sim.z[behind] - sim.z[main], al = Math.hypot(ax, az) || 1;
        for (const [turn, back] of [[0, 2.5], [0.4, 2.5], [-0.4, 2.5], [0, 1.6]]) {
          const c = Math.cos(turn), s = Math.sin(turn), px = sim.x[behind] + (ax * c - az * s) / al * back, pz = sim.z[behind] + (ax * s + az * c) / al * back;
          if (Math.hypot(px - x, pz - z) < 1 || !reachable(px, pz) || crowded(px, pz)) continue;
          add('fallBack', true, px, pz, true, `fall back behind ${sim.id[behind]}`); placed = true; break;
        }
      }
      const nav = sim.navigation;
      let rx = x, rz = z, ok = false;
      if (nav) for (let n = 0; n < 4; n++) {
        if (!nav.direction(team, rx, rz)) break;
        const l = Math.hypot(nav.directionX, nav.directionZ);
        if (l < 1e-6) break;
        const step = Math.min(l, 5 - Math.hypot(rx - x, rz - z));
        if (step <= 0.05) break;
        const nx = rx - nav.directionX / l * step, nz = rz - nav.directionZ / l * step;
        if (!reachable(nx, nz)) break;
        rx = nx; rz = nz; ok = true;
      }
      if (ok && Math.hypot(rx - x, rz - z) > 2.5 && !crowded(rx, rz)) { add('fallBack', true, rx, rz, true, 'fall back along route'); placed = true; }
      if (!placed) ruledOut.push({ kind: 'fallBack', reason: behind >= 0 ? 'no open point behind a fresher ally, nor along the route' : 'no fresher ally ahead; no route back' });
    };

    // ---- Ring points around the soldier ----
    const ring: { x: number; z: number; exposure: number; shot: boolean; d: number }[] = [];
    if (enemies.length) for (const band of RING) for (let n = 0; n < band.n; n++) {
      const a = band.phase + n * Math.PI * 2 / band.n, px = x + Math.cos(a) * band.r, pz = z + Math.sin(a) * band.r;
      if (!reachable(px, pz) || crowded(px, pz)) continue;
      const e = dpsAtPoint(px, pz, there);
      ring.push({ x: px, z: pz, exposure: e.lanes, shot: shotFrom(px, e.py, pz).shot, d: band.r });
    }
    if (!enemies.length) ruledOut.push({ kind: 'cover', reason: 'no enemy nearby' }, { kind: 'reposition', reason: 'no enemy nearby' }, { kind: 'backAway', reason: 'no enemy nearby' });
    else {
      // Cover: the two least exposed reachable ring points, at least 60° apart.
      const covers = ring.slice().sort((a, b) => a.exposure - b.exposure || a.d - b.d);
      const picked: typeof ring = [];
      for (const p of covers) {
        if (picked.length >= 2) break;
        if (p.exposure >= now.lanes && now.lanes > 0) break;
        if (picked.some(q => angleBetween(q.x - x, q.z - z, p.x - x, p.z - z) < Math.PI / 3)) continue;
        picked.push(p);
      }
      if (!picked.length) ruledOut.push({ kind: 'cover', reason: ring.length ? (now.lanes === 0 ? 'already hidden; no better point' : 'no reachable point less exposed') : 'no reachable point' });
      for (const p of picked) add('cover', true, p.x, p.z, true, `cover ${dirName(p.x - x, p.z - z)} ${p.d}u`);
      // Reposition: the nearest ring point with a clear shot (least exposed among equals).
      if (target < 0 || !canShoot) ruledOut.push({ kind: 'reposition', reason: 'no target' });
      else {
        const shots = ring.filter(p => p.shot).sort((a, b) => a.d - b.d || a.exposure - b.exposure);
        const p = shots[0];
        if (!p) ruledOut.push({ kind: 'reposition', reason: 'no reachable point with a clear shot' });
        else if (shotHere.shot && p.exposure >= now.lanes) ruledOut.push({ kind: 'reposition', reason: 'already has the shot; no safer shooting point', x: p.x, z: p.z });
        else add('reposition', true, p.x, p.z, true, `shot ${dirName(p.x - x, p.z - z)} ${p.d}u`);
      }
      // Back away from the main threat (highest DPS on the soldier now, else the target).
      let main = target, top = -1;
      for (let n = 0; n < enemies.length; n++) if (here[n] > top) { top = here[n]; main = enemies[n]; }
      if (main < 0) main = enemies[0];
      const ax = x - sim.x[main], az = z - sim.z[main], al = Math.hypot(ax, az) || 1;
      let placed = false;
      for (const turn of [0, 0.5, -0.5, 1, -1]) {
        const c = Math.cos(turn), s = Math.sin(turn), dx = (ax * c - az * s) / al, dz = (ax * s + az * c) / al, px = x + dx * 2.2, pz = z + dz * 2.2;
        if (!reachable(px, pz)) continue;
        add('backAway', true, px, pz, true, `back away from ${sim.id[main]}`); placed = true; break;
      }
      if (!placed) ruledOut.push({ kind: 'backAway', reason: 'blocked behind' });
      if (this.options.fallBack) fallBack(main);
    }

    // ---- Advance along the navigation field (it leads toward the enemy) ----
    {
      let px = x, pz = z, ok = false;
      const nav = sim.navigation;
      if (nav) {
        for (let n = 0; n < 3; n++) {
          if (!nav.direction(team, px, pz)) break;
          const l = Math.hypot(nav.directionX, nav.directionZ);
          if (l < 1e-6) break;
          const step = Math.min(l, 2.6 - Math.hypot(px - x, pz - z));
          if (step <= 0.05) break;
          const nx = px + nav.directionX / l * step, nz = pz + nav.directionZ / l * step;
          // The soldier walks straight to the waypoint, so stop extending it once that line would cut a bend in the
          // route over unwalkable ground (a mission replay: 37 soldiers jammed for 70 s on a ramp's S-bend).
          if (ok && !sim.collision.static.checkMovement(x, z, nx, nz, sim.tuning.radius)) break;
          px = nx; pz = nz; ok = true;
        }
      } else if (target >= 0) {
        const dx = sim.x[target] - x, dz = sim.z[target] - z, l = Math.hypot(dx, dz);
        if (l > 0.5) { px = x + dx / l * Math.min(2.5, l - 0.5); pz = z + dz / l * Math.min(2.5, l - 0.5); ok = true; }
      }
      if (!ok) ruledOut.push({ kind: 'advance', reason: nav ? 'no route step (field not ready or at the goal)' : 'no target' });
      else if (!sim.collision.static.canOccupy(px, pz, sim.tuning.radius)) ruledOut.push({ kind: 'advance', reason: 'route step lands on blocked ground', x: px, z: pz });
      else {
        const from = candidates.length;
        add('advance', true, px, pz, true, 'advance along route');
        if (target < 0) for (let n = from; n < candidates.length; n++) candidates[n].raw[I.progress] = Math.hypot(px - x, pz - z);
      }
    }

    // ---- To the line (commander): straight toward the squad's line, forward or back, up to 3 u ----
    if (this.options.toLine && squad && Number.isFinite(squad.line)) {
      const tol = this.commander!.config.tolerance;
      if (Math.abs(aheadNow) <= tol) ruledOut.push({ kind: 'toLine', reason: 'already on the line' });
      else {
        const dir = aheadNow > 0 ? -1 : 1, dist = Math.min(3, Math.abs(aheadNow));
        let placed = false;
        for (const turn of [0, 0.5, -0.5]) {
          const c = Math.cos(turn), s = Math.sin(turn), ux = dir * (squad.ux * c - squad.uz * s), uz = dir * (squad.ux * s + squad.uz * c);
          const px = x + ux * dist, pz = z + uz * dist;
          if (!reachable(px, pz) || crowded(px, pz)) continue;
          add('toLine', true, px, pz, true, `to line ${dir > 0 ? 'forward' : 'back'} ${dist.toFixed(1)}u`); placed = true; break;
        }
        if (!placed) ruledOut.push({ kind: 'toLine', reason: 'no open straight path toward the line' });
      }
    }

    // ---- Cover slots (v7): hide at an anchor's protected point, peek and fire when ready ----
    const opportunity = sim.assetSeeking?.suggest(i);
    if (opportunity) {
      // Keeps firing on the way: walking to the gear is no reason to stop shooting.
      const move = build('advance', true, opportunity.x, opportunity.z, true, 'approach battlefield equipment');
      move.opportunity = opportunity;
      candidates.push(move);
    }
    if (this.options.coverSlots) this.coverSlots(i, enemies, target, build, candidates, ruledOut, reachable, hp, (px, pz, h) => dpsAtPoint(px, pz, mid, false, h), target >= 0 && canShoot);

    // Jump destinations need a clear flight arc and landing, not a walkable straight line.
    // Bound the search: two rings, eight directions, at most six complete jump candidates.
    if (trainedJets && sim.grounded[i] && sim.jumpjets.readyAt[i] <= sim.time + 1e-9) {
      const jumps: Candidate[] = [];
      for (const radius of [5, 9]) for (let n = 0; n < 8; n++) {
        const angle = n * Math.PI / 4, px = x + Math.cos(angle) * radius, pz = z + Math.sin(angle) * radius;
        if (!sim.jumpjets.plan(i, px, pz)) continue;
        jumps.push(build('jump', true, px, pz, true, `jump ${dirName(px - x, pz - z)} ${radius}u`));
      }
      const selected = new Set<Candidate>();
      for (const feature of ['jumpEscapeGain', 'jumpShotGain', 'jumpRouteSaved']) {
        const ranked = jumps.filter(c => c.raw[F(feature)] > 0).sort((a, b) => b.raw[F(feature)] - a.raw[F(feature)] || a.raw[I.exposureDest] - b.raw[I.exposureDest]);
        for (const c of ranked.slice(0, 2)) selected.add(c);
      }
      for (const c of selected) candidates.push(c);
    }

    // ---- Keep following the current waypoint (so a good plan is not dropped for a slightly shifted copy) ----
    if (executing && lastKind >= 0) {
      const kind = CANDIDATE_KIND_LIST[lastKind], px = it.x[i], pz = it.z[i];
      const duplicate = candidates.some(c => c.move && c.kind === kind && Math.hypot(c.x - px, c.z - pz) < 0.6);
      if (!duplicate && kind !== 'holdIdle' && kind !== 'holdShoot' && kind !== 'coverSlot' && kind !== 'jump') {
        if (sim.collision.static.canOccupy(px, pz, sim.tuning.radius)) candidates.push(build(kind, true, px, pz, !!it.fire[i], `continue ${kind}`, skilled ? it.weapon[i] : NO_WEAPON));
        else ruledOut.push({ kind, reason: 'current waypoint no longer standable', x: px, z: pz });
      }
    }
    if (long && target >= 0) for (const c of candidates) if (c.raw[I.fires] > 0 && c.raw[I.shotFromDest] > 0 && c.raw[I.tradeLoss] === 0 && c.kind !== 'coverSlot')
      c.raw[I.tradeLoss] = this.tradeLoss(target, c.raw, c.x, c.z);
    if (this.options.coverSlots) {
      // Soldier-level cover state, on every option.
      const inSlot = it.coverAnchor[i] >= 0 && it.coverPhase[i] !== COVER_APPROACH;
      const idle = inSlot ? Math.max(0, sim.time - Math.max(sim.lastFire[i], it.coverSince[i] * CONFIG.step)) : 0;
      const incoming = this.rocketIncoming(i);
      for (const c of candidates) { c.raw[I.inSlot] = inSlot ? 1 : 0; c.raw[I.coverIdle] = idle; c.raw[I.rocketIncoming] = incoming; }
    }
    if (this.profile) this.cost.candidates += performance.now() - start;
    return { tick: sim.tick, slot: i, id: sim.id[i], team, x, z, hp: sim.hp[i], target, targetId: target >= 0 ? sim.id[target] : 0, enemies, allies, candidates, ruledOut };
  }

  /**
   * How badly firing at `foe` from (px, pz) trades over the horizon: its expected damage on us (the candidate's
   * targetThreat, which carries our exposed share, at its hit chance) as a share of our hp, less ours on it (the
   * candidate's expectedDamageShare), floored at 0. Enemy fire in targetThreat already carries the long-shot falloff,
   * so the falloff is divided back out before the hit chance goes in.
   */
  private tradeLoss(foe: number, raw: Float64Array, px: number, pz: number) {
    const sim = this.sim, d = Math.hypot(sim.x[foe] - px, sim.z[foe] - pz), w = sim.selectWeapon(foe, d);
    if (w === NO_WEAPON) return 0;
    const theirs = raw[I.targetThreat] / falloff(d, sim.weaponFor(w).range) * estimatedHitFraction(w, d, sim.aimStill[foe], CONFIG.soldier.radius, sim.aimScale[foe]);
    return Math.max(0, Math.min(1, theirs - raw[F('expectedDamageShare')]));
  }

  /** An enemy rocket in flight is on course to burst within 3 u of soldier i. */
  private rocketIncoming(i: number) {
    const sim = this.sim, r = sim.rockets, x = sim.x[i], z = sim.z[i];
    for (let n = 0; n < r.count; n++) {
      if (r.team[n] === sim.team[i]) continue;
      const dl = Math.hypot(r.dx[n], r.dz[n]);
      if (dl < 1e-6) continue;
      const ux = r.dx[n] / dl, uz = r.dz[n] / dl, ox = x - r.x[n], oz = z - r.z[n], along = ox * ux + oz * uz;
      const left = (r.limit[n] - r.travelled[n]) * dl + 3;
      if (along > -1 && along < left && Math.abs(ox * uz - oz * ux) < 3) return 1;
    }
    return 0;
  }

  /**
   * coverSlot candidates: up to SLOT_COUNT free, reachable anchors near the soldier whose protected side faces the
   * threat (plus the slot it holds). Each is measured at its protected point (travel, route, line) and at its peek pose
   * (shot, damage); exposure mixes the peek and hidden poses by the share of the fire cycle spent peeking.
   */
  private coverSlots(i: number, enemies: number[], target: number, build: (kind: CandidateKind, move: boolean, px: number, pz: number, fire: boolean, note: string) => Candidate,
    candidates: Candidate[], ruledOut: RuledOut[], reachable: (px: number, pz: number) => boolean, hp: number,
    lanesAt: (px: number, pz: number, height: number) => { lanes: number; reachable: number }, armed: boolean) {
    const sim = this.sim, it = sim.intents, x = sim.x[i], z = sim.z[i], speed = sim.speedOf(i);
    if (!enemies.length) { ruledOut.push({ kind: 'coverSlot', reason: 'no enemy nearby' }); return; }
    // Spots come from the army's shadow map (where the cover beside the soldier hides it from the enemy guns now),
    // not from fixed slots; the held spot is always measured again (index 0).
    const long = !!this.options.longShots, team = sim.team[i];
    const map = shadowMapOf(sim, team, j => long ? sim.longestReach(j) : sim.longestRange(j), (j, d) => (long ? longDpsFor : dpsFor)(sim, j, d));
    const heldSpot = it.coverAnchor[i] === SPOT_ANCHOR ? it.coverSpot[i] : null;
    const anchors: CoverAnchor[] = [], mine = heldSpot ? 0 : -1;
    if (this.anchorRevision !== sim.terrain.cover.anchorRevision) this.anchorsNear(x, z, 0);
    const load = (radius: number) => {
      anchors.length = 0; if (heldSpot) anchors.push(heldSpot);
      for (const p of map.spotsNear(x, z, radius, CONFIG.soldier.height - 0.47, CONFIG.soldier.height))
        if (!heldSpot || Math.hypot(p.x - heldSpot.x, p.z - heldSpot.z) > 1e-6) anchors.push(p);
    };
    // A spot is taken by an ally holding (or walking to) one within SPOT_GAP of it, or by anyone standing on it.
    const takenBy = (A: CoverAnchor) => {
      for (let k = 0; k < sim.used; k++) {
        if (k === i || sim.hp[k] <= 0) continue;
        if (Math.hypot(sim.x[k] - A.x, sim.z[k] - A.z) < 2 * sim.tuning.radius) return true;
        if (sim.team[k] === team && it.coverAnchor[k] >= 0 && Math.hypot(it.coverX[k] - A.x, it.coverZ[k] - A.z) < SPOT_GAP) return true;
      }
      return false;
    };
    const r = sim.tuning.radius, statics = sim.collision.static;
    let held = 0, facing = 0, weak = 0, offered = 0;
    const collect = (radius: number, inner: number) => {
    const picks: { a: number; d: number; vx: number; vz: number }[] = [];
    // The held slot is always measured in the first pass, however far it is.
    load(radius);
    const list: number[] = [];
    for (let a = 0; a < anchors.length; a++) if (a === mine ? inner === 0 : Math.hypot(anchors[a].x - x, anchors[a].z - z) <= radius) list.push(a);
    // Cheap tests first; the walk tests run nearest first and stop once no farther anchor can make the nearest
    // SLOT_EVAL (a route is never shorter than the straight line), so the picks are those of testing every anchor.
    const open: { a: number; d: number }[] = [];
    for (const a of list) {
      const A = anchors[a];
      if (inner > 0 && (a === mine || Math.hypot(A.x - x, A.z - z) <= inner)) continue;
      if (a !== mine) {
        facing++;
        if (takenBy(A)) { held++; continue; }
      } else if (it.coverPhase[i] === COVER_APPROACH && takenBy(A)) { held++; continue; }
      open.push({ a, d: a === mine ? -1 : Math.hypot(A.x - x, A.z - z) });
    }
    open.sort((p, q) => p.d - q.d || p.a - q.a);
    for (const { a, d: straight } of open) {
      if (picks.length >= SLOT_EVAL && straight > picks.map(p => p.d).sort((p, q) => p - q)[SLOT_EVAL - 1]) break;
      const A = anchors[a];
      if (a !== mine) {
        if (!statics.canOccupy(A.x, A.z, r)) continue;
        if (!statics.checkMovement(x, z, A.x, A.z, r)) {
          // The cover itself is in the way: walk round the corner on the slot's side (its peek point, or 0.6 u past it).
          for (const k of [1, 1.6]) {
            const vx = A.x + (A.peekX - A.x) * k, vz = A.z + (A.peekZ - A.z) * k;
            if (statics.canOccupy(vx, vz, r) && statics.checkMovement(x, z, vx, vz, r) && statics.checkMovement(vx, vz, A.x, A.z, r)) {
              picks.push({ a, d: Math.hypot(vx - x, vz - z) + Math.hypot(A.x - vx, A.z - vz), vx, vz }); break;
            }
          }
          continue;
        }
      }
      picks.push({ a, d: straight, vx: NaN, vz: NaN });
    }
    picks.sort((p, q) => p.d - q.d || p.a - q.a);
    return picks.slice(0, SLOT_EVAL);
    };
    const offer = (picks: { a: number; d: number; vx: number; vz: number }[]) => {
    for (const { a, vx, vz } of picks) {
      if (offered >= SLOT_COUNT) break;
      const A = anchors[a], crouch = A.stance === 'crouch', note = `spot ${a === mine ? 'held' : A.object} ${dirName(A.x - x, A.z - z)} ${Math.hypot(A.x - x, A.z - z).toFixed(1)}u${crouch ? ' low' : ''}`;
      let hx = A.x, hz = A.z, hide = build('coverSlot', true, hx, hz, true, note);
      const peekStand = crouch && hide.raw[I.shotFromDest] > 0;
      const peek = crouch && peekStand ? hide : build('coverSlot', true, A.peekX, A.peekZ, true, note);
      // Hidden pose: crouched behind low cover (lanes to the top of the crouched body), else standing at the protected point.
      let hidden = crouch ? lanesAt(hx, hz, CROUCH_TOP) : null;
      const reach = Math.hypot(A.peekX - A.x, A.peekZ - A.z);
      if (!peekStand && reach > SIDE_HIDE + 0.1) {
        // A side peek hides SIDE_HIDE short of the edge it steps round, when that spot is as hidden as the slot's centre:
        // a short step out and back instead of a walk along the whole cover.
        const k = SIDE_HIDE / reach, sx = A.peekX + (A.x - A.peekX) * k, sz = A.peekZ + (A.z - A.peekZ) * k;
        if (statics.canOccupy(sx, sz, r) && statics.checkMovement(sx, sz, A.peekX, A.peekZ, r)) {
          const at = lanesAt(sx, sz, crouch ? CROUCH_TOP : MUZZLE), base = hidden ?? lanesAt(hx, hz, MUZZLE);
          if (at.lanes <= base.lanes + 1e-9) { hx = sx; hz = sz; hide = build('coverSlot', true, hx, hz, true, note); if (crouch) hidden = at; }
        }
      }
      const hiddenExposure = hidden ? hidden.lanes * HORIZON / hp : hide.raw[I.exposureDest];
      const hiddenShare = hidden ? (hidden.reachable > 0 ? 1 - hidden.lanes / hidden.reachable : 1) : hide.raw[I.coverDest];
      if (hiddenShare <= 0) { weak++; continue; }
      offered++;
      // Fire cycle (simulation.coverStep): stand up / step out, fire when ready, keep firing while the next shot is under
      // 0.5 s away and the peek is under 0.6 s old, then hide at least 0.3 s. No shot from the peek pose: hide throughout.
      // No good shot at the target from the peek pose (none, or only a long one): the slot fights whoever the peek
      // does see (the nearest in reach) when that shot is better.
      let foe = target;
      if (peek.raw[I.shotFromDest] < 1 && target >= 0 && sim.inventory[i] !== 0) {
        // Only a nearer foe can beat a graded shot: past longestRange / sqrt(quality) none can.
        const q0 = peek.raw[I.shotFromDest], ppy = sim.terrain.heightAt(A.peekX, A.peekZ);
        let bestD = this.options.longShots && q0 > 0 ? sim.longestRange(i) / Math.sqrt(q0) : Infinity; foe = -1;
        for (const j of enemies) {
          const d = Math.hypot(sim.x[j] - A.peekX, sim.z[j] - A.peekZ, sim.y[j] - ppy), w = sim.selectWeapon(i, d);
          if (w === NO_WEAPON || d > (this.options.longShots ? sim.reachOf(w) : sim.weaponFor(w).range) || d >= bestD) continue;
          if (!this.visible(A.peekX, ppy, A.peekZ, sim.x[j], sim.y[j], sim.z[j], MUZZLE, sim.muzzle(j)) || this.laneBlocked(A.peekX, A.peekZ, j)) continue;
          bestD = d; foe = j;
        }
        const w = foe >= 0 ? sim.selectWeapon(i, bestD) : NO_WEAPON;
        const quality = foe < 0 ? 0 : this.options.longShots ? falloff(bestD, sim.weaponFor(w).range) : 1;
        if (quality <= peek.raw[I.shotFromDest]) foe = peek.raw[I.shotFromDest] > 0 ? target : -1;
        else {
          peek.raw = Float64Array.from(peek.raw); peek.weapon = w;
          peek.raw[I.shotFromDest] = quality; peek.raw[I.fires] = quality; peek.raw[I.rangeRatio] = bestD / sim.weaponFor(w).range; peek.raw[I.threatCut] = 0;
        }
      }
      const shoots = peek.raw[I.shotFromDest] > 0 && peek.fire, step = peekStand ? 0 : Math.hypot(A.peekX - hx, A.peekZ - hz) / speed;
      const gun = shoots ? sim.weaponFor(peek.weapon) : null, interval = gun ? gun.interval / sim.abilities.slow[i] : 1;
      const burst = interval > 0.5 ? 1 : 1 + Math.ceil(1.85 / interval), rise = crouch ? 0.15 : 0;
      const exposed = rise + 0.15 + (burst - 1) * interval + 2 * step, cycle = Math.max(burst * interval, exposed + 0.3 + rise);
      const share = gun ? Math.min(1, exposed / cycle) : 0, rate = gun ? Math.min(1, burst * interval / cycle) : 0;
      const p = peek.raw, raw = hide.raw === p ? Float64Array.from(p) : hide.raw;
      const shows = peekStand ? RISE_SHOWS : LEAN_SHOWS;
      raw[I.exposureDest] = share * shows * p[I.exposureDest] + (1 - share) * hiddenExposure;
      raw[I.targetThreat] = share * shows * p[I.targetThreat];
      raw[I.coverDest] = hiddenShare;
      raw[I.closingThreat] = hide.raw[I.closingThreat] * (1 - hiddenShare * (1 - share));
      for (const f of [I.shotFromDest, I.fires, I.rangeRatio, I.friendlyInLane, I.shotLead, I.timeToShot]) raw[f] = p[f];
      // Like damage, the first shot is timed from being in the slot (stand or step out, settle), not from here.
      raw[I.timeToShot] = gun && p[I.shotFromDest] > 0 ? Math.min(HORIZON, rise + 0.15 + step) : HORIZON;
      raw[I.threatCut] = p[I.threatCut] * rate;
      if (gun && foe >= 0 && p[I.shotFromDest] > 0) {
        // A slot is a position to fight from, not a two-second action: damage is the steady peek rate over the horizon
        // once there, with a settled aim (peeks fire from a standstill). The walk is charged by travelTime and exposureRoute.
        const targetHp = Math.max(1, sim.hp[foe]), shots = rate * HORIZON / interval;
        const d = Math.hypot(sim.x[foe] - A.peekX, sim.z[foe] - A.peekZ), chance = estimatedHitFraction(peek.weapon, d, 1, sim.radius[foe], sim.aimScale[i]);
        raw[I.damageShare] = Math.min(1, shots * gun.damage * (this.options.longShots ? falloff(d, gun.range) : 1) / targetHp);
        raw[F('expectedDamageShare')] = Math.min(1, shots * gun.damage * chance / targetHp);
      } else { raw[I.damageShare] = 0; raw[F('expectedDamageShare')] = 0; }
      raw[I.isCurrent] = a === mine ? 1 : 0;
      raw[I.stalled] = a === mine && it.redecide[i] === 1 ? 1 : 0;
      if (Number.isFinite(vx)) {
        // Round the corner: the walk is longer, and the corner is sampled as the route's exposed point.
        const travel = (Math.hypot(vx - x, vz - z) + Math.hypot(A.x - vx, A.z - vz)) / speed, v = lanesAt(vx, vz, MUZZLE);
        raw[I.travelTime] = travel; raw[I.exposureRoute] = Math.max(raw[I.exposureRoute], v.lanes * travel / hp);
      }
      // The blind side: enemies in (or walking into) reach of the slot from more than 50° off the side it protects.
      let flank = 0, blast = 0, crowd = 0;
      for (let n = 0; n < enemies.length; n++) {
        const j = enemies[n], ex = sim.x[j] - A.x, ez = sim.z[j] - A.z, d = Math.hypot(ex, ez), gap = d - this.reach[n];
        const walk = sim.speedOf(j);
        if (sim.inventory[j] & (1 << WEAPON_ID.rocket) && d <= sim.rocket.range + walk) blast++;
        if (d < 1e-6 || gap >= walk * HORIZON) continue;
        if (-(A.nx * ex + A.nz * ez) / d >= SLOT_FLANK) continue;
        flank += (this.options.longShots ? longDpsFor : dpsFor)(sim, j, Math.min(d, this.reach[n])) * (gap > 0 ? HORIZON - gap / walk : HORIZON);
      }
      for (let n = 0; n < this.allyCount; n++) { const k = this.allyBuf[n]; if ((sim.x[k] - A.x) ** 2 + (sim.z[k] - A.z) ** 2 < 2.5 * 2.5) crowd++; }
      const object = A.object > 0 ? this.coverById.get(A.object) : undefined;
      raw[I.slotHidden] = hiddenShare; raw[I.slotFlank] = flank / hp; raw[I.slotBlast] = blast; raw[I.slotCrowd] = crowd;
      raw[I.slotDurability] = object && object.maxHp > 0 && Number.isFinite(object.maxHp) ? Math.max(0, object.hp / object.maxHp) : 1;
      // On the way there (not yet in the slot) it fires on the move at whatever it sees, like any walk.
      const walking = a !== mine || it.coverPhase[i] === COVER_APPROACH, fire = shoots || walking && armed;
      const cover: CoverIntent = { anchor: SPOT_ANCHOR, spot: A, peekX: peekStand ? A.x : A.peekX, peekZ: peekStand ? A.z : A.peekZ, crouch, peekStand, ...(Number.isFinite(vx) ? { viaX: vx, viaZ: vz } : {}) };
      const trade = shoots && this.options.longShots && foe >= 0 ? this.tradeLoss(foe, raw, cover.peekX, cover.peekZ) : 0;
      raw[I.tradeLoss] = trade;
      candidates.push({ kind: 'coverSlot', move: true, x: hx, z: hz, fire, weapon: shoots ? peek.weapon : NO_WEAPON, auto: true, raw, note, cover,
        ...(shoots && foe !== target ? { aimAt: sim.id[foe] } : {}) });
      if (trade > 0) {
        // A losing trade: the slot is also offered to hide in without peeking (the fight waits for a better shot).
        const r2 = Float64Array.from(raw);
        r2[I.exposureDest] = hiddenExposure; r2[I.targetThreat] = 0; r2[I.closingThreat] = hide.raw[I.closingThreat] * (1 - hiddenShare);
        for (const f of [I.shotFromDest, I.fires, I.threatCut, I.damageShare, F('expectedDamageShare'), I.tradeLoss]) r2[f] = 0;
        r2[I.timeToShot] = HORIZON;
        candidates.push({ kind: 'coverSlot', move: true, x: hx, z: hz, fire: walking && armed, weapon: NO_WEAPON, auto: true, raw: r2, note: note + ' hide', cover });
      }
    }
    };
    offer(collect(SLOT_RADIUS, 0));
    if (!offered) offer(collect(SLOT_FAR, SLOT_RADIUS));
    if (!offered) ruledOut.push({ kind: 'coverSlot', reason: weak ? 'no spot hides from any of the fire in reach' : facing ? (held === facing ? 'every spot nearby is taken' : 'no reachable spot') : 'no hidden spot nearby' });
  }
}

const WEAPON_NAMES = Object.keys(WEAPON_ID);

export const CANDIDATE_KIND_LIST: CandidateKind[] = ['holdIdle', 'holdShoot', 'cover', 'backAway', 'reposition', 'advance', 'fallBack', 'toLine', 'coverSlot', 'jump'];
export const KIND_CODE: Record<CandidateKind, number> = { holdIdle: 0, holdShoot: 1, cover: 2, backAway: 3, reposition: 4, advance: 5, fallBack: 6, toLine: 7, coverSlot: 8, jump: 9 };

/** Expected sustained firepower for commander planning; legacy model exposure inputs retain dpsFor below. */
export function expectedDpsFor(sim: BattleSimulation, j: number, d: number) {
  const w = sim.selectWeapon(j, d);
  return w === NO_WEAPON || d > sim.weaponFor(w).range ? 0 : sim.expectedDps(j, w, d);
}

/** Share of a shot's effective-range value left at distance d: the hit chance of a spread wider than the target falls as 1/d^2. */
const falloff = (d: number, range: number) => d <= range ? 1 : (range / d) ** 2;

/** dpsFor with long shots: out to the gun's reach, falling off beyond its effective range. */
export function longDpsFor(sim: BattleSimulation, j: number, d: number) {
  const w = sim.selectWeapon(j, d);
  if (w === NO_WEAPON || d > sim.reachOf(w)) return 0;
  const gun = sim.weaponFor(w);
  return (w === WEAPON_ID.rocket ? gun.damage : gun.damage / gun.interval) * falloff(d, gun.range);
}

/** Damage per second soldier `j` can put out at distance `d` with the weapon it would pick. */
export function dpsFor(sim: BattleSimulation, j: number, d: number) {
  const w = sim.selectWeapon(j, d);
  if (w === NO_WEAPON) return 0;
  const gun = sim.weaponFor(w);
  if (d > gun.range) return 0;
  // A rocket is one blast; spread it over a second so it ranks with sustained guns.
  return w === WEAPON_ID.rocket ? gun.damage : gun.damage / gun.interval;
}

function insert(buf: Int32Array, dist: Float64Array, cap: number, j: number, d: number, limit: number) {
  if (d > limit || d >= dist[cap - 1]) return;
  let at = cap - 1;
  // Stable: equal distances keep scan order.
  while (at > 0 && d < dist[at - 1]) { dist[at] = dist[at - 1]; buf[at] = buf[at - 1]; at--; }
  dist[at] = d; buf[at] = j;
}

function angleBetween(ax: number, az: number, bx: number, bz: number) {
  const d = (ax * bx + az * bz) / (Math.hypot(ax, az) * Math.hypot(bx, bz) || 1);
  return Math.acos(Math.max(-1, Math.min(1, d)));
}

export const featureSnapshot = (raw: Float64Array) => Array.from(raw, v => +v.toFixed(4));
void CONFIG; void WEAPONS;
