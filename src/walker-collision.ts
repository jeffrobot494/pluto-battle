import type { Footprint } from './cover.ts';
import type { StaticCollisionView, BattleCollision } from './world-collision.ts';
import { WALKER, VEHICLE_TYPES } from './vehicle-types.ts';
import { raySegmentCapsule } from './collision.ts';
import type { TuningValues } from './tuning.ts';
import { CONFIG } from './config.ts';

/** Conservative convex footprint sweep, using the real piece outlines and their full vertical span. */
function overlaps(p: Footprint, x: number, z: number, tx: number, tz: number, r: number) {
  let enter = 0, leave = 1;
  const a = p.corners;
  let area = 0;
  for (let i = 0; i < a.length; i += 2) { const j = (i + 2) % a.length; area += a[i] * a[j + 1] - a[j] * a[i + 1]; }
  for (let i = 0; i < a.length; i += 2) {
    const j = (i + 2) % a.length, ex = a[j] - a[i], ez = a[j + 1] - a[i + 1], sign = area > 0 ? 1 : -1;
    const nx = ez * sign, nz = -ex * sign, len = Math.hypot(nx, nz);
    const d = (x - a[i]) * nx + (z - a[i + 1]) * nz - r * len, v = (tx - x) * nx + (tz - z) * nz;
    if (Math.abs(v) < 1e-10) { if (d > 0) return false; }
    else if (v < 0) enter = Math.max(enter, -d / v); else leave = Math.min(leave, -d / v);
    if (enter > leave) return false;
  }
  return true;
}

/** Static walker profile: ground support is separate from crossing an obstacle. Never uses cover as ground. */
export function walkerClear(world: StaticCollisionView, x: number, z: number, tx: number, tz: number, t: TuningValues, scratch: Footprint[]) {
  const radius = WALKER.radius, terrain = world.terrain;
  if (!terrain.driveClear(x, z, tx, tz, radius, WALKER.terrainSlope, undefined, true)) return false;
  const count = Math.max(1, Math.ceil(Math.hypot(tx - x, tz - z) / 0.2));
  let height = world.sampleSupport(x, z);
  for (let n = 1; n <= count; n++) {
    const h = world.sampleSupport(x + (tx - x) * n / count, z + (tz - z) * n / count);
    if (Math.abs(h - height) > t.walkerTerrainStep) return false;
    height = h;
  }
  scratch.length = 0;
  world.coverFootprints((x + tx) / 2, (z + tz) / 2, Math.hypot(tx - x, tz - z) / 2 + radius + 0.1, scratch);
  for (const p of scratch) {
    if (!overlaps(p, x, z, tx, tz, radius)) continue;
    const base = Math.min(world.sampleSupport(x, z), world.sampleSupport(tx, tz));
    if (p.top - base > t.walkerCoverHeight || p.top >= base + WALKER.hull.bottom) return false;
    // A complete crossing needs a landing within one stride, beyond both faces plus the foot padding.
    const d = Math.hypot(tx - x, tz - z), ux = d > 1e-8 ? (tx - x) / d : 0, uz = d > 1e-8 ? (tz - z) / d : 1;
    let lo = Infinity, hi = -Infinity;
    for (let k = 0; k < p.corners.length; k += 2) { const a = p.corners[k] * ux + p.corners[k + 1] * uz; lo = Math.min(lo, a); hi = Math.max(hi, a); }
    if (hi - lo + WALKER.footRadius * 2 + 0.08 > t.walkerStride) return false;
  }
  return true;
}

/** Shared by navigation and live movement, so both use the same supported foot placements. */
export function walkerLanding(world: StaticCollisionView, x: number, z: number, yaw: number, side: number, t: TuningValues) {
  const sn = Math.sin(yaw), cs = Math.cos(yaw), base = world.sampleSupport(x, z);
  for (const ahead of [0, .25, -.25, .5, -.5, .75, -.75]) {
    const fx = x + side * WALKER.footOffset * cs + ahead * sn, fz = z - side * WALKER.footOffset * sn + ahead * cs;
    if (world.canOccupy(fx, fz, WALKER.footRadius + .03) && Math.abs(world.sampleSupport(fx, fz) - base) <= t.walkerTerrainStep) return { x: fx, y: world.sampleSupport(fx, fz), z: fz };
  }
  return null;
}

