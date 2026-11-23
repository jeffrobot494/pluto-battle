import type { MissionSoldier } from './mission.ts';

/** Player rosters only. Equipment remains on the army's existing soldier records. */
export interface SquadRecord { id: string; name: string; leader: number; members: number[] }
interface SquadArmy { soldiers: readonly MissionSoldier[]; squads: readonly SquadRecord[] }
export type SquadChange =
  | { type: 'create'; id: string; name: string; leader: number }
  | { type: 'rename'; id: string; name: string }
  | { type: 'leader'; id: string; soldier: number }
  | { type: 'add' | 'remove'; id: string; soldiers: number[] }
  | { type: 'delete'; id: string };

/** Strict save boundary: no dangling IDs, shared members, empty squads, or copied gear. */
export function validSquads(value: unknown, soldiers: readonly MissionSoldier[]): value is SquadRecord[] {
  if (!Array.isArray(value)) return false;
  const living = new Set(soldiers.map(s => s.id)), ids = new Set<string>(), assigned = new Set<number>();
  return value.every(q => {
    if (!q || typeof q.id !== 'string' || !q.id.trim() || q.id === 'unassigned' || ids.has(q.id)
      || typeof q.name !== 'string' || !q.name.trim() || q.name.length > 40
      || !Array.isArray(q.members) || !q.members.length || !Number.isSafeInteger(q.leader) || !q.members.includes(q.leader)) return false;
    ids.add(q.id);
    return q.members.every((id: unknown) => {
      if (typeof id !== 'number' || !living.has(id) || assigned.has(id)) return false;
      assigned.add(id); return true;
    });
  });
}

/** Keep surviving members; replace a lost leader with the highest-ranked survivor. */
export function reconcileSquads(squads: readonly SquadRecord[], soldiers: readonly MissionSoldier[]): SquadRecord[] {
  const living = new Map(soldiers.map(s => [s.id, s]));
  return squads.flatMap(q => {
    const members = q.members.filter(id => living.has(id));
    if (!members.length) return [];
    const leader = members.includes(q.leader) ? q.leader : [...members].sort((a, b) => living.get(b)!.level - living.get(a)!.level || a - b)[0];
    return [{ id: q.id, name: q.name, leader, members }];
  });
}

/** Atomic roster changes. A rejected command never changes the army, gear, or credits. */
export function changeSquadRoster(army: SquadArmy, change: SquadChange): SquadRecord[] {
  if (!validSquads(army.squads, army.soldiers)) throw new Error('The squad roster could not be read.');
  const squads = army.squads.map(q => ({ ...q, members: [...q.members] }));
  const squad = squads.find(q => q.id === change.id);
  if (change.type !== 'create' && !squad) throw new Error('This squad no longer exists.');
  const living = new Set(army.soldiers.map(s => s.id)), assigned = new Set(squads.flatMap(q => q.members));
  if (change.type === 'create') {
    if (squad) throw new Error('This squad already exists.');
    if (!living.has(change.leader) || assigned.has(change.leader)) throw new Error('Choose an unassigned soldier as leader.');
    squads.push({ id: change.id, name: change.name.trim(), leader: change.leader, members: [change.leader] });
  } else if (change.type === 'rename') squad!.name = change.name.trim();
  else if (change.type === 'leader') {
    if (!squad!.members.includes(change.soldier)) throw new Error('The leader must belong to this squad.');
    squad!.leader = change.soldier;
  } else if (change.type === 'add' || change.type === 'remove') {
    if (new Set(change.soldiers).size !== change.soldiers.length) throw new Error('Select each soldier only once.');
    if (change.type === 'add') {
      if (change.soldiers.some(id => !living.has(id) || assigned.has(id))) throw new Error('Only unassigned soldiers can be added.');
      squad!.members.push(...change.soldiers);
    } else {
      if (change.soldiers.some(id => !squad!.members.includes(id))) throw new Error('These soldiers no longer belong to this squad.');
      const removed = new Set(change.soldiers);
      squad!.members = squad!.members.filter(id => !removed.has(id));
    }
  } else squads.splice(squads.indexOf(squad!), 1);
  // Removing the leader elects a survivor; removing everyone disbands the squad.
  const next = reconcileSquads(squads, army.soldiers);
  if (!validSquads(next, army.soldiers)) throw new Error('Choose a valid squad ID and a name of 1–40 characters.');
  return next;
}
