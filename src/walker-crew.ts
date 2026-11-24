import { MAX_SOLDIER_LEVEL } from './progression.ts';

/** Canonical levels, never the squad screen's reversed display indexes. */
export function walkerRankEligible(rank: number, minimum: number) {
  return Number.isInteger(rank) && rank >= Math.max(1, Math.min(MAX_SOLDIER_LEVEL, minimum)) && rank <= MAX_SOLDIER_LEVEL;
}
