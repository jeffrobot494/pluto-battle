import { COVER_KINDS } from './cover.ts';
import { defaultEquipment, validArmyEquipment, validPercentage, type ArmyEquipment } from './equipment.ts';
import { archetypeById } from './terrain-archetypes.ts';
import { biomeById, SCENERY_KINDS, type SceneryKind } from './biomes.ts';
import { type PricedUpgradeId } from './upgrades.ts';
import { validCoverSettings, type CoverSettings } from './cover.ts';
import { validFormation, type GroupFormation } from './group-formation.ts';
import { VEHICLE_KEYS, type VehicleKey } from './vehicle-types.ts';

export const MAX_ARMY = 500;
/** Battlefield size limits (world units). */
export const MIN_LEVEL_WIDTH = 12, MAX_LEVEL_WIDTH = 200, MIN_LEVEL_LENGTH = 16, MAX_LEVEL_LENGTH = 260;
// Walker rollout temporarily shares the existing chassis price; independent pricing remains a content decision.
const CHASSIS_PRICE = 80;
export const CAMPAIGN_PRICES: Record<PricedUpgradeId, number> = { sniper: 10, shotgun: 20, rocket: 40, truck: CHASSIS_PRICE, walker: CHASSIS_PRICE, dozer: CHASSIS_PRICE, jumpjets: 25 };
export const ENEMY_REWARD = 1;
export interface Position { x: number; z: number } // Percentage of the battlefield, from left and top.
export interface BattlefieldPoint { x: number; z: number } // World units, measured from the center.
export interface EmptyVehiclePlacement extends BattlefieldPoint { id: string; kind: VehicleKey; yaw: number }
export type RackWeapon = 'sniper' | 'rocket';
export interface WeaponRackPlacement extends BattlefieldPoint { id: string; kind: RackWeapon; count: number }
export interface ArmySetup { count: number; level: number; credits: number; equipment: ArmyEquipment; trucks: number; walkers?: number }
export interface EnemyGroup {
  id: string; name: string; count: number; level?: number; position: Position; equipment: ArmyEquipment; trucks: number; walkers?: number;
  /** The area the soldiers spread out to fill, centred on `position`; absent = packed around the marker (src/group-formation.ts). */
  formation?: GroupFormation;
}
export const SPAWN_MODES = ['fixed', 'choice', 'free'] as const;
export type SpawnMode = typeof SPAWN_MODES[number];
export interface DailySetup {
  thumbnail?: string;
  friendly: EnemyGroup[];
  limits: { A: number[]; B: number[] };
  vehicles: number; strength: number; weapons: number;
  style: import('./cover.ts').CoverStyle; piece: import('./cover.ts').CoverKind;
}
export interface Level {
  daily?: DailySetup;
  id: string; name: string; terrain: string; seed: number; width: number; length: number;
  /** Fixed uses spawn, choice uses zones, and free lets the player draw zones. */
  spawnMode: SpawnMode; spawn: Position; zones: Position[];
  groups: EnemyGroup[]; testArmy: ArmySetup;
  vehicleSpawn?: BattlefieldPoint;
  emptyVehicles?: EmptyVehiclePlacement[];
  weaponRacks?: WeaponRackPlacement[];
  /** Game Settings AI profile for the enemies; absent (or deleted) = the built-in behaviour. */
  enemyProfile?: string;
  /** Free deployment: ground (world units) kept clear beyond each enemy formation; absent = DEFAULT_SPAWN_MARGIN. */
  spawnMargin?: number;
  /** Credits paid to the player each time they win this level (absent: none). Set in the level editor. */
  victoryPayout?: number;
  /** Shown plain on the mission select screen (at most three short lines). Set in the level editor; absent: none. */
  description?: string;
  site?: Position;
  appearance?: PlanetAppearance;
  /** Biome id from biomes.ts (palette, biome props, enemy look, sky). The editor always sets one; absent (older data)
   * = the terrain archetype's biome. */
  biome?: string;
  /** Background dressing outside the battlefield, overriding the biome's (biomes.ts SceneryKind). Render-only. */
  scenery?: SceneryKind;
  /** Absent: seeded mixed cover, with no authored placements. Coordinates are world units. */
  cover?: CoverSettings;
}
export const DEFAULT_SPAWN_MARGIN = 8, MAX_SPAWN_MARGIN = 40, MAX_VICTORY_PAYOUT = 99999, MAX_LEVEL_DESCRIPTION = 120;
export const spawnMargin = (level: Level) => level.spawnMargin ?? DEFAULT_SPAWN_MARGIN;
export interface PlanetAppearance { ground: string; rock: string; sky: string }
export const DEFAULT_PLANET: PlanetAppearance = { ground: '#639d92', rock: '#324f61', sky: '#171c35' };
export interface Campaign {
  id: string; name: string; levels: string[]; army: ArmySetup;
  planet?: string; published?: boolean; rewards?: PricedUpgradeId[]; appearance?: PlanetAppearance;
  /** Credits added to the player's balance when they win the campaign (absent: none). */
  creditReward?: number;
  /**
   * What the captured planet contributes each whole hour (plan §7 D2). Absent: DEFAULT_CREDITS_PER_HOUR /
   * DEFAULT_RECRUITS_PER_HOUR. Read them only through campaignRates (src/income.ts). A save stores the rates in force
   * when the planet was captured, so changing these never reprices a planet already owned.
   */
  creditsPerHour?: number;
  recruitsPerHour?: number;
  /** Shown on the campaign map. All optional: older campaigns have none and the map shows a fallback. */
  preview?: CampaignPreview;
}
/** Authored in the level editor's campaign screen. `image` is a path under public/ (public/campaign-previews/…). */
export interface CampaignPreview { image?: string; description?: string; difficulty?: number }
export const MAX_CREDIT_REWARD = 99999;
/** Captured-planet income bounds and the defaults for campaigns authored before the fields existed (tuning proposals). */
export const MAX_CREDITS_PER_HOUR = 9999, MAX_RECRUITS_PER_HOUR = 100;
export const DEFAULT_CREDITS_PER_HOUR = 10, DEFAULT_RECRUITS_PER_HOUR = 1;
export const MAX_DIFFICULTY = 5, MAX_PREVIEW_DESCRIPTION = 160;
export const PREVIEW_IMAGE_DIR = 'campaign-previews';
export const DIFFICULTY_NAMES = ['Easy', 'Moderate', 'Challenging', 'Hard', 'Brutal'] as const;
export const validPreviewImage = (value: unknown): value is string => typeof value === 'string' && /^campaign-previews\/[\w-]{1,100}\.(jpg|png|webp)$/.test(value);
export interface Library { schedule?: Record<string, Level>; version: 1; levels: Level[]; campaigns: Campaign[] }

