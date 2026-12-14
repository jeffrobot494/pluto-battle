import { CONFIG } from './config.ts';
import { rayCircle } from './collision.ts';
import { DRIVER, MAX_DISKS, Maneuver, TRUCK, TRUCK_TYPE, VEHICLE_TYPES, angleDelta, isGround, type TruckBlocker, type VehicleType } from './vehicle-types.ts';
import type { VehicleFleet } from './vehicles.ts';
import { KILL_CAUSE } from './kill-cause.ts';

const SKIN = 0.002;
/**
 * Overlap a disk already touching another truck may slide through, so trucks pressed side by side, or nosed into the
 * bumps between footprint disks (0.02 deep), are not glued together. Any overlap up to TOUCH_SOFT is fine;
 * past it a move may deepen by TOUCH_BUMP (to cross a bump) up to TOUCH_HARD. Sweeps from outside still stop
 * at contact, and moving straight apart is always allowed.
 */
const TOUCH_SOFT = 0.03, TOUCH_BUMP = 0.025, TOUCH_HARD = 0.06;
const slides = (start: number, deepest: number) => deepest <= TOUCH_SOFT || deepest <= TOUCH_HARD && deepest <= start + TOUCH_BUMP;
/**
 * Touching trucks are compared as capsules: the segment through the footprint disks, inflated by the radius. That
 * overlap is smooth, so trucks pressed side by side can slide apart even where single disk pairs pass a bump.
 * A move between touching trucks is fine while the capsule overlap never deepens past the start (or TOUCH_SOFT);
 * past SPINE_DEEP the disk rule alone decides.
 */
const SPINE_DEEP = 0.15, SPINE_SAMPLES = 4;
/** Half-length of a footprint's spine: the farthest disk center. */
const spineOf = (shape: VehicleType) => shape.disks[shape.disks.length - 1];
/** Ground footprints compared against a chassis. Walkers have their own collision and are skipped where noted. */
const GROUND = VEHICLE_TYPES.filter(t => t.controller === 'ground');
/** Largest footprint reach (and reach plus radius) of any ground vehicle, for neighbourhood queries. */
const GROUND_REACH = Math.max(...GROUND.map(t => t.reach)), GROUND_EXTENT = Math.max(...GROUND.map(t => t.reach + t.radius));
function pointToSpine(px: number, pz: number, x: number, z: number, sin: number, cos: number, spine: number) {
  const t = Math.max(-spine, Math.min(spine, (px - x) * sin + (pz - z) * cos));
  return Math.hypot(px - x - sin * t, pz - z - cos * t);
}
/** Distance between two vehicle spines (half-lengths `aSpine`, `bSpine`); 0 when they cross. */
function spineGap(ax: number, az: number, as: number, ac: number, aSpine: number, bx: number, bz: number, bs: number, bc: number, bSpine: number) {
  const a0x = ax - as * aSpine, a0z = az - ac * aSpine, a1x = ax + as * aSpine, a1z = az + ac * aSpine;
  const b0x = bx - bs * bSpine, b0z = bz - bc * bSpine, b1x = bx + bs * bSpine, b1z = bz + bc * bSpine;
  const side = (px: number, pz: number, qx: number, qz: number, rx: number, rz: number) => (qx - px) * (rz - pz) - (qz - pz) * (rx - px);
  if (side(a0x, a0z, a1x, a1z, b0x, b0z) * side(a0x, a0z, a1x, a1z, b1x, b1z) < 0
    && side(b0x, b0z, b1x, b1z, a0x, a0z) * side(b0x, b0z, b1x, b1z, a1x, a1z) < 0) return 0;
  return Math.min(pointToSpine(a0x, a0z, bx, bz, bs, bc, bSpine), pointToSpine(a1x, a1z, bx, bz, bs, bc, bSpine),
    pointToSpine(b0x, b0z, ax, az, as, ac, aSpine), pointToSpine(b1x, b1z, ax, az, as, ac, aSpine));
}
type FootTraffic = 'all' | 'allies' | 'none';

