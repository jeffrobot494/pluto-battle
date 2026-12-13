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

/**
 * Promote All: every honor not yet promoted, in one pure step. The set is deduplicated and sorted by soldier id; each
 * soldier must still be in the army at the displayed rank (as for one promotion), so a stale or repeated batch throws
 * and changes nothing. Soldiers already at `cap` are recognized but gain no rank. Returns the soldiers and the ids that
 * actually gained a rank.
 */
export function promoteHonorees(soldiers: MissionSoldier[], honors: readonly BattleHonor[], cap: number) {
  const pending = [...new Map(honors.filter(h => !h.promoted).map(h => [h.soldier.id, h])).values()].sort((a, b) => a.soldier.id - b.soldier.id);
  const byId = new Map(soldiers.map(s => [s.id, s])), raised = new Set<number>();
  for (const honor of pending) {
    const current = byId.get(honor.soldier.id);
    if (!current || current.level !== honor.soldier.level) throw new Error('The army changed. Reopen the report to promote.');
    if (current.level < cap) raised.add(current.id);
  }
  return { soldiers: soldiers.map(s => raised.has(s.id) ? { ...s, level: promotedLevel(s.level, cap) } : s), promoted: [...raised], recognized: pending.map(h => h.soldier.id) };
}

/** Pure promotion, guarded by the displayed rank so a repeated request cannot grant a second rank. */
export function promoteHonoree(soldiers: MissionSoldier[], honor: BattleHonor, cap: number): MissionSoldier[] {
  const current = soldiers.find(s => s.id === honor.soldier.id);
  if (!current || current.level !== honor.soldier.level || current.level >= cap || honor.promoted) throw new Error('This soldier cannot be promoted now.');
  return soldiers.map(s => s.id === current.id ? { ...s, level: promotedLevel(s.level, cap) } : s);
}
