/**
 * Global game settings, edited on the editor's Game Settings screen and saved to content/game-settings.json: AI
 * profiles, the player's ranks (each rank picks a profile; the number of ranks is the level cap), and touch controls. They apply to
 * every campaign. The sandbox keeps its own 10-level roster and per-side AI choice.
 */
import { makeId, type Library } from './content.ts';
import { ARMORY, MAX_ARMORY_PRICE, validArmoryPrice, type ArmoryPrices } from './armory.ts';
import { JUST_TAP_ABILITY_FIELDS, validJustTapAbilityValue, type JustTapAbilitySettings } from './just-tap.ts';
import type { Platform } from './platform.ts';
import { DEFAULT_STAT_GROWTH, MAX_SOLDIER_LEVEL, STAT_KEYS, rankIndex, validStatGrowth, type StatGrowth } from './progression.ts';

/** An AI a soldier can follow: the built-in behaviour (model null) or a model from ai/weights, with or without weapon skills. */
export interface AiProfile { id: string; name: string; model: string | null; skills: boolean }
export interface Rank { name: string; profile: string }
export type TouchControlStyle = 'tap-to-hold' | 'tap-to-scale' | 'just-tap';
export interface GameSettings {
  version: 1; profiles: AiProfile[]; ranks: Rank[]; touchControlStyles: Record<Platform, TouchControlStyle>;
  justTapAbilities?: JustTapAbilitySettings;
  armoryPrices?: ArmoryPrices;
  /** Credits per recruited soldier; absent means RECRUIT_PRICE (armory.ts). */
  recruitPrice?: number;
  /** Stat growth per rank (progression.ts); absent means DEFAULT_STAT_GROWTH. */
  statGrowth?: StatGrowth;
  /** Squads wait for a one-way Go order; absent means enabled. */
  squadGoOrders?: boolean;
  /** Multiplier on every soldier, walker and vehicle movement speed in campaign battles; absent means 1. */
  movementSpeed?: number;
}

export const MIN_MOVEMENT_SPEED = 0.1, MAX_MOVEMENT_SPEED = 3;
export const validMovementSpeed = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= MIN_MOVEMENT_SPEED && value <= MAX_MOVEMENT_SPEED;

export const CONTROL_STYLE_OPTIONS: [TouchControlStyle, string][] = [['tap-to-hold', 'Tap to Hold'], ['tap-to-scale', 'Tap to Scale'], ['just-tap', 'Just Tap']];
export const CONTROL_STYLE_KEYS = { mobile: 'pluto-battle-controls-mobile-v1', desktop: 'pluto-battle-controls-desktop-v1' } as const;
const defaultControlStyles = { mobile: 'tap-to-scale', desktop: 'tap-to-hold' } as const;
export const isTouchControlStyle = (value: unknown): value is TouchControlStyle => CONTROL_STYLE_OPTIONS.some(([style]) => value === style);

/** The permanent profile for the game's built-in soldier behaviour. */
export const BUILT_IN_PROFILE = 'built-in';
export const MAX_RANKS = MAX_SOLDIER_LEVEL;

const builtIn = (): AiProfile => ({ id: BUILT_IN_PROFILE, name: 'Built-in', model: null, skills: false });
/** One built-in profile and ten built-in ranks, with the default controls for each platform. */
export function defaultGameSettings(): GameSettings {
  return { version: 1, profiles: [builtIn()], ranks: Array.from({ length: MAX_RANKS }, (_, i) => ({ name: `Rank ${i + 1}`, profile: BUILT_IN_PROFILE })),
    touchControlStyles: { ...defaultControlStyles }, squadGoOrders: true };
}

const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === 'object' && !Array.isArray(value));
const name = (value: unknown) => typeof value === 'string' && value.trim().length > 0 && value.length <= 60;
const id = (value: unknown) => typeof value === 'string' && /^[\w-]{1,80}$/.test(value);
const profile = (value: unknown): value is AiProfile => isRecord(value) && id(value.id) && name(value.name)
  && (value.model === null || (typeof value.model === 'string' && /^[\w.-]{1,80}$/.test(value.model))) && typeof value.skills === 'boolean';

