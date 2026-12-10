import { isWalker } from './vehicle-types.ts';
import { CONFIG } from './config.ts';
import { Navigation, NavigationBuild, type NavigationProfile } from './navigation.ts';
import { TruckFields } from './truck-navigation.ts';
import { staticWorld, type WorldObjectRef } from './world-collision.ts';
import { DRIVER, GUNNER, WALKER, WALKER_TYPE, angleDelta } from './vehicle-types.ts';
import { raySegmentCapsule } from './collision.ts';
import { rayWalkerLink, walkerRouteClear } from './walker-collision.ts';
import { walkerKnee } from './walker-leg-pose.ts';
import type { VehicleFleet, Wreck } from './vehicles.ts';
import { KILL_CAUSE } from './kill-cause.ts';

/** Fixed-tick gait; the renderer and hull queries read these same foot positions. */
export class WalkerController {
  readonly phase: Float64Array;
  readonly footX: Float64Array; readonly footY: Float64Array; readonly footZ: Float64Array;
  readonly previousFootX: Float64Array; readonly previousFootY: Float64Array; readonly previousFootZ: Float64Array;
  readonly startX: Float64Array; readonly startY: Float64Array; readonly startZ: Float64Array;
  readonly goalX: Float64Array; readonly goalY: Float64Array; readonly goalZ: Float64Array;
  readonly stepId: Int32Array;
  readonly hits = new Map<number, Set<number>>();
  readonly targets = new Map<number, WorldObjectRef>();
  readonly exits: Wreck[] = [];
  readonly metrics = { moves: 0, blocked: 0, strikes: 0, exits: 0, graphBuilds: 0 };
  navigation: Navigation | null = null;
  private build: NavigationBuild | null = null;
  private revision = -1;
  private buildingRevision = -1;
  readonly fields: TruckFields;
  private readonly f: VehicleFleet;
  private readonly knee = { x: 0, y: 0, z: 0 };
  constructor(fleet: VehicleFleet) {
    this.f = fleet;
    const n = fleet.sim.capacity, make = () => new Float64Array(n * 2);
    this.phase = new Float64Array(n);
    this.footX = make(); this.footY = make(); this.footZ = make();
    this.previousFootX = make(); this.previousFootY = make(); this.previousFootZ = make();
    this.startX = make(); this.startY = make(); this.startZ = make(); this.goalX = make(); this.goalY = make(); this.goalZ = make();
    this.stepId = new Int32Array(n * 2).fill(-1);
    this.fields = new TruckFields(fleet, WALKER_TYPE);
  }
  initialize(v: number) {
    this.phase[v] = 0; this.targets.delete(v);
    for (let leg = 0; leg < 2; leg++) {
      const k = v * 2 + leg, side = leg ? 1 : -1;
      const p = this.f.sim.collision.walkerLanding(this.f.x[v], this.f.z[v], this.f.yaw[v], side)!;
      this.footX[k] = this.previousFootX[k] = this.startX[k] = this.goalX[k] = p.x;
      this.footY[k] = this.previousFootY[k] = this.startY[k] = this.goalY[k] = p.y;
      this.footZ[k] = this.previousFootZ[k] = this.startZ[k] = this.goalZ[k] = p.z;
      this.stepId[k] = leg ? 0 : -1; this.hits.delete(k);
    }
  }
  updateNavigation() {
    const f = this.f, s = f.sim, terrain = s.terrain;
    if (!f.count || !Array.from(f.active.subarray(0, f.count)).some(v => isWalker(f.type[v]))) return;
    if (this.revision !== terrain.cover.collisionRevision) {
      if (!this.build || this.buildingRevision !== terrain.cover.collisionRevision) {
        this.buildingRevision = terrain.cover.collisionRevision;
        const t = s.tuning, world = staticWorld(terrain), clear = (x: number, z: number, tx: number, tz: number) => walkerRouteClear(world, x, z, tx, tz, t);
        const profile: NavigationProfile = {
          radius: WALKER.radius, stand: (_, x, z) => clear(x, z, x, z), traverse: (_, x, z, tx, tz) => clear(x, z, tx, tz), snap: (_, x, z, tx, tz) => clear(x, z, tx, tz),
          openClearance: 2, narrowPenalty: 5, elevationCost: 0.5, fireEye: WALKER.turret.y, fireRaysPerTick: 80, fireCellsPerTick: 600,
        };
        this.build = new NavigationBuild(terrain, profile);
      }
      if (this.build.step(300)) {
        this.navigation = new Navigation(terrain, this.build.profile, this.build); this.build = null;
        this.revision = terrain.cover.collisionRevision; this.metrics.graphBuilds++;
      }
    }
    this.fields.update(this.navigation);
  }
  step(v: number) {
    const f = this.f, s = f.sim, t = s.tuning;
    for (let leg = 0; leg < 2; leg++) { const k = v * 2 + leg; this.previousFootX[k] = this.footX[k]; this.previousFootY[k] = this.footY[k]; this.previousFootZ[k] = this.footZ[k]; }
    f.vx[v] = f.vz[v] = 0;
    if (f.seat(v, DRIVER) < 0 || f.seat(v, GUNNER) < 0) return;
    const enemy = 1 - f.team[v], dx = s.centerX[enemy] - f.x[v], dz = s.centerZ[enemy] - f.z[v];
    if (Math.hypot(dx, dz) < 1e-6) return;
    if (s.time >= f.due[v]) {
      let yaw = Math.atan2(dx, dz);
      const nav = this.fields.ready(f.team[v]);
      if (nav?.direction(f.team[v], f.x[v], f.z[v])) yaw = Math.atan2(nav.directionX, nav.directionZ);
      f.desiredYaw[v] = yaw; f.due[v] = s.time + 0.4 + (f.id[v] % 7) * 0.01;
    }
    const turn = Math.max(-t.walkerTurnRate * CONFIG.step, Math.min(t.walkerTurnRate * CONFIG.step, angleDelta(f.desiredYaw[v], f.yaw[v])));
    const yaw = f.yaw[v] + turn;
    // Advance behind the infantry front and retain a cannon lane. No stop-to-fire condition.
    const distance = Math.hypot(dx, dz), stride = distance > t.walkerCannonRange * 0.65 ? t.walkerSpeed * CONFIG.step : 0;
    let moved = false;
    for (const offset of [0, 0.45, -0.45, 0.9, -0.9, Math.PI]) {
      const direction = yaw + offset, amount = offset === Math.PI ? stride * 0.4 : stride;
      const tx = f.x[v] + Math.sin(direction) * amount, tz = f.z[v] + Math.cos(direction) * amount;
      if (offset === 0 && stride && s.collision.walkerAlliesAhead(v, tx, tz) && s.tick % 90 < 40) continue;
      if (!this.tryPose(v, tx, tz, yaw)) continue;
      moved = true; break;
    }
    if (!moved) {
      // A blocked turn must not invalidate every escape translation. Preserve the
      // currently supported heading while backing out or stepping sideways.
      const heading = f.yaw[v], escape = t.walkerSpeed * CONFIG.step * .5;
      for (const offset of [Math.PI, Math.PI / 2, -Math.PI / 2, 0]) {
        const tx = f.x[v] + Math.sin(heading + offset) * escape, tz = f.z[v] + Math.cos(heading + offset) * escape;
        if (!this.tryPose(v, tx, tz, heading)) continue;
        f.due[v] = Math.min(f.due[v], s.time + .1);
        moved = true; break;
      }
    }
    if (!moved) { this.metrics.blocked++; f.due[v] = Math.min(f.due[v], s.time + 0.1); this.finishCommittedStep(v); }
  }
  private tryPose(v: number, tx: number, tz: number, yaw: number) {
    const f = this.f, s = f.sim;
    if (!s.collision.checkWalker(v, f.x[v], f.z[v], f.yaw[v], tx, tz, yaw)) return false;
    const travel = Math.hypot(tx - f.x[v], tz - f.z[v]) + Math.abs(angleDelta(yaw, f.yaw[v])) * WALKER.footOffset;
    f.vx[v] = (tx - f.x[v]) / CONFIG.step; f.vz[v] = (tz - f.z[v]) / CONFIG.step;
    f.setPose(v, tx, tz, yaw, s.collision.static.sampleSupport(tx, tz));
    if (travel > 1e-8) { this.advanceGait(v, travel); this.metrics.moves++; }
    else this.finishCommittedStep(v);
    return true;
  }
  /** A lifted foot completes its already committed landing when the chassis stops. A planted foot
   * never starts a new step from time alone, so holding/being blocked cannot generate repeat strikes. */
  private finishCommittedStep(v: number) {
    const k = v * 2;
    if (this.footY[k] <= this.goalY[k] + 0.01 && this.footY[k + 1] <= this.goalY[k + 1] + 0.01) return;
    const end = Math.ceil(this.phase[v] * 2) / 2, remaining = end - this.phase[v];
    if (remaining > 1e-8) this.advanceGait(v, Math.min(remaining, 0.045) * this.f.sim.tuning.walkerStride);
  }
  private advanceGait(v: number, distance: number) {
    const f = this.f, s = f.sim, t = s.tuning;
    this.phase[v] += distance / t.walkerStride;
    for (let leg = 0; leg < 2; leg++) {
      const k = v * 2 + leg, phase = this.phase[v] + leg * 0.5, step = Math.floor(phase), u = phase - step;
      if (this.stepId[k] !== step) {
        const side = leg ? 1 : -1, ahead = t.walkerStride * 0.45;
        let p = s.collision.walkerLanding(f.x[v] + f.sin[v] * ahead, f.z[v] + f.cos[v] * ahead, f.yaw[v], side);
        if (p && !s.collision.static.checkWalkerFootArc(this.footX[k], this.footY[k], this.footZ[k], p.x, p.y, p.z, t)) p = null;
        if (!p) p = s.collision.walkerLanding(f.x[v], f.z[v], f.yaw[v], side);
        if (p && !s.collision.static.checkWalkerFootArc(this.footX[k], this.footY[k], this.footZ[k], p.x, p.y, p.z, t)) p = null;
        if (!p) continue;
        this.startX[k] = this.footX[k]; this.startY[k] = this.footY[k]; this.startZ[k] = this.footZ[k];
        this.goalX[k] = p.x; this.goalY[k] = p.y; this.goalZ[k] = p.z;
        this.stepId[k] = step;
        const hits = this.hits.get(k); if (hits) hits.clear(); else this.hits.set(k, new Set());
      }
      const swing = Math.min(1, u * 2), blend = swing * swing * (3 - 2 * swing);
      const x = this.startX[k] + (this.goalX[k] - this.startX[k]) * blend, z = this.startZ[k] + (this.goalZ[k] - this.startZ[k]) * blend;
      const y = this.startY[k] + (this.goalY[k] - this.startY[k]) * blend + Math.sin(swing * Math.PI) * (t.walkerCoverHeight + 0.4);
      if (swing > 0.5 && swing <= 1 && y < this.footY[k]) {
        s.collision.sweepWalkerFoot(this.footX[k], this.footY[k], this.footZ[k], x, y, z, i => {
          const id = s.id[i], hits = this.hits.get(k)!;
          if (hits.has(id) || !t.walkerFriendlyStomp && s.team[i] === f.team[v]) return;
          hits.add(id); s.queueDamage(i, t.walkerStompDamage, s.id[f.seat(v, GUNNER)], KILL_CAUSE.stomp); this.metrics.strikes++;
          s.collision.separateWalkerFoot(i, x, z);
        });
      }
      this.footX[k] = x; this.footY[k] = y; this.footZ[k] = z;
    }
  }
  /** Articulated proxies leave the space between legs empty. */
  cast(v: number, x: number, y: number, z: number, dx: number, dy: number, dz: number, limit: number, padding = 0, sweep = 0) {
    const f = this.f, sn = f.sin[v], cs = f.cos[v];
    const ox = sweep ? f.previousX[v] : f.x[v], oy = sweep ? f.previousY[v] : f.y[v], oz = sweep ? f.previousZ[v] : f.z[v];
    const vx = dx - (sweep ? (f.x[v] - ox) / sweep : 0), vy = dy - (sweep ? (f.y[v] - oy) / sweep : 0), vz = dz - (sweep ? (f.z[v] - oz) / sweep : 0);
    const lx = (x - ox) * cs - (z - oz) * sn, lz = (x - ox) * sn + (z - oz) * cs, ux = vx * cs - vz * sn, uz = vx * sn + vz * cs;
    let enter = 0, leave = limit;
    const h = WALKER.hull;
    for (const [p, d, low, high] of [[lx, ux, -h.halfWidth - padding, h.halfWidth + padding], [y - oy, vy, h.bottom - padding, h.top + padding], [lz, uz, -h.halfLength - padding, h.halfLength + padding]]) {
      if (Math.abs(d) < 1e-10) { if (p < low || p > high) leave = -1; }
      else { const a = (low - p) / d, b = (high - p) / d; enter = Math.max(enter, Math.min(a, b)); leave = Math.min(leave, Math.max(a, b)); }
    }
    if (enter <= leave) limit = Math.min(limit, enter);
    for (let leg = 0; leg < 2; leg++) {
      const k = v * 2 + leg, fx = sweep ? this.previousFootX[k] : this.footX[k], fy = sweep ? this.previousFootY[k] : this.footY[k], fz = sweep ? this.previousFootZ[k] : this.footZ[k];
      const side = leg ? 1 : -1, hx = ox + side * WALKER.footOffset * cs + WALKER.hipBack * sn, hz = oz - side * WALKER.footOffset * sn + WALKER.hipBack * cs;
      const knee = walkerKnee(this.knee, hx, oy + WALKER.hipHeight, hz, fx, fy + WALKER.ankleHeight, fz, sn, cs);
      const a = Math.hypot(vx, vy, vz), ux = a ? vx / a : 0, uy = a ? vy / a : 1, uz = a ? vz / a : 0;
      const d = Math.min(
        rayWalkerLink(x, y, z, ux, uy, uz, fx, fy + WALKER.ankleHeight, fz, knee.x, knee.y, knee.z, WALKER.legRadius + padding),
        rayWalkerLink(x, y, z, ux, uy, uz, knee.x, knee.y, knee.z, hx, oy + WALKER.hipHeight, hz, WALKER.legRadius + padding));
      if (a) limit = Math.min(limit, d / a);
      const foot = raySegmentCapsule(x, y, z, a ? vx / a : 0, a ? vy / a : 1, a ? vz / a : 0, fx, fy + 0.08, fy + 0.14, fz, WALKER.footRadius + padding);
      if (a) limit = Math.min(limit, foot / a);
    }
    return limit;
  }
  blastDistance(v: number, x: number, y: number, z: number) {
    const f = this.f, h = WALKER.hull, rx = x - f.x[v], rz = z - f.z[v];
    let distance = Math.hypot(Math.max(0, Math.abs(rx * f.cos[v] - rz * f.sin[v]) - h.halfWidth),
      Math.max(0, f.y[v] + h.bottom - y, y - f.y[v] - h.top), Math.max(0, Math.abs(rx * f.sin[v] + rz * f.cos[v]) - h.halfLength));
    for (let leg = 0; leg < 2; leg++) {
      const k = v * 2 + leg, side = leg ? 1 : -1, ax = this.footX[k], ay = this.footY[k], az = this.footZ[k];
      const hx = f.x[v] + side * WALKER.footOffset * f.cos[v] + WALKER.hipBack * f.sin[v], hy = f.y[v] + WALKER.hipHeight, hz = f.z[v] - side * WALKER.footOffset * f.sin[v] + WALKER.hipBack * f.cos[v];
      const knee = walkerKnee(this.knee, hx, hy, hz, ax, ay + WALKER.ankleHeight, az, f.sin[v], f.cos[v]);
      distance = Math.min(distance,
        this.linkDistance(x, y, z, ax, ay + WALKER.ankleHeight, az, knee.x, knee.y, knee.z),
        this.linkDistance(x, y, z, knee.x, knee.y, knee.z, hx, hy, hz),
        Math.max(0, Math.hypot(x - ax, y - ay - .1, z - az) - WALKER.footRadius));
    }
    return distance;
  }
  private linkDistance(x: number, y: number, z: number, ax: number, ay: number, az: number, bx: number, by: number, bz: number) {
    const dx = bx - ax, dy = by - ay, dz = bz - az;
    const a = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy + (z - az) * dz) / (dx * dx + dy * dy + dz * dz || 1)));
    return Math.max(0, Math.hypot(x - ax - a * dx, y - ay - a * dy, z - az - a * dz) - WALKER.legRadius);
  }
  finishExits() {
    for (const wreck of this.exits) {
      this.f.sim.collision.exitWalkerCrew(wreck.crew, wreck.x, wreck.z, wreck.exitAnchors);
      this.metrics.exits += wreck.crew.length;
    }
    this.exits.length = 0;
  }
}
