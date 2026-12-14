import { CONFIG, WEAPON_ID } from './config.ts';
import type { DamageType } from './damage-types.ts';
import { turretByEffect } from './vehicle-types.ts';

/** Changes combat and replay compatibility whenever combat rules change. 10: foot-aware walker navigation and slope escapes. */
export const COMBAT_VERSION = 11;
// Allow a full 10,000-soldier battle to sustain overlapping volleys.
export const PROJECTILE_CAPACITY = 32768;
export const PROJECTILE_RADIUS = 0.01;
/** Engagement range controls target selection; a missed bolt keeps flying beyond that distance. */
export const projectileTravelRange = (engagementRange: number) => engagementRange * 3;

export interface Ballistics { damageType: DamageType; speed: number; settled: number; moving: number; settleTime: number; pellets: number }
const profiles: readonly Ballistics[] = [
  { damageType: 'laser', speed: 48, settled: 3, moving: 5.5, settleTime: 0.35, pellets: 1 },
  { damageType: 'laser', speed: 44, settled: 2.5, moving: 5, settleTime: 0.35, pellets: 1 },
  { damageType: 'laser', speed: 90, settled: 0.45, moving: 3, settleTime: 0.6, pellets: 1 },
  { damageType: 'ballistic', speed: 36, settled: 7.5, moving: 10, settleTime: 0.35, pellets: 5 },
  { damageType: 'explosive', speed: 18, settled: 0, moving: 0, settleTime: 0, pellets: 1 }, // existing rockets have their own flight system
  { damageType: 'laser', speed: 55, settled: 2.5, moving: 4, settleTime: 0.35, pellets: 1 }, // truck effect ID
  { damageType: 'impact', speed: 48, settled: 3, moving: 5, settleTime: 0.35, pellets: 1 }, // gear, never fired
  { damageType: 'cannon', speed: 42, settled: 2, moving: 4, settleTime: 0.35, pellets: 1 }, // mounted cannon
];
export const ballisticsFor = (weapon: number) => profiles[weapon] ?? (turretByEffect.get(weapon)?.splash ? profiles[7] : profiles[0]);
/** Shot cone half-angle in radians; `aim` is the shooter's Aim stat (1 = base), which narrows the cone. */
export function coneAngle(weapon: number, still: number, aim = 1) {
  const p = ballisticsFor(weapon);
  return (p.moving + (p.settled - p.moving) * Math.min(1, Math.max(0, still) / (p.settleTime || 1))) * Math.PI / 180 / aim;
}
/** Cheap planning estimate, never used to decide an actual impact. */
export function estimatedHitFraction(weapon: number, distance: number, still = 1, radius = CONFIG.soldier.radius as number, aim = 1) {
  if (weapon === WEAPON_ID.rocket) return 1;
  const spread = Math.max(0.001, distance * Math.tan(coneAngle(weapon, still, aim)));
  return Math.min(1, (radius + PROJECTILE_RADIUS) ** 2 / (spread * spread));
}

function hash(n: number) {
  n = Math.imul(n ^ n >>> 16, 0x7feb352d);
  n = Math.imul(n ^ n >>> 15, 0x846ca68b);
  return (n ^ n >>> 16) >>> 0;
}
export interface Direction { x: number; y: number; z: number }
/** Uniform solid-angle sampling. Each shot/pellet is independent of every other random stream. */
export function spreadDirection(out: Direction, x: number, y: number, z: number, angle: number, seed: number, owner: number, ordinal: number, weapon: number, pellet: number) {
  const key = hash(seed ^ Math.imul(owner, 0x9e3779b9) ^ Math.imul(ordinal + 1, 0x85ebca6b) ^ Math.imul(weapon + 1, 0xc2b2ae35) ^ Math.imul(pellet + 1, 0x27d4eb2d));
  const u = hash(key) / 0x100000000, phi = hash(key ^ 0x51ed270b) / 0x100000000 * Math.PI * 2;
  const c = 1 - u * (1 - Math.cos(angle)), s = Math.sqrt(Math.max(0, 1 - c * c));
  // Build an orthonormal basis, including almost-vertical shots.
  let ax = Math.abs(y) < 0.99 ? z : 0, ay = Math.abs(y) < 0.99 ? 0 : z, az = Math.abs(y) < 0.99 ? -x : -y;
  const al = Math.hypot(ax, ay, az); ax /= al; ay /= al; az /= al;
  const bx = y * az - z * ay, by = z * ax - x * az, bz = x * ay - y * ax;
  const a = s * Math.cos(phi), b = s * Math.sin(phi);
  out.x = x * c + ax * a + bx * b; out.y = y * c + ay * a + by * b; out.z = z * c + az * a + bz * b;
  return out;
}
/** Earliest constant-velocity intercept, bounded so bad/no solutions never produce wild leading. */
export function interceptTime(x: number, y: number, z: number, vx: number, vy: number, vz: number, speed: number, maxTime: number) {
  const a = vx * vx + vy * vy + vz * vz - speed * speed, b = 2 * (x * vx + y * vy + z * vz), c = x * x + y * y + z * z;
  let t = Infinity;
  if (Math.abs(a) < 1e-8) { if (b < 0) t = -c / b; }
  else {
    const d = b * b - 4 * a * c;
    if (d >= 0) {
      const q = Math.sqrt(d), t0 = (-b - q) / (2 * a), t1 = (-b + q) / (2 * a);
      if (t0 > 0) t = t0;
      if (t1 > 0) t = Math.min(t, t1);
    }
  }
  return Number.isFinite(t) ? Math.min(maxTime, t) : 0;
}