/**
 * Ground physics for every wheeled or tracked chassis (trucks, dozers); footprint and driving stats come from the
 * vehicle's type (src/vehicle-types.ts). Crew, weapons, and damage belong to the fleet.
 */
export class TruckController {
  private readonly ax = new Float64Array(MAX_DISKS);
  private readonly az = new Float64Array(MAX_DISKS);
  private readonly bx = new Float64Array(MAX_DISKS);
  private readonly bz = new Float64Array(MAX_DISKS);
  /** The footprint of the current sweep: its disk count and spine. */
  private diskCount = 0;
  private spine = 0;
  private readonly motion = { yaw: 0, vx: 0, vz: 0 };
  private readonly contactLatch = new Map<number, { truck: number; soldier: number }>();
  private contactFoot = -1;
  private contactTruck = -1;
  private contactNX = 0;
  private contactNZ = 0;
  private contactSpeed = 0;
  /** Scratch output. Copy it after a failed sweep when a trace is active. */
  readonly lastBlocker: TruckBlocker = { kind: 'map-edge', id: null, x: 0, z: 0, atStart: false, padding: 0 };
  footNX = 0;
  footNY = 0;
  footNZ = 0;

  private readonly fleet: VehicleFleet;
  constructor(fleet: VehicleFleet) { this.fleet = fleet; }

  supportHeight(x: number, z: number, sn: number, cs: number, type = TRUCK_TYPE) {
    const terrain = this.fleet.sim.terrain, axle = spineOf(VEHICLE_TYPES[type]), dx = sn * axle, dz = cs * axle;
    return Math.max(terrain.heightAt(x, z), (terrain.heightAt(x + dx, z + dz) + terrain.heightAt(x - dx, z - dz)) * 0.5);
  }

