import { crewRankOk } from './vehicle-crew.ts';
import { WALKER_TYPE } from './vehicle-types.ts';
export { VEHICLE_RANK_REQUIRED as WALKER_RANK_REQUIRED } from './vehicle-crew.ts';

/** Compatibility helper for the walker-only Armory UI. */
export function walkerRankEligible(rank: number, minimum: number) {
  return crewRankOk(WALKER_TYPE, rank, { walkerMinCrewRank: minimum });
}
