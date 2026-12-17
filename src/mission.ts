import { ownedVehicles, requiredOperators, withVehicles, vehicleTypeId, type OwnedVehicle } from './owned-vehicles.ts';
import { PULL_AWAY, TRUCK_TYPE, VEHICLE_TYPES, WALKER_TYPE, vehicleKeyOf, vehicleTypeOf } from './vehicle-types.ts';
import type { CrewStart } from './vehicles.ts';
import { levelBiome, levelPalette } from './biomes.ts';
import { installSoldierAi, type SoldierAi } from './ai/game-controllers.ts';
import type { Model } from './ai/model.ts';
import type { GroundPoint } from './battle-input.ts';
import { CONFIG, NO_WEAPON } from './config.ts';
import { ARMY_ITEMS, equipmentPercent, recipientCount, type ArmyEquipment } from './equipment.ts';
import { MAX_ARMY, type ArmySetup, type Level, type Position, missionIssue, spawnMargin } from './content.ts';
import { friendlyVehiclePlacement, rackPlacementIssue, vehiclePlacementIssue } from './battlefield-placement.ts';
import { clampRank, defaultGameSettings, profileById, rankCap, type GameSettings } from './game-settings.ts';
import { promotedLevel, randomSpecialty, rankGrants, rankProfile, specialtyOf } from './progression.ts';
import { JUST_TAP } from './just-tap.ts';
import { prepareTerrain } from './navigation.ts';
import { staticWorld } from './world-collision.ts';
import { random } from './random.ts';
import { BattleSimulation, type Outcome, type Team } from './simulation.ts';
import { randomName, type SoldierRecord } from './soldiers.ts';
import { DEFAULT_TUNING, type TuningDefaults } from './tuning.ts';
import { formationCircles, formationFacing, formationPoints, formationUnits, insideFormation } from './group-formation.ts';
import { settleBattleAssets, type AcquiredAssets } from './mission-attempt.ts';

export interface MissionSoldier extends SoldierRecord { inventory: number; squadId?: string }
export interface MissionTruck { id: number; crew: number[] }
export interface MissionArmy { vehicleVersion?: 2; vehicles?: OwnedVehicle[]; soldiers: MissionSoldier[]; crews: number[][]; trucks?: MissionTruck[]; credits: number }
/** Soldiers kept out of a free-deployment battle, and the truck crews made only of them. */
export interface Reserve { soldiers: MissionSoldier[]; crews: number[][]; vehicles?: OwnedVehicle[]; deployedVehicles?: OwnedVehicle[] }
export interface MissionResult {
  outcome: Exclude<Outcome, 'running'>; army: MissionArmy; defeated: number; spent: number;
  nextTruck?: number; report?: import('./mission-attempt.ts').AttemptReport;
  stockRecovery?: Partial<Record<import('./battle-assets.ts').TransferableWeapon, number>>;
  acquired?: AcquiredAssets;
}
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
    const recipients = shuffled(count, random(seed ^ Math.imul(item.slot + 1, 0x85ebca6b)));
    for (let i = 0; i < recipientCount(count, equipmentPercent(equipment, item.id)); i++) inventories[recipients[i]] |= 1 << item.slot;
  }
  return inventories;
}

// Daily specialties are mutually exclusive. Everyone keeps a fallback laser.
export function dailyLoadout(group: Level['groups'][number], seed: number) {
  const slots = shuffled(group.count, random(seed));
  const result = new Uint32Array(group.count).fill(1 << ARMY_ITEMS[0].slot);
  for (const item of ARMY_ITEMS) {
    if (item.id !== 'rocket' && item.id !== 'sniper') continue;
    for(let n=recipientCount(group.count, group.equipment[item.id]); n && slots.length; n--) result[slots.pop()!] |= 1 << item.slot;
  }
  return result;
}

function crewsFor<T>(soldiers: T[], percent: number) {
  const crews: T[][] = [];
  for (let i = 0, count = recipientCount(soldiers.length, percent); i < count; i += 3) crews.push(soldiers.slice(i, Math.min(i + 3, count)));
  return crews;
}

/** `settings` caps the starting rank at the number of ranks. */
export function openingArmy(setup: ArmySetup, seed: number, settings = defaultGameSettings()): MissionArmy {
  const rng = random(seed ^ 0x43df27b), inventories = loadouts(setup.count, setup.equipment, seed);
  // Specialties have their own stream, so adding them left every army's names as they were.
  const specialties = random(seed ^ 0x6a09e667);
  const level = clampRank(settings, setup.level);
  const soldiers = Array.from(inventories, (inventory, index) => ({ id: index + 1, name: randomName(rng), level, specialty: randomSpecialty(specialties), inventory }));
  const army = { soldiers, credits: setup.credits, crews: crewsFor(soldiers.map(soldier => soldier.id), setup.trucks) };
  if (!setup.walkers) return army;
  const vehicles = ownedVehicles(army), reserved = new Set(vehicles.flatMap(v => v.crew));
  const selected = soldiers.filter(s => !reserved.has(s.id)).slice(0, recipientCount(soldiers.length, setup.walkers));
  let id = vehicles.length + 1;
  const seats = VEHICLE_TYPES[WALKER_TYPE].seats.length;
  for (let n = 0; n + seats <= selected.length; n += seats) vehicles.push({ id: id++, type: vehicleKeyOf(WALKER_TYPE), team: 0, crew: selected.slice(n, n + seats).map(s => s.id) });
  return withVehicles(army, vehicles);
}

let terrainCache: { key: string; value: ReturnType<typeof prepareTerrain> } | undefined;
/** `defaults` are the saved tuning defaults (content/tuning-defaults.json); the level sets size, seed and deployment. */
export function missionTuning(level: Level, defaults: TuningDefaults) {
  const base = { ...DEFAULT_TUNING, ...defaults }, halfWidth = level.width / 2, halfDepth = level.length / 2;
  // Levels are authored on their seeded ground (cover, groups, zones), so the Terrain relief dial never reshapes them.
  return { ...base, count: 12, columns: 4, frontline: Math.min(base.frontline, halfDepth * .46),
    halfWidth, halfDepth, seed: level.seed, terrainRelief: 1 };
}
export function levelTerrain(level: Level, defaults: TuningDefaults = {}) {
  // Soldier radius shapes navigation, so the saved defaults are part of the key.
  // Enemy groups do not shape the ground: cover is generated as if they were not there, and they deploy around it.
  const key = [level.terrain, level.biome, level.scenery, level.seed, level.width, level.length, JSON.stringify(level.appearance), JSON.stringify(level.cover), JSON.stringify([!!level.daily, level.spawnMode, level.spawn, level.zones, level.testArmy.count]), JSON.stringify(defaults)].join(':');
  if (key !== terrainCache?.key) {
    const clear = level.daily ? [] : startPositions(level).map(p => ({ x: (p.x / 100 - 0.5) * level.width, z: (p.z / 100 - 0.5) * level.length, radius: presetDeployReach(level.testArmy.count) }));
    const biome = levelBiome(level);
    const value = prepareTerrain(missionTuning(level, defaults), level.seed, level.terrain, level.cover, clear, biome.cover, biome.maxPerKind, biome.sharedCover);
    const { terrain } = value, appearance = level.appearance;
    terrain.biome = biome.id; terrain.scenery = level.scenery ?? null;
    const palette = levelPalette(level);
    if (palette) terrain.palette = palette;
    if (appearance && terrain.palette) terrain.palette = { ...terrain.palette,
      low: appearance.ground, high: appearance.ground, ramp: appearance.ground, cliff: appearance.rock,
      rocks: [appearance.rock], backdrop: appearance.rock, skirt: appearance.rock, sky: appearance.sky };
    terrainCache = { key, value };
  }
  return terrainCache.value;
}

