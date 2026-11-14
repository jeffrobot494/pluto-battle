import { installSoldierAi, type SoldierAi } from './ai/game-controllers.ts';
import type { Model } from './ai/model.ts';
import { CONFIG, NO_WEAPON } from './config.ts';
import { ARMY_ITEMS, recipientCount, type ArmyEquipment } from './equipment.ts';
import { type ArmySetup, type Level, type Position, missionIssue, spawnMargin } from './content.ts';
import { clampRank, defaultGameSettings, profileById, rankCap, rankOf, type GameSettings } from './game-settings.ts';
import { prepareTerrain } from './navigation.ts';
import { random } from './random.ts';
import { BattleSimulation, type Outcome, type Team } from './simulation.ts';
import { randomName, type SoldierRecord } from './soldiers.ts';
import { DEFAULT_TUNING, type TuningDefaults } from './tuning.ts';

export interface MissionSoldier extends SoldierRecord { inventory: number }
export interface MissionArmy { soldiers: MissionSoldier[]; crews: number[][]; credits: number }
/** Soldiers kept out of a free-deployment battle, and the truck crews made only of them. */
export interface Reserve { soldiers: MissionSoldier[]; crews: number[][] }
export interface MissionResult { outcome: Exclude<Outcome, 'running'>; army: MissionArmy; defeated: number; spent: number }
/**
 * Who controls each mission soldier: player soldiers follow their rank's AI profile, enemies the level's. `model` looks up
 * a weight file by name (with weapon skills attached when asked); an unknown name falls back to the built-in behaviour.
 */
export interface MissionAi { settings: GameSettings; model: (name: string, skills: boolean) => Model | null }

function shuffled(count: number, rng: () => number) {
  const order = Array.from({ length: count }, (_, i) => i);
  for (let i = 0; i < order.length; i++) {
    const pick = i + Math.floor(rng() * (order.length - i));
    [order[i], order[pick]] = [order[pick], order[i]];
  }
  return order;
}

function loadouts(count: number, equipment: ArmyEquipment, seed: number) {
  const inventories = new Uint32Array(count);
  for (const item of ARMY_ITEMS) {
    const recipients = shuffled(count, random(seed ^ Math.imul(item.weapon + 1, 0x85ebca6b)));
    for (let i = 0; i < recipientCount(count, equipment[item.id]); i++) inventories[recipients[i]] |= 1 << item.weapon;
  }
  return inventories;
}

function crewsFor<T>(soldiers: T[], percent: number) {
  const crews: T[][] = [];
  for (let i = 0, count = recipientCount(soldiers.length, percent); i < count; i += 3) crews.push(soldiers.slice(i, Math.min(i + 3, count)));
  return crews;
}

/** `settings` caps the starting rank at the number of ranks. */
export function openingArmy(setup: ArmySetup, seed: number, settings = defaultGameSettings()): MissionArmy {
  const rng = random(seed ^ 0x43df27b), inventories = loadouts(setup.count, setup.equipment, seed);
  const level = clampRank(settings, setup.level);
  const soldiers = Array.from(inventories, (inventory, index) => ({ id: index + 1, name: randomName(rng), level, inventory }));
  return { soldiers, credits: setup.credits, crews: crewsFor(soldiers.map(soldier => soldier.id), setup.trucks) };
}

let terrainCache: { key: string; value: ReturnType<typeof prepareTerrain> } | undefined;
/** `defaults` are the saved tuning defaults (content/tuning-defaults.json); the level sets size, seed and deployment. */
function missionTuning(level: Level, defaults: TuningDefaults) {
  const base = { ...DEFAULT_TUNING, ...defaults }, halfWidth = level.width / 2, halfDepth = level.length / 2;
  return { ...base, count: 12, columns: 4, frontline: Math.min(base.frontline, halfDepth * .46),
    halfWidth, halfDepth, seed: level.seed };
}
export function levelTerrain(level: Level, defaults: TuningDefaults = {}) {
  // Soldier radius shapes navigation, so the saved defaults are part of the key.
  const key = [level.terrain, level.seed, level.width, level.length, JSON.stringify(defaults)].join(':');
  if (key !== terrainCache?.key) terrainCache = { key, value: prepareTerrain(missionTuning(level, defaults), level.seed, level.terrain) };
  return terrainCache.value;
}

