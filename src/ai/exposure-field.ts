/**
 * Exposure field: can an enemy gun see a body standing at a point, answered mostly from a per-army cache instead of a
 * full sight ray per (gun, point). Used by cover-spot models (v7) for every exposure measure; others keep exact rays.
 *
 * Each line of sight is split in two:
 * - Far part, cached: the ray from the gun to a point NEAR short of the centre of the CELL-sized cell holding the
 *   point, through terrain, rocks, cover and smoke (world-collision sight). One per (army, cell, height, gun) per
 *   REFRESH_TICKS (about 500 ms), shared by the whole army; worked out lazily on first ask.
 * - Near part, exact per point: the last NEAR of the line, against the outlines of the rocks and cover beside the point
 *   (shadow-map clip, with their height span) and the ground (height samples every NEAR_STEP). So a body tucked in
 *   beside cover is judged by its own position, not its cell's.
 * Guns within NEAR + 1 of the point get the exact full ray.
 */
import type { Footprint } from '../cover.ts';
import type { BattleSimulation } from '../simulation.ts';
import { blocks, REFRESH_TICKS } from './shadow-map.ts';

const CELL = 0.5, NEAR = 3, NEAR_STEP = 0.4;
const UNKNOWN = 0, HIDDEN = 1, CLEAR = 2;

const fields = new WeakMap<BattleSimulation, Map<number, ExposureField>>();
/** One field per army (the side being looked at) per battle. */
export function exposureFieldOf(sim: BattleSimulation, team: number) {
  let byTeam = fields.get(sim);
  if (!byTeam) { byTeam = new Map(); fields.set(sim, byTeam); }
  let f = byTeam.get(team);
  if (!f) { f = new ExposureField(sim); byTeam.set(team, f); }
  return f;
}

export class ExposureField {
  /** Rays cast (far parts and exact close ones), for the bench. */
  rays = 0;
  private builtAt = -Infinity;
  private readonly cells = new Map<number, Uint8Array>();
  private readonly pool: Uint8Array[] = [];
  private readonly levels: number[] = [];
  private readonly columns: number;
  private readonly near: Footprint[] = [];
  /** The last cell asked about at each height (asks come in runs per point). */
  private readonly lastKey = new Float64Array(8).fill(-1);
  private readonly lastCell: (Uint8Array | null)[] = new Array(8).fill(null);
  private nearX = NaN; private nearZ = NaN; private nearTop = 0;
  private readonly sim: BattleSimulation;
  constructor(sim: BattleSimulation) {
    this.sim = sim;
    this.columns = Math.ceil(sim.terrain.halfWidth * 2 / CELL) + 1;
  }

  private refresh() {
    const sim = this.sim;
    if (sim.tick - this.builtAt < REFRESH_TICKS) return;
    this.builtAt = sim.tick;
    for (const a of this.cells.values()) { a.fill(UNKNOWN); this.pool.push(a); }
    this.cells.clear(); this.nearX = NaN; this.lastKey.fill(-1); this.lastCell.fill(null);
  }

  private level(height: number) {
    let n = this.levels.indexOf(height);
    if (n < 0) { n = this.levels.length; this.levels.push(height); }
    return n;
  }

  /** Can gun `j` (eye at its muzzle) see the point `height` above the ground at (px, pz), ground py? */
  sees(j: number, px: number, py: number, pz: number, height: number) {
    this.refresh();
    const sim = this.sim, gx = sim.x[j], gz = sim.z[j], gy = sim.y[j] + sim.muzzle(j), ty = py + height;
    const d = Math.hypot(gx - px, gz - pz);
    if (d < NEAR + 1) { this.rays++; return sim.collision.hasLineOfSight(gx, gy, gz, px, ty, pz); }
    // Far part, from the cell's centre.
    const c = Math.floor((px + sim.terrain.halfWidth) / CELL), r = Math.floor((pz + sim.terrain.halfDepth) / CELL);
    const level = this.level(height), key = (r * this.columns + c) * 8 + level;
    let cell = this.lastKey[level] === key ? this.lastCell[level]! : this.cells.get(key);
    if (!cell) { cell = this.pool.pop() ?? new Uint8Array(sim.capacity); this.cells.set(key, cell); }
    this.lastKey[level] = key; this.lastCell[level] = cell;
    let s = cell[j];
    if (s === UNKNOWN) {
      const cx = (c + 0.5) * CELL - sim.terrain.halfWidth, cz = (r + 0.5) * CELL - sim.terrain.halfDepth;
      const cy = sim.collision.static.sampleSupport(cx, cz) + height, dc = Math.max(NEAR, Math.hypot(gx - cx, gz - cz));
      this.rays++;
      const qx = cx + (gx - cx) * (NEAR / dc), qz = cz + (gz - cz) * (NEAR / dc), qy = cy + (gy - cy) * (NEAR / dc);
      s =sim.collision.hasLineOfSight(gx, gy, gz, qx, qy, qz) ? CLEAR : HIDDEN;
      cell[j] = s;
    }
    if (s === HIDDEN) return false;
    // Near part, exact: rocks and cover beside the point, then the ground.
    if (px !== this.nearX || pz !== this.nearZ) {
      this.near.length = 0; sim.collision.static.coverFootprints(px, pz, NEAR + 0.5, this.near);
      this.nearX = px; this.nearZ = pz;
      this.nearTop = sim.collision.static.supportCeiling(px - NEAR, pz - NEAR, px + NEAR, pz + NEAR);
    }
    for (const f of this.near) if (blocks(f, gx, gy, gz, px, ty, pz)) return false;
    const ux = (gx - px) / d, uz = (gz - pz) / d, slope = (gy - ty) / d;
    // No ground near the point reaches the line: nothing to sample.
    if (Math.min(ty, ty + slope * NEAR) > this.nearTop) return true;
    for (let t = NEAR_STEP; t <= NEAR + 1e-9; t += NEAR_STEP)
      if (sim.collision.static.sampleSupport(px + ux * t, pz + uz * t) > ty + slope * t) return false;
    return true;
  }
}