/** A player-drawn spawn zone: centre in battlefield percent (fractions allowed), radius in world units, soldiers it takes. */
export interface SpawnZone { x: number; z: number; radius: number; count: number; soldierIds?: number[]; squadId?: string; go?: boolean }
/** Where the player's army starts: one point (fixed or chosen zone) or the zones the player drew. */
/**
 * `hatch`: nobody starts on the field; the player sends soldiers one by one from the dropship's hatch during the battle
 * (dev prototype, ?ramp; hatch-jumps.ts). Counts and zones are then empty.
 */
export interface CountedSpawn { counts: number[]; zones: SpawnZone[]; hatch?: true }
/** The spawn of a hatch deployment: an empty field, everyone in reserve. */
export const hatchSpawn = (): CountedSpawn => ({ counts: [], zones: [], hatch: true });
export const isHatchSpawn = (spawn: PlayerSpawn): boolean => !Array.isArray(spawn) && 'counts' in spawn && spawn.hatch === true;
export function deploymentAssignmentIssue(zones: readonly SpawnZone[], soldiers: readonly MissionSoldier[]): string | undefined {
  const living = new Set(soldiers.map(s => s.id)), used = new Set<number>();
  for (const zone of zones) {
    if (zone.go !== undefined && typeof zone.go !== 'boolean') return 'A squad Go order must be on or off.';
    if (zone?.soldierIds === undefined && zone?.squadId === undefined) continue;
    if (!Array.isArray(zone.soldierIds) || !Number.isSafeInteger(zone.count) || zone.count < 1 || zone.soldierIds.length !== zone.count
      || zone.squadId !== undefined && (typeof zone.squadId !== 'string' || !zone.squadId.trim())) return 'A deployment group must contain its exact soldier IDs.';
    for (const id of zone.soldierIds) {
      if (!living.has(id) || used.has(id)) return 'A deployed soldier must exist and belong to only one group.';
      used.add(id);
    }
  }
}
export type PlayerSpawn = Position | SpawnZone[] | CountedSpawn;
export function startPositions(level: Level) {
  if (level.spawnMode === 'fixed') return [level.spawn];
  return level.spawnMode === 'choice' ? level.zones : [];
}

/** How far a fixed or chosen spawn (or an enemy group) spreads around its marker, in world units. */
export const formationReach = (count: number) => 3 + Math.sqrt(count) * .8;
/** The footprint of a full army at a preset starting position. */
export const presetDeployReach = (count: number) => formationReach(count) + .5;
const toWorld = (level: Level, point: Position) => ({ x: (point.x / 50 - 1) * level.width / 2, z: (point.z / 50 - 1) * level.length / 2 });
export function largestRegion(navigation: { regions: Int32Array; regionCount: number }) {
  const size = new Uint32Array(navigation.regionCount);
  for (const region of navigation.regions) if (region >= 0) size[region]++;
  let region = 0;
  for (let i = 1; i < size.length; i++) if (size[i] > size[region]) region = i;
  return region;
}
/** No-deploy circles around the enemy groups (centre in percent, radius in world units); a formation may take several. */
export function enemyClearance(level: Level) {
  const margin = spawnMargin(level);
  return level.groups.flatMap(group => group.formation
    ? formationCircles(group.formation, margin).map(c => ({ x: group.position.x + c.dx / level.width * 100, z: group.position.z + c.dz / level.length * 100, radius: c.radius }))
    : [{ ...group.position, radius: formationReach(group.count) + margin }]);
}
/** True when a world point lies inside any enemy no-deploy circle. */
export function insideClearance(level: Level, x: number, z: number, circles = enemyClearance(level)) {
  return circles.some(circle => { const c = toWorld(level, circle); return (x - c.x) ** 2 + (z - c.z) ** 2 < circle.radius ** 2; });
}
/**
 * Nodes a player soldier may start on in free deployment, as world positions: walkable ground in any region (cliff tops
 * with no way down included, so the player can hold high ground), outside every enemy no-deploy circle. The order
 * matches the battle's own navigation grid. Each node must also hold a soldier at its own radius: the stand test samples
 * slope at the body's edge, so a node walkable for the navigation's padded radius can still be too steep for the soldier.
 */
export function freeSpawnNodes(level: Level, defaults: TuningDefaults = {}, allowed?: (x: number, z: number, region: number) => boolean, clearance = true) {
  const { navigation } = levelTerrain(level, defaults), circles = clearance ? enemyClearance(level) : [], world = staticWorld(navigation.terrain);
  const nodes: number[] = [], x: number[] = [], z: number[] = [];
  for (let node = 0; node < navigation.walkable.length; node++) {
    if (navigation.regions[node] < 0) continue;
    const nx = navigation.x(node), nz = navigation.z(node);
    if (insideClearance(level, nx, nz, circles) || allowed && !allowed(nx, nz, navigation.regions[node]) || !world.canOccupy(nx, nz, navigation.radius)) continue;
    nodes.push(node); x.push(nx); z.push(nz);
  }
  return { nodes, x, z };
}

function presetDeployment(mission: PreparedMission, total: number) {
  const centers = startPositions(mission.level).map(point => toWorld(mission.level, point)), reach = presetDeployReach(total);
  return (x: number, z: number, region: number) => region === mission.region
    && centers.some(center => (x - center.x) ** 2 + (z - center.z) ** 2 <= reach ** 2);
}