  /** Exact disk sweeps for translation; the short rotation chord is padded by its arc sagitta. */
  private sweep(v: number, x: number, z: number, yaw: number, tx: number, tz: number, tyaw: number,
    clearance: number, feet: FootTraffic, ignore?: readonly number[], truncate = false,
    blocker = this.fleet.trace && v >= 0 ? this.lastBlocker : undefined, type = v >= 0 ? this.fleet.type[v] : TRUCK_TYPE) {
    const f = this.fleet, sim = f.sim, grid = sim.grid, trucks = f.grid, shape = VEHICLE_TYPES[type];
    const sin = Math.sin(yaw), cos = Math.cos(yaw), sn = Math.sin(tyaw), cs = Math.cos(tyaw);
    const radius = shape.radius + clearance + shape.reach * (1 - Math.cos(angleDelta(tyaw, yaw) * 0.5));
    if (blocker) blocker.padding = radius - shape.radius;
    this.contactFoot = this.contactTruck = -1;
    this.diskCount = shape.disks.length; this.spine = spineOf(shape);
    let fraction = 1;
    for (let k = 0; k < shape.disks.length; k++) {
      const d = shape.disks[k];
      this.ax[k] = x + sin * d; this.az[k] = z + cos * d;
      this.bx[k] = tx + sn * d; this.bz[k] = tz + cs * d;
      const ax = this.ax[k], az = this.az[k], dx = this.bx[k] - ax, dz = this.bz[k] - az;
      if (!sim.collision.static.checkDrive(ax, az, ax + dx * fraction, az + dz * fraction, radius, sim.tuning.truckSlope, blocker)) {
        if (!truncate) return 0;
        let lo = 0, hi = fraction;
        for (let n = 0; n < 5; n++) {
          const m = (lo + hi) * 0.5;
          if (sim.collision.static.checkDrive(ax, az, ax + dx * m, az + dz * m, radius, sim.tuning.truckSlope)) lo = m;
          else hi = m;
        }
        fraction = lo;
      }
    }
    const y = v < 0 ? sim.terrain.heightAt(x, z) : sim.terrain.heightAt(tx, tz);
    const reach = radius + this.spine + Math.max(GROUND_REACH, sim.tuning.radius);
    const left = grid.column(Math.min(x, tx) - reach), right = grid.column(Math.max(x, tx) + reach);
    const near = grid.row(Math.min(z, tz) - reach), far = grid.row(Math.max(z, tz) + reach);
    for (let row = near; row <= far; row++) for (let col = left; col <= right; col++) {
      const cell = row * grid.columns + col;
      for (let i = feet === 'none' ? -1 : grid.heads[cell]; i >= 0; i = grid.next[i]) {
        if (feet === 'allies' && sim.team[i] !== f.team[v]) continue;
        if (!f.onFoot(i) || ignore?.includes(i) || sim.y[i] > y + shape.hull.top + 0.02 || sim.y[i] + CONFIG.soldier.height < y) continue;
        const dist = this.sweepDisks(sim.x[i], sim.z[i], radius + sim.radius[i] + SKIN, fraction);
        if (dist >= fraction) continue;
        if (blocker) {
          blocker.kind = 'infantry'; blocker.id = sim.id[i]; blocker.x = sim.x[i]; blocker.z = sim.z[i]; blocker.atStart = dist === 0;
        }
        if (!truncate) return dist;
        fraction = dist; this.contactFoot = i; this.contactTruck = -1;
      }
      for (let other = trucks.heads[cell]; other >= 0; other = trucks.next[other]) {
        if (!isGround(f.type[other])) {
          if (other !== v && this.sweepDisks(f.x[other], f.z[other], radius + 0.85, fraction) < fraction) return 0;
          continue;
        }
        const body = VEHICLE_TYPES[f.type[other]];
        if (other === v || Math.abs(f.y[other] - y) > Math.max(shape.hull.top, body.hull.top) + 0.24) continue;
        if (this.slidesPast(other, x, z, yaw, tx, tz, tyaw, radius + body.radius + SKIN, fraction, this.spine, spineOf(body))) continue;
        for (const offset of body.disks) {
          const dist = this.sweepDisks(f.x[other] + f.sin[other] * offset, f.z[other] + f.cos[other] * offset,
            radius + body.radius + SKIN, fraction, true);
          if (dist >= fraction) continue;
          if (blocker) {
            blocker.kind = 'truck'; blocker.id = f.id[other]; blocker.x = f.x[other]; blocker.z = f.z[other]; blocker.atStart = dist === 0;
          }
          if (!truncate) return dist;
          fraction = dist; this.contactFoot = -1; this.contactTruck = other;
        }
      }
    }
    return fraction;
  }

  /** True when the truck starts touching `other` and the move never deepens their capsule overlap (see SPINE). */
  private slidesPast(other: number, x: number, z: number, yaw: number, tx: number, tz: number, tyaw: number, contact: number, fraction: number,
    spine: number, otherSpine: number) {
    const f = this.fleet, ox = f.x[other], oz = f.z[other], os = f.sin[other], oc = f.cos[other];
    // Most neighbours of a long sweep are too far away to be touching at the start.
    if ((ox - x) ** 2 + (oz - z) ** 2 > (contact + spine + otherSpine) ** 2) return false;
    const start = contact - spineGap(x, z, Math.sin(yaw), Math.cos(yaw), spine, ox, oz, os, oc, otherSpine);
    if (start <= 0 || start > SPINE_DEEP) return false;
    const limit = Math.max(TOUCH_SOFT, start) + 1e-9, turn = angleDelta(tyaw, yaw);
    for (let k = 1; k <= SPINE_SAMPLES; k++) {
      const s = fraction * k / SPINE_SAMPLES, a = yaw + turn * s;
      if (contact - spineGap(x + (tx - x) * s, z + (tz - z) * s, Math.sin(a), Math.cos(a), spine, ox, oz, os, oc, otherSpine) > limit) return false;
    }
    return true;
  }

