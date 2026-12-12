import { VEHICLE_TYPES, vehicleTypeOf, isGround, isWalker, type VehicleKey } from './vehicle-types.ts';
import { CONFIG, WEAPON_ID } from './config.ts';
import { JUMPJET_BIT } from './equipment.ts';
import type { MissionSoldier } from './mission.ts';
import type { SquadRecord } from './squads.ts';
import type { OwnedVehicle } from './owned-vehicles.ts';

// An empty, unsaved formation reserves floor space while choosing a leader.
export type HangarSquad = Readonly<Omit<SquadRecord, 'leader' | 'members'>> & { readonly leader?: number; readonly members: readonly number[] };
export interface HangarArmy { readonly soldiers: readonly Readonly<MissionSoldier>[]; readonly squads: readonly HangarSquad[]; readonly vehicles?: readonly Readonly<OwnedVehicle>[] }
export interface HangarSlot { soldier: Readonly<MissionSoldier>; x: number; z: number; leader: boolean }
/** A vehicle parked in a formation. Its crew ride inside it and have no slot of their own. */
export interface HangarVehicle { id: number; type: OwnedVehicle['type']; x: number; z: number; crew: readonly number[] }
export interface HangarFormation {
  id: string; name: string; unassigned: boolean; x: number; side: number; slots: HangarSlot[];
  vehicles: HangarVehicle[];
  /** Every soldier in the formation, including vehicle crew. */
  members: number;
}
/** Floor space in soldier slots. A walker counts as 8 soldiers and always parks in the back rows, so its height never
 * hides soldiers behind it; a truck takes its crew's row, 3 slots wide. */
export const HANGAR_SOLDIER_SPACING = .94;
const SPACING = HANGAR_SOLDIER_SPACING;
export const VEHICLE_FOOTPRINT = Object.fromEntries(VEHICLE_TYPES.map((kind, type) => [kind.key,
  isWalker(type) ? { columns: 4, rows: 2 } : {
    columns: Math.max(1, Math.ceil((kind.hull.halfLength * 2 + .2) / SPACING)),
    rows: Math.max(1, Math.ceil((kind.hull.halfWidth * 2 - .1) / SPACING)),
  }])) as Record<VehicleKey, { columns: number; rows: number }>;
export interface HangarLayout { formations: HangarFormation[]; width: number; depth: number }

/** Read-only scene fixture, never added to a campaign save. */
export function makeHangarPreview(count = 240): HangarArmy {
  count = Math.max(1, Math.min(CONFIG.maxPerTeam, Math.floor(count)));
  const soldiers = Array.from({ length: count }, (_, i): MissionSoldier => ({
    id: i + 1, name: `Plutonian ${i + 1}`, level: 1 + (i % 5),
    inventory: (1 << WEAPON_ID.rifle) | (i >= 64 && i < 100 ? (1 << WEAPON_ID.sniper) | JUMPJET_BIT : 0)
      | (i >= 100 && i < 116 ? (1 << WEAPON_ID.shotgun) : 0),
  }));
  const squads: HangarSquad[] = [
    { id: 'vanguard', name: 'Vanguard', members: soldiers.slice(0, 64).map(s => s.id), leader: 1 },
    { id: 'longshot', name: 'Longshot', members: soldiers.slice(64, 100).map(s => s.id), leader: 65 },
    { id: 'breach', name: 'Breach', members: soldiers.slice(100, 116).map(s => s.id), leader: 101 },
  ].filter(q => q.members.length);
  return { soldiers, squads };
}