export const makeId = () => crypto.getRandomValues(new Uint32Array(4)).join('-');
export function makeArmy(): ArmySetup {
  return { count: 100, level: 1, credits: 5000, equipment: defaultEquipment()[0], trucks: 0 };
}
export function makeGroup(index: number): EnemyGroup {
  return { id: makeId(), name: `Enemy group ${index+1}`, count: 25, position: { x: 36 + index % 4 * 10, z: 30 }, equipment: defaultEquipment()[1], trucks: 0 };
}
export function makeLevel(): Level {
  return { id: makeId(), name: 'Untitled battlefield', terrain: 'canyon', biome: 'canyon', seed: 74319, width: 56, length: 68,
    spawnMode: 'fixed', spawn: { x: 50, z: 72 }, zones: [{ x: 30, z: 73 }, { x: 70, z: 73 }],
    groups: [makeGroup(0)], testArmy: makeArmy(), cover: { density: 0.25, placements: [] } };
}
export function makeCampaign(): Campaign {
  return { id: makeId(), name: 'Untitled planet', published: false, levels: [], army: { ...makeArmy(), credits: 0 },
    creditsPerHour: DEFAULT_CREDITS_PER_HOUR, recruitsPerHour: DEFAULT_RECRUITS_PER_HOUR };
}
export function sampleLibrary(): Library {
  const first = { ...makeLevel(), name: 'First Landing' };
  first.groups.push(makeGroup(2));
  const second = { ...makeLevel(), name: 'Broken Ridge', terrain: 'terraces', biome: 'blasted', seed: 74538, spawnMode: 'choice' as const };
  second.groups.push(makeGroup(2));
  second.groups[0].count = 40; second.groups[1].count = 35;
  second.groups[1].equipment.sniper = 20;
  const campaign = { ...makeCampaign(), name: 'Vesper Prime', levels: [first.id, second.id] };
  return { version: 1, levels: [first, second], campaigns: [campaign] };
}