export function walkerStanceClear(world: StaticCollisionView, x: number, z: number, yaw: number, t: TuningValues) {
  return !!walkerLanding(world, x, z, yaw, -1, t) && !!walkerLanding(world, x, z, yaw, 1, t);
}

/** Graph edges require supported feet along the travel heading, not just a clear body disk. */
export function walkerRouteClear(world: StaticCollisionView, x: number, z: number, tx: number, tz: number, t: TuningValues) {
  if (!world.checkWalker(x, z, tx, tz, t)) return false;
  const distance = Math.hypot(tx - x, tz - z), yaw = Math.atan2(tx - x, tz - z);
  if (distance < 1e-8) {
    for (let n = 0; n < 4; n++) if (walkerStanceClear(world, x, z, n * Math.PI / 4, t)) return true;
    return false;
  }
  const steps = Math.max(1, Math.ceil(distance / .4));
  for (let n = 0; n <= steps; n++) {
    const u = n / steps;
    if (!walkerStanceClear(world, x + (tx - x) * u, z + (tz - z) * u, yaw, t)) return false;
  }
  return true;
}

/** Validate the lifted trajectory, not just obstacle height and the landing disk. */
export function walkerFootArc(world: StaticCollisionView, x: number, y: number, z: number, tx: number, ty: number, tz: number, t: TuningValues, scratch: Footprint[]) {
  if (Math.hypot(tx - x, tz - z) > t.walkerStride + 0.01 || !world.canOccupy(tx, tz, WALKER.footRadius + 0.03)) return false;
  scratch.length = 0;
  world.coverFootprints((x + tx) / 2, (z + tz) / 2, Math.hypot(tx - x, tz - z) / 2 + WALKER.footDepth, scratch);
  for (let n = 0; n <= 20; n++) {
    const u = n / 20, blend = u * u * (3 - 2 * u), fx = x + (tx - x) * blend, fz = z + (tz - z) * blend;
    const fy = y + (ty - y) * blend + Math.sin(u * Math.PI) * (t.walkerCoverHeight + 0.4);
    if (fy < world.sampleSupport(fx, fz) - 0.02) return false;
    for (const p of scratch) if (fy < p.top - 0.001 && fy + 0.22 > p.bottom && overlaps(p, fx, fz, fx, fz, WALKER.footRadius)) return false;
  }
  return true;
}

/** A capsule along an arbitrary articulated link, in the same pose as the render cylinder. */
export function rayWalkerLink(x: number, y: number, z: number, dx: number, dy: number, dz: number, ax: number, ay: number, az: number, bx: number, by: number, bz: number, radius: number) {
  const length = Math.hypot(bx - ax, by - ay, bz - az);
  if (length < 1e-9) return Infinity;
  const ux = (bx - ax) / length, uy = (by - ay) / length, uz = (bz - az) / length;
  const horizontal = Math.hypot(ux, uz), ex = horizontal ? uz / horizontal : 1, ez = horizontal ? -ux / horizontal : 0;
  const zx = uy * ez, zy = uz * ex - ux * ez, zz = -uy * ex;
  const ox = x - ax, oy = y - ay, oz = z - az;
  return raySegmentCapsule(ox * ex + oz * ez, ox * ux + oy * uy + oz * uz, ox * zx + oy * zy + oz * zz,
    dx * ex + dz * ez, dx * ux + dy * uy + dz * uz, dx * zx + dy * zy + dz * zz, 0, 0, length, 0, radius);
}

