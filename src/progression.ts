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
export const STAT_KEYS = ['aim', 'speed', 'health'] as const;
/** The one stat a soldier is drafted strong in, at random, and keeps improving as they rank up. */
export type Specialty = typeof STAT_KEYS[number];
/**
 * Growth as fractions of the base (0.1 = +10%). `aim`, `speed` and `health` are the specialty bonus: one at creation
 * and one more per rank-up. `rankHealth` is the health every soldier gains per rank-up, whatever their specialty.
 */
export interface StatGrowth extends SoldierStats { rankHealth: number }
export const GROWTH_KEYS = [...STAT_KEYS, 'rankHealth'] as const;

/** Soldiers without a record (enemies, sandbox mid-battle spawns) fight at the base. */
export const BASE_STATS: Readonly<SoldierStats> = Object.freeze({ aim: 1, speed: 1, health: 1 });
export const DEFAULT_STAT_GROWTH: Readonly<StatGrowth> = Object.freeze({ aim: 0.1, speed: 0.1, health: 0.1, rankHealth: 0.1 });
/** Highest growth per rank the settings accept, per stat. */
export const MAX_STAT_GROWTH = 1;
export const validStatGrowth = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= MAX_STAT_GROWTH;
export const validSpecialty = (value: unknown): value is Specialty => STAT_KEYS.includes(value as Specialty);

/** A new recruit's specialty: each stat equally likely. */
export const randomSpecialty = (rng: () => number): Specialty => STAT_KEYS[Math.min(STAT_KEYS.length - 1, Math.floor(rng() * STAT_KEYS.length))];
/**
 * A soldier's specialty. Records saved before specialties existed have none, so they get a fixed one from their id
 * (the same every time the soldier is loaded).
 */
export function specialtyOf(record: { id: number; specialty?: Specialty }): Specialty {
  if (record.specialty) return record.specialty;
  let n = Math.imul(record.id ^ 0x5bd1e995, 0x9e3779b1); n ^= n >>> 15; n = Math.imul(n, 0x85ebca6b); n ^= n >>> 13;
  return STAT_KEYS[(n >>> 0) % STAT_KEYS.length];
}

/** Stats at a level: the specialty bonus once per level (creation counts as one), plus `rankHealth` per rank-up. Added, not compounded. */
export function soldierStats(level: number, specialty: Specialty, growth: Readonly<StatGrowth> = DEFAULT_STAT_GROWTH): SoldierStats {
  const steps = Math.max(0, level), rankUps = Math.max(0, level - 1);
  const stats = { aim: 1, speed: 1, health: 1 + growth.rankHealth * rankUps };
  stats[specialty] += growth[specialty] * steps;
  return stats;
}

/** The level after surviving a battle (or winning a campaign), held at the cap. */
export const promotedLevel = (level: number, cap = MAX_SOLDIER_LEVEL) => Math.min(level + 1, cap);
/** Soldiers who die start over at this level. */
export const FALLEN_LEVEL = STARTING_SOLDIER_LEVEL;

/** The rank (1-based) a level stands for under these settings; soldiers above a lowered cap count as the top rank. */
export const rankIndex = (settings: GameSettings, level: number) => Math.max(1, Math.min(settings.ranks.length, Math.round(level)));
export const statGrowth = (settings: GameSettings): Readonly<StatGrowth> => settings.statGrowth ?? DEFAULT_STAT_GROWTH;

export const rankProfile = (settings: GameSettings, level: number) => settings.ranks[rankIndex(settings, level) - 1].profile;

/** Everything a rank gives a soldier in battle. Add future rank rewards (abilities, behaviours) to this object. */
export interface RankGrants { rank: number; profile: string; stats: SoldierStats }
export function rankGrants(settings: GameSettings, level: number, specialty: Specialty): RankGrants {
  const rank = rankIndex(settings, level);
  return { rank, profile: settings.ranks[rank - 1].profile, stats: soldierStats(rank, specialty, statGrowth(settings)) };
}

/** "+30%" style label for a stat multiplier. */
export const statBonus = (multiplier: number) => `+${Math.round((multiplier - 1) * 100)}%`;