const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === 'object' && !Array.isArray(value));
const integer = (value: unknown, min: number, max: number) => typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
const name = (value: unknown) => typeof value === 'string' && value.trim().length > 0 && value.length <= 60;
const id = (value: unknown) => typeof value === 'string' && /^[\w-]{1,80}$/.test(value);
const point = (value: unknown) => isRecord(value) && integer(value.x, 3, 97) && integer(value.z, 3, 97);
const army = (value: unknown, limit = MAX_ARMY) => isRecord(value) && integer(value.count, 1, limit) && integer(value.level, 1, 10)
  && integer(value.credits, 0, 99999) && validArmyEquipment(value.equipment) && validPercentage(value.trucks) && (value.walkers === undefined || validPercentage(value.walkers));
const group = (value: unknown) => isRecord(value) && id(value.id) && name(value.name) && integer(value.count, 1, MAX_ARMY)
  && point(value.position) && validArmyEquipment(value.equipment) && validPercentage(value.trucks) && (value.walkers === undefined || validPercentage(value.walkers)) && (value.level === undefined || integer(value.level, 1, 10))
  && (value.formation === undefined || validFormation(value.formation));
const unique = (values: unknown[]) => new Set(values).size === values.length;
const color = (value: unknown) => typeof value === 'string' && /^#[a-f\d]{6}$/i.test(value);
const preview = (value: unknown) => isRecord(value) && (value.image === undefined || validPreviewImage(value.image))
  && (value.description === undefined || typeof value.description === 'string' && value.description.length <= MAX_PREVIEW_DESCRIPTION)
  && (value.difficulty === undefined || integer(value.difficulty, 1, MAX_DIFFICULTY));
