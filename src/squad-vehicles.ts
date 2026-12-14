import { crewSizeOk } from './vehicle-crew.ts';
import { CAMPAIGN_PRICES } from './content.ts';
import { ownedVehicles, withVehicles, type OwnedVehicle } from './owned-vehicles.ts';
import { purchasableVehicle, VEHICLE_KEYS, VEHICLE_TYPES, vehicleTypeOf, type PurchasableVehicleKey } from './vehicle-types.ts';
import type { MissionArmy } from './mission.ts';
import type { SquadRecord } from './squads.ts';
import type { CampaignSave } from './campaign.ts';

/**
 * Vehicles as squad equipment. A squad vehicle's crew are members of that squad. Every other chassis is stock: it
 * has no squad, and the hangar crews it from free soldiers (owned-vehicles.ts). Stock chassis are reused before a new
 * one is bought, their hangar crew stepping out, and are shown with the unassigned soldiers.
 */
/** Every registered kind has a hangar model and can be crewed as squad equipment. */
export type VehicleKind = OwnedVehicle['type'];
export const VEHICLE_KINDS: readonly VehicleKind[] = VEHICLE_KEYS;
export const VEHICLE_SEATS = Object.fromEntries(VEHICLE_KINDS.map(k => [k, VEHICLE_TYPES[vehicleTypeOf(k)].seats.length])) as Readonly<Record<VehicleKind, number>>;
export const VEHICLE_NAMES = Object.fromEntries(VEHICLE_KINDS.map(k => [k, VEHICLE_TYPES[vehicleTypeOf(k)].name])) as Readonly<Record<VehicleKind, string>>;
export const isVehicleKind = (value: unknown): value is VehicleKind => VEHICLE_KINDS.includes(value as VehicleKind);
export const chassisPrice = (kind: VehicleKind) => purchasableVehicle(kind) ? CAMPAIGN_PRICES[kind] : undefined;
export const unlockedChassisPrice = (save: CampaignSave, kind: VehicleKind) =>
  purchasableVehicle(kind) && save.equipment.includes(kind) ? CAMPAIGN_PRICES[kind] : undefined;

function purchaseChassisGroup(save: CampaignSave, vehicles: OwnedVehicle[], kind: VehicleKind, crews: number[][], squadId?: string): CampaignSave {
  const price = unlockedChassisPrice(save, kind);
  if (crews.length && price === undefined) throw new Error('This vehicle is unavailable to buy.');
  const cost = crews.length * (price ?? 0);
  if (save.army.credits < cost) throw new Error('Not enough credits.');
  let nextTruck = vehicles.reduce((next, vehicle) => Math.max(next, vehicle.id + 1), save.nextTruck);
  const purchased: OwnedVehicle[] = crews.map(crew => ({ id: nextTruck++, type: kind, team: 0, crew, squadId }));
  return { ...save, nextTruck, army: withVehicles({ ...save.army, credits: save.army.credits - cost }, [...vehicles, ...purchased]) };
}
export function purchaseChassis(save: CampaignSave, kind: PurchasableVehicleKey): CampaignSave {
  return purchaseChassisGroup(save, ownedVehicles(save.army), kind, [[]]);
}

export type VehicleCommand =
  /**
   * `board` fills empty seats of the squad's damaged vehicles of that kind, free since the chassis is owned. Then each
   * of `crews` fills every seat of one more vehicle: idle chassis are used first, then new ones bought. All or nothing.
   */
  | { type: 'form-vehicles'; id: string; vehicle: VehicleKind; crews: number[][]; board?: { vehicle: number; soldiers: number[] }[] }
  /** Returns a squad's vehicle to stock; its crew stay in the squad on foot. */
  | { type: 'disband-vehicle'; id: string; vehicle: number };

export interface VehiclePreview {
  kind: VehicleKind; seats: number; price: number; stock: number;
  /** Full vehicles the player can form right now: idle chassis plus what the credits buy. */
  affordable: number;
  /** The squad's vehicles of this kind. */
  vehicles: OwnedVehicle[];
  /** Squad trucks with empty seats, in id order. */
  open: { vehicle: number; seats: number }[];
  /** Squad members already in a vehicle. */
  riders: number[];
}

export const idleVehicles = (vehicles: readonly OwnedVehicle[], kind?: OwnedVehicle['type']) =>
  vehicles.filter(v => v.squadId === undefined && (!kind || v.type === kind)).sort((a, b) => a.id - b.id);

/**
 * Makes the vehicle records agree with the squads. A vehicle whose squad is gone, which never had one, or that has a
 * crew member outside its squad returns to stock, as does a walker without exactly two operators or any empty vehicle.
 * `dropStrangers` (after a battle) first unseats crew from other squads, since a truck can pick up any nearby soldier.
 */
