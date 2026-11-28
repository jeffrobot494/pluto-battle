import { CONFIG } from './config.ts';
import { JUMPJET_BIT, JUMPJET_COOLDOWN, JUMPJET_RANGE } from './equipment.ts';
import type { BattleSimulation } from './simulation.ts';

interface Point { x: number; y: number; z: number }
export interface Jump { from: Point; to: Point; time: number; lift: number }
export const JUMPJET_FLIGHT_TIME = 0.85;
const MIN_HOP = 2;

export function jumpPoint(jump: Jump, progress: number): Point {
  const { from, to, lift } = jump;
  return {
    x: from.x + (to.x - from.x) * progress,
    y: from.y + (to.y - from.y) * progress + 4 * lift * progress * (1 - progress),
    z: from.z + (to.z - from.z) * progress,
  };
}

export class Jumpjets {
  readonly flying = new Map<number, Jump>();
  readonly readyAt: Float64Array;
  private readonly sim: BattleSimulation;

  constructor(sim: BattleSimulation) {
    this.sim = sim;
    this.readyAt = new Float64Array(sim.capacity);
  }

  plan(i: number, x: number, z: number): Jump | null {
    const sim = this.sim, radius = sim.radius[i];
    if (!Number.isFinite(x) || !Number.isFinite(z) || sim.hp[i] <= 0 || !sim.vehicles.onFoot(i)
      || !(sim.inventory[i] & JUMPJET_BIT) || this.readyAt[i] > sim.time + 1e-9 || !sim.grounded[i] || sim.tuning.speed <= 0) return null;
    const from = { x: sim.x[i], y: sim.y[i], z: sim.z[i] }, length = Math.hypot(x - from.x, z - from.z);
    if (length < MIN_HOP || length > JUMPJET_RANGE + 1e-6 || Math.abs(x) > sim.grid.halfWidth - radius || Math.abs(z) > sim.grid.halfDepth - radius) return null;
    const y = sim.terrain.heightAt(x, z);
    if (y - from.y > 6 || !sim.collision.canOccupy(i, x, z, radius, y)) return null;
    for (const { to } of this.flying.values()) if (Math.hypot(to.x - x, to.z - z) < radius + sim.tuning.radius) return null;
    const jump = { from, to: { x, y, z }, time: sim.time, lift: 2.4 + length * 0.17 };
    return this.clearsTerrain(jump) ? jump : null;
  }

  start(i: number, x: number, z: number) {
    const jump = this.plan(i, x, z);
    if (!jump) return false;
    this.flying.set(i, jump);
    this.readyAt[i] = this.sim.time + JUMPJET_COOLDOWN;
    this.sim.grounded[i] = 0;
    this.sim.facing[i] = Math.atan2(x - jump.from.x, z - jump.from.z);
    return true;
  }

  tryJump(i: number, tx: number, tz: number, closingDistance: number) {
    const sim = this.sim;
    if (!(sim.inventory[i] & JUMPJET_BIT) || this.readyAt[i] > sim.time + 1e-9 || !sim.grounded[i] || sim.tuning.speed <= 0) return false;
    const from = { x: sim.x[i], y: sim.y[i], z: sim.z[i] };
    const distance = Math.hypot(tx - from.x, tz - from.z);
    if (distance < MIN_HOP) return false;
    const max = Math.min(JUMPJET_RANGE, distance), yaw = Math.atan2(tx - from.x, tz - from.z);
    const rises = sim.terrain.heightAt(from.x + Math.sin(yaw) * max, from.z + Math.cos(yaw) * max) > from.y + 0.7;
    const blocked = !!sim.navigation && !sim.collision.static.hasLineOfSight(from.x, from.y + 0.35, from.z,
      from.x + Math.sin(yaw) * max, sim.terrain.heightAt(from.x + Math.sin(yaw) * max, from.z + Math.cos(yaw) * max) + 0.35, from.z + Math.cos(yaw) * max);
    if (closingDistance < 5 && !rises && !blocked) return false;
    const hop = rises || blocked ? max : Math.min(max, closingDistance);
    const radius = sim.radius[i];
    for (const length of [hop, hop * 0.75, hop * 0.5]) {
      if (length < MIN_HOP) break;
      for (const offset of [0, 0.17 * sim.detourSide[i], -0.17 * sim.detourSide[i]]) {
        const direction = yaw + offset, x = from.x + Math.sin(direction) * length, z = from.z + Math.cos(direction) * length;
        if (Math.abs(x) > sim.grid.halfWidth - radius || Math.abs(z) > sim.grid.halfDepth - radius) continue;
        const y = sim.terrain.heightAt(x, z);
        if (y - from.y > 6 || !sim.collision.canOccupy(i, x, z, radius, y)) continue;
        if (Array.from(this.flying.values()).some(({ to }) => Math.hypot(to.x - x, to.z - z) < radius + sim.tuning.radius)) continue;
        const jump = { from, to: { x, y, z }, time: sim.time, lift: 2.4 + length * 0.17 };
        if (!this.clearsTerrain(jump)) continue;
        this.flying.set(i, jump);
        this.readyAt[i] = sim.time + JUMPJET_COOLDOWN;
        sim.grounded[i] = 0;
        sim.facing[i] = direction;
        return true;
      }
    }
    return false;
  }

  private clearsTerrain(jump: Jump) {
    const world = this.sim.collision.static;
    let previous = jump.from;
    for (let n = 1; n <= 12; n++) {
      const next = jumpPoint(jump, n / 12);
      if (!world.hasLineOfSight(previous.x, previous.y + 0.09, previous.z, next.x, next.y + 0.09, next.z)) return false;
      previous = next;
    }
    return true;
  }

  advance(i: number) {
    const sim = this.sim, jump = this.flying.get(i);
    if (!jump) return false;
    if (sim.hp[i] <= 0 || Math.hypot(sim.velocityX[i], sim.velocityY[i], sim.velocityZ[i]) > 0.5) {
      this.flying.delete(i);
      return false;
    }
    const progress = Math.min(1, (sim.time - jump.time) / JUMPJET_FLIGHT_TIME);
    const next = jumpPoint(jump, progress);
    if (progress === 1) {
      this.flying.delete(i);
      if (!sim.collision.canOccupy(i, next.x, next.z, sim.radius[i], next.y)) return false;
      sim.grounded[i] = 1;
    } else if ((sim.tick + i) % 4 === 0) {
      const yaw = Math.atan2(jump.to.x - jump.from.x, jump.to.z - jump.from.z);
      for (const side of [-0.18, 0.18]) sim.smoke.emit(next.x - 0.31 * Math.sin(yaw) + side * Math.cos(yaw),
        next.y + 0.18, next.z - 0.31 * Math.cos(yaw) - side * Math.sin(yaw), sim.time);
    }
    sim.x[i] = next.x; sim.y[i] = next.y; sim.z[i] = next.z;
    sim.grid.insert(i, next.x, next.z);
    sim.moving[i] = 1;
    if (!sim.grounded[i]) { sim.airborne++; sim.activeBodies++; }
    return true;
  }
}
