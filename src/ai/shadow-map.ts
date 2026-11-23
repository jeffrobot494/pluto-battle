/**
 * Shadow map: where an army's soldiers can stand hidden from the enemy, worked out from the cover itself and the
 * enemy guns, with no precomputed positions.
 *
 * Seen from above, every solid obstacle (cover piece or rock, as a convex outline from
 * StaticCollisionView.coverFootprints) casts a shadow away from each enemy gun: the wedge between the lines from the
 * gun past the outline's edges. Tall cover's shadow runs on; low cover's ends where the line over its top drops below
 * the height that must stay hidden. A body is hidden from a gun when the lines from that gun to the body's head and
 * to both its sides (± its radius) all pass through some obstacle within its height span: the wedge test, done exactly
 * per point with a 2D segment clip and the line's height along it.
 *
 * Per army, per obstacle, lazily: an obstacle's spots are worked out only when a soldier of that army asks about it,
 * and kept for REFRESH_TICKS (about 500 ms); teammates reuse them. Spots are found by walking the outline at body
 * distance and keeping the stretches hidden from most of the fire; the decision layer prices them (it never filters).
 */
import { CONFIG } from '../config.ts';
import { COVER_LEAN, type CoverAnchor, type Footprint } from '../cover.ts';
import type { BattleSimulation } from '../simulation.ts';

/** About 500 ms of ticks. */
export const REFRESH_TICKS = Math.round(0.5 / CONFIG.step);
/** Obstacles within this of a point can hide it (cover you stand beside, not a rock across the field). */
const BESIDE = 3;
/** Step along an outline when looking for spots; the gap kept between body and outline, widened in GAP_STEP up to
 * GAP_MAX until the body stands clear by CLEAR (the outline is the mid-height one: tapered cover is wider at its base). */
const STEP = 0.3, GAP = 0.06, GAP_STEP = 0.05, GAP_MAX = 0.6, CLEAR = 0.08;

export interface Gun { slot: number; x: number; z: number; eye: number; reach: number; dps: number }
export interface Exposure { reach: number; open: number; hidden: number }
/** A hidden spot, shaped like a cover anchor so the cover phases (approach, hide, peek) can play it: `peekX/peekZ` is
 * where a side peek steps to (round the nearer end of the edge it stands by), `leanX/leanZ` the lean that way. */
export interface ShadowSpot extends CoverAnchor { hidden: number; reach: number }

/** Parameter range [enter, exit] where segment (ax, az)→(bx, bz) lies inside convex polygon `c`, or null. */
function clip(c: readonly number[], ax: number, az: number, bx: number, bz: number): [number, number] | null {
  const n = c.length / 2, dx = bx - ax, dz = bz - az;
  // Orientation-free: use the polygon's signed area so the inside is to the same side of every edge.
  let area = 0;
  for (let k = 0; k < n; k++) { const m = (k + 1) % n; area += c[2 * k] * c[2 * m + 1] - c[2 * m] * c[2 * k + 1]; }
  const sign = area >= 0 ? 1 : -1;
  let enter = 0, exit = 1;
  for (let k = 0; k < n; k++) {
    const m = (k + 1) % n, ex = c[2 * m] - c[2 * k], ez = c[2 * m + 1] - c[2 * k + 1];
    // Inside when cross(edge, p - start) * sign >= 0.
    const f0 = sign * (ex * (az - c[2 * k + 1]) - ez * (ax - c[2 * k])), df = sign * (ex * dz - ez * dx);
    if (Math.abs(df) < 1e-12) { if (f0 < 0) return null; continue; }
    const t = -f0 / df;
    if (df > 0) enter = Math.max(enter, t); else exit = Math.min(exit, t);
    if (enter > exit) return null;
  }
  return [enter, exit];
}

