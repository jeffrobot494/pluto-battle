/**
 * Soldier progression: how soldiers rank up and what each rank grants. Every rule about levels lives here, so new
 * rewards (stats now; abilities or AI behaviours later) are added in one place. What a soldier has follows from its level
 * alone: nothing extra is saved, and a death that resets the level resets everything it granted.
 *
 * Imports only types, so game-settings.ts and soldiers.ts can both import it without a cycle.
 */
import type { GameSettings } from './game-settings.ts';

export const STARTING_SOLDIER_LEVEL = 1;
export const MAX_SOLDIER_LEVEL = 10;

/** Multipliers on the battle's base values (1 = base). Aim narrows the shot cone, speed scales walking, health the maximum HP. */
export interface SoldierStats { aim: number; speed: number; health: number }
/** Growth per rank, as fractions of the base (0.1 = +10% per rank). Rank 1 already has one step: a recruit's starting bump. */
export type StatGrowth = SoldierStats;

/** Soldiers without a record (enemies, sandbox mid-battle spawns) fight at the base. */
export const BASE_STATS: Readonly<SoldierStats> = Object.freeze({ aim: 1, speed: 1, health: 1 });
export const DEFAULT_STAT_GROWTH: Readonly<StatGrowth> = Object.freeze({ aim: 0.1, speed: 0.1, health: 0.2 });
export const STAT_KEYS = ['aim', 'speed', 'health'] as const;
/** Highest growth per rank the settings accept, per stat. */
export const MAX_STAT_GROWTH = 1;
export const validStatGrowth = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= MAX_STAT_GROWTH;

/** Stats at a level: one step of growth per rank, added (not compounded). */
export function soldierStats(level: number, growth: Readonly<StatGrowth> = DEFAULT_STAT_GROWTH): SoldierStats {
  const steps = Math.max(0, level);
  return { aim: 1 + growth.aim * steps, speed: 1 + growth.speed * steps, health: 1 + growth.health * steps };
}

/** The level after surviving a battle (or winning a campaign), held at the cap. */
export const promotedLevel = (level: number, cap = MAX_SOLDIER_LEVEL) => Math.min(level + 1, cap);
/** Soldiers who die start over at this level. */
export const FALLEN_LEVEL = STARTING_SOLDIER_LEVEL;

/** The rank (1-based) a level stands for under these settings; soldiers above a lowered cap count as the top rank. */
export const rankIndex = (settings: GameSettings, level: number) => Math.max(1, Math.min(settings.ranks.length, Math.round(level)));
export const statGrowth = (settings: GameSettings): Readonly<StatGrowth> => settings.statGrowth ?? DEFAULT_STAT_GROWTH;

/** Everything a rank gives a soldier in battle. Add future rank rewards (abilities, behaviours) to this object. */
export interface RankGrants { rank: number; profile: string; stats: SoldierStats }
export function rankGrants(settings: GameSettings, level: number): RankGrants {
  const rank = rankIndex(settings, level);
  return { rank, profile: settings.ranks[rank - 1].profile, stats: soldierStats(rank, statGrowth(settings)) };
}

/** "+30%" style label for a stat multiplier. */
export const statBonus = (multiplier: number) => `+${Math.round((multiplier - 1) * 100)}%`;