/** A player-drawn spawn zone: centre in battlefield percent (fractions allowed), radius in world units, soldiers it takes. */
export interface SpawnZone { x: number; z: number; radius: number; count: number }
/** Where the player's army starts: one point (fixed or chosen zone) or the zones the player drew. */
export type PlayerSpawn = Position | SpawnZone[];

const formationReach = (count: number) => 3 + Math.sqrt(count) * .8;
const toWorld = (level: Level, point: Position) => ({ x: (point.x / 50 - 1) * level.width / 2, z: (point.z / 50 - 1) * level.length / 2 });
function largestRegion(navigation: { regions: Int32Array; regionCount: number }) {
  const size = new Uint32Array(navigation.regionCount);
  for (const region of navigation.regions) if (region >= 0) size[region]++;
  let region = 0;
  for (let i = 1; i < size.length; i++) if (size[i] > size[region]) region = i;
  return region;
}
/** No-deploy circles around the enemy groups (centre in percent, radius in world units). */
export function enemyClearance(level: Level) {
  return level.groups.map(group => ({ ...group.position, radius: formationReach(group.count) + spawnMargin(level) }));
}
/** True when a world point lies inside any enemy no-deploy circle. */
export function insideClearance(level: Level, x: number, z: number, circles = enemyClearance(level)) {
  return circles.some(circle => { const c = toWorld(level, circle); return (x - c.x) ** 2 + (z - c.z) ** 2 < circle.radius ** 2; });
}
/**
 * Nodes a player soldier may start on in free deployment, as world positions: walkable ground in any region (cliff tops
 * with no way down included, so the player can hold high ground), outside every enemy no-deploy circle. The order
 * matches the battle's own navigation grid.
 */
export function freeSpawnNodes(level: Level) {
  const { navigation } = levelTerrain(level), circles = enemyClearance(level);
  const nodes: number[] = [], x: number[] = [], z: number[] = [];
  for (let node = 0; node < navigation.walkable.length; node++) {
    if (navigation.regions[node] < 0) continue;
    const nx = navigation.x(node), nz = navigation.z(node);
    if (insideClearance(level, nx, nz, circles)) continue;
    nodes.push(node); x.push(nx); z.push(nz);
  }
  return { nodes, x, z };
}
/** How many free spawn nodes lie inside a circle (world units), skipping nodes earlier zones already claimed. */
export function zoneCapacity(free: ReturnType<typeof freeSpawnNodes>, x: number, z: number, radius: number, claimed: Set<number>) {
  let count = 0;
  for (let i = 0; i < free.nodes.length; i++)
    if (!claimed.has(free.nodes[i]) && (free.x[i] - x) ** 2 + (free.z[i] - z) ** 2 <= radius * radius) count++;
  return count;
}
/** Claims nodes for each zone in order (nearest the centre first), as deployment does. */
export function claimZones(level: Level, free: ReturnType<typeof freeSpawnNodes>, zones: SpawnZone[]) {
  const claimed = new Set<number>();
  for (const zone of zones) {
    const { x, z } = toWorld(level, zone), inside: { node: number; distance: number }[] = [];
    for (let i = 0; i < free.nodes.length; i++) {
      const distance = (free.x[i] - x) ** 2 + (free.z[i] - z) ** 2;
      if (!claimed.has(free.nodes[i]) && distance <= zone.radius ** 2) inside.push({ node: free.nodes[i], distance });
    }
    inside.sort((a, b) => a.distance - b.distance);
    for (const { node } of inside.slice(0, zone.count)) claimed.add(node);
  }
  return claimed;
}

