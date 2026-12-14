import type { MissionArmy } from './mission.ts';
import { crewSizeOk, crewRankOk, operatingCrew } from './vehicle-crew.ts';
import type { TuningValues } from './tuning.ts';
import { WEAPON_ID } from './config.ts';
import { TRUCK, WALKER, VEHICLE_KEYS, VEHICLE_TYPES, vehicleTypeOf, type VehicleKey } from './vehicle-types.ts';

export interface OwnedVehicle { id: number; type: VehicleKey; team: 0 | 1; crew: number[]; squadId?: string; active?: boolean }
export const vehicleTypeId = (v: OwnedVehicle) => vehicleTypeOf(v.type);
export const requiredOperators = (vehicle: OwnedVehicle) => operatingCrew(vehicleTypeId(vehicle));
export const operatorsUsed = (vehicles: readonly OwnedVehicle[]) =>
  vehicles.reduce((total, vehicle) => total + (vehicle.active ? requiredOperators(vehicle) : 0), 0);

/** 0: no weapon, 1: standard weapon, 2: upgraded weapon (sniper, shotgun, rocket). */
function weaponTier(inventory: number) {
  if ([WEAPON_ID.sniper, WEAPON_ID.shotgun, WEAPON_ID.rocket].some(id => inventory & (1 << id))) return 2;
  return [WEAPON_ID.rifle, WEAPON_ID.heavy].some(id => inventory & (1 << id)) ? 1 : 0;
}
/**
 * Fills `vehicle`'s crew up to its minimum from soldiers no vehicle holds. The least armed soldiers go first, so
 * unarmed soldiers drive and soldiers with upgraded weapons stay on foot while anyone else can take the seat.
 * Returns false, changing nothing, when there are not enough free soldiers.
 */
function crewUp(vehicle: OwnedVehicle, soldiers: readonly MissionArmy['soldiers'][number][], taken: Set<number>) {
  const needed = requiredOperators(vehicle) - vehicle.crew.length;
  if (needed <= 0) return true;
  const free = soldiers.filter(s => !taken.has(s.id)).sort((a, b) => weaponTier(a.inventory) - weaponTier(b.inventory) || a.id - b.id);
  if (free.length < needed) return false;
  const added = free.slice(0, needed).map(s => s.id);
  // Seat 0 is the driver: the least armed soldier in the crew.
  const crew = [...vehicle.crew, ...added], tier = new Map(soldiers.map(s => [s.id, weaponTier(s.inventory)]));
  const driver = crew.reduce((best, id) => (tier.get(id) ?? 0) < (tier.get(best) ?? 0) ? id : best, crew[0]);
  vehicle.crew = [driver, ...crew.filter(id => id !== driver)];
  added.forEach(id => taken.add(id));
  return true;
}
/**
 * Vehicles are active by default: any vehicle the player has not deactivated (`active: false`) is crewed from free
 * soldiers (crewUp) and activated. One that cannot get its minimum crew is left inactive with `active` unset, so it
 * activates once soldiers free up. An inactive vehicle outside a squad holds no soldiers. Squad crews win any soldier
 * a hangar crew also holds, and only the squad seats its own vehicles.
 */
function reconcileActivity(vehicles: OwnedVehicle[], soldiers: readonly MissionArmy['soldiers'][number][]) {
  const living = new Set(soldiers.map(s => s.id)), taken = new Set<number>();
  // Squad crews are the player's explicit choice, so they claim their soldiers before any hangar crew.
  const claimOrder = [...vehicles.filter(v => v.squadId !== undefined), ...vehicles.filter(v => v.squadId === undefined)];
  for (const vehicle of claimOrder) {
    vehicle.crew = vehicle.crew.filter(id => living.has(id) && !taken.has(id));
    if (vehicle.active === false && vehicle.squadId === undefined) vehicle.crew = [];
    vehicle.crew.forEach(id => taken.add(id));
  }
  for (const vehicle of vehicles) {
    if (vehicle.active === false) continue;
    if (vehicle.squadId !== undefined) { if (vehicle.crew.length >= requiredOperators(vehicle)) vehicle.active = true; else delete vehicle.active; continue; }
    if (crewUp(vehicle, soldiers, taken)) vehicle.active = true;
    else { delete vehicle.active; if (vehicle.squadId === undefined) { vehicle.crew.forEach(id => taken.delete(id)); vehicle.crew = []; } }
  }
  return vehicles;
}