/** Dense authoritative projectile pool. Render quality cannot remove a damaging projectile. */
export class Projectiles {
  readonly capacity: number;
  readonly x: Float64Array; readonly y: Float64Array; readonly z: Float64Array;
  readonly previousX: Float64Array; readonly previousY: Float64Array; readonly previousZ: Float64Array;
  readonly dx: Float64Array; readonly dy: Float64Array; readonly dz: Float64Array;
  readonly speed: Float64Array; readonly remaining: Float64Array; readonly travelled: Float64Array; readonly damage: Float64Array;
  readonly owner: Uint32Array; readonly ownerVehicle: Uint32Array; readonly team: Uint8Array; readonly weapon: Uint8Array;
  readonly bounces: Uint8Array;
  count = 0; highWater = 0; saturated = 0;
  constructor(capacity = PROJECTILE_CAPACITY) {
    this.capacity = capacity;
    this.x = new Float64Array(capacity); this.y = new Float64Array(capacity); this.z = new Float64Array(capacity);
    this.previousX = new Float64Array(capacity); this.previousY = new Float64Array(capacity); this.previousZ = new Float64Array(capacity);
    this.dx = new Float64Array(capacity); this.dy = new Float64Array(capacity); this.dz = new Float64Array(capacity);
    this.speed = new Float64Array(capacity); this.remaining = new Float64Array(capacity); this.travelled = new Float64Array(capacity); this.damage = new Float64Array(capacity);
    this.owner = new Uint32Array(capacity); this.ownerVehicle = new Uint32Array(capacity); this.team = new Uint8Array(capacity); this.weapon = new Uint8Array(capacity);
    this.bounces = new Uint8Array(capacity);
  }
  reserve(count: number) {
    if (this.count + count <= this.capacity) return true;
    this.saturated++; return false;
  }
  add(x: number, y: number, z: number, dx: number, dy: number, dz: number, speed: number, range: number, damage: number, owner: number, team: number, weapon: number, ownerVehicle = 0) {
    if (this.count === this.capacity) return false;
    const n = this.count++;
    this.x[n] = this.previousX[n] = x; this.y[n] = this.previousY[n] = y; this.z[n] = this.previousZ[n] = z;
    this.dx[n] = dx; this.dy[n] = dy; this.dz[n] = dz; this.speed[n] = speed; this.remaining[n] = range; this.travelled[n] = 0; this.damage[n] = damage;
    this.owner[n] = owner; this.team[n] = team; this.weapon[n] = weapon; this.ownerVehicle[n] = ownerVehicle;
    this.bounces[n] = 0;
    this.highWater = Math.max(this.highWater, this.count);
    return true;
  }
  remove(n: number) {
    const last = --this.count;
    if (n === last) return;
    for (const a of [this.x, this.y, this.z, this.previousX, this.previousY, this.previousZ, this.dx, this.dy, this.dz,
      this.speed, this.remaining, this.travelled, this.damage, this.owner, this.ownerVehicle, this.team, this.weapon, this.bounces]) a[n] = a[last];
  }
}