/** Ground hatch jumpers (?ramp) may land on: every walkable node in any region, enemy formations included. */
export function landingNodes(mission: PreparedMission) {
  return freeSpawnNodes(mission.level, mission.defaults, undefined, false);
}
/** Ground a player soldier may start on in this mission: free deployment ground, or the preset starting positions. */
export function deploymentNodes(mission: PreparedMission, total: number) {
  return freeSpawnNodes(mission.level, mission.defaults, mission.level.spawnMode === 'free' ? undefined : presetDeployment(mission, total));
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

/** Soldiers that could not be placed: `failure` with {n} for how many were. Previews ignore it; battles throw it. */
interface Placement {
  ids: number[]; failure?: string;
  /** Formation groups: the walker crews that have room (by soldier id) and where their walkers start. */
  walkerCrews?: { ids: number[]; start: CrewStart }[];
  /** Formation groups: where each truck crew's truck starts, in crew order (mission.ts crewsFor). */
  truckStarts?: (CrewStart | undefined)[];
}
const strict = (placement: Placement, seen?: (placement: Placement) => void) => {
  if (placement.failure) throw new Error(placement.failure);
  seen?.(placement);
  return placement.ids;
};

function deploy(sim: BattleSimulation, team: Team, point: Position, inventories: ArrayLike<number>, label: string, occupied: Set<number>, region: number): Placement {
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
  const failure = `${label} has space for only {n} of ${inventories.length} soldiers near its marker. Move the marker or enlarge the battlefield.`;
  // Cover is not cleared around groups, so blocked ground near the marker spills further out rather than failing.
  if (nearby.length < inventories.length) return placeOn(sim, team, regionNodesByDistance(nav, region, occupied, x, z), inventories, occupied, failure);
  return placeOn(sim, team, nearby, inventories, occupied, failure);
}

function regionNodesByDistance(nav: NonNullable<BattleSimulation['navigation']>, region: number, occupied: ReadonlySet<number>, x: number, z: number) {
  const nodes: { node: number; distance: number }[] = [];
  for (let node = 0; node < nav.walkable.length; node++)
    if (nav.regions[node] === region && !occupied.has(node)) nodes.push({ node, distance: (nav.x(node) - x) ** 2 + (nav.z(node) - z) ** 2 });
  return nodes.sort((a, b) => a.distance - b.distance);
}

/**
 * Spreads a group over its formation (src/group-formation.ts). Each unit (truck crew, walker crew or soldier) is given an
 * evenly spaced point. A crew first keeps clear ground for its vehicle at the nearest spot where the vehicle fits, and
 * stands on either side of it; then each soldier takes the free node nearest its point. Ground the area lacks (cover,
 * rocks, other groups, reserved vehicle spots) is made up from the nearest free nodes outside it.
 */
function deployFormation(sim: BattleSimulation, level: Level, group: Level['groups'][number], inventories: ArrayLike<number>, occupied: Set<number>, region: number, seed: number): Placement {
  const nav = sim.navigation!, formation = group.formation!, { x: cx, z: cz } = toWorld(level, group.position), soldier = sim.tuning.radius;
  const facing = groupFacing(level, group);
  const trucks = Math.min(recipientCount(group.count, group.trucks), inventories.length), walkers = recipientCount(group.count, group.walkers ?? 0);
  const units = formationUnits(inventories.length, trucks, walkers);
  const inside: number[] = [];
  for (let node = 0; node < nav.walkable.length; node++)
    if (nav.regions[node] === region && !occupied.has(node) && insideFormation(formation, cx, cz, nav.x(node), nav.z(node))) inside.push(node);
  const taken = new Set(occupied);
  let outside: { node: number }[] | undefined, outsideHead = 0;
  const byDistance = (x: number, z: number) => inside.filter(node => !taken.has(node))
    .map(node => ({ node, distance: (nav.x(node) - x) ** 2 + (nav.z(node) - z) ** 2 })).sort((a, b) => a.distance - b.distance);
  const nearest = (x: number, z: number) => {
    let best = -1, distance = Infinity;
    for (const node of inside) {
      if (taken.has(node)) continue;
      const d = (nav.x(node) - x) ** 2 + (nav.z(node) - z) ** 2;
      if (d < distance) { distance = d; best = node; }
    }
    if (best < 0) {
      outside ??= regionNodesByDistance(nav, region, taken, cx, cz);
      while (outsideHead < outside.length && taken.has(outside[outsideHead].node)) outsideHead++;
      best = outside[outsideHead]?.node ?? -1;
    }
    if (best >= 0) taken.add(best);
    return best;
  };
  /**
   * The free node nearest (x, z) in or out of the area: where a crew stands beside its vehicle's spot. `ok` is tested
   * nearest first, on ground within a few units only (it can be costly); if none there passes, the nearest node is used.
   */
  const nearestAnywhere = (x: number, z: number, ok?: (node: number) => boolean) => {
    let best = -1, distance = Infinity;
    const close: { node: number; distance: number }[] = [];
    for (let node = 0; node < nav.walkable.length; node++) {
      if (nav.regions[node] !== region || taken.has(node)) continue;
      const d = (nav.x(node) - x) ** 2 + (nav.z(node) - z) ** 2;
      if (ok && d < 16) close.push({ node, distance: d });
      if (d < distance) { distance = d; best = node; }
    }
    if (ok) best = close.sort((a, b) => a.distance - b.distance).find(({ node }) => ok(node))?.node ?? best;
    if (best >= 0) taken.add(best);
    return best;
  };
  /**
   * Nearest spot to (x, z) where a vehicle of `type` fits clear of everything already placed or kept, inside the area if
   * it has room, else just outside it. Its clear ground is taken, for this group and (through `occupied`) every later one.
   */
  const keepSpot = (x: number, z: number, type: number) => {
    // A truck also needs room ahead to pull away from its crew (vehicles.ts placeCrew, PULL_AWAY).
    const clear = VEHICLE_TYPES[type].reach + soldier + (type === TRUCK_TYPE ? 1.7 : 0.2);
    const fits = (node: number) => {
      const sx = nav.x(node), sz = nav.z(node);
      if (spots.some(spot => Math.hypot(spot.x - sx, spot.z - sz) < spot.clear + clear)) return false;
      // Placement first tries the walker at its spot turned 0.29 rad from its facing (vehicles.ts placeCrew), so the fit is checked there.
      const yaw = (facing ?? 0) - 0.29;
      if (type === WALKER_TYPE) return sim.collision.checkWalker(-1, sx, sz, yaw, sx, sz, yaw, [], true);
      // The truck's own footprint and its first move away (vehicles.ts placeCrew).
      return sim.vehicles.ground.clear(-1, sx, sz, yaw, sx, sz, yaw, 0.025, 'all', [])
        && sim.vehicles.ground.clear(-1, sx, sz, yaw, sx + Math.sin(yaw) * PULL_AWAY, sz + Math.cos(yaw) * PULL_AWAY, yaw, 0.025, 'all', []);
    };
    const node = byDistance(x, z).slice(0, 400).find(({ node }) => fits(node))?.node
      ?? regionNodesByDistance(nav, region, taken, x, z).slice(0, 2000).find(({ node }) => fits(node))?.node;
    if (node === undefined) return;
    const spot = { x: nav.x(node), z: nav.z(node), clear };
    spots.push(spot);
    for (let other = 0; other < nav.walkable.length; other++)
      if (nav.regions[other] >= 0 && Math.hypot(nav.x(other) - spot.x, nav.z(other) - spot.z) < clear) { taken.add(other); kept.push(other); }
    return spot;
  };
  const spots: { x: number; z: number; clear: number }[] = [], kept: number[] = [];
  // Units take the points in a shuffled order, so vehicles are spread through the formation instead of at its centre.
  // Vehicle crews go first, so their clear ground is kept before soldiers fill the area.
  const points = formationPoints(formation, units.length, cx, cz), order = shuffled(units.length, random(seed));
  order.sort((a, b) => units[b] - units[a] || 0);
  const starts: number[] = [];
  for (let u = 0, first = 0; u < units.length; first += units[u++]) starts.push(first);
  const nodes = new Array<number>(inventories.length).fill(-1), walkerCrews: { first: number; start: CrewStart }[] = [];
  const truckStarts: (CrewStart | undefined)[] = [], outward = facing ?? 0;
  for (const u of order) {
    const first = starts[u], { x, z } = points[u], type = first < trucks ? TRUCK_TYPE : WALKER_TYPE;
    const spot = units[u] > 1 ? keepSpot(x, z, type) : undefined;
    // Truck units come first in soldier order, so a truck unit's index is its crew's.
    if (type === TRUCK_TYPE) truckStarts[u] = spot ? { outward, x: spot.x, z: spot.z } : { outward };
    else if (spot) walkerCrews.push({ first, start: { outward, x: spot.x, z: spot.z } });
    for (let k = 0; k < units[u]; k++) {
      // A crew stands around its vehicle's spot, beside and behind it, never in its way; a lone soldier near its point.
      const a = (facing ?? 0) + Math.PI / 2 + k * Math.PI * 2 / units[u], d = spot ? spot.clear + soldier : 0;
      const at = spot ? { x: spot.x + Math.sin(a) * d, z: spot.z + Math.cos(a) * d } : k ? { x: nav.x(nodes[first]), z: nav.z(nodes[first]) } : { x, z };
      // A truck crew must be able to walk straight to its truck (vehicles.ts placeCrew).
      const reaches = spot && type === TRUCK_TYPE ? (node: number) => sim.collision.static.checkMovement(nav.x(node), nav.z(node), spot.x, spot.z, soldier) : undefined;
      nodes[first + k] = spot ? nearestAnywhere(at.x, at.z, reaches) : nearest(at.x, at.z);
    }
  }
  const placed = placeOn(sim, 1, nodes.filter(node => node >= 0).map(node => ({ node })), inventories, occupied,
    `${group.name} has space for only {n} of ${inventories.length} soldiers. Enlarge its formation or move it.`);
  for (const node of kept) occupied.add(node);
  if (facing !== undefined) for (const id of placed.ids) sim.facing[sim.byId.get(id)!] = facing;
  // Only crews standing beside a kept spot get a walker: one without would take a neighbour's spot instead.
  if (placed.ids.length === inventories.length) {
    placed.walkerCrews = walkerCrews.sort((a, b) => a.first - b.first).map(({ first, start }) => ({ ids: [placed.ids[first], placed.ids[first + 1]], start }));
    placed.truckStarts = truckStarts;
  }
  return placed;
}

/** The way a formation group starts facing (src/group-formation.ts formationFacing), or undefined for its team's. */
function groupFacing(level: Level, group: Level['groups'][number]) {
  if (!group.formation) return undefined;
  // Toward where the player starts: the spawn, the chosen zones' middle, or (drawn zones) the battlefield's centre.
  const starts = startPositions(level).map(point => toWorld(level, point));
  const toward = starts.length ? { x: starts.reduce((sum, p) => sum + p.x, 0) / starts.length, z: starts.reduce((sum, p) => sum + p.z, 0) / starts.length } : { x: 0, z: 0 };
  const { x, z } = toWorld(level, group.position);
  return formationFacing(group.formation, x, z, toward);
}

/** Soldiers the zones commit to battle: from one up to the whole army. The rest stay in reserve. */
export function zoneTotal(zones: SpawnZone[]) { return zones.reduce((sum, zone) => sum + zone.count, 0); }

function nearestSpawnNodes(free: ReturnType<typeof freeSpawnNodes>, x: number, z: number, radius: number, occupied: ReadonlySet<number>) {
  const nearby: { node: number; distance: number }[] = [];
  for (let i = 0; i < free.nodes.length; i++) {
    const distance = (free.x[i] - x) ** 2 + (free.z[i] - z) ** 2;
    if (distance <= radius ** 2 && !occupied.has(free.nodes[i])) nearby.push({ node: free.nodes[i], distance });
  }
  return nearby.sort((a, b) => a.distance - b.distance);
}

/**
 * Free deployment: each zone's soldiers fill its nodes nearest the centre, spilling just past the edge only if ground is
 * blocked. `inventories` are the soldiers the zones take, in zone order.
 */
function deployZones(sim: BattleSimulation, level: Level, free: ReturnType<typeof freeSpawnNodes>, zones: SpawnZone[], inventories: ArrayLike<number>, occupied: Set<number>, exact = false): Placement {
  const ids: number[] = [];
  for (const [index, zone] of zones.entries()) {
    const { x, z } = toWorld(level, zone);
    const slice = Array.prototype.slice.call(inventories, ids.length, ids.length + zone.count) as number[];
    // Sorting only the ground near the zone keeps live previews cheap; the full field is the fallback for blocked ground,
    // and its order continues the near list's, so the result is the same as sorting everything.
    const failure = `Spawn zone ${index + 1} has space for only {n} of ${zone.count} soldiers.`;
    const placed = placeOn(sim, 0, nearestSpawnNodes(free, x, z, zone.radius + (exact ? 0 : 4), occupied), slice, occupied, failure);
    if (placed.failure && !exact) {
      const rest = placeOn(sim, 0, nearestSpawnNodes(free, x, z, Infinity, occupied), slice.slice(placed.ids.length), occupied, failure);
      placed.ids.push(...rest.ids);
      placed.failure = rest.failure && failure.replace('{n}', String(placed.ids.length));
    }
    ids.push(...placed.ids);
    if (placed.failure) return { ids, failure: placed.failure };
  }
  return { ids };
}

function placeOn(sim: BattleSimulation, team: Team, nearby: { node: number }[], inventories: ArrayLike<number>, occupied: Set<number>, failure: string): Placement {
  const nav = sim.navigation!, ids: number[] = [];
  if (!inventories.length) return { ids };
  for (const { node } of nearby) {
    const id = sim.spawn(team, nav.x(node), nav.z(node));
    if (id === null) continue;
    occupied.add(node);
    const slot = sim.byId.get(id)!;
    sim.inventory[slot] = inventories[ids.length];
    sim.weapon[slot] = sim.selectWeapon(slot, Infinity);
    if (sim.weapon[slot] !== NO_WEAPON) sim.nextFire[slot] *= sim.weaponFor(sim.weapon[slot]).interval / sim.rifle.interval;
    ids.push(id);
    if (ids.length === inventories.length) return { ids };
  }
  return { ids, failure: failure.replace('{n}', String(ids.length)) };
}

/** Places every queued truck crew it can before the clock starts, so the opening layout does not depend on later ticks. */
function settleTrucks(sim: BattleSimulation) {
  for (let pending = Infinity; sim.vehicles.pendingCrews && sim.vehicles.pendingCrews < pending;) {
    pending = sim.vehicles.pendingCrews;
    sim.vehicles.place(true);
  }
  sim.vehicles.prepareFullCrews();
}

/**
 * A mission before the player deploys: terrain and the enemy army in place with their trucks, the clock not started.
 * The deploy phase shows it; `deployArmy` adds the player's army to start the battle.
 */
export interface PreparedMission {
  level: Level; sim: BattleSimulation; defaults: TuningDefaults;
  /** The battle's main walkable region, where fixed and chosen spawns place soldiers. */
  region: number;
  /** Navigation nodes the enemy stands on. */
  occupied: ReadonlySet<number>;
  placedFleet?: { vehicles: Map<number, number>; warnings: string[] };
  assetWarnings?: string[];
}

function fleetPlacement(level: Level, navigation: ReturnType<typeof levelTerrain>['navigation'], slope: number) {
  const circles = enemyClearance(level).map(circle => ({ ...toWorld(level, circle), radius: circle.radius }));
  const enemies = level.groups.map(group => toWorld(level, group.position));
  const starts = startPositions(level).map(point => toWorld(level, point));
  if (!starts.length && enemies.length) {
    const x = enemies.reduce((total, point) => total + point.x, 0) / enemies.length;
    const z = enemies.reduce((total, point) => total + point.z, 0) / enemies.length;
    const heading = Math.atan2(-x, -z);
    starts.push({ x: Math.sin(heading) * level.width * .32, z: Math.cos(heading) * level.length * .32 });
  }
  return friendlyVehiclePlacement({
    navigation, slope, region: largestRegion(navigation), starts, enemies,
    legal: (x, z, radius) => circles.every(circle => Math.hypot(x - circle.x, z - circle.z) >= circle.radius + radius),
  }, level.vehicleSpawn);
}

export function defaultVehicleSpawn(level: Level, defaults: TuningDefaults = {}) {
  const { navigation } = levelTerrain(level, defaults);
  const pose = fleetPlacement({ ...level, vehicleSpawn: undefined }, navigation, missionTuning(level, defaults).truckSlope)(TRUCK_TYPE);
  return pose && { x: pose.x, z: pose.z };
}

export function battlefieldAssetWarnings(level: Level, defaults: TuningDefaults = {}) {
  const { navigation } = levelTerrain(level, defaults), slope = missionTuning(level, defaults).truckSlope;
  const region = largestRegion(navigation);
  const occupied: { x: number; z: number; radius: number }[] = [];
  const warnings: string[] = [];
  for (const asset of level.emptyVehicles ?? []) {
    const type = vehicleTypeOf(asset.kind), issue = vehiclePlacementIssue(navigation, asset, type, slope, occupied, region);
    if (issue) warnings.push(`${asset.id}: ${issue}`);
    occupied.push({ ...asset, radius: VEHICLE_TYPES[type].reach });
  }
  for (const rack of level.weaponRacks ?? []) {
    const issue = rackPlacementIssue(navigation, rack, occupied, region);
    if (issue) warnings.push(`${rack.id}: ${issue}`);
    occupied.push({ ...rack, radius: .55 });
  }
  if (level.vehicleSpawn) {
    const spot = fleetPlacement(level, navigation, slope)(TRUCK_TYPE, occupied);
    if (!spot) warnings.push('No reachable room near the fleet anchor.');
    else if (Math.hypot(spot.x - level.vehicleSpawn.x, spot.z - level.vehicleSpawn.z) > .2)
      warnings.push('The fleet anchor is obstructed or outside friendly ground. Vehicles will search the surrounding area.');
  }
  return warnings;
}

function reserveAssetGround(mission: PreparedMission, x: number, z: number, radius: number) {
  const nav = mission.sim.navigation!, occupied = mission.occupied as Set<number>;
  const terrain = nav.terrain, columns = terrain.columns;
  const left = terrain.cell(x - radius, z - radius), right = terrain.cell(x + radius, z + radius);
  for (let row = Math.floor(left / columns); row <= Math.floor(right / columns); row++) {
    for (let col = left % columns; col <= right % columns; col++) {
      const node = row * columns + col;
      if (nav.walkable[node] && Math.hypot(nav.x(node) - x, nav.z(node) - z) < radius) occupied.add(node);
    }
  }
}

/** Called by both launch paths and by the planning preview. Repeated calls can't spawn duplicates. */
export function stageActiveFleet(mission: PreparedMission, army: MissionArmy) {
  if (mission.placedFleet) return mission.placedFleet;
  const { sim, level } = mission, fleet = sim.vehicles;
  const vehicles = new Map<number, number>(), warnings = [...mission.assetWarnings ?? []];
  mission.placedFleet = { vehicles, warnings };
  const active = ownedVehicles(army).filter(vehicle => vehicle.active).sort((a, b) =>
    VEHICLE_TYPES[vehicleTypeId(b)].reach - VEHICLE_TYPES[vehicleTypeId(a)].reach || a.id - b.id);
  if (!active.length) return mission.placedFleet;
  const occupied = [...fleet.active.subarray(0, fleet.count)].map(v => ({ x: fleet.x[v], z: fleet.z[v], radius: VEHICLE_TYPES[fleet.type[v]].reach }));
  occupied.push(...(level.weaponRacks ?? []).map(rack => ({ ...rack, radius: .55 })));
  const place = fleetPlacement(level, sim.navigation!, sim.tuning.truckSlope);
  for (const vehicle of active) {
    const type = vehicleTypeId(vehicle), kind = VEHICLE_TYPES[type], pose = place(type, occupied);
    const battleId = pose && fleet.spawnEmpty(pose.x, pose.z, pose.yaw, type, { ownedId: vehicle.id });
    if (!pose || battleId === undefined) {
      warnings.push(`${kind.name} #${vehicle.id} stayed aboard because there was no clear deployment position.`);
      continue;
    }
    vehicles.set(battleId, vehicle.id);
    occupied.push({ ...pose, radius: kind.reach });
    reserveAssetGround(mission, pose.x, pose.z, kind.reach + sim.tuning.radius);
  }
  return mission.placedFleet;
}

/**
 * Seats each staged vehicle's hangar crew, driver first, so active vehicles start the battle crewed. Crew members already
 * on the field (`onField`, record ID → simulation ID) are moved aboard; the rest are spawned beside the chassis and added
 * to `soldiers`. A vehicle whose crew is short stays empty. Returns the record IDs now in the battle that were not before.
 */
function seatReservedCrews(mission: PreparedMission, army: MissionArmy, soldiers: Map<number, MissionSoldier>, onField: ReadonlyMap<number, number>) {
  const { sim } = mission, records = new Map(army.soldiers.map(soldier => [soldier.id, soldier]));
  const owned = new Map(ownedVehicles(army).map(vehicle => [vehicle.id, vehicle])), seated = new Set<number>();
  for (const [battleId, ownedId] of mission.placedFleet?.vehicles ?? []) {
    const vehicle = owned.get(ownedId), v = sim.vehicles.byId.get(battleId);
    if (!vehicle || v === undefined || vehicle.crew.length < requiredOperators(vehicle)) continue;
    const crew = vehicle.crew.map(id => records.get(id));
    if (crew.some(record => !record || seated.has(record.id))) continue;
    const missing = crew.filter(record => !onField.has(record!.id)) as MissionSoldier[];
    const spawned = placeOn(sim, 0, nodesNear(mission, sim.vehicles.x[v], sim.vehicles.z[v], VEHICLE_TYPES[sim.vehicles.type[v]].reach + 4),
      missing.map(record => record.inventory), new Set(mission.occupied), '');
    const ids = new Map(missing.map((record, index) => [record.id, spawned.ids[index]]));
    // Anyone spawned joins the battle; if the crew still cannot board, they fight on foot beside the chassis.
    for (const [record, id] of ids) if (id !== undefined) { soldiers.set(id, records.get(record)!); seated.add(record); }
    const slots = crew.map(record => onField.get(record!.id) ?? ids.get(record!.id));
    if (slots.some(id => id === undefined) || !sim.vehicles.seatCrew(battleId, slots as number[])) continue;
    for (const record of crew) seated.add(record!.id);
  }
  return seated;
}

/** Walkable navigation nodes within `radius` of (x, z), nearest first. */
function nodesNear(mission: PreparedMission, x: number, z: number, radius: number) {
  const nav = mission.sim.navigation!, terrain = nav.terrain, columns = terrain.columns, nodes: { node: number; distance: number }[] = [];
  const left = terrain.cell(x - radius, z - radius), right = terrain.cell(x + radius, z + radius);
  for (let row = Math.floor(left / columns); row <= Math.floor(right / columns); row++) {
    for (let col = left % columns; col <= right % columns; col++) {
      const node = row * columns + col, distance = Math.hypot(nav.x(node) - x, nav.z(node) - z);
      if (nav.walkable[node] && distance <= radius) nodes.push({ node, distance });
    }
  }
  return nodes.sort((a, b) => a.distance - b.distance);
}

/** `defaults` are the saved tuning defaults (content/tuning-defaults.json); without them the battle uses DEFAULT_TUNING. */
export function prepareMission(level: Level, defaults: TuningDefaults = {}, settings = defaultGameSettings()): PreparedMission {
  const issue = missionIssue(level);
  if (issue) throw new Error(issue);
  const tuning = missionTuning(level, defaults), { terrain, navigation } = levelTerrain(level, defaults);
  // Navigation owns mutable search fields, so the battle builds its own.
  tuning.walkerMinCrewRank = Math.min(settings.ranks.length, tuning.walkerMinCrewRank);
  const sim = new BattleSimulation(0, level.seed, CONFIG.capacity, tuning, terrain, undefined, undefined, MAX_ARMY + (level.emptyVehicles?.length ?? 0));
  sim.movementScale = settings.movementSpeed ?? 1;
  const region = largestRegion(navigation), occupied = new Set<number>(), crews: number[][] = [];
  const mission: PreparedMission = { level, sim, defaults, region, occupied, assetWarnings: [] };
  const assets: { x: number; z: number; radius: number }[] = [];
  for (const asset of level.emptyVehicles ?? []) {
    const type = vehicleTypeOf(asset.kind), kind = VEHICLE_TYPES[type];
    const issue = vehiclePlacementIssue(navigation, asset, type, tuning.truckSlope, assets, region);
    if (issue) { mission.assetWarnings!.push(`${kind.name} #${asset.id}: ${issue}`); continue; }
    sim.vehicles.spawnEmpty(asset.x, asset.z, asset.yaw, type, { localId: asset.id });
    assets.push({ ...asset, radius: kind.reach });
    reserveAssetGround(mission, asset.x, asset.z, kind.reach + tuning.radius);
  }
  const racks = (level.weaponRacks ?? []).filter(rack => {
    const issue = rackPlacementIssue(navigation, rack, assets, region);
    if (issue) { mission.assetWarnings!.push(`Rack #${rack.id}: ${issue}`); return false; }
    assets.push({ ...rack, radius: .55 });
    reserveAssetGround(mission, rack.x, rack.z, .55);
    return true;
  });
  sim.enableBattleAssets(racks);
  const truckStarts: (CrewStart | undefined)[] = [], walkerCrews: Placement['walkerCrews'][] = [];
  // The enemy deploys first, so what the player scouts before the battle is exactly what they fight.
  level.groups.forEach((group, index) => {
    const inventories = level.daily ? dailyLoadout(group, level.seed + index) : loadouts(group.count, group.equipment, level.seed ^ Math.imul(index + 1, 0x9e3779b9));
    let placement: Placement | undefined;
    const ids = strict(group.formation ? deployFormation(sim, level, group, inventories, occupied, region, level.seed ^ Math.imul(index + 1, 0x7f4a7c15))
      : deploy(sim, 1, group.position, inventories, group.name, occupied, region), placed => placement = placed);
    for (const id of ids) sim.vehicles.crewRank[sim.byId.get(id)!] = clampRank(settings, group.level ?? 1);
    const groupCrews = crewsFor(ids, group.trucks);
    crews.push(...groupCrews); truckStarts.push(...groupCrews.map((_, n) => placement?.truckStarts?.[n]));
    walkerCrews[index] = placement?.walkerCrews;
  });
  sim.vehicles.deployCrews(crews, undefined, undefined, truckStarts);
  settleTrucks(sim);
  let enemyOffset = 0;
  level.groups.forEach((group, index) => {
    const ids = Array.from(sim.id.subarray(enemyOffset, enemyOffset + group.count)); enemyOffset += group.count;
    // A formation stood its walker crews beside the ground kept for their walkers.
    const formed = walkerCrews[index];
    if (formed) sim.vehicles.assignWalkers(formed.flatMap(crew => crew.ids), Infinity, formed.map(crew => crew.start));
    else sim.vehicles.assignWalkers(ids.filter(id => sim.vehicles.canAssignWalker(sim.byId.get(id)!)).slice(0, recipientCount(group.count, group.walkers ?? 0)));
  });
  settleTrucks(sim);
  return mission;
}

function placeArmy(mission: PreparedMission, spawn: PlayerSpawn, inventories: ArrayLike<number>, total: number, free?: ReturnType<typeof freeSpawnNodes>) {
  const { sim, level } = mission, occupied = new Set(mission.occupied);
  if (!Array.isArray(spawn) && 'counts' in spawn) {
    // Older replays supply counts for the preset zones stored in their free-deployment level.
    const starts = level.spawnMode === 'free' && spawn.counts.length ? level.zones : startPositions(level);
    const ids: number[] = [];
    if (spawn.counts.length !== starts.length || spawn.counts.some(count => !Number.isInteger(count) || count < 0)) return { ids, failure: 'Invalid starting positions.' };
    for (const [index, point] of starts.entries()) {
      const count = spawn.counts[index];
      if (!count) continue;
      const slice = Array.from(inventories).slice(ids.length, ids.length + count);
      const placed = level.spawnMode === 'free'
        ? deployZones(sim, level, free ?? freeSpawnNodes(level, mission.defaults), [{ ...point, count, radius: formationReach(count) }], slice, occupied, true)
        : deploy(sim, 0, point, slice, `Zone ${index + 1}`, occupied, mission.region);
      ids.push(...placed.ids);
      if (placed.failure) return { ids, failure: `Zone ${index + 1} cannot fit ${count} soldiers. Reduce its troop count.` };
    }
    if (spawn.zones.length) {
      const placed = deployZones(sim, level, free ?? deploymentNodes(mission, total), spawn.zones, Array.from(inventories).slice(ids.length), occupied, true);
      return { ids: [...ids, ...placed.ids], failure: placed.failure };
    }
    return { ids };
  }
  return Array.isArray(spawn) ? deployZones(sim, level, free ?? deploymentNodes(mission, total), spawn, inventories, occupied, level.spawnMode !== 'free')
    : deploy(sim, 0, spawn, inventories, 'Player spawn', occupied, mission.region);
}

export function deployedCount(spawn: PlayerSpawn, full: number) {
  if (Array.isArray(spawn)) return zoneTotal(spawn);
  if ('counts' in spawn) return spawn.counts.reduce((sum, count) => sum + count, zoneTotal(spawn.zones));
  return full;
}

function assignedSoldiers(level: Level, army: MissionArmy, spawn: PlayerSpawn, count = deployedCount(spawn, army.soldiers.length)) {
  const zones = Array.isArray(spawn) ? spawn : 'counts' in spawn ? spawn.zones : [];
  if (zones.some(zone => zone.soldierIds !== undefined || zone.squadId !== undefined)) {
    const issue = deploymentAssignmentIssue(zones, army.soldiers); if (issue) throw new Error(issue);
    const byId = new Map(army.soldiers.map(s => [s.id, s])), explicit = new Set<number>();
    for (const zone of zones) if (zone.soldierIds !== undefined || zone.squadId !== undefined) {
      if (!Array.isArray(zone.soldierIds) || zone.soldierIds.length !== zone.count || !Number.isInteger(zone.count) || zone.count < 1)
        throw new Error('A deployment group must contain its exact soldier IDs.');
      for (const id of zone.soldierIds) {
        if (!byId.has(id) || explicit.has(id)) throw new Error('A deployed soldier must exist and belong to only one group.');
        explicit.add(id);
      }
    }
    const order = Array.isArray(spawn) ? army.soldiers : shuffled(army.soldiers.length, random(level.seed ^ 0x65de631)).map(index => army.soldiers[index]);
    const free = order.filter(s => !explicit.has(s.id));
    let cursor = 0;
    const take = (n: number) => {
      if (!Number.isInteger(n) || n < 0 || cursor + n > free.length) throw new Error('The deployment uses more soldiers than are available.');
      const picked = free.slice(cursor, cursor + n); cursor += n; return picked;
    };
    const preset = !Array.isArray(spawn) && 'counts' in spawn ? take(spawn.counts.reduce((sum, n) => sum + n, 0)) : [];
    return [...preset, ...zones.flatMap(zone => zone.soldierIds ? zone.soldierIds.map(id => byId.get(id)!) : take(zone.count))];
  }
  if (Array.isArray(spawn) || !('counts' in spawn)) return army.soldiers.slice(0, count);
  if (level.daily) return army.soldiers.slice(0,count);
  const order = shuffled(army.soldiers.length, random(level.seed ^ 0x65de631));
  return order.slice(0, count).map(index => army.soldiers[index]);
}

/** Adds the player's army to a prepared mission, which starts the battle. A prepared mission takes one army. */
export function deployArmy(mission: PreparedMission, army: MissionArmy, spawn: PlayerSpawn, ai?: MissionAi, nextTruck = 1) {
  if (isHatchSpawn(spawn)) return deployHatch(mission, army, ai, nextTruck);
  const { sim, level } = mission;
  const total = deployedCount(spawn, army.soldiers.length);
  if (!Number.isInteger(total) || total < 1) throw new Error('Deploy at least one soldier.');
  if (total > army.soldiers.length) throw new Error(`The plan deploys ${total} soldiers, but the army has only ${army.soldiers.length}.`);
  const assignedArmy = assignedSoldiers(level, army, spawn);
  const staged = stageActiveFleet(mission, army);
  const inventories = assignedArmy.map(soldier => soldier.inventory);
  const playerIds = strict(placeArmy(mission, spawn, inventories, army.soldiers.length));
  const soldiers = new Map(playerIds.map((id, index) => [id, assignedArmy[index]]));
  const byRecord = new Map(playerIds.map((id, index) => [assignedArmy[index].id, id]));
  const seated = seatReservedCrews(mission, army, soldiers, byRecord);
  for (const [id, record] of soldiers) if (seated.has(record.id)) byRecord.set(record.id, id);
  // Soldiers left out of free deployment sit the battle out; crews made only of them stay together for the next one.
  const held = army.soldiers.filter(soldier => !byRecord.has(soldier.id)), heldIds = new Set(held.map(soldier => soldier.id));
  const reserve: Reserve = { soldiers: held, crews: army.crews.filter(crew => crew.length && crew.every(id => heldIds.has(id))) };
  const carried = ownedVehicles(army), assignmentIssues = staged.warnings;
  applyRankGrants(sim, soldiers, ai?.settings ?? defaultGameSettings());
  const trucks = new Map(staged.vehicles);
  const truckIds = { next: Math.max(nextTruck, ...carried.map(truck => truck.id + 1)) };
  sim.vehicles.onDeploy = (id, team, carriedId) => { if (team === 0) {
    const persistent = carriedId ?? truckIds.next++; trucks.set(id, persistent); sim.vehicles.persistentId[sim.vehicles.byId.get(id)!] = persistent;
  } };
  if (ai) installMissionAi(sim, level, soldiers, ai, !Array.isArray(spawn) && 'counts' in spawn);
  const squadOrders = new Map<string, number[]>();
  if (ai?.settings.squadGoOrders !== false) {
    const zones = Array.isArray(spawn) ? spawn : 'zones' in spawn ? spawn.zones : [];
    // An absent flag preserves battles recorded before Go orders existed.
    for (const zone of zones) if (zone.squadId && zone.go === false) {
      const ids = (zone.soldierIds ?? []).map(id => byRecord.get(id)).filter((id): id is number => id !== undefined);
      squadOrders.set(zone.squadId, [...(squadOrders.get(zone.squadId) ?? []), ...ids]);
      for (const id of ids) sim.waitingForGo[sim.byId.get(id)!] = 1;
    }
  }
  const deployed = new Set(trucks.values());
  reserve.vehicles = carried.filter(v => !deployed.has(v.id));
  reserve.deployedVehicles = carried.filter(v => deployed.has(v.id));
  return { sim, soldiers, reserve, carried, trucks, truckIds, assignmentIssues, squadOrders };
}

/**
 * A hatch deployment (hatchSpawn): the battle starts with the player's whole army in reserve and nobody on the field. Each
 * soldier joins through a hatch jump (simulation `jump` command), takes their rank's stats and AI as they land, and is
 * tracked by MissionAttempt from reserve to the air to the field. Active chassis are already on the field when the
 * cockpit opens, and saved crew preferences leave every soldier available in the reserve.
 */
function deployHatch(mission: PreparedMission, army: MissionArmy, ai: MissionAi | undefined, nextTruck: number) {
  const { sim, level } = mission;
  const soldiers = new Map<number, MissionSoldier>();
  const staged = stageActiveFleet(mission, army), trucks = new Map(staged.vehicles);
  const seated = seatReservedCrews(mission, army, soldiers, new Map());
  const reserve: Reserve = { soldiers: army.soldiers.filter(soldier => !seated.has(soldier.id)), crews: army.crews.filter(crew => crew.length && !crew.some(id => seated.has(id))) };
  const carried = ownedVehicles(army);
  const truckIds = { next: Math.max(nextTruck, ...carried.map(truck => truck.id + 1)) };
  sim.vehicles.onDeploy = (id, team, carriedId) => { if (team === 0) {
    const persistent = carriedId ?? truckIds.next++; trucks.set(id, persistent); sim.vehicles.persistentId[sim.vehicles.byId.get(id)!] = persistent;
  } };
  // The AI's arrival hook replaces configureDrop, so it goes first and the rank grants wrap it.
  if (ai) installMissionAi(sim, level, soldiers, ai, true);
  applyRankGrants(sim, soldiers, ai?.settings ?? defaultGameSettings());
  sim.jumps.open = reserve.soldiers.length > 0;
  const deployed = new Set(staged.vehicles.values());
  reserve.vehicles = carried.filter(v => !deployed.has(v.id));
  reserve.deployedVehicles = carried.filter(v => deployed.has(v.id));
  return { sim, soldiers, reserve, carried, trucks, truckIds, assignmentIssues: staged.warnings, squadOrders: new Map<string, number[]>() };
}

/** `defaults` are the saved tuning defaults (content/tuning-defaults.json); without them the battle uses DEFAULT_TUNING. */
export function createMission(level: Level, army: MissionArmy, spawn: PlayerSpawn, ai?: MissionAi, defaults: TuningDefaults = {}) {
  return deployArmy(prepareMission(level, defaults, ai?.settings), army, spawn, ai);
}

/** A removable deployment placement: preset starting position `index` (spawn.counts) or spawn zone `index`. */
export interface PreviewPlacement { kind: 'start' | 'zone'; index: number; simIds: readonly number[] }

/**
 * Shows the player's army standing where a spawn would put it, on a prepared mission's simulation, before the battle.
 * Each `show` replaces the last one. Soldiers that do not fit are left out. Use a separate prepared mission for the
 * battle itself: previews use up the simulation's random draws.
 */
export class ArmyPreview {
  private ids: number[] = [];
  private free?: ReturnType<typeof freeSpawnNodes>;
  private placed: PreviewPlacement[] = [];
  /** Shown soldier ID → their army record. */
  readonly records = new Map<number, MissionSoldier>();
  /**
   * Each removable placement shown (populated preset starting positions, then spawn zones, by their index in the spawn)
   * with the simulation IDs of the soldiers it placed. Simulation IDs locate soldiers in `mission.sim`; `records` maps them
   * to persistent roster IDs.
   */
  get placements(): readonly PreviewPlacement[] { return this.placed; }
  failure?: string;
  readonly mission: PreparedMission;
  readonly army: MissionArmy;
  constructor(mission: PreparedMission, army: MissionArmy) { this.mission = mission; this.army = army; }
  /** Free deployment ground for this mission, computed once. */
  get freeNodes() { return this.free ??= deploymentNodes(this.mission, this.army.soldiers.length); }
  show(spawn: PlayerSpawn) {
    this.clear();
    const soldiers = assignedSoldiers(this.mission.level, this.army, spawn);
    const usesZones = Array.isArray(spawn) || 'counts' in spawn && (this.mission.level.spawnMode === 'free' || spawn.zones.length > 0);
    const placement = placeArmy(this.mission, spawn, soldiers.map(soldier => soldier.inventory), this.army.soldiers.length, usesZones ? this.freeNodes : undefined);
    this.ids = placement.ids;
    this.failure = placement.failure;
    this.ids.forEach((id, index) => this.records.set(id, soldiers[index]));
    // placeArmy fills preset starts, then zones, each in order, so its IDs split by planned counts.
    let cursor = 0;
    const take = (kind: PreviewPlacement['kind'], index: number, count: number) => {
      const simIds = this.ids.slice(cursor, cursor + count); cursor += simIds.length;
      this.placed.push({ kind, index, simIds });
    };
    if (!Array.isArray(spawn) && 'counts' in spawn) spawn.counts.forEach((count, index) => { if (count > 0) take('start', index, count); });
    const zones = Array.isArray(spawn) ? spawn : 'counts' in spawn ? spawn.zones : [];
    zones.forEach((zone, index) => take('zone', index, zone.count));
    return this.ids.length;
  }
  /** Appends as many of the next soldiers as fit, leaving existing assignments in place. */
  placeTapGroup(spawn: CountedSpawn | SpawnZone[], point: GroundPoint | null): SpawnZone | string {
    const { mission, army } = this, { level, sim } = mission;
    const zones = Array.isArray(spawn) ? spawn : spawn.zones;
    if (zones.some(zone => zone.soldierIds !== undefined)) {
      const used = new Set([...this.records.values()].map(s => s.id));
      return this.placeIdentifiedGroup(Array.isArray(spawn) ? { counts: startPositions(level).map(() => 0), zones: spawn } : spawn, point,
        army.soldiers.filter(s => !used.has(s.id)).slice(0, JUST_TAP.deploymentCount).map(s => s.id), undefined, true);
    }
    const previous = deployedCount(spawn, army.soldiers.length), count = Math.min(JUST_TAP.deploymentCount, army.soldiers.length - previous);
    if (count <= 0) return 'All soldiers are assigned.';
    if (this.failure) return this.failure;
    if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.z) || !sim.collision.static.canOccupy(point.x, point.z, sim.tuning.radius)) return 'Tap open ground to deploy.';
    if (insideClearance(level, point.x, point.z)) return 'Choose ground outside the enemy formations.';
    if (level.spawnMode !== 'free') {
      const nav = sim.navigation!, node = nav.nodeAt(point.x, point.z);
      if (!presetDeployment(mission, army.soldiers.length)(point.x, point.z, nav.regions[node])) return 'Tap inside a starting position.';
    }
    const zone = { x: (point.x / (level.width / 2) + 1) * 50, z: (point.z / (level.length / 2) + 1) * 50, radius: formationReach(count), count };
    const center = toWorld(level, zone), occupied = new Set(mission.occupied);
    const nearby = nearestSpawnNodes(this.freeNodes, center.x, center.z, zone.radius, occupied);
    const soldiers = assignedSoldiers(level, army, spawn, previous + count).slice(previous);
    const { ids } = placeOn(sim, 0, nearby, soldiers.map(soldier => soldier.inventory), occupied, '');
    if (!ids.length) return 'No room for soldiers here.';
    ids.forEach((id, index) => { this.ids.push(id); this.records.set(id, soldiers[index]); });
    this.placed.push({ kind: 'zone', index: zones.length, simIds: ids });
    return { ...zone, count: ids.length };
  }
  /** Exact saved recipients, shared by named squads and unassigned troop taps. No partial squad placements. */
  placeIdentifiedGroup(spawn: CountedSpawn, point: GroundPoint | null, soldierIds: number[], squadId?: string, partial = false): SpawnZone | string {
    const { mission } = this, { level, sim } = mission;
    if (this.failure) return this.failure;
    const living = new Set(this.army.soldiers.map(s => s.id)), placed = new Set([...this.records.values()].map(s => s.id));
    if (!soldierIds.length) return 'No unassigned soldiers remain. Choose a squad to deploy.';
    if (new Set(soldierIds).size !== soldierIds.length || soldierIds.some(id => !living.has(id) || placed.has(id))) return 'These soldiers are already deployed or no longer available.';
    if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.z) || !sim.collision.static.canOccupy(point.x, point.z, sim.tuning.radius)) return 'Tap open ground to deploy.';
    if (insideClearance(level, point.x, point.z)) return 'Choose ground outside the enemy formations.';
    if (level.spawnMode !== 'free') {
      const nav = sim.navigation!, node = nav.nodeAt(point.x, point.z);
      if (!presetDeployment(mission, this.army.soldiers.length)(point.x, point.z, nav.regions[node])) return 'Tap inside a starting position.';
    }
    const occupied = new Set(mission.occupied);
    for (const id of this.ids) { const i = sim.byId.get(id); if (i !== undefined) occupied.add(sim.navigation!.nodeAt(sim.x[i], sim.z[i])); }
    const radius = formationReach(soldierIds.length), available = nearestSpawnNodes(this.freeNodes, point.x, point.z, radius, occupied).length;
    if (!available || !partial && available < soldierIds.length) return 'Not enough room for this group. Choose another spot.';
    const members = soldierIds.slice(0, partial ? Math.min(soldierIds.length, available) : soldierIds.length);
    const zone: SpawnZone = { x: (point.x / (level.width / 2) + 1) * 50, z: (point.z / (level.length / 2) + 1) * 50,
      radius, count: members.length, soldierIds: members, ...(squadId ? { squadId } : {}) };
    const candidate = { counts: [...spawn.counts], zones: [...spawn.zones, zone] };
    try {
      this.show(candidate);
      if (!this.failure && this.records.size === deployedCount(candidate, this.army.soldiers.length)) return zone;
      const message = this.failure ?? 'Not enough room for this group. Choose another spot.';
      this.show(spawn); return message;
    } catch (reason) { this.show(spawn); return reason instanceof Error ? reason.message : 'This group could not be deployed.'; }
  }
  clear() {
    const { sim } = this.mission;
    for (const id of this.ids) { const slot = sim.byId.get(id); if (slot !== undefined) sim.withdraw(slot); }
    this.ids = []; this.records.clear(); this.placed = [];
  }
}