function deploy(sim: BattleSimulation, team: Team, point: Position, inventories: ArrayLike<number>, label: string, occupied: Set<number>, region: number) {
  const nav = sim.navigation!;
  const x = (point.x / 50 - 1) * sim.grid.halfWidth, z = (point.z / 50 - 1) * sim.grid.halfDepth;
  // Keep each formation close to its pin, including on irregular ground.
  const reach = formationReach(inventories.length);
  const nearby: { node: number; distance: number }[] = [];
  for (let node = 0; node < nav.walkable.length; node++) {
    if (nav.regions[node] !== region || occupied.has(node)) continue;
    const distance = (nav.x(node) - x) ** 2 + (nav.z(node) - z) ** 2;
    if (distance <= reach * reach) nearby.push({ node, distance });
  }
  nearby.sort((a, b) => a.distance - b.distance);
  return placeOn(sim, team, nearby, inventories, occupied, `${label} has space for only {n} of ${inventories.length} soldiers near its marker. Move the marker or enlarge the battlefield.`);
}

/** Soldiers the zones commit to battle: from one up to the whole army. The rest stay in reserve. */
export function zoneTotal(zones: SpawnZone[]) { return zones.reduce((sum, zone) => sum + zone.count, 0); }

/**
 * Free deployment: each zone's soldiers fill its nodes nearest the centre, spilling just past the edge only if ground is
 * blocked. The zones may hold fewer soldiers than the army; the first `zoneTotal` soldiers deploy.
 */
function deployZones(sim: BattleSimulation, level: Level, zones: SpawnZone[], inventories: ArrayLike<number>, occupied: Set<number>) {
  const total = zoneTotal(zones);
  if (total < 1) throw new Error('Draw a spawn zone for at least one soldier before starting.');
  if (total > inventories.length) throw new Error(`The spawn zones hold ${total} soldiers, but the army has only ${inventories.length}.`);
  const free = freeSpawnNodes(level), ids: number[] = [];
  for (const [index, zone] of zones.entries()) {
    const { x, z } = toWorld(level, zone), nearby: { node: number; distance: number }[] = [];
    for (let i = 0; i < free.nodes.length; i++) if (!occupied.has(free.nodes[i])) nearby.push({ node: free.nodes[i], distance: (free.x[i] - x) ** 2 + (free.z[i] - z) ** 2 });
    nearby.sort((a, b) => a.distance - b.distance);
    const slice = Array.prototype.slice.call(inventories, ids.length, ids.length + zone.count) as number[];
    ids.push(...placeOn(sim, 0, nearby, slice, occupied, `Spawn zone ${index + 1} has space for only {n} of ${zone.count} soldiers.`));
  }
  return ids;
}

function placeOn(sim: BattleSimulation, team: Team, nearby: { node: number }[], inventories: ArrayLike<number>, occupied: Set<number>, failure: string) {
  const nav = sim.navigation!, ids: number[] = [];
  if (!inventories.length) return ids;
  for (const { node } of nearby) {
    const id = sim.spawn(team, nav.x(node), nav.z(node));
    if (id === null) continue;
    occupied.add(node);
    const slot = sim.byId.get(id)!;
    sim.inventory[slot] = inventories[ids.length];
    sim.weapon[slot] = sim.selectWeapon(slot, Infinity);
    if (sim.weapon[slot] !== NO_WEAPON) sim.nextFire[slot] *= sim.weaponFor(sim.weapon[slot]).interval / sim.rifle.interval;
    ids.push(id);
    if (ids.length === inventories.length) return ids;
  }
  throw new Error(failure.replace('{n}', String(ids.length)));
}