/** Reads saved settings; null (nothing saved yet) gives the defaults. Throws when the saved settings are damaged. */
export function parseGameSettings(raw: string | null): GameSettings {
  if (raw === null) return defaultGameSettings();
  const data: unknown = JSON.parse(raw);
  if (!isRecord(data) || data.version !== 1 || !Array.isArray(data.profiles) || !data.profiles.every(profile)
    || !Array.isArray(data.ranks) || data.ranks.length < 1 || data.ranks.length > MAX_RANKS) throw new Error('The game settings could not be read.');
  const profiles = data.profiles as AiProfile[], ids = new Set(profiles.map(p => p.id));
  const fixed = profiles.find(p => p.id === BUILT_IN_PROFILE);
  if (ids.size !== profiles.length || !fixed || fixed.model !== null) throw new Error('The game settings could not be read.');
  if (!data.ranks.every(rank => isRecord(rank) && name(rank.name) && ids.has(rank.profile as string))) throw new Error('A rank uses a missing AI profile.');
  const savedStyles = data.touchControlStyles, legacyStyle = data.touchControlStyle;
  let touchControlStyles: GameSettings['touchControlStyles'];
  if (isRecord(savedStyles) && isTouchControlStyle(savedStyles.mobile) && isTouchControlStyle(savedStyles.desktop)) {
    touchControlStyles = { mobile: savedStyles.mobile, desktop: savedStyles.desktop };
  } else if (savedStyles === undefined && isTouchControlStyle(legacyStyle)) {
    touchControlStyles = { mobile: legacyStyle, desktop: legacyStyle };
  } else if (savedStyles === undefined && legacyStyle === undefined) {
    touchControlStyles = { ...defaultControlStyles };
  } else {
    throw new Error('The touch control styles could not be read.');
  }
  const settings: GameSettings = { version: 1, profiles, ranks: data.ranks as Rank[], touchControlStyles };
  if (data.squadGoOrders !== undefined && typeof data.squadGoOrders !== 'boolean') throw new Error('Squad Go orders must be on or off.');
  settings.squadGoOrders = data.squadGoOrders ?? true;
  if (data.movementSpeed !== undefined) {
    if (!validMovementSpeed(data.movementSpeed)) throw new Error(`Movement speed must be between ${MIN_MOVEMENT_SPEED * 100}% and ${MAX_MOVEMENT_SPEED * 100}%.`);
    settings.movementSpeed = data.movementSpeed;
  }
  if (data.armoryPrices !== undefined) {
    if (!isRecord(data.armoryPrices)) throw new Error('The Armory prices could not be read.');
    const prices: ArmoryPrices = {};
    for (const offer of ARMORY) {
      const value = data.armoryPrices[offer.id];
      if (value === undefined) continue;
      if (!validArmoryPrice(value)) throw new Error(`The ${offer.id} Armory price must be a whole number between 0 and ${MAX_ARMORY_PRICE}.`);
      prices[offer.id] = value;
    }
    if (Object.keys(prices).length) settings.armoryPrices = prices;
  }
  if (data.recruitPrice !== undefined) {
    if (!validArmoryPrice(data.recruitPrice)) throw new Error(`The recruit price must be a whole number between 0 and ${MAX_ARMORY_PRICE}.`);
    settings.recruitPrice = data.recruitPrice;
  }
  if (data.justTapAbilities !== undefined) {
    if (!isRecord(data.justTapAbilities)) throw new Error('The Just Tap ability settings could not be read.');
    const abilities: JustTapAbilitySettings = {};
    for (const field of JUST_TAP_ABILITY_FIELDS) {
      const value = data.justTapAbilities[field.key];
      if (value === undefined) continue;
      if (!validJustTapAbilityValue(field, value)) throw new Error(`${field.label} must be between ${field.min} and ${field.max}.`);
      abilities[field.key] = value;
    }
    if (Object.keys(abilities).length) settings.justTapAbilities = abilities;
  }
  if (data.statGrowth !== undefined) {
    const growth = data.statGrowth;
    // `rankHealth` came later than the specialty bonuses, so growth saved without it takes the default.
    const rankHealth = isRecord(growth) ? growth.rankHealth ?? DEFAULT_STAT_GROWTH.rankHealth : undefined;
    if (!isRecord(growth) || !STAT_KEYS.every(key => validStatGrowth(growth[key])) || !validStatGrowth(rankHealth)) throw new Error('The rank stat growth could not be read.');
    settings.statGrowth = { aim: growth.aim as number, speed: growth.speed as number, health: growth.health as number, rankHealth };
  }
  return settings;
}

/** The highest rank a soldier can reach. */
export const rankCap = (settings: GameSettings) => settings.ranks.length;
/** A soldier's rank (1-based), with soldiers above a lowered cap treated as the top rank. */
export const clampRank = rankIndex;
export const rankOf = (settings: GameSettings, level: number) => settings.ranks[clampRank(settings, level) - 1];
/** The profile with this id, or the built-in one for a missing or deleted id. */
export const profileById = (settings: GameSettings, profileId: string | undefined) =>
  settings.profiles.find(p => p.id === profileId) ?? settings.profiles.find(p => p.id === BUILT_IN_PROFILE) ?? builtIn();
/** "v4 · skills on", or "built-in". */
export const profileSummary = (p: AiProfile) => p.model ? `${p.model} · skills ${p.skills ? 'on' : 'off'}` : 'built-in';

/** Ranks and levels that use a profile, by name. */
export function profileUses(settings: GameSettings, library: Library, profileId: string) {
  return {
    ranks: settings.ranks.filter(rank => rank.profile === profileId).map(rank => rank.name),
    levels: library.levels.filter(level => level.enemyProfile === profileId).map(level => level.name),
  };
}
/** Deletes a profile; the ranks and levels that used it switch to the built-in profile. The built-in one stays. */
export function deleteProfile(settings: GameSettings, library: Library, profileId: string) {
  if (profileId === BUILT_IN_PROFILE) return;
  settings.profiles = settings.profiles.filter(p => p.id !== profileId);
  for (const rank of settings.ranks) if (rank.profile === profileId) rank.profile = BUILT_IN_PROFILE;
  for (const level of library.levels) if (level.enemyProfile === profileId) delete level.enemyProfile;
}
export function makeProfile(settings: GameSettings): AiProfile {
  let n = settings.profiles.length;
  while (settings.profiles.some(p => p.name === `Profile ${n}`)) n++;
  return { id: makeId(), name: `Profile ${n}`, model: null, skills: false };
}