  private sweepDisks(x: number, z: number, radius: number, fraction: number, truck = false) {
    for (let k = 0; k < this.diskCount; k++) {
      const ax = this.ax[k], az = this.az[k], dx = this.bx[k] - ax, dz = this.bz[k] - az;
      const ox = x - ax, oz = z - az;
      if (Math.abs(ox) > radius + Math.abs(dx) || Math.abs(oz) > radius + Math.abs(dz)) continue;
      this.fleet.metrics.contactChecks++;
      const square = ox * ox + oz * oz, inward = ox * dx + oz * dz, len = Math.hypot(dx, dz);
      let t: number;
      if (square <= radius * radius) {
        // A touching disk can move away or slide tangent, including when backing out.
        if (len > 1e-8 && inward <= 1e-10) continue;
        // Sliding past it is fine too while the overlap at the closest approach stays shallow.
        const s = Math.min(1, inward / (len * len));
        if (truck && len > 1e-8 && slides(radius - Math.sqrt(square), radius - Math.hypot(ox - dx * s, oz - dz * s))) continue;
        t = 0;
      } else {
        if (len < 1e-8 || inward <= 0) continue;
        t = rayCircle(ax, az, dx / len, dz / len, x, z, radius) / len;
      }
      if (t >= fraction) continue;
      fraction = t;
      const nx = ox - dx * t, nz = oz - dz * t, d = Math.hypot(nx, nz);
      this.contactNX = d > 1e-8 ? nx / d : len > 0 ? dx / len : 0;
      this.contactNZ = d > 1e-8 ? nz / d : len > 0 ? dz / len : 0;
      this.contactSpeed = (dx * this.contactNX + dz * this.contactNZ) / CONFIG.step;
    }
    return fraction;
  }

  /** `type` is the vehicle's own for a live vehicle; placement checks (v < 0) name the type being placed. */
  clear(v: number, x: number, z: number, yaw: number, tx: number, tz: number, tyaw: number,
    margin: number, feet: FootTraffic, ignore?: readonly number[], blocker?: TruckBlocker, type = v >= 0 ? this.fleet.type[v] : TRUCK_TYPE) {
    // Placement starts with a static footprint test; the sweep then checks the exit.
    return this.sweep(v, x, z, yaw, tx, tz, tyaw, margin, feet, ignore, false, blocker, type) === 1;
  }

  /**
   * Other trucks only, for replaying poses the truck already drove through (statically clear) in short steps.
   * The end pose may overlap another truck as a touching sweep may slide (see TOUCH_SOFT).
   */
  trucksClear(v: number, x: number, z: number, yaw: number, tx: number, tz: number, tyaw: number) {
    const f = this.fleet, trucks = f.grid, sn = Math.sin(tyaw), cs = Math.cos(tyaw), s0 = Math.sin(yaw), c0 = Math.cos(yaw);
    const shape = VEHICLE_TYPES[f.type[v]], spine = spineOf(shape);
    const reach = shape.reach + shape.radius + GROUND_EXTENT + SKIN;
    for (let row = trucks.row(tz - reach); row <= trucks.row(tz + reach); row++) for (let col = trucks.column(tx - reach); col <= trucks.column(tx + reach); col++) {
      for (let other = trucks.heads[row * trucks.columns + col]; other >= 0; other = trucks.next[other]) {
        // Walkers are tested with a truck's footprint here, as they always have been.
        const body = isGround(f.type[other]) ? VEHICLE_TYPES[f.type[other]] : TRUCK, contact = shape.radius + body.radius + SKIN;
        if (other === v || Math.abs(f.y[other] - f.y[v]) > Math.max(shape.hull.top, body.hull.top) + 0.24) continue;
        if (this.slidesPast(other, x, z, yaw, tx, tz, tyaw, contact, 1, spine, spineOf(body))) continue;
        let end = Infinity, start = Infinity;
        for (const a of shape.disks) for (const b of body.disks) {
          const ox = f.x[other] + f.sin[other] * b, oz = f.z[other] + f.cos[other] * b;
          end = Math.min(end, Math.hypot(tx + sn * a - ox, tz + cs * a - oz) - contact);
          start = Math.min(start, Math.hypot(x + s0 * a - ox, z + c0 * a - oz) - contact);
        }
        if (end < 0 && end < start && !slides(-start, -end)) return false;
      }
    }
    return true;
  }

