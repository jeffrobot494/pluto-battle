import type { MissionResult, MissionSoldier } from './mission.ts';
import { promotedLevel } from './progression.ts';

export interface BattleHonor { soldier: MissionSoldier; kills: number; promoted: boolean }

/** All deployed survivors tied for the most kills. Capped soldiers still receive recognition; reserves do not. */
export function battleHonors(result: MissionResult): BattleHonor[] {
  if (result.outcome !== 'plutonians') return [];
  const living = new Map(result.army.soldiers.map(s => [s.id, s]));
  const survivors = (result.report?.soldiers ?? []).filter(s => living.has(s.id) && (s.status === 'Survived' || s.status === 'Evacuated'));
  const highest = Math.max(0, ...survivors.map(s => s.kills));
  return highest === 0 ? [] : survivors.filter(s => s.kills === highest).map(s => ({ soldier: { ...living.get(s.id)! }, kills: s.kills, promoted: false }));
}

/** Pure promotion, guarded by the displayed rank so a repeated request cannot grant a second rank. */
export function promoteHonoree(soldiers: MissionSoldier[], honor: BattleHonor, cap: number): MissionSoldier[] {
  const current = soldiers.find(s => s.id === honor.soldier.id);
  if (!current || current.level !== honor.soldier.level || current.level >= cap || honor.promoted) throw new Error('This soldier cannot be promoted now.');
  return soldiers.map(s => s.id === current.id ? { ...s, level: promotedLevel(s.level, cap) } : s);
}