const appearance = (value: unknown) => isRecord(value) && color(value.ground) && color(value.rock) && color(value.sky);
function validBattlefieldAssets(value: Record<string, unknown>, width: number, length: number) {
  const worldPoint = (point: unknown): point is Record<string, unknown> => isRecord(point)
    && typeof point.x === 'number' && Math.abs(point.x) <= width / 2
    && typeof point.z === 'number' && Math.abs(point.z) <= length / 2;
  const { vehicleSpawn, emptyVehicles = [], weaponRacks = [] } = value;
  return (vehicleSpawn === undefined || worldPoint(vehicleSpawn))
    && Array.isArray(emptyVehicles) && emptyVehicles.every(v => worldPoint(v) && id(v.id)
      && VEHICLE_KEYS.includes(v.kind as VehicleKey) && Number.isFinite(v.yaw))
    && Array.isArray(weaponRacks) && weaponRacks.every(r => worldPoint(r) && id(r.id)
      && (r.kind === 'sniper' || r.kind === 'rocket') && integer(r.count, 1, Number.MAX_SAFE_INTEGER))
    && unique([...emptyVehicles, ...weaponRacks].map(asset => asset.id));
}
function validDaily(d: unknown) {
  if (!isRecord(d) || !isRecord(d.limits)) return false;
  return (d.thumbnail === undefined || typeof d.thumbnail === 'string' && d.thumbnail.length < 12000 && /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(d.thumbnail))
    && Array.isArray(d.friendly) && d.friendly.length > 0 && d.friendly.length <= 8 && d.friendly.every(group)
    && [d.limits.A, d.limits.B].every(pair => Array.isArray(pair) && pair.length === 2 && pair.every(validPercentage) && pair[0] >= pair[1])
    && [d.vehicles, d.strength, d.weapons].every(validPercentage)
    && (d.style === 'human' || d.style === 'sectoid') && COVER_KINDS.some(k => k === d.piece);
}
function level(value: unknown): value is Level {
  return isRecord(value) && id(value.id) && name(value.name) && typeof value.terrain === 'string' && !!archetypeById(value.terrain)
    && integer(value.seed, 0, 0xffffffff) && integer(value.width, MIN_LEVEL_WIDTH, MAX_LEVEL_WIDTH) && integer(value.length, MIN_LEVEL_LENGTH, MAX_LEVEL_LENGTH)
    && SPAWN_MODES.includes(value.spawnMode as SpawnMode) && point(value.spawn)
    && Array.isArray(value.zones) && value.zones.length <= 8 && value.zones.every(point)
    && (value.spawnMode !== 'choice' || value.zones.length > 0)
    && Array.isArray(value.groups) && value.groups.every(group) && unique(value.groups.map(group => group.id))
    && army(value.testArmy, value.daily ? 1000 : MAX_ARMY)
    && (value.daily === undefined || validDaily(value.daily)) && (value.enemyProfile === undefined || id(value.enemyProfile))
    && (value.spawnMargin === undefined || integer(value.spawnMargin, 0, MAX_SPAWN_MARGIN))
    && (value.victoryPayout === undefined || integer(value.victoryPayout, 0, MAX_VICTORY_PAYOUT))
    && (value.description === undefined || typeof value.description === 'string' && value.description.length <= MAX_LEVEL_DESCRIPTION)
    && (value.site === undefined || point(value.site)) && (value.appearance === undefined || appearance(value.appearance))
    && (value.cover === undefined || validCoverSettings(value.cover))
    && (value.biome === undefined || typeof value.biome === 'string' && !!biomeById(value.biome))
    && (value.scenery === undefined || (SCENERY_KINDS as readonly unknown[]).includes(value.scenery))
    && validBattlefieldAssets(value, Number(value.width), Number(value.length));
}
function campaign(value: unknown): value is Campaign {
  return isRecord(value) && id(value.id) && name(value.name) && Array.isArray(value.levels)
    && value.levels.every(id) && unique(value.levels) && army(value.army)
    && (value.planet === undefined || name(value.planet)) && (value.published === undefined || typeof value.published === 'boolean')
    && (value.appearance === undefined || appearance(value.appearance))
    && (value.preview === undefined || preview(value.preview))
    && (value.creditReward === undefined || integer(value.creditReward, 0, MAX_CREDIT_REWARD))
    && (value.creditsPerHour === undefined || integer(value.creditsPerHour, 0, MAX_CREDITS_PER_HOUR))
    && (value.recruitsPerHour === undefined || integer(value.recruitsPerHour, 0, MAX_RECRUITS_PER_HOUR))
    && (value.rewards === undefined || Array.isArray(value.rewards) && unique(value.rewards)
      && value.rewards.every(id => Object.hasOwn(CAMPAIGN_PRICES, id)));
}
export function parseLibrary(raw: string): Library {
  const data: unknown = JSON.parse(raw);
  if (!isRecord(data) || data.version !== 1 || !Array.isArray(data.levels) || !data.levels.every(level)
    || !unique(data.levels.map(level => level.id)) || !Array.isArray(data.campaigns) || !data.campaigns.every(campaign)
    || !unique(data.campaigns.map(campaign => campaign.id))) throw new Error('The editor library could not be read.');
  const ids = new Set(data.levels.map(level => level.id));
  if (data.campaigns.some(campaign => campaign.levels.some((id: string) => !ids.has(id)))) throw new Error('A saved campaign references a missing level.');
  const schedule = data.schedule;
  if (schedule !== undefined && (!isRecord(schedule) || Object.entries(schedule).some(([date, battle]) =>
    !/^\d{4}-\d{2}-\d{2}$/.test(date) || !level(battle) || !battle.daily))) throw new Error('Invalid Daily Battle schedule.');
  return { version: 1, levels: data.levels, campaigns: data.campaigns, ...(schedule ? { schedule: schedule as Record<string, Level> } : {}) };
}
export const enemyCount = (level: Level) => level.groups.reduce((count, group) => count + group.count, 0);
export function missionIssue(level: Level) {
  const count = enemyCount(level);
  if (!count) return 'Add an enemy group before testing.';
  const limit = level.daily ? 1000 : MAX_ARMY;
  if (count > limit) return `Use at most ${limit} enemies across all groups.`;
  return '';
}