  blocksFoot(x: number, y: number, z: number, radius: number) {
    const f = this.fleet, grid = f.grid, reach = GROUND_REACH + radius + SKIN;
    for (let row = grid.row(z - reach); row <= grid.row(z + reach); row++) for (let col = grid.column(x - reach); col <= grid.column(x + reach); col++) {
      for (let v = grid.heads[row * grid.columns + col]; v >= 0; v = grid.next[v]) {
        if (!isGround(f.type[v])) { if (f.walker.cast(v, x, y + CONFIG.soldier.height / 2, z, 0, 1, 0, 0.001, radius) < 0.001) return true; continue; }
        const shape = VEHICLE_TYPES[f.type[v]], r = shape.radius + radius + SKIN;
        if (y >= f.y[v] + shape.hull.top || y + CONFIG.soldier.height <= f.y[v]) continue;
        for (const offset of shape.disks) {
          if ((x - f.x[v] - f.sin[v] * offset) ** 2 + (z - f.z[v] - f.cos[v] * offset) ** 2 < r * r) return true;
        }
      }
    }
    return false;
  }

  /** Sweep a soldier's feet against the solid chassis extrusions. Also used by airborne bodies. */
  sweepFoot(x: number, y: number, z: number, dx: number, dy: number, dz: number, limit: number, radius: number) {
    const f = this.fleet, grid = f.grid, reach = GROUND_REACH + radius + SKIN;
    const tx = x + dx * limit, tz = z + dz * limit;
    const left = grid.column(Math.min(x, tx) - reach), right = grid.column(Math.max(x, tx) + reach);
    const near = grid.row(Math.min(z, tz) - reach), far = grid.row(Math.max(z, tz) + reach);
    const a = dx * dx + dz * dz;
    this.footNX = this.footNY = this.footNZ = 0;
    for (let row = near; row <= far; row++) for (let col = left; col <= right; col++) {
      for (let v = grid.heads[row * grid.columns + col]; v >= 0; v = grid.next[v]) {
        if (!isGround(f.type[v])) {
          const d = f.walker.cast(v, x, y + CONFIG.soldier.height / 2, z, dx, dy, dz, limit, radius);
          if (d < limit) { limit = d; this.footNX = -dx; this.footNY = -dy; this.footNZ = -dz; }
          continue;
        }
        const shape = VEHICLE_TYPES[f.type[v]], r = shape.radius + radius + SKIN;
        const bottom = f.y[v] - CONFIG.soldier.height, top = f.y[v] + shape.hull.top;
        let lo = 0, hi = limit;
        if (Math.abs(dy) < 1e-10) { if (y < bottom || y >= top - 1e-7) continue; }
        else {
          const l = (bottom - y) / dy, h = (top - y) / dy;
          lo = Math.max(lo, Math.min(l, h)); hi = Math.min(hi, Math.max(l, h));
          if (lo > hi || (lo === 0 && (dy > 0 && y >= top || dy < 0 && y <= bottom))) continue;
        }
        for (const offset of shape.disks) {
          const ox = x - f.x[v] - f.sin[v] * offset, oz = z - f.z[v] - f.cos[v] * offset;
          const c = ox * ox + oz * oz - r * r, b = ox * dx + oz * dz;
          let enter = lo, leave = hi;
          if (a < 1e-12) { if (c > 0) continue; }
          else {
            if (c <= 1e-8 && b >= 0 && lo === 0 && a > 0) continue;
            const d = b * b - a * c;
            if (d < 0) continue;
            const s = Math.sqrt(d);
            enter = Math.max(enter, (-b - s) / a); leave = Math.min(leave, (-b + s) / a);
          }
          if (enter > leave || enter >= limit) continue;
          const hx = ox + dx * enter, hz = oz + dz * enter, len = Math.hypot(hx, hz);
          const vertical = (lo > 0 || dy < 0 && y >= top - 1e-7) && enter === lo && len < r - 1e-7;
          if (!vertical && len < 1e-8) continue;
          limit = enter; hi = Math.min(hi, limit);
          this.footNX = vertical ? 0 : hx / len; this.footNZ = vertical ? 0 : hz / len;
          this.footNY = vertical ? (dy < 0 ? 1 : -1) : 0;
        }
      }
    }
    return limit;
  }

