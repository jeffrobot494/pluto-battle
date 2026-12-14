import type { BattleSimulation } from './simulation.ts';
import { SOLDIER, VEHICLE, WorldHit, type WorldObjectRef } from './world-collision.ts';
import { ballisticsFor, coneAngle, interceptTime, projectileTravelRange, spreadDirection } from './projectiles.ts';
import { CONFIG, WEAPON_ID } from './config.ts';
import { angleDelta, VEHICLE_TYPES, WALKER } from './vehicle-types.ts';

export interface CombatTarget { ref: WorldObjectRef; x: number; y: number; z: number; vx: number; vy: number; vz: number; team: number }
export function resolveTarget(s: BattleSimulation, ref: WorldObjectRef): CombatTarget | null {
  if (ref.kind === VEHICLE) {
    const f = s.vehicles, v = f.byId.get(ref.id); if (v === undefined || f.hp[v] <= 0 || f.team[v] > 1) return null;
    return { ref, x: f.x[v], y: f.y[v] + VEHICLE_TYPES[f.type[v]].aimHeight, z: f.z[v], vx: f.vx[v], vy: 0, vz: f.vz[v], team: f.team[v] };
  }
  const i = s.byId.get(ref.id);
  if (i === undefined || s.hp[i] <= 0 || !s.vehicles.onFoot(i) || s.abilities.smoked[i]) return null;
  return { ref, x: s.x[i], y: s.y[i] + 0.7, z: s.z[i], vx: (s.x[i] - s.previousX[i]) / CONFIG.step, vy: (s.y[i] - s.previousY[i]) / CONFIG.step, vz: (s.z[i] - s.previousZ[i]) / CONFIG.step, team: s.team[i] };
}

/** Central discovery for all weapon classes. Mounted operators are represented by their hull once. */
export function nearestWorldTarget(s: BattleSimulation, i: number, x: number, y: number, z: number, range: number, vehiclesOnly = false): CombatTarget | null {
  let best: CombatTarget | null = null, distance = range * range;
  const accept = (target: CombatTarget | null) => {
    if (!target || target.team === s.team[i]) return;
    const d = (target.x - x) ** 2 + (target.y - y) ** 2 + (target.z - z) ** 2;
    if (d >= distance || !s.collision.hasLineOfSight(x, y, z, target.x, target.y, target.z)) return;
    best = target; distance = d;
  };
  const f = s.vehicles;
  for (const v of f.controlled) if (f.team[v] !== s.team[i]) accept(resolveTarget(s, { kind: VEHICLE, id: f.id[v] }));
  if (!vehiclesOnly) {
    const g = s.grid;
    for (let row = g.row(z - range); row <= g.row(z + range); row++) for (let col = g.column(x - range); col <= g.column(x + range); col++) {
      for (let j = g.heads[row * g.columns + col]; j >= 0; j = g.next[j]) if (s.team[j] !== s.team[i]) accept(resolveTarget(s, { kind: SOLDIER, id: s.id[j] }));
    }
  }
  return best;
}

const lane = new WorldHit(), direction = { x: 0, y: 0, z: 0 };
/** Shared aimed launch for tagged vehicle/soldier targets; normal flight resolves every actual impact. */
export function fireWorldTarget(s: BattleSimulation, i: number, target: CombatTarget, weapon: number, x: number, y: number, z: number, range: number, damage: number, barrel: number, walker = -1, ready = true) {
  const f = s.vehicles, t = s.tuning, profile = ballisticsFor(weapon), speed = walker >= 0 ? t.walkerCannonSpeed : weapon === WEAPON_ID.rocket ? t.rocketSpeed : profile.speed;
  const ax = target.x - x, ay = target.y - y, az = target.z - z, distance = Math.hypot(ax, ay, az);
  if (distance < 1e-6 || distance > range || !s.collision.hasLineOfSight(x, y, z, target.x, target.y, target.z)) return false;
  const lead = interceptTime(ax, ay, az, target.vx, target.vy, target.vz, speed, range / speed);
  const lx = ax + target.vx * lead, ly = ay + target.vy * lead, lz = az + target.vz * lead;
  const desiredYaw = Math.atan2(lx, lz), desiredPitch = Math.atan2(ly, Math.hypot(lx, lz));
  if (walker >= 0 && Math.abs(angleDelta(desiredYaw, f.yaw[walker])) > t.walkerTorsoArc) { f.desiredYaw[walker] = desiredYaw; return false; }
  const turn = (walker >= 0 ? t.walkerAimRate : 8) * CONFIG.step;
  s.aimYaw[i] += Math.max(-turn, Math.min(turn, angleDelta(desiredYaw, s.aimYaw[i])));
  s.aimElevation[i] += Math.max(-turn, Math.min(turn, desiredPitch - s.aimElevation[i]));
  s.facing[i] = s.aimYaw[i]; s.aimPitch[i] = s.aimElevation[i];
  const tolerance = profile.damageType === 'cannon' && walker < 0 ? .035 : .12;
  if (!ready || Math.abs(angleDelta(desiredYaw, s.aimYaw[i])) > tolerance || Math.abs(desiredPitch - s.aimElevation[i]) > tolerance) return false;
  const cp = Math.cos(s.aimElevation[i]), dx = Math.sin(s.aimYaw[i]) * cp, dy = Math.sin(s.aimElevation[i]), dz = Math.cos(s.aimYaw[i]) * cp;
  if (walker >= 0) return fireWalkerVolley(s, i, walker, weapon, x, y, z, dx, dy, dz, distance, range, damage, barrel);
  s.collision.checkFireLane(i, x, y, z, dx, dy, dz, distance, lane);
  if (lane.kind === SOLDIER && s.team[lane.slot] === s.team[i] || lane.kind === VEHICLE && f.team[lane.slot] === s.team[i]) return false;
  if (s.collision.traceStatic(x, y, z, dx, dy, dz, barrel + 0.01) < barrel) return false;
  const muzzle = Math.min(barrel, Math.max(0, lane.distance - 0.02));
  const mx = x + dx * muzzle, my = y + dy * muzzle, mz = z + dz * muzzle, ride = f.ride[i], vehicleId = ride >= 0 ? f.id[ride] : 0;
  if (weapon === WEAPON_ID.rocket) {
    if (s.rockets.count >= s.rockets.capacity) return false;
    let limit = s.collision.traceStatic(mx, my, mz, dx, dy, dz, range * 1.5 + 2, false), detonate = true;
    const edgeX = dx ? ((dx > 0 ? s.grid.halfWidth : -s.grid.halfWidth) - mx) / dx : Infinity;
    const edgeZ = dz ? ((dz > 0 ? s.grid.halfDepth : -s.grid.halfDepth) - mz) / dz : Infinity;
    if (Math.min(edgeX, edgeZ) < limit) { limit = Math.max(0, Math.min(edgeX, edgeZ)); detonate = false; }
    if (!s.rockets.add(mx, my, mz, dx, dy, dz, limit, detonate, s.id[i], s.team[i], vehicleId)) return false;
    s.spendRocket(i); s.totalRockets++;
  } else {
    if (!s.projectiles.reserve(profile.pellets)) return false;
    const moving = walker >= 0 && f.speed(walker) > 0.05;
    const spread = walker >= 0 ? (moving ? t.walkerMovingSpread : t.walkerSettledSpread) * Math.PI / 180
      : profile.damageType === 'cannon' ? (ride >= 0 && f.speed(ride) > 1 ? .025 : .012) : coneAngle(weapon, s.aimStill[i], s.aimScale[i]);
    const ordinal = s.shotOrdinal[i]++;
    for (let pellet = 0; pellet < profile.pellets; pellet++) {
      spreadDirection(direction, dx, dy, dz, spread, t.seed, s.id[i], ordinal, weapon, pellet);
      s.projectiles.add(mx, my, mz, direction.x, direction.y, direction.z, speed, projectileTravelRange(range), damage / profile.pellets, s.id[i], s.team[i], weapon, vehicleId);
    }
  }
  s.lastFire[i] = s.time; s.totalShots++; s.shots.emit(mx, mz, mx, mz, s.team[i] as 0 | 1, s.time, my, my, weapon);
  s.events.emit('shot', s.team[i] as 0 | 1, s.time, mx, my, mz, weapon, s.id[i]);
  return true;
}