/** Player soldiers take their rank's stats at deployment, and reinforcements as they land. Enemies keep the base stats. */
function applyRankGrants(sim: BattleSimulation, records: Map<number, MissionSoldier>, settings: GameSettings) {
  for (const [id, record] of records) {
    const slot = sim.byId.get(id);
    if (slot !== undefined) {
      const grants = rankGrants(settings, record.level, specialtyOf(record));
      sim.vehicles.crewRank[slot] = grants.rank; sim.setSoldierStats(slot, grants.stats);
    }
  }
  const configure = sim.configureDrop;
  sim.configureDrop = (slot, drop) => {
    configure?.(slot, drop);
    if (drop.rank !== undefined) sim.vehicles.crewRank[slot] = clampRank(settings, drop.rank);
    if (drop.team === 0 && drop.rank !== undefined) sim.setSoldierStats(slot, rankGrants(settings, drop.rank, specialtyOf({ id: drop.tag, specialty: drop.specialty })).stats);
  };
}

function installMissionAi(sim: BattleSimulation, level: Level, records: Map<number, MissionSoldier>, { settings, model }: MissionAi, arrivals: boolean) {
  const { profiles } = settings;
  const ready: SoldierAi[] = profiles.map(p => { const m = p.model ? model(p.model, p.skills) : null; return { model: m, skills: !!m && p.skills }; });
  const index = (id: string | undefined) => profiles.indexOf(profileById(settings, id));
  const enemy = index(level.enemyProfile), lowest = index(settings.ranks[0].profile);
  installSoldierAi(sim, ready, slot => {
    const record = sim.team[slot] === 0 ? records.get(sim.id[slot]) : undefined;
    return record ? index(rankProfile(settings, record.level)) : sim.team[slot] === 0 ? lowest : enemy;
  }, [lowest, enemy], arrivals ? drop => drop.team === 0 ? index(rankProfile(settings, drop.rank ?? 1)) : enemy : undefined);
}