  releaseContacts() {
    const f = this.fleet, sim = f.sim;
    for (const [key, id] of this.contactLatch) {
      const v = Math.floor(key / sim.capacity), i = key % sim.capacity, shape = VEHICLE_TYPES[f.type[v]];
      const reach = shape.radius + sim.radius[i] + 0.04;
      if (f.hp[v] <= 0 || f.id[v] !== id.truck || sim.id[i] !== id.soldier || sim.hp[i] <= 0 || !f.onFoot(i) || sim.y[i] > f.y[v] + shape.hull.top + 0.04
        || !shape.disks.some(d => (sim.x[i] - f.x[v] - f.sin[v] * d) ** 2 + (sim.z[i] - f.z[v] - f.cos[v] * d) ** 2 <= reach * reach)) {
        this.contactLatch.delete(key);
      }
    }
  }

  /** Calculate one physics step without changing the vehicle. The result is reused. */
  nextMotion(yaw: number, vx: number, vz: number, speed: number, heading: number, wanted: number, type = TRUCK_TYPE) {
    const t = this.fleet.sim.tuning, dt = CONFIG.step, drive = VEHICLE_TYPES[type].drive!, pace = this.fleet.sim.movementScale;
    const angle = wanted ? angleDelta(heading, yaw) : 0;
    const turn = t[drive.turnRate] * dt / (1 + 0.075 * speed);
    const nextYaw = yaw + Math.max(-turn, Math.min(turn, angle));
    const sn = Math.sin(nextYaw), cs = Math.cos(nextYaw);
    wanted = Math.max(-t[drive.reverseSpeed] * pace, Math.min(t[drive.speed] * pace, wanted)) * Math.max(0.14, Math.cos(angle));
    const forward = vx * sn + vz * cs, sideways = (vx * cs - vz * sn) * Math.max(0, 1 - t.truckGrip * dt);
    const limit = (Math.sign(wanted) === Math.sign(forward) && Math.abs(wanted) > Math.abs(forward) || !forward && wanted ? t[drive.acceleration] : t[drive.braking]) * dt;
    const nextForward = forward + Math.max(-limit, Math.min(limit, wanted - forward));
    this.motion.yaw = nextYaw;
    this.motion.vx = nextForward * sn + sideways * cs;
    this.motion.vz = nextForward * cs - sideways * sn;
    return this.motion;
  }