const pairedMuzzles = [{ x: 0, y: 0, z: 0, dx: 0, dy: 0, dz: 0 }, { x: 0, y: 0, z: 0, dx: 0, dy: 0, dz: 0 }];
/** Both barrels share one aim point and reserve their projectiles as an indivisible volley. */
function fireWalkerVolley(s: BattleSimulation, i: number, walker: number, weapon: number, x: number, y: number, z: number, dx: number, dy: number, dz: number, distance: number, range: number, damage: number, barrel: number) {
  const f = s.vehicles, t = s.tuning, yaw = s.aimYaw[i];
  for (let cannon = 0; cannon < 2; cannon++) {
    const side = cannon ? 1 : -1;
    const ox = x + side * WALKER.cannonOffset * Math.cos(yaw), oz = z - side * WALKER.cannonOffset * Math.sin(yaw);
    // Converge on the shared aim point so a small target between the barrels can be hit.
    const ax = x + dx * distance - ox, ay = dy * distance, az = z + dz * distance - oz;
    const length = Math.hypot(ax, ay, az), ux = ax / length, uy = ay / length, uz = az / length;
    s.collision.checkFireLane(i, ox, y, oz, ux, uy, uz, length, lane);
    if (lane.kind === SOLDIER && s.team[lane.slot] === s.team[i] || lane.kind === VEHICLE && f.team[lane.slot] === s.team[i]) return false;
    if (s.collision.traceStatic(ox, y, oz, ux, uy, uz, barrel + .01) < barrel) return false;
    const muzzle = Math.min(barrel, Math.max(0, lane.distance - .02));
    pairedMuzzles[cannon].x = ox + ux * muzzle;
    pairedMuzzles[cannon].y = y + uy * muzzle;
    pairedMuzzles[cannon].z = oz + uz * muzzle;
    pairedMuzzles[cannon].dx = ux; pairedMuzzles[cannon].dy = uy; pairedMuzzles[cannon].dz = uz;
  }
  if (!s.projectiles.reserve(2)) return false;
  const spread = (f.speed(walker) > .05 ? t.walkerMovingSpread : t.walkerSettledSpread) * Math.PI / 180;
  const ordinal = s.shotOrdinal[i]++;
  for (let cannon = 0; cannon < 2; cannon++) {
    const muzzle = pairedMuzzles[cannon];
    spreadDirection(direction, muzzle.dx, muzzle.dy, muzzle.dz, spread, t.seed, s.id[i], ordinal, weapon, cannon);
    s.projectiles.add(muzzle.x, muzzle.y, muzzle.z, direction.x, direction.y, direction.z, t.walkerCannonSpeed, projectileTravelRange(range), damage, s.id[i], s.team[i], weapon, f.id[walker]);
    s.shots.emit(muzzle.x, muzzle.z, muzzle.x, muzzle.z, s.team[i] as 0 | 1, s.time, muzzle.y, muzzle.y, weapon);
  }
  s.lastFire[i] = s.time; s.totalShots += 2;
  s.events.emit('shot', s.team[i] as 0 | 1, s.time, x, y, z, weapon, s.id[i]);
  return true;
}