/** Does obstacle `f` block the line from (gx, gy, gz) to (px, py, pz)? */
export function blocks(f: Footprint, gx: number, gy: number, gz: number, px: number, py: number, pz: number) {
  const span = clip(f.corners, gx, gz, px, pz);
  if (!span) return false;
  // Height along the line is linear: it is blocked when it is within [bottom, top] somewhere inside the outline.
  const h0 = gy + (py - gy) * span[0], h1 = gy + (py - gy) * span[1];
  return Math.min(h0, h1) <= f.top && Math.max(h0, h1) >= f.bottom;
}

/** One shadow map per army per battle, shared by every controller on that side. */
const maps = new WeakMap<BattleSimulation, Map<number, ShadowMap>>();
export function shadowMapOf(sim: BattleSimulation, team: number, gunReach: (slot: number) => number, gunDps: (slot: number, d: number) => number) {
  let byTeam = maps.get(sim);
  if (!byTeam) { byTeam = new Map(); maps.set(sim, byTeam); }
  let map = byTeam.get(team);
  if (!map) { map = new ShadowMap(sim, team, gunReach, gunDps); byTeam.set(team, map); }
  return map;
}

export class ShadowMap {
  guns: Gun[] = [];
  private builtAt = -Infinity;
  private readonly spots = new Map<string, ShadowSpot[]>();
  private readonly near: Footprint[] = [];

  private readonly sim: BattleSimulation; readonly team: number;
  private readonly gunReach: (slot: number) => number; private readonly gunDps: (slot: number, d: number) => number;
  constructor(sim: BattleSimulation, team: number, gunReach: (slot: number) => number, gunDps: (slot: number, d: number) => number) {
    this.sim = sim; this.team = team; this.gunReach = gunReach; this.gunDps = gunDps;
  }

  /** Enemy guns, rebuilt every REFRESH_TICKS; spots are dropped with them. */
  refresh() {
    const sim = this.sim;
    if (sim.tick - this.builtAt < REFRESH_TICKS) return;
    this.builtAt = sim.tick; this.spots.clear(); this.guns.length = 0;
    for (let j = 0; j < sim.used; j++) {
      if (sim.hp[j] <= 0 || sim.team[j] === this.team || sim.inventory[j] === 0) continue;
      this.guns.push({ slot: j, x: sim.x[j], z: sim.z[j], eye: sim.y[j] + sim.muzzle(j), reach: this.gunReach(j), dps: this.gunDps(j, 0) });
    }
  }

  /** Fire reaching a body standing at (px, pz) with its head at `head` above the ground, and how much of it the
   * obstacles beside it hide. A gun counts as hidden only when the head and both sides are covered. */
  exposure(px: number, pz: number, head: number, radius = this.sim.tuning.radius): Exposure {
    this.refresh();
    const sim = this.sim, ground = sim.terrain.heightAt(px, pz), near = this.near;
    near.length = 0; sim.collision.static.coverFootprints(px, pz, BESIDE, near);
    let reach = 0, open = 0;
    for (const g of this.guns) {
      const d = Math.hypot(g.x - px, g.z - pz);
      if (d > g.reach || d < 1e-6) continue;
      const w = this.gunDps(g.slot, d);
      if (w <= 0) continue;
      reach += w;
      const sx = -(g.z - pz) / d * radius, sz = (g.x - px) / d * radius;
      let hidden = true;
      for (const [ox, oz, h] of [[0, 0, head], [sx, sz, head * 0.8], [-sx, -sz, head * 0.8]]) {
        let blocked = false;
        for (const f of near) if (blocks(f, g.x, g.eye, g.z, px + ox, ground + h, pz + oz)) { blocked = true; break; }
        if (!blocked) { hidden = false; break; }
      }
      if (!hidden) open += w;
    }
    return { reach, open, hidden: reach > 0 ? 1 - open / reach : 1 };
  }

