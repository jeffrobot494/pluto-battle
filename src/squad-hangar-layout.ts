import { CONFIG, WEAPON_ID } from './config.ts';
import { JUMPJET_BIT } from './equipment.ts';
import type { MissionSoldier } from './mission.ts';
import type { SquadRecord } from './squads.ts';

// An empty, unsaved formation reserves floor space while choosing a leader.
export type HangarSquad = Readonly<Omit<SquadRecord, 'leader' | 'members'>> & { readonly leader?: number; readonly members: readonly number[] };
export interface HangarArmy { readonly soldiers: readonly Readonly<MissionSoldier>[]; readonly squads: readonly HangarSquad[] }
export interface HangarSlot { soldier: Readonly<MissionSoldier>; x: number; z: number; leader: boolean }
export interface HangarFormation {
  id: string; name: string; unassigned: boolean; x: number; side: number; slots: HangarSlot[];
}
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

/** One slot per soldier, square blocks in a single horizontal row. */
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
  const formations: HangarFormation[] = [];
  let cursor = 0;
  for (const entry of entries) {
    const columns = Math.max(1, Math.ceil(Math.sqrt(entry.roster.length))), spacing = .94;
    const rows = Math.ceil(entry.roster.length / columns);
    const side = Math.max(2.8, columns * spacing + .8), x = cursor + side / 2;
    formations.push({ id: entry.id, name: entry.name, unassigned: entry.unassigned, x, side,
      slots: entry.roster.map((soldier, index) => ({ soldier, leader: soldier.id === entry.leader,
        x: x + (index % columns - (columns - 1) / 2) * spacing,
        z: (Math.floor(index / columns) - (rows - 1) / 2) * spacing })) });
    cursor += side + 2.6;
  }
  const width = cursor - 2.6;
  for (const formation of formations) {
    formation.x -= width / 2;
    for (const slot of formation.slots) slot.x -= width / 2;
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
