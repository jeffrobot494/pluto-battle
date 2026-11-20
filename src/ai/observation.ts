/**
 * The battlefield snapshot and per-soldier observation. The shared part (threat map, team counts) is rebuilt from
 * every living unit at decision time; each soldier then pulls exact details on nearby enemies and allies from the
 * spatial grid and measures a bounded list of complete candidate actions. The model only scores what is listed here.
 */
import type { BattleSimulation } from '../simulation.ts';
import { CONFIG, NO_WEAPON, WEAPONS, WEAPON_ID } from '../config.ts';
import { FEATURE_COUNT, FEATURE_INDEX, HORIZON, kindFeature, type CandidateKind } from './features.ts';
import { JUMPJET_BIT } from '../equipment.ts';
import { JUMPJET_FLIGHT_TIME, jumpPoint } from '../jumpjets.ts';
import { MOVE } from './intent.ts';
import { SpatialGrid } from '../spatial-grid.ts';
import { Commander, type CommanderConfig } from './commander.ts';

const MUZZLE = 0.7;
/**
 * Nearby detail: the nearest `LOCAL_ENEMIES` enemies within `LOCAL_RADIUS`. When fewer are that close the search widens to
 * `WIDE_RADIUS` (beyond the longest weapon reach), so a lone sniper is seen; in a crowd the threat map covers far shooters.
 */
const LOCAL_RADIUS = 17, WIDE_RADIUS = 26, LOCAL_ENEMIES = 5, LOCAL_ALLIES = 8, ALLY_RADIUS = 6;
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
  autoWeapon: F('autoWeapon'), trained: F('trained'), blastExtra: F('blastExtra'), blastAllies: F('blastAllies'),
};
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
}
export interface RuledOut { kind: CandidateKind; reason: string; x?: number; z?: number }
export interface Observation {
  tick: number; slot: number; id: number; team: number; x: number; z: number; hp: number;
  target: number; targetId: number; enemies: number[]; allies: number[];
  candidates: Candidate[]; ruledOut: RuledOut[];
}

