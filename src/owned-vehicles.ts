import type { MissionArmy } from './mission.ts';
import { crewSizeOk, crewRankOk } from './vehicle-crew.ts';
import type { TuningValues } from './tuning.ts';
import { TRUCK, WALKER, VEHICLE_KEYS, VEHICLE_TYPES, vehicleTypeOf, type VehicleKey } from './vehicle-types.ts';

export interface OwnedVehicle { id: number; type: VehicleKey; team: 0 | 1; crew: number[]; squadId?: string }
export const vehicleTypeId = (v: OwnedVehicle) => vehicleTypeOf(v.type);

/** v2 typed records win over the legacy aliases; never merge both copies of the same chassis. */
export function ownedVehicles(army: MissionArmy): OwnedVehicle[] {
  if (army.vehicles) return army.vehicles.map(v => ({ ...v, crew: [...v.crew] }));
  return (army.trucks ?? army.crews.map((crew, i) => ({ id: i + 1, crew }))).map(v => ({ ...v, crew: [...v.crew], type: TRUCK.key, team: 0 }));
}
export function withVehicles(army: MissionArmy, vehicles: OwnedVehicle[]): MissionArmy {
  const trucks = vehicles.filter(v => v.type === TRUCK.key).map(({ id, crew }) => ({ id, crew: [...crew] }));
  return { ...army, vehicleVersion: 2, vehicles, trucks, crews: trucks.map(v => v.crew).filter(c => c.length) };
}
/** Preview and command validation use the same level predicate as simulation deployment. */
export function walkerAssignmentIssue(army: MissionArmy, vehicle: OwnedVehicle, ids: readonly number[], minimum: number) {
  return crewAssignmentIssue(army, vehicle, ids, { walkerMinCrewRank: minimum });
}
export function crewAssignmentIssue(army: MissionArmy, vehicle: OwnedVehicle, ids: readonly number[], tuning: Readonly<Partial<TuningValues>>) {
  const type = vehicleTypeId(vehicle), kind = VEHICLE_TYPES[type], minimum = kind.crew.minRank ? tuning[kind.crew.minRank] : undefined;
  if (vehicle.team !== 0) return 'This chassis belongs to another army.';
  if (!crewSizeOk(type, ids.length) || new Set(ids).size !== ids.length) return kind.crew.full ? 'Choose two distinct crew members.' : `Choose up to ${kind.seats.length} distinct crew members.`;
  const records = ids.map(id => army.soldiers.find(s => s.id === id));
  if (records.some(s => !s || !crewRankOk(type, s.level, tuning))) return `Both operators need rank ${minimum} or higher.`;
  // Squad vehicles are checked against the squad roster when the crew is formed (src/squad-vehicles.ts).
  if (kind.crew.full && records.some(s => s!.squadId !== records[0]!.squadId)) return 'Pair operators within the same squad.';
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
      || v.crew.length > 0 && !crewSizeOk(vehicleTypeOf(v.type), v.crew.length) || v.squadId !== undefined && typeof v.squadId !== 'string') return false;
    ids.add(v.id);
    for (const id of v.crew) { if (!Number.isSafeInteger(id) || !roster.has(id) || riders.has(id)) return false; riders.add(id); }
  }
  return true;
}
