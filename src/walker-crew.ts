import { MAX_SOLDIER_LEVEL } from './progression.ts';

/** Off for now: any soldier can crew a walker. Turn it back on to enforce `walkerMinCrewRank` everywhere (hangar and battle). */
export const WALKER_RANK_REQUIRED = false;

/** Canonical levels, never the squad screen's reversed display indexes. */
export function walkerRankEligible(rank: number, minimum: number) {
  const floor = WALKER_RANK_REQUIRED ? Math.max(1, Math.min(MAX_SOLDIER_LEVEL, minimum)) : 1;
  return Number.isInteger(rank) && rank >= floor && rank <= MAX_SOLDIER_LEVEL;
}