/** Per-soldier memory the observation needs across decisions (kept by the controller). */
export interface SoldierMemory { recentDamage: Float64Array; lastHp: Float64Array; lastKind: Int8Array }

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
  private readonly enemyBuf = new Int32Array(LOCAL_ENEMIES); private readonly enemyDist = new Float64Array(LOCAL_ENEMIES);
  private readonly allyBuf = new Int32Array(LOCAL_ALLIES); private readonly allyDist = new Float64Array(LOCAL_ALLIES);
  private enemyCount = 0; private allyCount = 0;
  private readonly blockList: Int32Array; private readonly blockDist: Float64Array;
  private readonly reach = new Float64Array(LOCAL_ENEMIES);
  /** Where each soldier stood when the map was last built (so nearby enemies can be subtracted exactly). */
  private readonly snapX: Float64Array; private readonly snapZ: Float64Array; private readonly snapReach: Float64Array; private readonly mapped: Uint8Array;

  constructor(sim: BattleSimulation, options: ObservationOptions = {}) {
    this.sim = sim; this.options = options;
    this.commander = options.commander ? new Commander(sim, options.commander) : null;
    this.columns = Math.ceil(sim.terrain.halfWidth * 2 / THREAT_CELL); this.rows = Math.ceil(sim.terrain.halfDepth * 2 / THREAT_CELL);
    const cells = this.columns * this.rows;
    this.threat = [new Float32Array(cells), new Float32Array(cells)];
    this.engageDps = [new Float32Array(cells), new Float32Array(cells)]; this.engageHp = [new Float32Array(cells), new Float32Array(cells)];
    const n = sim.hp.length;
    this.blockList = new Int32Array(sim.grid.blockCounts[0].length); this.blockDist = new Float64Array(sim.grid.blockCounts[0].length);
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
    const lead = sim.tuning.speed * ENGAGE_LEAD;
    const alive = [0, 0], hw = sim.terrain.halfWidth, hd = sim.terrain.halfDepth;
    this.mapped.fill(0);
    for (let e = 0; e < sim.used; e++) {
      if (sim.hp[e] <= 0) continue;
      alive[sim.team[e]]++;
      const reach = sim.longestRange(e);
      if (reach <= 0) continue;
      this.mapped[e] = 1; this.snapX[e] = sim.x[e]; this.snapZ[e] = sim.z[e]; this.snapReach[e] = reach;
      const grid = this.threat[1 - sim.team[e]], ex = sim.x[e], ez = sim.z[e];
      const c0 = Math.max(0, Math.floor((ex - reach + hw) / THREAT_CELL)), c1 = Math.min(this.columns - 1, Math.floor((ex + reach + hw) / THREAT_CELL));
      const r0 = Math.max(0, Math.floor((ez - reach + hd) / THREAT_CELL)), r1 = Math.min(this.rows - 1, Math.floor((ez + reach + hd) / THREAT_CELL));
      for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
        const cx = (c + 0.5) * THREAT_CELL - hw, cz = (r + 0.5) * THREAT_CELL - hd, d = Math.hypot(cx - ex, cz - ez);
        if (d <= reach) grid[r * this.columns + c] += dpsFor(sim, e, d);
      }
      if (!this.options.strength) continue;
      // Strength: the DPS of the soldier's longest weapon and its HP over every cell within reach + lead.
      const far = reach + lead, team = sim.team[e], dps = dpsFor(sim, e, reach), hp = sim.hp[e], ed = this.engageDps[team], eh = this.engageHp[team];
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
    const total = alive[0] + alive[1] || 1;
    this.aliveShare = [alive[1] / total, alive[0] / total];
    this.commander?.refresh();
    if (this.profile) this.cost.shared += performance.now() - start;
  }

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

  /**
   * Nearest LOCAL_ENEMIES enemies within WIDE_RADIUS and nearest LOCAL_ALLIES allies within ALLY_RADIUS.
   * Allies: the cells under the ally box. Enemies: the grid's coarse blocks that hold any, nearest first, stopping
   * once the next block is farther than the current fifth enemy; so a crowded front costs a block or two and an
   * empty field almost nothing. (Same set as "within LOCAL_RADIUS, widening to WIDE_RADIUS when fewer than
   * LOCAL_ENEMIES are found".)
   */
  private gather(i: number) {
    const sim = this.sim, grid = sim.grid, x = sim.x[i], z = sim.z[i], team = sim.team[i], size = grid.cellSize;
    this.enemyCount = 0; this.enemyDist.fill(Infinity); this.allyCount = 0; this.allyDist.fill(Infinity);
    const enemyCounts = grid.teamCounts[1 - team], allyCounts = grid.teamCounts[team];
    const wide2 = WIDE_RADIUS * WIDE_RADIUS, ally2 = ALLY_RADIUS * ALLY_RADIUS;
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
    // Enemy blocks within the wide radius, sorted by their nearest point.
    const B = SpatialGrid.BLOCK, blockSize = B * size, blocks = grid.blockCounts[1 - team], list = this.blockList, dist = this.blockDist;
    let count = 0;
    for (let br = Math.floor(grid.row(z - WIDE_RADIUS) / B); br <= Math.floor(grid.row(z + WIDE_RADIUS) / B); br++)
      for (let bc = Math.floor(grid.column(x - WIDE_RADIUS) / B); bc <= Math.floor(grid.column(x + WIDE_RADIUS) / B); bc++) {
        const b = br * grid.blockColumns + bc;
        if (!blocks[b]) continue;
        const left = bc * blockSize - grid.halfWidth, near = br * blockSize - grid.halfDepth;
        const ox = Math.max(left - x, 0, x - left - blockSize), oz = Math.max(near - z, 0, z - near - blockSize), d = ox * ox + oz * oz;
        if (d > wide2) continue;
        let at = count++;
        while (at > 0 && d < dist[at - 1]) { dist[at] = dist[at - 1]; list[at] = list[at - 1]; at--; }
        dist[at] = d; list[at] = b;
      }
    for (let n = 0; n < count; n++) {
      if (dist[n] > this.enemyDist[LOCAL_ENEMIES - 1]) break;
      const br = Math.floor(list[n] / grid.blockColumns), bc = list[n] - br * grid.blockColumns;
      const r1 = Math.min(grid.rows, (br + 1) * B), c1 = Math.min(grid.columns, (bc + 1) * B);
      for (let r = br * B; r < r1; r++) for (let c = bc * B; c < c1; c++) {
        const cell = r * grid.columns + c;
        this.cost.cells++;
        if (!enemyCounts[cell]) continue;
        for (let j = grid.heads[cell]; j >= 0; j = grid.next[j]) {
          if (sim.hp[j] <= 0 || sim.team[j] === team || sim.abilities.smoked[j]) continue;
          insert(this.enemyBuf, this.enemyDist, LOCAL_ENEMIES, j, (sim.x[j] - x) ** 2 + (sim.z[j] - z) ** 2, wide2);
        }
      }
    }
    while (this.enemyCount < LOCAL_ENEMIES && this.enemyDist[this.enemyCount] < Infinity) this.enemyCount++;
    while (this.allyCount < LOCAL_ALLIES && this.allyDist[this.allyCount] < Infinity) this.allyCount++;
    if (this.enemyDist[LOCAL_ENEMIES - 1] > LOCAL_RADIUS * LOCAL_RADIUS) this.cost.wideScans++;
  }

  private visible(ax: number, ay: number, az: number, bx: number, by: number, bz: number) {
    this.cost.raycasts++;
    return this.sim.sightClear(ax, ay + MUZZLE, az, bx, by + MUZZLE, bz);
  }

  /** Ally standing in the lane from (px,pz) to slot t (local allies only). */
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
    const enemies = Array.from(this.enemyBuf.subarray(0, this.enemyCount)), allies = Array.from(this.allyBuf.subarray(0, this.allyCount));
    // Snipers take a far enemy in reach (sim.sniperTarget) rather than the riflemen's nearest one. It may lie beyond the
    // local five; it then replaces the farthest of them, so it has a reach entry and counts toward exposure.
    const far = sim.inventory[i] & (1 << WEAPON_ID.sniper) ? sim.sniperTarget(i) : -1;
    if (far >= 0 && !enemies.includes(far)) { if (enemies.length < LOCAL_ENEMIES) enemies.push(far); else enemies[LOCAL_ENEMIES - 1] = far; }
    for (let n = 0; n < enemies.length; n++) this.reach[n] = sim.longestRange(enemies[n]);
    const it = sim.intents, cooldown = Math.max(0, sim.nextFire[i] - sim.time), speed = sim.tuning.speed;
    const myReach = sim.longestRange(i), canShoot = sim.inventory[i] !== 0;

    // ---- Target: the current target is kept unless another enemy offers a shot it does not. ----
    let target = far, best = Infinity;
    const current = it.target[i] ? sim.byId.get(it.target[i]) ?? -1 : -1;
    if (far < 0) for (let n = 0; n < enemies.length; n++) {
      const j = enemies[n], d = Math.hypot(sim.x[j] - x, sim.z[j] - z), w = sim.selectWeapon(i, Math.hypot(d, sim.y[j] - y));
      const shot = w !== NO_WEAPON && d <= sim.weaponFor(w).range && this.visible(x, y, z, sim.x[j], sim.y[j], sim.z[j]);
      const score = (shot ? 0 : 100) + d - (j === current ? 1.5 : 0);
      if (score < best) { best = score; target = j; }
    }

    // ---- Exposure helpers ----
    const dpsAtPoint = (px: number, pz: number, out: Float64Array, ignoreLos = false, py = sim.terrain.heightAt(px, pz)) => {
      let lanes = 0, reachable = 0;
      for (let n = 0; n < enemies.length; n++) {
        const j = enemies[n], d = Math.hypot(sim.x[j] - px, sim.z[j] - pz, sim.y[j] - py);
        out[n] = 0;
        if (d > this.reach[n]) continue;
        const dps = dpsFor(sim, j, d);
        if (dps <= 0) continue;
        reachable += dps;
        if (ignoreLos || this.visible(sim.x[j], sim.y[j], sim.z[j], px, py, pz)) { out[n] = dps; lanes += dps; }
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
      const shot = d <= range && this.visible(px, py, pz, sim.x[target], sim.y[target], sim.z[target]) && !this.laneBlocked(px, pz, target);
      return { shot, w, d, range };
    };

    const here = new Float64Array(LOCAL_ENEMIES), there = new Float64Array(LOCAL_ENEMIES), mid = new Float64Array(LOCAL_ENEMIES);
    const now = dpsAtPoint(x, z, here);
    const exposureNow = now.lanes * HORIZON / hp;
    const shotHere = shotFrom(x, y, z);
    const outranged = target >= 0 && sim.longestRange(target) > myReach ? 1 : 0;
    const enemyShare = this.aliveShare[team];
    const recent = memory.recentDamage[i];

    const candidates: Candidate[] = [], ruledOut: RuledOut[] = [];
    const reachable = (px: number, pz: number) => sim.terrain.canStand(px, pz, sim.tuning.radius) && sim.terrain.canTraverse(x, z, px, pz, sim.tuning.radius);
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
    // Health is capped at the standard maximum, so a scenario's extra-tough ally does not make a healthy soldier read as wounded.
    const full = sim.tuning.health, health = (k: number) => Math.min(sim.hp[k], full);
    let allyHp = 0;
    for (let n = 0; n < this.allyCount; n++) allyHp += health(this.allyBuf[n]);
    const hpVsAllies = this.allyCount ? health(i) - allyHp / this.allyCount : 0;
    const fresher = (k: number) => health(k) > health(i) + 10;
    const screenedAt = (px: number, pz: number) => {
      let count = 0, screened = 0;
      for (let n = 0; n < enemies.length; n++) {
        const j = enemies[n], dx = px - sim.x[j], dz = pz - sim.z[j], len2 = dx * dx + dz * dz;
        if (len2 > (this.reach[n] + speed * HORIZON) ** 2 || len2 < 1e-6) continue;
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
          damage = shots * gun.damage;
          const needed = Math.ceil(targetHp / gun.damage);
          if (needed <= shots) tKill = timeToShot + (needed - 1) * gun.interval;
        }
      }
      // Route: midpoint sample over the walking time. The target is left out where this action would already be shooting it.
      let route = 0;
      if (move && travel > 0) {
        const mx = (x + px) / 2, mz = (z + pz) / 2, m = dpsAtPoint(mx, mz, mid);
        let lanes = m.lanes;
        if (tIndex >= 0 && fireable && cooldown <= travel / 2 + 0.05) {
          const d = Math.hypot(sim.x[target] - mx, sim.z[target] - mz), w = weapon !== NO_WEAPON ? weapon : sim.selectWeapon(i, d);
          if (w !== NO_WEAPON && d <= sim.weaponFor(w).range) lanes -= mid[tIndex];
        }
        route = lanes * travel / hp;
      }
      if (jumping) {
        const plan = sim.jumpjets.plan(i, px, pz)!;
        route = 0;
        for (const progress of [1 / 6, 0.5, 5 / 6]) {
          const p = jumpPoint(plan, progress);
          route += dpsAtPoint(p.x, p.z, mid, false, p.y).lanes * JUMPJET_FLIGHT_TIME / (3 * hp);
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
        if (d <= this.snapReach[j]) localReach += dpsFor(sim, j, d);
      }
      const far = Math.max(0, this.threatAt(team, px, pz) - localReach - 1e-3) * HORIZON / hp;
      // Enemies that are out of reach of the waypoint now but could walk into reach before the horizon ends.
      let closing = 0;
      for (let n = 0; n < enemies.length; n++) {
        const j = enemies[n], d = Math.hypot(sim.x[j] - px, sim.z[j] - pz), gap = d - this.reach[n];
        if (gap <= 0 || gap >= speed * HORIZON) continue;
        if (!this.visible(sim.x[j], sim.y[j], sim.z[j], px, py, pz)) continue;
        closing += dpsFor(sim, j, this.reach[n]) * (HORIZON - gap / speed);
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
      raw[I.travelTime] = travel; raw[I.fires] = fireable ? 1 : 0;
      raw[I.shotNow] = shotHere.shot ? 1 : 0; raw[I.shotFromDest] = shot.shot ? 1 : 0;
      raw[I.rangeRatio] = target >= 0 && shot.range > 0 ? shot.d / shot.range : 2;
      raw[I.damageShare] = Math.min(1, damage / targetHp);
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
      if (trainedMask) for (let w = 0; w < TRAINED_FEATURE.length; w++) if (TRAINED_FEATURE[w] >= 0 && trainedMask & (1 << w)) raw[TRAINED_FEATURE[w]] = 1;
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
          if (ok && !sim.terrain.canTraverse(x, z, nx, nz, sim.tuning.radius)) break;
          px = nx; pz = nz; ok = true;
        }
      } else if (target >= 0) {
        const dx = sim.x[target] - x, dz = sim.z[target] - z, l = Math.hypot(dx, dz);
        if (l > 0.5) { px = x + dx / l * Math.min(2.5, l - 0.5); pz = z + dz / l * Math.min(2.5, l - 0.5); ok = true; }
      }
      if (!ok) ruledOut.push({ kind: 'advance', reason: nav ? 'no route step (field not ready or at the goal)' : 'no target' });
      else if (!sim.terrain.canStand(px, pz, sim.tuning.radius)) ruledOut.push({ kind: 'advance', reason: 'route step lands on blocked ground', x: px, z: pz });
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
      if (!duplicate && kind !== 'holdIdle' && kind !== 'holdShoot' && kind !== 'jump') {
        if (sim.terrain.canStand(px, pz, sim.tuning.radius)) candidates.push(build(kind, true, px, pz, !!it.fire[i], `continue ${kind}`, skilled ? it.weapon[i] : NO_WEAPON));
        else ruledOut.push({ kind, reason: 'current waypoint no longer standable', x: px, z: pz });
      }
    }
    if (this.profile) this.cost.candidates += performance.now() - start;
    return { tick: sim.tick, slot: i, id: sim.id[i], team, x, z, hp: sim.hp[i], target, targetId: target >= 0 ? sim.id[target] : 0, enemies, allies, candidates, ruledOut };
  }
}

const WEAPON_NAMES = Object.keys(WEAPON_ID);

export const CANDIDATE_KIND_LIST: CandidateKind[] = ['holdIdle', 'holdShoot', 'cover', 'backAway', 'reposition', 'advance', 'fallBack', 'toLine', 'jump'];
export const KIND_CODE: Record<CandidateKind, number> = { holdIdle: 0, holdShoot: 1, cover: 2, backAway: 3, reposition: 4, advance: 5, fallBack: 6, toLine: 7, jump: 8 };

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
