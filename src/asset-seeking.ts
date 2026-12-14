import type { WeaponPickup } from './battle-assets.ts';
import { WEAPON_ID } from './config.ts';
import type { BattleSimulation } from './simulation.ts';
import { MAX_REACH, VEHICLE_TYPES } from './vehicle-types.ts';

export interface AssetOpportunity {
  key: string; x: number; z: number; value: number; capacity: number; vehicle?: number; pickup?: string;
}
interface Pursuit { opportunity: AssetOpportunity; until: number }
const SEEK = 8;

export class AssetSeeking {
  private readonly pursuits = new Map<number, Pursuit>();
  private readonly reservations = new Map<string, [Set<number>, Set<number>]>();
  private readonly cooldown = new Map<number, number>();
  private readonly sim: BattleSimulation;
  constructor(sim: BattleSimulation) { this.sim = sim; }

  release(id: number, timedOut = false) {
    const pursuit = this.pursuits.get(id);
    if (!pursuit) return;
    const { opportunity } = pursuit;
    const sides = this.reservations.get(opportunity.key)!;
    sides[0].delete(id); sides[1].delete(id);
    if (!sides[0].size && !sides[1].size) this.reservations.delete(opportunity.key);
    this.pursuits.delete(id);
    if (opportunity.vehicle !== undefined) this.sim.vehicles.cancelBoarding(opportunity.vehicle, id);
    if (timedOut) this.cooldown.set(id, this.sim.time + 2.5);
  }
  commit(i: number, opportunity: AssetOpportunity) {
    const { sim } = this, id = sim.id[i], team = sim.team[i];
    if (this.pursuits.get(id)?.opportunity.key === opportunity.key) return true;
    if (!this.open(i, opportunity)) return false;
    this.release(id);
    let sides = this.reservations.get(opportunity.key);
    if (!sides) { sides = [new Set(), new Set()]; this.reservations.set(opportunity.key, sides); }
    sides[team].add(id);
    this.pursuits.set(id, { opportunity, until: sim.time + 5 });
    return true;
  }
  private open(i: number, option: AssetOpportunity) {
    const sim = this.sim, side = this.reservations.get(option.key)?.[sim.team[i]];
    return !side || side.has(sim.id[i]) || side.size < option.capacity;
  }

  target(i: number) {
    const sim = this.sim, id = sim.id[i], pursuit = this.pursuits.get(id);
    if (!pursuit) return;
    const { opportunity: option } = pursuit;
    if (!this.eligible(i) || sim.time >= pursuit.until || this.danger(i, sim.x[i], sim.z[i], 4)) {
      this.release(id, true);
      return;
    }
    if (option.pickup !== undefined) {
      const pickup = sim.battleAssets?.pickups.get(option.pickup);
      if (!pickup || !sim.battleAssets!.canTake(i, pickup) || sim.battleAssets!.take(id, pickup.id)) {
        this.release(id);
        return;
      }
    } else if (option.vehicle !== undefined) {
      const v = sim.vehicles.byId.get(option.vehicle);
      if (v === undefined || sim.vehicles.team[v] < 2) { this.release(id); return; }
      if (sim.vehicles.requestBoard(option.vehicle, id)) return { x: sim.x[i], z: sim.z[i] };
    }
    return option;
  }

  private eligible(i: number) {
    const s = this.sim, f = s.vehicles;
    return s.hp[i] > 0 && !!s.grounded[i] && !s.waitingForGo[i] && !s.abilities.smoked[i] && s.intents.coverAnchor[i] < 0
      && f.onFoot(i) && f.reservedVehicle[i] < 0 && s.time - s.lastHit[i] > .15;
  }
  private *infantry(x: number, z: number, radius: number, team: number) {
    const s = this.sim, g = s.grid;
    for (let row = g.row(z - radius); row <= g.row(z + radius); row++) for (let col = g.column(x - radius); col <= g.column(x + radius); col++) {
      const cell = row * g.columns + col;
      if (!g.teamCounts[team][cell]) continue;
      for (let i = g.heads[cell]; i >= 0; i = g.next[i])
        if (s.team[i] === team && s.hp[i] > 0 && Math.hypot(s.x[i] - x, s.z[i] - z) < radius) yield i;
    }
  }
  private danger(i: number, x: number, z: number, radius: number) {
    const s = this.sim;
    if (!s.weaponsEnabled) return false;
    for (const enemy of this.infantry(x, z, radius, 1 - s.team[i])) {
      if (s.longestRange(enemy) && s.collision.hasLineOfSight(x, s.terrain.heightAt(x, z) + .7, z, s.x[enemy], s.y[enemy] + .7, s.z[enemy])) return true;
    }
    const f = s.vehicles, grid = f.grid, team = s.team[i];
    if (f.controlled.size) for (let row = grid.row(z - radius); row <= grid.row(z + radius); row++) {
      for (let col = grid.column(x - radius); col <= grid.column(x + radius); col++) {
        for (let v = grid.heads[row * grid.columns + col]; v >= 0; v = grid.next[v]) {
          const gun = VEHICLE_TYPES[f.type[v]].turret;
          if (f.team[v] === 1 - team && gun && f.operational(v) && Math.hypot(f.x[v] - x, f.z[v] - z) < radius
            && s.collision.hasLineOfSight(x, s.terrain.heightAt(x, z) + .7, z, f.x[v], f.y[v] + gun.y, f.z[v])) return true;
        }
      }
    }
    return false;
  }
  private weaponValue(i: number, pickup: WeaponPickup) {
    const s = this.sim, mask = s.inventory[i];
    if (!(mask & (1 << WEAPON_ID.rifle | 1 << WEAPON_ID.sniper | 1 << WEAPON_ID.shotgun))) return .26;
    return pickup.kind === 'sniper' ? .22 : pickup.kind === 'rocket' ? .18 : .10;
  }