/** `defaults` are the saved tuning defaults (content/tuning-defaults.json); without them the battle uses DEFAULT_TUNING. */
export function createMission(level: Level, army: MissionArmy, spawn: PlayerSpawn, ai?: MissionAi, defaults: TuningDefaults = {}) {
  const issue = missionIssue(level);
  if (issue) throw new Error(issue);
  const tuning = missionTuning(level, defaults), { terrain, navigation } = levelTerrain(level, defaults);
  // Navigation owns mutable search fields, so the battle builds its own.
  const sim = new BattleSimulation(0, level.seed, CONFIG.capacity, tuning, terrain);
  const region = largestRegion(navigation);
  const used = new Set<number>(), inventories = army.soldiers.map(soldier => soldier.inventory);
  const playerIds = Array.isArray(spawn) ? deployZones(sim, level, spawn, inventories, used)
    : deploy(sim, 0, spawn, inventories, 'Player spawn', used, region);
  const soldiers = new Map(playerIds.map((id, index) => [id, army.soldiers[index]]));
  const byRecord = new Map(playerIds.map((id, index) => [army.soldiers[index].id, id]));
  // Soldiers left out of free deployment sit the battle out; crews made only of them stay together for the next one.
  const held = army.soldiers.slice(playerIds.length), heldIds = new Set(held.map(soldier => soldier.id));
  const reserve: Reserve = { soldiers: held, crews: army.crews.filter(crew => crew.length && crew.every(id => heldIds.has(id))) };
  const crews = army.crews.map(crew => crew.map(id => byRecord.get(id)).filter((id): id is number => id !== undefined)).filter(crew => crew.length);
  level.groups.forEach((group, index) => {
    const ids = deploy(sim, 1, group.position, loadouts(group.count, group.equipment, level.seed ^ Math.imul(index + 1, 0x9e3779b9)), group.name, used, region);
    crews.push(...crewsFor(ids, group.trucks));
  });
  sim.vehicles.deployCrews(crews);
  sim.vehicles.place(true);
  if (ai) installMissionAi(sim, level, soldiers, ai);
  return { sim, soldiers, reserve };
}

function installMissionAi(sim: BattleSimulation, level: Level, records: Map<number, MissionSoldier>, { settings, model }: MissionAi) {
  const { profiles } = settings;
  const ready: SoldierAi[] = profiles.map(p => { const m = p.model ? model(p.model, p.skills) : null; return { model: m, skills: !!m && p.skills }; });
  const index = (id: string | undefined) => profiles.indexOf(profileById(settings, id));
  const enemy = index(level.enemyProfile), lowest = index(settings.ranks[0].profile);
  installSoldierAi(sim, ready, slot => {
    const record = sim.team[slot] === 0 ? records.get(sim.id[slot]) : undefined;
    return record ? index(rankOf(settings, record.level).profile) : sim.team[slot] === 0 ? lowest : enemy;
  }, [lowest, enemy]);
}

/**
 * Survivors are promoted one rank, up to the settings' rank cap. Soldiers beamed out by a teleport return unpromoted, as
 * does the reserve (soldiers not deployed). `records` must include reinforcements that landed mid-battle.
 */
export function missionResult(sim: BattleSimulation, records: Map<number, MissionSoldier>, credits: number, defeated: number, spent: number, settings = defaultGameSettings(), reserve: Reserve = { soldiers: [], crews: [] }): MissionResult {
  if (sim.result === 'running') throw new Error('This battle has not ended.');
  const outcome = sim.result, soldiers: MissionSoldier[] = [], trucks = new Map<number, number[]>();
  for (const [id, record] of records) {
    const slot = sim.byId.get(id);
    if (slot === undefined || sim.hp[slot] <= 0) continue;
    soldiers.push({ ...record, level: Math.min(rankCap(settings), record.level + 1), inventory: sim.inventory[slot] });
    const vehicle = sim.vehicles.ride[slot];
    if (vehicle < 0 || sim.vehicles.hp[vehicle] <= 0) continue;
    const crew = trucks.get(vehicle) ?? [];
    crew.push(record.id);
    trucks.set(vehicle, crew);
  }
  for (const evacuee of sim.abilities.evacuated) {
    const record = records.get(evacuee.id);
    if (record) soldiers.push({ ...record, inventory: evacuee.inventory });
  }
  return { outcome, army: { soldiers: [...soldiers, ...reserve.soldiers], crews: [...trucks.values(), ...reserve.crews], credits }, defeated, spent };
}