export function reconcileSquadVehicles(army: MissionArmy, squads: readonly SquadRecord[], dropStrangers = false): MissionArmy {
  const members = new Map(squads.map(q => [q.id, new Set(q.members)])), living = new Set(army.soldiers.map(s => s.id));
  const seen = new Set<number>();
  const vehicles = ownedVehicles(army).map(v => {
    const squad = v.squadId === undefined ? undefined : members.get(v.squadId);
    let crew = v.crew.filter(id => living.has(id) && !seen.has(id));
    if (squad && dropStrangers) crew = crew.filter(id => squad.has(id));
    const valid = !!squad && crew.length > 0 && crewSizeOk(vehicleTypeOf(v.type), crew.length)
      && crew.every(id => squad.has(id)) && (dropStrangers || crew.length === v.crew.length);
    if (valid) { crew.forEach(id => seen.add(id)); return { ...v, crew }; }
    const { squadId: _dropped, ...idle } = v;
    return { ...idle, crew: [] };
  });
  // Nothing to change: keep the army as it is, so squad edits that touch no vehicle leave it untouched.
  const before = army.vehicleVersion === 2 ? army.vehicles : undefined;
  if (before && before.length === vehicles.length && before.every((v, i) => v.squadId === vehicles[i].squadId && v.active === vehicles[i].active
    && v.crew.length === vehicles[i].crew.length && v.crew.every((id, n) => id === vehicles[i].crew[n]))) return army;
  return withVehicles(army, vehicles);
}

export function vehiclePreview(save: CampaignSave, id: string, kind: VehicleKind): VehiclePreview {
  const squad = save.squads.find(q => q.id === id);
  if (!squad) throw new Error('This squad no longer exists.');
  if (!isVehicleKind(kind)) throw new Error('This vehicle is unavailable.');
  const all = ownedVehicles(save.army), price = unlockedChassisPrice(save, kind), stock = idleVehicles(all, kind).length;
  const mine = all.filter(v => v.squadId === id), seats = VEHICLE_SEATS[kind];
  return { kind, seats, price: price ?? 0, stock, affordable: stock + (price ? Math.floor(Math.max(0, save.army.credits) / price) : 0),
    vehicles: mine.filter(v => v.type === kind),
    open: mine.filter(v => v.type === kind && v.crew.length < seats).map(v => ({ vehicle: v.id, seats: seats - v.crew.length })),
    riders: mine.flatMap(v => v.crew) };
}

/** Squad members who can take a seat: in the squad, not already riding, listed once. */
function seatable(save: CampaignSave, id: string, soldiers: readonly number[]) {
  const squad = save.squads.find(q => q.id === id);
  if (!squad) throw new Error('This squad no longer exists.');
  if (new Set(soldiers).size !== soldiers.length) throw new Error('Select each soldier only once.');
  const members = new Set(squad.members), riding = new Set(ownedVehicles(save.army).filter(v => v.squadId !== undefined).flatMap(v => v.crew));
  if (soldiers.some(s => !members.has(s))) throw new Error('Select soldiers from this squad only.');
  if (soldiers.some(s => riding.has(s))) throw new Error('A selected soldier is already in a vehicle.');
}

export function changeSquadVehicles(save: CampaignSave, command: VehicleCommand): CampaignSave {
  const vehicles = ownedVehicles(save.army);
  if (command.type === 'form-vehicles') {
    const { vehicle: kind, crews } = command, board = command.board ?? [];
    if (!isVehicleKind(kind)) throw new Error('This vehicle is unavailable.');
    if (!crews.length && !board.some(b => b.soldiers.length)) throw new Error('Select soldiers first.');
    if (crews.some(crew => crew.length !== VEHICLE_SEATS[kind])) throw new Error(`A ${kind} needs ${VEHICLE_SEATS[kind]} crew.`);
    seatable(save, command.id, [...board.flatMap(b => b.soldiers), ...crews.flat()]);
    for (const { vehicle: id, soldiers } of board) {
      const damaged = vehicles.find(v => v.id === id);
      if (!damaged || damaged.squadId !== command.id || damaged.type !== kind) throw new Error('This vehicle no longer belongs to this squad.');
      if (damaged.crew.length + soldiers.length > VEHICLE_SEATS[kind]) throw new Error('This vehicle has no room for them.');
      damaged.crew.push(...soldiers);
    }
    const idle = idleVehicles(vehicles, kind);
    const fromStock = Math.min(crews.length, idle.length);
    for (let n = 0; n < fromStock; n++) Object.assign(idle[n], { crew: [...crews[n]], squadId: command.id });
    return purchaseChassisGroup(save, vehicles, kind, crews.slice(fromStock), command.id);
  }
  const vehicle = vehicles.find(v => v.id === command.vehicle);
  if (!save.squads.some(q => q.id === command.id)) throw new Error('This squad no longer exists.');
  if (!vehicle || vehicle.squadId !== command.id) throw new Error('This vehicle no longer belongs to this squad.');
  vehicle.crew = []; delete vehicle.squadId;
  return { ...save, army: withVehicles(save.army, vehicles) };
}
