import { MAX_SOLDIER_LEVEL } from './progression.ts';
import { VEHICLE_TYPES } from './vehicle-types.ts';
import type { TuningValues } from './tuning.ts';

/** Preserve the current game rule: rank gating is disabled for vehicle operators. */
export const VEHICLE_RANK_REQUIRED = false;
export const operatingCrew = (type: number) => VEHICLE_TYPES[type].crew.minimum;
export function crewSizeOk(type: number, n: number) {
  const kind = VEHICLE_TYPES[type];
  return !!kind && Number.isInteger(n) && n >= kind.crew.minimum && n <= kind.seats.length;
}
export function crewRankOk(type: number, rank: number, tuning: Readonly<Partial<TuningValues>>) {
  const rule = VEHICLE_TYPES[type]?.crew;
  if (!rule) return false;
  if (!rule.minRank) return true;
  const floor = VEHICLE_RANK_REQUIRED ? Math.max(1, Math.min(MAX_SOLDIER_LEVEL, tuning[rule.minRank] ?? 1)) : 1;
  return Number.isInteger(rank) && rank >= floor && rank <= MAX_SOLDIER_LEVEL;
}