/** Battle adapter. Hulls block; low feet may contact infantry. At assignment all infantry must be clear. */
export function checkWalker(world: BattleCollision, v: number, x: number, z: number, yaw: number, tx: number, tz: number, tyaw: number, ignore: readonly number[] = [], placing = false) {
  const s = world.sim, f = s.vehicles, t = s.tuning;
  if (!world.static.checkWalker(x, z, tx, tz, t)) return false;
  for (let n = 0; n < f.count; n++) {
    const j = f.active[n]; if (j === v) continue;
    const r = WALKER.radius + VEHICLE_TYPES[f.type[j]].reach;
    const dx = tx - x, dz = tz - z, d = dx * dx + dz * dz;
    const a = d ? Math.max(0, Math.min(1, ((f.x[j] - x) * dx + (f.z[j] - z) * dz) / d)) : 0;
    if ((x + a * dx - f.x[j]) ** 2 + (z + a * dz - f.z[j]) ** 2 < r * r) return false;
  }
  // Feet require supported, clear landings, including when the body crosses low cover.
  for (const side of [-1, 1]) {
    const p = world.walkerLanding(tx, tz, tyaw, side);
    if (!p) return false;
    if (v >= 0) {
      const k = v * 2 + (side > 0 ? 1 : 0), w = f.walker;
      if (Math.hypot(p.x - w.footX[k], p.z - w.footZ[k]) > t.walkerStride) return false;
    }
  }
  // Guarantee two static emergency exits before accepting a pose (dynamic crowds can yield later).
  let exits = 0;
  for (let n = 0; n < 16; n++) {
    const a = n * Math.PI / 8, ex = tx + Math.sin(a) * 1.4, ez = tz + Math.cos(a) * 1.4;
    if (world.static.canOccupy(ex, ez, t.radius)) exits++;
  }
  if (exits < 2) return false;
  const g = s.grid, r = WALKER.reach + t.radius;
  for (let row = g.row(tz - r); row <= g.row(tz + r); row++) for (let col = g.column(tx - r); col <= g.column(tx + r); col++) {
    for (let i = g.heads[row * g.columns + col]; i >= 0; i = g.next[i]) {
      if (ignore.includes(i) || !f.onFoot(i)) continue;
      if (!placing && s.y[i] + s.bodyHeight(i) < world.static.sampleSupport(tx, tz) + WALKER.hull.bottom) continue;
      if (Math.hypot(s.x[i] - tx, s.z[i] - tz) < WALKER.radius + s.radius[i]) return false;
    }
  }
  return true;
}

/** Relative swept contact. Includes a soldier crossing the foot between tick endpoints. */
export function footContacts(world: BattleCollision, x: number, y: number, z: number, tx: number, ty: number, tz: number, visit: (i: number) => void) {
  const s = world.sim, f = s.vehicles, g = s.grid, margin = WALKER.footRadius + s.tuning.radius + 0.8;
  for (let row = g.row(Math.min(z, tz) - margin); row <= g.row(Math.max(z, tz) + margin); row++) for (let col = g.column(Math.min(x, tx) - margin); col <= g.column(Math.max(x, tx) + margin); col++) {
    for (let i = g.heads[row * g.columns + col]; i >= 0; i = g.next[i]) {
      if (!f.onFoot(i) || s.hp[i] <= 0) continue;
      const dx = tx - x - (s.x[i] - s.previousX[i]), dy = ty - y - (s.y[i] - s.previousY[i]), dz = tz - z - (s.z[i] - s.previousZ[i]), length = Math.hypot(dx, dy, dz);
      const d = raySegmentCapsule(x, y, z, length ? dx / length : 0, length ? dy / length : 1, length ? dz / length : 0,
        s.previousX[i], s.previousY[i] + s.radius[i], s.previousY[i] + CONFIG.soldier.height - s.radius[i], s.previousZ[i], WALKER.footRadius + s.radius[i]);
      if (d <= length + 1e-8) visit(i);
    }
  }
}