/**
 * Survivors are promoted one rank, up to the settings' rank cap. Soldiers beamed out by a teleport return unpromoted, as
 * does the reserve (soldiers not deployed). `records` must include reinforcements that landed mid-battle.
 */
export function missionResult(sim: BattleSimulation, records: Map<number, MissionSoldier>, credits: number, defeated: number, spent: number, settings = defaultGameSettings(), reserve: Reserve = { soldiers: [], crews: [] }): MissionResult {
  if (sim.result === 'running') throw new Error('This battle has not ended.');
  if (sim.battleAssets) {
    const returnees = [...records].flatMap(([battleId, record]) => {
      const slot = sim.byId.get(battleId), evacuated = sim.abilities.evacuated.find(s => s.id === battleId);
      if (evacuated) return [{ battleId, soldier: { ...record, inventory: evacuated.inventory } }];
      if (slot === undefined || sim.hp[slot] <= 0) return [];
      return [{ battleId, soldier: { ...record, level: promotedLevel(record.level, rankCap(settings)), inventory: sim.inventory[slot] } }];
    });
    const deployed = new Map<number, number>();
    for (const [id, v] of sim.vehicles.byId) {
      if (sim.vehicles.origin[v] === 'owned' || sim.vehicles.origin[v] === 'bought' && sim.vehicles.team[v] === 0) deployed.set(id, sim.vehicles.persistentId[v]);
    }
    const inventory = reserve.vehicles ?? [];
    const carried = [...inventory, ...reserve.deployedVehicles ?? []];
    const recovered = settleBattleAssets(sim, returnees, reserve.soldiers, carried, deployed,
      Math.max(1, ...[...deployed.values(), ...carried.map(v => v.id)].map(id => id + 1)), sim.result === 'plutonians', false);
    return { outcome: sim.result, army: withVehicles({ soldiers: recovered.soldiers, crews: [], credits }, recovered.vehicles), defeated, spent,
      nextTruck: recovered.nextId, stockRecovery: recovered.stock, acquired: recovered.acquired };
  }
  const outcome = sim.result, soldiers: MissionSoldier[] = [], trucks = new Map<number, number[]>();
  for (const [id, record] of records) {
    const slot = sim.byId.get(id);
    if (slot === undefined || sim.hp[slot] <= 0) continue;
    soldiers.push({ ...record, level: promotedLevel(record.level, rankCap(settings)), inventory: sim.inventory[slot] });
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
  const vehicles: OwnedVehicle[] = [...trucks].map(([v, crew]) => ({ id: sim.vehicles.persistentId[v], team: 0, type: vehicleKeyOf(sim.vehicles.type[v]), crew }));
  const typed = vehicles.some(v => vehicleTypeId(v) !== TRUCK_TYPE) || reserve.vehicles?.some(v => vehicleTypeId(v) !== TRUCK_TYPE);
  const army = { soldiers: [...soldiers, ...reserve.soldiers], crews: [...trucks.values(), ...reserve.crews], credits };
  return { outcome, army: typed ? withVehicles(army, [...vehicles, ...(reserve.vehicles ?? [])]) : army, defeated, spent };
}