/** One slot per soldier on foot and a footprint per vehicle, square blocks in a single horizontal row. */
export function layoutHangar(army: HangarArmy): HangarLayout {
  const byId = new Map(army.soldiers.map(s => [s.id, s]));
  if (byId.size !== army.soldiers.length) throw new Error('Hangar soldier IDs must be unique.');
  const claimed = new Set<number>(), formationIds = new Set<string>(['unassigned']);
  const entries: { id: string; name: string; roster: Readonly<MissionSoldier>[]; leader: number | undefined; unassigned: boolean }[] = army.squads.map(q => {
    if (formationIds.has(q.id)) throw new Error('Hangar formation IDs must be unique.');
    formationIds.add(q.id);
    const roster = q.members.map(id => {
      if (!byId.has(id) || claimed.has(id)) throw new Error('A squad member must exist and belong to only one squad.');
      claimed.add(id); return byId.get(id)!;
    });
    return { id: q.id, name: q.name, roster, leader: q.leader, unassigned: false };
  }).sort((a, b) => b.roster.length - a.roster.length || a.id.localeCompare(b.id));
  entries.push({ id: 'unassigned', name: 'Unassigned', unassigned: true, leader: undefined,
    roster: army.soldiers.filter(s => !claimed.has(s.id)).sort((a, b) => b.level - a.level || a.id - b.id) });
  const vehicles = army.vehicles ?? [], squadIds = new Set(army.squads.map(q => q.id));
  const formations: HangarFormation[] = [];
  let cursor = 0;
  for (const entry of entries) {
    // Crewed vehicles park with their squad; idle chassis (and any vehicle whose squad is gone) with the unassigned.
    const roster = new Set(entry.roster.map(s => s.id));
    const parked = vehicles.filter(v => entry.unassigned
      ? v.squadId === undefined || !squadIds.has(v.squadId) || !v.crew.length
      : v.squadId === entry.id && v.crew.length > 0 && v.crew.every(id => roster.has(id)));
    const riding = new Map(entry.unassigned ? [] : parked.flatMap(v => v.crew.map(id => [id, v] as const)));
    const walkers = parked.filter(v => isWalker(vehicleTypeOf(v.type))), trucks = parked.filter(v => isGround(vehicleTypeOf(v.type)));
    const units = entry.roster.length - riding.size + trucks.reduce((n, v) => n + VEHICLE_FOOTPRINT[v.type].columns * VEHICLE_FOOTPRINT[v.type].rows, 0) + walkers.length * 8;
    const columns = Math.max(1, Math.ceil(Math.sqrt(units)), walkers.length ? VEHICLE_FOOTPRINT.walker.columns : 0, ...trucks.map(v => VEHICLE_FOOTPRINT[v.type].columns));
    const perRow = Math.floor(columns / VEHICLE_FOOTPRINT.walker.columns), walkerRows = Math.ceil(walkers.length / Math.max(1, perRow)) * VEHICLE_FOOTPRINT.walker.rows;
    // Soldiers fill rows behind the walkers; a truck appears where its first crew member would have stood.
    const cells: ({ soldier: Readonly<MissionSoldier>; row: number; column: number } | { ground: Readonly<OwnedVehicle>; row: number; column: number })[] = [];
    let row = walkerRows, column = 0, usedRows = walkerRows;
    const occupied = new Set<number>();
    const place = (width: number, height = 1) => {
      for (;;) {
        if (column + width > columns) { row++; column = 0; }
        const cells = Array.from({ length: height }, (_, r) => Array.from({ length: width }, (_, c) => (row + r) * columns + column + c)).flat();
        if (cells.every(cell => !occupied.has(cell))) {
          cells.forEach(cell => occupied.add(cell));
          const at = { row, column }; column += width; usedRows = Math.max(usedRows, row + height); return at;
        }
        column++;
      }
    };
    const order: (Readonly<MissionSoldier> | Readonly<OwnedVehicle>)[] = [];
    const placed = new Set<number>();
    for (const soldier of entry.roster) {
      const truck = riding.get(soldier.id);
      if (!truck) order.push(soldier);
      else if (isGround(vehicleTypeOf(truck.type)) && !placed.has(truck.id)) { placed.add(truck.id); order.push(truck); }
    }
    order.push(...trucks.filter(v => !placed.has(v.id)));
    for (const item of order) {
      if ('crew' in item) { const size = VEHICLE_FOOTPRINT[item.type]; cells.push({ ground: item, ...place(size.columns, size.rows) }); }
      else cells.push({ soldier: item, ...place(1) });
    }
    const rows = usedRows;
    const side = Math.max(2.8, columns * SPACING + .8, rows * SPACING + .8), x = cursor + side / 2;
    const cellX = (c: number) => x + (c - (columns - 1) / 2) * SPACING, cellZ = (r: number) => (r - (rows - 1) / 2) * SPACING;
    formations.push({ id: entry.id, name: entry.name, unassigned: entry.unassigned, x, side, members: entry.roster.length,
      slots: cells.flatMap(cell => 'soldier' in cell ? [{ soldier: cell.soldier, leader: cell.soldier.id === entry.leader,
        x: cellX(cell.column), z: cellZ(cell.row) }] : []),
      vehicles: [
        ...walkers.map((v, i) => {
          const c = i % Math.max(1, perRow) * VEHICLE_FOOTPRINT.walker.columns, r = Math.floor(i / Math.max(1, perRow)) * VEHICLE_FOOTPRINT.walker.rows;
          return { id: v.id, type: v.type, crew: [...v.crew], x: cellX(c + 1.5), z: cellZ(r + .5) };
        }),
        ...cells.flatMap(cell => 'ground' in cell ? [{ id: cell.ground.id, type: cell.ground.type, crew: [...cell.ground.crew], x: cellX(cell.column + (VEHICLE_FOOTPRINT[cell.ground.type].columns - 1) / 2), z: cellZ(cell.row + (VEHICLE_FOOTPRINT[cell.ground.type].rows - 1) / 2) }] : []),
      ] });
    cursor += side + 2.6;
  }
  const width = cursor - 2.6;
  for (const formation of formations) {
    formation.x -= width / 2;
    for (const slot of formation.slots) slot.x -= width / 2;
    for (const vehicle of formation.vehicles) vehicle.x -= width / 2;
  }
  return { formations, width, depth: Math.max(...formations.map(f => f.side)) };
}

export interface HangarFrame { x: number; targetY: number; vertical: number }
/** Fit bounds in the camera's own plane, including soldier height and labels. */
export function hangarFrame(layout: HangarLayout, formation: HangarFormation | undefined, aspect: number): HangarFrame {
  const width = (formation?.side ?? layout.width) + 2.3;
  const depth = (formation?.side ?? layout.depth) + 2.6;
  const vertical = Math.max(6, width / Math.max(.1, aspect), depth * Math.sin(Math.PI / 3) + 2);
  return { x: formation?.x ?? 0, targetY: .5, vertical };
}
