import { WEAPON_ID } from './config.ts';
import type { BattlefieldPoint, WeaponRackPlacement } from './content.ts';
import type { BattleSimulation } from './simulation.ts';

export const TRANSFERABLE_WEAPONS = ['sniper', 'shotgun', 'rocket'] as const;
export type TransferableWeapon = typeof TRANSFERABLE_WEAPONS[number];
type WeaponOrigin = 'owned' | 'bought' | 'enemy' | 'map';
export interface WeaponToken { readonly id: string; readonly kind: TransferableWeapon; readonly origin: WeaponOrigin }
export interface WeaponPickup extends BattlefieldPoint {
  readonly id: string; readonly kind: TransferableWeapon; readonly rack: boolean; count: number;
}
interface Source extends WeaponPickup { token?: WeaponToken; dispensed: number }
const CELL = 5;
const cellKey = (column: number, row: number) => `${column},${row}`;
const binKey = (x: number, z: number) => cellKey(Math.floor(x / CELL), Math.floor(z / CELL));
export const isCapture = (token: WeaponToken) => token.origin === 'map' || token.origin === 'enemy';

/** Transferable weapons keep their origin and ID through any number of owners. Rack IDs are allocated on pickup. */
export class BattleAssets {
  private readonly sources = new Map<string, Source>();
  private readonly bins = new Map<string, Set<Source>>();
  private readonly equipped = new Map<number, Map<TransferableWeapon, WeaponToken>>();
  private serial = 0;
  readonly spentByPlayer: WeaponToken[] = [];
  readonly spent: WeaponToken[] = [];
  revision = 0;
  private readonly sim: BattleSimulation;

  constructor(sim: BattleSimulation, racks: readonly WeaponRackPlacement[]) {
    this.sim = sim;
    for (const rack of racks) this.add({ ...rack, id: `rack:${rack.id}`, rack: true, dispensed: 0 });
  }
  get pickups(): ReadonlyMap<string, WeaponPickup> { return this.sources; }

  private add(source: Source) {
    const key = binKey(source.x, source.z);
    let bin = this.bins.get(key);
    if (!bin) { bin = new Set(); this.bins.set(key, bin); }
    bin.add(source); this.sources.set(source.id, source); this.revision++;
  }

  *near(x: number, z: number, radius: number) {
    for (let row = Math.floor((z - radius) / CELL); row <= Math.floor((z + radius) / CELL); row++) {
      for (let column = Math.floor((x - radius) / CELL); column <= Math.floor((x + radius) / CELL); column++) {
        const bin = this.bins.get(cellKey(column, row));
        if (bin) for (const pickup of bin) if (Math.hypot(x - pickup.x, z - pickup.z) <= radius) yield pickup;
      }
    }
  }
  private items(id: number) {
    let items = this.equipped.get(id);
    if (!items) { items = new Map(); this.equipped.set(id, items); }
    return items;
  }
  private token(id: number, kind: TransferableWeapon, origin: WeaponOrigin) {
    const items = this.items(id), existing = items.get(kind);
    if (existing) return existing;
    const token: WeaponToken = { id: `weapon:${++this.serial}`, kind, origin };
    items.set(kind, token);
    return token;
  }
  purchased(id: number, slot: number) {
    const kind = TRANSFERABLE_WEAPONS.find(key => WEAPON_ID[key] === slot);
    if (kind) this.token(id, kind, 'bought');
  }
  canTake(i: number, pickup: WeaponPickup) {
    return this.sim.result === 'running' && this.sim.canUpgrade(i, WEAPON_ID[pickup.kind]) && this.sim.vehicles.onFoot(i)
      && !!this.sim.grounded[i] && !this.sim.waitingForGo[i];
  }
  take(id: number, pickupId: string) {
    const sim = this.sim, i = sim.byId.get(id), source = this.sources.get(pickupId);
    if (i === undefined || !source || !this.canTake(i, source) || Math.hypot(sim.x[i] - source.x, sim.z[i] - source.z) > 1.1
      || !sim.collision.static.checkMovement(sim.x[i], sim.z[i], source.x, source.z, sim.radius[i])) return false;
    const token: WeaponToken = source.token ?? { id: `${source.id}:${++source.dispensed}`, kind: source.kind, origin: 'map' };
    this.items(id).set(token.kind, token);
    if (--source.count === 0) {
      const key = binKey(source.x, source.z), bin = this.bins.get(key)!;
      bin.delete(source);
      if (!bin.size) this.bins.delete(key);
      this.sources.delete(source.id);
    }
    this.revision++;
    sim.equipBattlePickup(i, WEAPON_ID[token.kind]);
    return true;
  }
  spendRocket(id: number, team: number) {
    const token = this.token(id, 'rocket', team === 0 ? 'owned' : 'enemy');
    this.spent.push(token);
    if (team === 0) this.spentByPlayer.push(token);
    this.equipped.get(id)!.delete('rocket');
  }
  onDeath(i: number) {
    const sim = this.sim, id = sim.id[i], inventory = sim.inventory[i];
    const kinds = TRANSFERABLE_WEAPONS.filter(kind => inventory & (1 << WEAPON_ID[kind]));
    if (!kinds.length) return;
    const x = sim.x[i], z = sim.z[i], world = sim.collision.static;
    let point: BattlefieldPoint | undefined;
    for (let n = 0; n < 90; n++) {
      const r = .42 * Math.sqrt(n), yaw = n * 2.399963;
      const tx = x + r * Math.sin(yaw), tz = z + r * Math.cos(yaw);
      if (Math.abs(tx) + .3 > sim.grid.halfWidth || Math.abs(tz) + .3 > sim.grid.halfDepth
        || !world.canOccupy(tx, tz, .3) || !sim.collision.clearVehicleFootprint(tx, tz, .3)) continue;
      point = { x: tx, z: tz };
      break;
    }
    if (!point && sim.navigation) {
      const node = sim.navigation.goalAt(x, z);
      if (node >= 0) point = { x: sim.navigation.x(node), z: sim.navigation.z(node) };
    }
    point ??= { x, z };
    for (const kind of kinds) {
      const token = this.token(id, kind, sim.team[i] === 0 ? 'owned' : 'enemy');
      this.add({ ...point, id: `drop:${token.id}`, token, kind, rack: false, count: 1, dispensed: 0 });
    }
    this.equipped.delete(id);
  }
  /** Empty entries are untouched gear the soldier originally brought into battle. */
  carried(id: number, kind: TransferableWeapon) { return this.equipped.get(id)?.get(kind); }
  *groundStock() {
    for (const source of this.sources.values()) yield { kind: source.kind, count: source.count, captured: !source.token || isCapture(source.token) };
  }
  checksumInto(mix: (n: number) => void) {
    mix(this.serial);
    const string = (value: string) => { for (const char of value) mix(char.charCodeAt(0)); mix(0); };
    for (const source of this.sources.values()) {
      string(source.id); mix(source.count); mix(source.x); mix(source.z); mix(source.dispensed);
    }
    for (const [id, items] of this.equipped) {
      mix(id);
      for (const token of items.values()) { string(token.id); string(token.kind); string(token.origin); }
    }
  }
}