/** v2 typed records win over the legacy aliases; never merge both copies of the same chassis. */
export function ownedVehicles(army: MissionArmy): OwnedVehicle[] {
  const source: OwnedVehicle[] = army.vehicles ?? (army.trucks ?? (army.crews ?? []).map((crew, i) => ({ id: i + 1, crew })))
    .map(v => ({ ...v, type: TRUCK.key, team: 0 }));
  return reconcileActivity(source.map(v => ({ ...v, crew: [...v.crew] })), army.soldiers);
}
export function withVehicles(army: MissionArmy, vehicles: OwnedVehicle[]): MissionArmy {
  const roster = reconcileActivity(vehicles.map(v => ({ ...v, crew: [...v.crew] })), army.soldiers);
  const trucks = roster.filter(v => v.type === TRUCK.key).map(({ id, crew }) => ({ id, crew: [...crew] }));
  return { ...army, vehicleVersion: 2, vehicles: roster, trucks, crews: trucks.map(v => v.crew).filter(c => c.length) };
}
export function setVehicleActivity(army: MissionArmy, id: number, active: boolean) {
  const vehicles = ownedVehicles(army), vehicle = vehicles.find(v => v.id === id);
  if (!vehicle) throw new Error('This vehicle is unavailable.');
  if (vehicle.active === active) return army;
  if (active) {
    const taken = new Set(vehicles.flatMap(v => v.crew));
    if (!crewUp(vehicle, army.soldiers, taken)) throw new Error(`This chassis needs ${requiredOperators(vehicle)} operators. ${army.soldiers.length - taken.size} available.`);
  } else { vehicle.crew = []; delete vehicle.squadId; }
  vehicle.active = active;
  return withVehicles(army, vehicles);
}
/** Preview and command validation use the same level predicate as simulation deployment. */
export function walkerAssignmentIssue(army: MissionArmy, vehicle: OwnedVehicle, ids: readonly number[], minimum: number) {
  return crewAssignmentIssue(army, vehicle, ids, { walkerMinCrewRank: minimum });
}
export function crewAssignmentIssue(army: MissionArmy, vehicle: OwnedVehicle, ids: readonly number[], tuning: Readonly<Partial<TuningValues>>) {
  const type = vehicleTypeId(vehicle), kind = VEHICLE_TYPES[type], minimum = kind.crew.minRank ? tuning[kind.crew.minRank] : undefined;
  if (vehicle.team !== 0) return 'This chassis belongs to another army.';
  if (!crewSizeOk(type, ids.length) || new Set(ids).size !== ids.length) return kind.crew.full ? `Choose ${kind.crew.minimum} distinct crew members.` : `Choose up to ${kind.seats.length} distinct crew members.`;
  const records = ids.map(id => army.soldiers.find(s => s.id === id));
  if (records.some(s => !s || !crewRankOk(type, s.level, tuning))) return minimum ? `Operators need rank ${minimum} or higher.` : 'Choose soldiers from the living roster.';
  // Squad vehicles are checked against the squad roster when the crew is formed (src/squad-vehicles.ts).
  if (kind.crew.full && records.some(s => s!.squadId !== records[0]!.squadId)) return 'Choose operators within the same squad.';
  if (ownedVehicles(army).some(v => v.id !== vehicle.id && v.crew.some(id => ids.includes(id)))) return 'A selected soldier already operates another vehicle.';
  return '';
}
export function assignOwnedWalker(army: MissionArmy, chassis: number, ids: readonly number[], minimum: number) {
  const vehicles = ownedVehicles(army), vehicle = vehicles.find(v => v.id === chassis);
  if (!vehicle || vehicle.type !== WALKER.key) throw new Error('This walker is unavailable.');
  if (ids.length) { const issue = walkerAssignmentIssue(army, vehicle, ids, minimum); if (issue) throw new Error(issue); }
  vehicle.crew = [...ids];
  return withVehicles(army, vehicles);
}
export function validateOwnedVehicles(army: MissionArmy, next: number) {
  const vehicles = army.vehicles;
  if (vehicles === undefined) return true;
  if (army.vehicleVersion !== 2 || !Array.isArray(vehicles)) return false;
  const ids = new Set<number>(), riders = new Set<number>(), roster = new Set(army.soldiers.map(s => s.id));
  for (const v of vehicles) {
    if (!v || !Number.isSafeInteger(v.id) || v.id < 1 || v.id >= next || ids.has(v.id) || !VEHICLE_KEYS.includes(v.type) || v.team !== 0 || !Array.isArray(v.crew)
      || v.crew.length > 0 && !crewSizeOk(vehicleTypeOf(v.type), v.crew.length) || v.squadId !== undefined && typeof v.squadId !== 'string'
      || v.active !== undefined && typeof v.active !== 'boolean') return false;
    ids.add(v.id);
    for (const id of v.crew) { if (!Number.isSafeInteger(id) || !roster.has(id) || riders.has(id)) return false; riders.add(id); }
  }
  return true;
}