  suggest(i: number): AssetOpportunity | undefined {
    const s = this.sim, fleet = s.vehicles, x = s.x[i], z = s.z[i], id = s.id[i];
    const previous = this.pursuits.get(id);
    if (previous) return previous.opportunity;
    if ((!s.battleAssets?.pickups.size && !fleet.hasContestable) || !this.eligible(i) || (this.cooldown.get(id) ?? 0) > s.time
      || this.danger(i, x, z, 5.5)) return undefined;
    this.cooldown.delete(id);
    const world = s.collision.static, team = s.team[i];
    let best: AssetOpportunity | undefined;
    const offer = (option: AssetOpportunity) => {
      const cost = Math.hypot(x - option.x, z - option.z);
      option.value -= .023 * cost;
      if (option.value <= .025 || best && best.value >= option.value || !this.open(i, option)
        || !world.checkMovement(x, z, option.x, option.z, s.radius[i]) || this.danger(i, option.x, option.z, 4)) return;
      best = option;
    };
    for (const pickup of s.battleAssets?.near(x, z, SEEK) ?? []) if (s.battleAssets!.canTake(i, pickup)) {
      offer({ key: pickup.id, pickup: pickup.id, x: pickup.x, z: pickup.z, value: this.weaponValue(i, pickup), capacity: pickup.count });
    }
    if (!fleet.hasContestable) return best;
    const grid = fleet.grid, search = SEEK + MAX_REACH;
    for (let row = grid.row(z - search); row <= grid.row(z + search); row++) for (let col = grid.column(x - search); col <= grid.column(x + search); col++) {
      for (let v = grid.heads[row * grid.columns + col]; v >= 0; v = grid.next[v]) {
        if (fleet.team[v] < 2 || !fleet.canAssignVehicle(i, fleet.type[v])) continue;
        const vx = fleet.x[v], vz = fleet.z[v], id = fleet.id[v], key = `hull:${id}`, kind = VEHICLE_TYPES[fleet.type[v]];
        if (Math.hypot(x - vx, z - vz) > SEEK + kind.reach) continue;
        const needed = kind.crew.minimum, reserved = this.reservations.get(key)?.[team];
        if (reserved && reserved.size >= needed) continue;
        if (needed > 1) {
          let plausible = 0;
          for (const ally of this.infantry(vx, vz, SEEK, team)) {
            if (fleet.canAssignVehicle(ally, fleet.type[v]) && (reserved?.has(s.id[ally]) || !this.pursuits.has(s.id[ally]))
              && !s.waitingForGo[ally] && world.checkMovement(s.x[ally], s.z[ally], vx, vz, s.radius[ally])) plausible++;
            if (plausible >= needed) break;
          }
          if (plausible < needed) continue;
        }
        const heading = Math.atan2(x - vx, z - vz);
        const stand = Math.min(fleet.boardingReach(v), Math.hypot(x - vx, z - vz));
        for (const turn of [0, .55, -.55, 1.1, -1.1]) {
          const px = vx + stand * Math.sin(heading + turn), pz = vz + stand * Math.cos(heading + turn);
          if (!world.canOccupy(px, pz, s.radius[i]) || !s.collision.clearVehicleFootprint(px, pz, s.radius[i] * .8)) continue;
          offer({ key, vehicle: id, x: px, z: pz, value: needed > 1 ? .30 : .23, capacity: needed });
        }
      }
    }
    return best;
  }
  checksumInto(mix: (n: number) => void) {
    for (const [id, { opportunity, until }] of this.pursuits) {
      mix(id); mix(opportunity.x); mix(opportunity.z); mix(until);
      for (const char of opportunity.key) mix(char.charCodeAt(0));
    }
    for (const [id, until] of this.cooldown) { mix(id); mix(until); }
  }
}