  /** Hidden spots along obstacle outlines within `radius` of (x, z), each the most hidden point of a stretch of the
   * outline at body distance, at most one per `spacing` along it. Cached per obstacle until the next refresh. */
  spotsNear(x: number, z: number, radius: number, crouchHead: number, standHead: number, spacing = 0.7): ShadowSpot[] {
    this.refresh();
    const sim = this.sim, found: Footprint[] = [], out: ShadowSpot[] = [];
    sim.collision.static.coverFootprints(x, z, radius, found);
    for (const f of found) {
      const key = this.keyOf(f);
      let list = this.spots.get(key);
      if (!list) { list = this.outlineSpots(f, crouchHead, standHead, spacing); this.spots.set(key, list); }
      for (const s of list) if (Math.hypot(s.x - x, s.z - z) <= radius) out.push(s);
    }
    return out;
  }

  private keyOf(f: Footprint) { return `${f.id}:${f.corners[0]}:${f.corners[1]}`; }

  private outlineSpots(f: Footprint, crouchHead: number, standHead: number, spacing: number): ShadowSpot[] {
    const sim = this.sim, c = f.corners, n = c.length / 2, r = sim.tuning.radius;
    let cx = 0, cz = 0;
    for (let k = 0; k < n; k++) { cx += c[2 * k]; cz += c[2 * k + 1]; }
    cx /= n; cz /= n;
    const points: ShadowSpot[] = [];
    for (let k = 0; k < n; k++) {
      const m = (k + 1) % n, ax = c[2 * k], az = c[2 * k + 1], ex = c[2 * m] - ax, ez = c[2 * m + 1] - az, len = Math.hypot(ex, ez);
      if (len < 1e-6) continue;
      // Outward normal of this edge.
      let nx = ez / len, nz = -ex / len;
      if ((ax + ex / 2 - cx) * nx + (az + ez / 2 - cz) * nz < 0) { nx = -nx; nz = -nz; }
      for (let t = STEP / 2; t < len; t += STEP) {
        let px = NaN, pz = NaN;
        for (let gap = GAP; gap <= GAP_MAX + 1e-9; gap += GAP_STEP) {
          const qx = ax + ex * t / len + nx * (r + gap), qz = az + ez * t / len + nz * (r + gap);
          if (sim.collision.static.canOccupy(qx, qz, r + CLEAR)) { px = qx; pz = qz; break; }
        }
        if (!Number.isFinite(px)) continue;
        const tall = f.top - sim.terrain.heightAt(px, pz) >= standHead;
        const head = tall ? standHead : crouchHead;
        const e = this.exposure(px, pz, head);
        if (e.reach <= 0) continue;
        // Side peek: along the edge, round its nearer end (the farther end when the nearer cannot be walked to).
        let peekX = px, peekZ = pz, tx = ex / len, tz = ez / len;
        for (const [dir, to] of (t < len / 2 ? [[-1, t], [1, len - t]] : [[1, len - t], [-1, t]]) as [number, number][]) {
          const qx = px + dir * tx * (to + r + 0.3), qz = pz + dir * tz * (to + r + 0.3);
          if (sim.collision.static.canOccupy(qx, qz, r) && sim.collision.static.checkMovement(px, pz, qx, qz, r)) { peekX = qx; peekZ = qz; tx *= dir; tz *= dir; break; }
        }
        points.push({ object: f.id, x: px, z: pz, nx, nz, stance: tall ? 'stand' : 'crouch', peekX, peekZ, leanX: tx * COVER_LEAN, leanZ: tz * COVER_LEAN, hidden: e.hidden, reach: e.reach });
      }
    }
    // Keep the most hidden points first, at least `spacing` apart.
    points.sort((a, b) => b.hidden - a.hidden || a.x - b.x || a.z - b.z);
    const kept: ShadowSpot[] = [];
    for (const p of points) if (p.hidden > 0 && kept.every(q => Math.hypot(q.x - p.x, q.z - p.z) >= spacing)) kept.push(p);
    return kept;
  }
}