  drive(v: number) {
    const f = this.fleet, sim = f.sim, t = sim.tuning, dt = CONFIG.step;
    const driven = f.seat(v, DRIVER) >= 0;
    let wanted = driven && !f.blocked[v] ? f.desiredSpeed[v] : 0;
    if (f.hasReservation(v) && f.canWaitForPickup(v)) wanted = 0;
    if (f.exitLeft[v] > 0) wanted = Math.min(wanted, 2.25);
    const x = f.x[v], z = f.z[v], yaw = f.yaw[v], vx = f.vx[v], vz = f.vz[v];
    if (wanted === 0 && Math.abs(vx) + Math.abs(vz) < 1e-6) return;
    const speed = Math.hypot(vx, vz);
    // Follow a bend continuously. A distant heading would trigger braking for the entire remaining angle.
    if (f.turnRate[v] && (f.mode[v] === Maneuver.Pass || f.mode[v] === Maneuver.Approach)) {
      f.desiredYaw[v] = yaw + f.turnRate[v] * dt;
    }
    const { yaw: nextYaw, vx: sx, vz: sz } = this.nextMotion(yaw, vx, vz, speed, f.desiredYaw[v], wanted, f.type[v]);
    const dx = sx * dt, dz = sz * dt;
    const fraction = this.sweep(v, x, z, yaw, x + dx, z + dz, nextYaw, 0, 'all', undefined, true);
    const travel = fraction < 1 ? Math.max(0, fraction - 0.0001) : 1;
    f.setPose(v, x + dx * travel, z + dz * travel, yaw + angleDelta(nextYaw, yaw) * travel);
    if (f.exitLeft[v] > 0) {
      f.exitLeft[v] = Math.max(0, f.exitLeft[v] - Math.hypot(dx, dz) * travel);
      if (f.exitLeft[v] === 0) f.due[v] = Math.max(sim.time, f.due[v]);
    }
    f.vx[v] = sx; f.vz[v] = sz;
    f.recovery.blockerTruck[v] = this.contactTruck;
    if (fraction === 1) { f.stalledTicks[v] = 0; return; }
    f.stalledTicks[v] = travel > 0.35 ? 0 : Math.min(255, f.stalledTicks[v] + 1);
    f.metrics.contacts++;
    f.trace?.contact(v, this.lastBlocker, Math.hypot(sx, sz), fraction);
    const i = this.contactFoot;
    if (i >= 0) {
      const nx = this.contactNX, nz = this.contactNZ;
      const ix = sim.moving[i] ? (sim.x[i] - sim.previousX[i]) / dt : sim.velocityX[i];
      const iz = sim.moving[i] ? (sim.z[i] - sim.previousZ[i]) / dt : sim.velocityZ[i];
      const kind = VEHICLE_TYPES[f.type[v]], drive = kind.drive!;
      // Movement speed scales the threshold, and damage and knockback per u/s by its inverse, so rams land as often and as hard at any pace.
      const pace = sim.movementScale, excess = (this.contactSpeed - ix * nx - iz * nz - t[drive.ramSpeed] * pace) / pace, key = v * sim.capacity + i;
      if (this.contactSpeed > 0.15 && excess > 0 && (drive.crushesAllies || sim.team[i] !== f.team[v])) {
        if (!this.contactLatch.has(key)) {
          this.contactLatch.set(key, { truck: f.id[v], soldier: sim.id[i] });
          f.metrics.rams++;
          const driver = f.seat(v, DRIVER);
          const cause = !kind.purchasable && kind.turret ? kind.turret.effect : KILL_CAUSE[drive.ramCause];
          sim.queueDamage(i, excess * t[drive.ramDamage], driver < 0 ? 0 : sim.id[driver], cause);
          const impulse = excess * t[drive.ramImpulse];
          sim.velocityX[i] += nx * impulse; sim.velocityZ[i] += nz * impulse; sim.velocityY[i] += impulse * 0.34;
          f.vx[v] *= 1 - t[drive.impactLoss]; f.vz[v] *= 1 - t[drive.impactLoss];
        }
        if (f.stalledTicks[v] < 12) return;
        if (driven) f.requestRecovery(v);
        return;
      }
      // At low speeds the pedestrian yields; never push the footprint through them.
      if (this.contactSpeed > 0.05 && sim.grounded[i]) {
        sim.velocityX[i] += nx * 0.75 + nz * sim.detourSide[i] * 0.6;
        sim.velocityZ[i] += nz * 0.75 - nx * sim.detourSide[i] * 0.6;
      }
      f.vx[v] *= 0.45; f.vz[v] *= 0.45;
      if (f.stalledTicks[v] < 12 && (f.mode[v] === Maneuver.Exit || speed < 0.9 && f.mode[v] === Maneuver.Ram)) return;
    } else f.vx[v] = f.vz[v] = 0;
    if (driven) f.requestRecovery(v);
  }
}
