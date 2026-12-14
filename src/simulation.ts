import { nearestWorldTarget, fireWorldTarget, resolveTarget } from './world-targets.ts';
import { BattleAssets } from './battle-assets.ts';
import { AssetSeeking } from './asset-seeking.ts';
import type { WeaponRackPlacement } from './content.ts';
import { isWalker, WALKER, WALKER_TYPE, DRIVER } from './vehicle-types.ts';
import { CONFIG, NO_WEAPON, WEAPON_ID, WEAPONS, type Weapon } from './config.ts';
import { DEFAULT_TUNING, TUNING, deploymentError, validValue, type TuningValues } from './tuning.ts';
import { ARMY_ITEMS, JUMPJET_SLOT, copyEquipment, defaultEquipment, equipmentPercent, recipientCount, validateEquipment, type EquipmentSettings } from './equipment.ts';
import { random } from './random.ts';
import { Terrain } from './terrain.ts';
import { Navigation } from './navigation.ts';
import { BattleCollision, BlastContacts, COVER, SOLDIER, VEHICLE, WALL, WorldHit } from './world-collision.ts';
import { EXPLOSION_LOOK, ExplosionEvents, validExplosion, type Explosion } from './explosions.ts';
import { Rockets, SmokeEvents } from './rockets.ts';
import { Projectiles, PROJECTILE_RADIUS, ballisticsFor, coneAngle, estimatedHitFraction, interceptTime, projectileTravelRange, spreadDirection } from './projectiles.ts';
import { Jumpjets } from './jumpjets.ts';
import { SpatialGrid } from './spatial-grid.ts';
import { VehicleFleet, type Wreck } from './vehicles.ts';
import { KILL_CAUSE } from './kill-cause.ts';
import { groundType, turretByEffect, VEHICLE_TYPES, type VehicleTurret } from './vehicle-types.ts';
import { ABILITY, ABILITY_TUNING, AbilityZones, PLASMA, castRadius, ZONE_ACTIVE, ZONE_DONE, ZONE_FAILED, ZONE_FREE, ZONE_LINGER, ZONE_PENDING, type AbilityId, type DropSoldier } from './abilities.ts';
import type { CoverAnchor } from './cover.ts';
import { HatchJumps, type Jump } from './hatch-jumps.ts';
import { CRATER_SMOKE, biomeById, type CraterSmoke } from './biomes.ts';
import { BASE_STATS, type SoldierStats } from './progression.ts';
import { COVER_APPROACH, COVER_HIDE, COVER_HOLD_TICKS, COVER_PEEK, COVER_RELEASE, IntentBuffer, MOVE, type InfantryController, type InfantryObserver } from './ai/intent.ts';
export { random } from './random.ts';
export { SpatialGrid } from './spatial-grid.ts';

/** Cached sight refresh guides movement. Every launch rechecks its lane; damage uses swept projectile contacts. */
const SIGHT_INTERVAL = 0.12;
const ROCKET_BIT = 1 << WEAPON_ID.rocket;
const SNIPER_BIT = 1 << WEAPON_ID.sniper;
/** Snipers aim for enemies this far inside their reach: beyond the rifles' fight, with room before the target walks out. */
const SNIPER_IDEAL_MARGIN = 2;
/** ...unless an enemy is within this much of its own reach of the sniper: then the sniper shoots the nearest threat. */
const SNIPER_THREAT_MARGIN = 3;
/** A due shot that cannot fire (no target, out of reach, lane blocked) is retried this many ticks later. */
const FIRE_RETRY_TICKS = 3;
/** Seconds a model soldier stands blocked before it may squeeze past allies walking head-on into it. */
const SQUEEZE_AFTER = 0.5;
/** `skills` value for a soldier trained in every weapon. */
export const ALL_SKILLS = 0xff;
/** Rocket aim points above the target's feet, lowest first: a low miss still lands at his feet. */
const ROCKET_AIM = [0.12, 0.4, 0.7];
/** Points on a standing target a bolt is aimed at, in order (scaled by the target's stature). */
const BOLT_AIM = [0.7, 0.95, 0.4];
/** A peek's shot must clear cover and ground this far (u) from the muzzle across its whole cone: centre and edges. */
const CONE_NEAR = 2.5;
/** Crouching lowers the body from 1.12 to 0.65 u, over CROUCH_TIME seconds. */
export const CROUCH_DROP = 0.47, CROUCH_TIME = 0.15;
/** Cover timing (seconds): least time hidden between peeks; peek this long before the weapon is ready; a peek with a
 * shot ends once the cooldown left exceeds PEEK_HIDE_COOLDOWN (a slow weapon) or PEEK_MIN after its first shot (a fast
 * one fires a burst); a peek ends by PEEK_MAX after its first shot (+ PEEK_STEP when stepping out to the side).
 * COVER_ARRIVE (u) counts as being at the hide or peek point; COVER_VIA (u) as having passed an approach corner. */
const MIN_HIDE = 0.3, PEEK_LEAD = 0.15, PEEK_HIDE_COOLDOWN = 0.5, PEEK_MIN = 2, PEEK_MAX = 2.3, PEEK_STEP = 0.5, COVER_ARRIVE = 0.15, COVER_VIA = 0.35;
/** fitPeek: crouch and distance steps of its scans, and the margin added past the first pose that sees the target. */
const PEEK_FIT_STEP = 0.05, PEEK_MARGIN = 0.1, LEAN_FIT_STEP = 0.05, LEAN_MARGIN = 0.06;
/** Rockets that hit nothing detonate after this multiple of rocket range. */
const ROCKET_FUSE = 1.5;
const WRECKS_PER_TICK = 8;

export type Team = 0 | 1;
export type Outcome = 'running' | 'plutonians' | 'sectoids' | 'draw';
/** Source is a stable simulation soldier ID, -1 for an ability, or 0 for an unattributed effect. */
/** `weapon`: the KILL_CAUSE of the killing damage (see kill-cause.ts), recorded with the damage. */
export interface Casualty { id: number; team: Team; source: number; resolution: number; inventory: number; weapon: number }
export interface RetiredCorpse {
  readonly id: number;
  readonly at: number;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly velocityY: number;
  readonly yaw: number;
  readonly fallOffset: number;
  readonly roll: number;
  readonly aimPitch: number;
  readonly radius: number;
  readonly team: Team;
  readonly weapon: number;
}

export type Command =
  | { type: 'squadGo'; ids: readonly number[] }
  | { type: 'spawn'; team: Team; x: number; z: number; weapon?: number }
  | { type: 'equip'; ids: readonly number[]; weapon: number }
  /** Adds an inventory item to each listed soldier. The slot can be a weapon or Jumpjets. */
  | { type: 'upgrade'; ids: readonly number[]; weapon: number }
  /** Adds a weapon to every living soldier of `team` within `radius` (ground distance) of x/z. */
  | { type: 'upgradeArea'; team: Team; x: number; z: number; radius: number; weapon: number }
  /** Team mask: bit 0 = Plutonians, bit 1 = Sectoids. Solo is used by the sparse benchmark. */
  /**
   * `limit` caps how many trucks the deployment may place (missions charge for each). `vehicle` is the ground vehicle
   * type id (src/vehicle-types.ts), a truck when absent.
   */
  | { type: 'deployVehicles'; vehicle: number; teams: number; x: number; z: number; radius: number; solo?: boolean; limit?: number }
  | { type: 'deployVehicleCrew'; vehicle: number; ids: readonly number[] }
  | { type: 'deployTrucks'; teams: number; x: number; z: number; radius: number; solo?: boolean; limit?: number; vehicle?: number }
  /** Assigns one ground vehicle (a truck unless `vehicle` says otherwise) to the listed crew, in seat order. */
  | { type: 'deployTruckCrew'; ids: readonly number[]; vehicle?: number }
  | { type: 'deployWalkerCrew'; ids: readonly number[] }
  | { type: 'deployWalkers'; teams: number; x: number; z: number; radius: number; limit?: number }
  /**
   * Casts a player ability for the caster `teams` (mask, as above). Rejected while that ability cools down for any caster
   * team. `drop` lists reinforcement pod passengers, in landing order. `strength` overrides total plasma damage or smoke duration.
   */
  | { type: 'ability'; ability: AbilityId; teams: number; x: number; z: number; radius: number; drop?: readonly DropSoldier[]; strength?: number }
  /**
   * One soldier jumps from the dropship's hatch (hatch-jumps.ts) and lands at x/z after `flight` seconds. `bought` is the
   * inventory slot the player paid for on this jump (already in `drop.inventory`), for the client's accounts.
   */
  | { type: 'jump'; drop: DropSoldier; x: number; z: number; flight: number; bought?: number }
  /** Whether the player can still send someone from the hatch: while open, an empty field is not a defeat. */
  | { type: 'hatch'; open: boolean }
  | ({ type: 'explode' } & Explosion);

/** Vehicle identity for new commands and saved legacy commands; undefined for other inputs. */
export function deploymentVehicle(command: Command) {
  if (command.type === 'deployWalkers' || command.type === 'deployWalkerCrew') return WALKER_TYPE;
  if (command.type === 'deployTrucks' || command.type === 'deployTruckCrew') return groundType(command.vehicle);
  if (command.type === 'deployVehicles' || command.type === 'deployVehicleCrew') return command.vehicle;
  return undefined;
}

/** Bounded cosmetic event buffer: overwriting effects never changes combat. */
export class ShotEvents {
  readonly capacity = CONFIG.maxEffects;
  readonly x = new Float32Array(this.capacity);
  readonly z = new Float32Array(this.capacity);
  readonly y = new Float32Array(this.capacity);
  readonly endX = new Float32Array(this.capacity);
  readonly endZ = new Float32Array(this.capacity);
  readonly endY = new Float32Array(this.capacity);
  readonly team = new Uint8Array(this.capacity);
  readonly weapon = new Uint8Array(this.capacity);
  readonly kind = new Uint8Array(this.capacity);
  readonly at = new Float64Array(this.capacity).fill(-Infinity);
  cursor = 0;
  emit(x: number, z: number, endX: number, endZ: number, team: Team, at: number, y = 0.7, endY = y, weapon = 0, kind = 0) {
    const i = this.cursor++ % this.capacity;
    this.x[i] = x; this.z[i] = z; this.endX[i] = endX; this.endZ[i] = endZ; this.team[i] = team; this.at[i] = at;
    this.y[i] = y; this.endY[i] = endY; this.weapon[i] = weapon; this.kind[i] = kind;
  }
}

/** Bounded combat notifications, independent of damage and visual effect pools. */
export type CombatSoundKind = 'shot' | 'impact' | 'hit' | 'death' | 'explosion';

export class CombatEvents {
  readonly capacity = 2048;
  readonly kind: CombatSoundKind[] = new Array(this.capacity).fill('shot');
  readonly team = new Uint8Array(this.capacity);
  readonly weapon = new Uint8Array(this.capacity);
  readonly soldier = new Uint32Array(this.capacity);
  readonly x = new Float32Array(this.capacity);
  readonly y = new Float32Array(this.capacity);
  readonly z = new Float32Array(this.capacity);
  readonly at = new Float64Array(this.capacity);
  cursor = 0;
  emit(kind: CombatSoundKind, team: Team, at: number, x: number, y: number, z: number, weapon = 0, soldier = 0) {
    const i = this.cursor++ % this.capacity;
    this.kind[i] = kind; this.team[i] = team; this.at[i] = at;
    this.x[i] = x; this.y[i] = y; this.z[i] = z; this.weapon[i] = weapon; this.soldier[i] = soldier;
  }
}

export class BattleSimulation {
  readonly capacity: number;
  readonly x: Float64Array;
  readonly z: Float64Array;
  readonly y: Float64Array;
  readonly previousY: Float64Array;
  readonly aimPitch: Float32Array;
  readonly visible: Uint8Array;
  readonly terrain: Terrain;
  navigation: Navigation | null;
  private readonly goals: Int32Array[];
  private readonly goalCounts = new Uint16Array(2);
  /** Cells of each team's soldiers that barely moved since the last field rebuild: the piles the field should route around. */
  private readonly congested: Int32Array[];
  private readonly congestedCounts = new Uint16Array(2);
  /** Position at the last field rebuild, for the stationary test above. */
  private readonly rebuildX: Float64Array;
  private readonly rebuildZ: Float64Array;
  private readonly lastProgress: Float64Array;
  private readonly avoidanceX: Float64Array;
  private readonly avoidanceZ: Float64Array;
  private readonly nextRetarget: Float64Array;
  /** Next cached line-of-sight refresh on the current target; independent of the (slower) search cadence. */
  private readonly nextSight: Float64Array;
  /** Until this time a soldier whose target just died holds position before picking another. */
  private readonly reactUntil: Float64Array;
  /** Until this time a soldier whose every move attempt failed waits instead of retrying. */
  private readonly moveRetryAt: Float64Array;
  private readonly detourCos = new Float64Array(6);
  private readonly detourSin = new Float64Array(6);
  // Flanking: progress anchors detect soldiers pinned behind their own line;
  // a committed waypoint beyond the line edge carries them around it.
  private readonly anchorX: Float32Array;
  private readonly anchorZ: Float32Array;
  private readonly anchorTime: Float64Array;
  private readonly flankX: Float32Array;
  private readonly flankZ: Float32Array;
  private readonly flankUntil: Float64Array;
  private readonly flankTries: Uint8Array;
  /** 0 = normal pursuit, 1 = flanking around the line edge, 2 = backing off to find space, 3 = sidestepping a friendly in the line of fire. */
  readonly flankState: Uint8Array;
  /** Until this time a soldier whose shot was blocked by an ally does not count as engaged. */
  readonly blockedUntil: Float64Array;
  private readonly engaged: Uint8Array;
  // Per-team line frame: forward axis toward the enemy, lateral extent and depth of the line.
  private readonly lineForwardX = new Float64Array(2);
  private readonly lineForwardZ = new Float64Array(2);
  private readonly lineMin = new Float64Array(2);
  private readonly lineMax = new Float64Array(2);
  private readonly lineDepth = new Float64Array(2);
  private flankBudget = 0;
  private flankDirX = 0;
  private flankDirZ = 0;
  private flankDistance = 0;
  totalFlanks = 0;
  readonly velocityX: Float64Array;
  readonly velocityY: Float64Array;
  readonly velocityZ: Float64Array;
  readonly grounded: Uint8Array;
  readonly previousX: Float64Array;
  readonly previousZ: Float64Array;
  readonly hp: Float32Array;
  /** Per-soldier stat multipliers (progression.ts): shot cone narrowing, walking speed and maximum health. 1 = base. */
  readonly aimScale: Float64Array;
  readonly speedScale: Float64Array;
  readonly healthScale: Float64Array;
  /** Game Settings movement speed (GameSettings.movementSpeed): every soldier, walker and vehicle speed is multiplied by it. 1 = base. */
  movementScale = 1;
  readonly radius: Float32Array;
  readonly team: Uint8Array;
  readonly weapon: Uint8Array;
  readonly inventory: Uint32Array;
  /** Weapons each soldier is trained in (bit per WEAPON_ID). Read by model skills (ai/skills); the game itself ignores it. */
  readonly skills: Uint8Array;
  /** Incremented whenever a soldier receives an upgrade; renderers watch it for feedback. */
  readonly upgrades: Uint16Array;
  /** Most recent weapon given to each soldier by an upgrade. */
  readonly upgradeWeapon: Uint8Array;
  readonly equipment: EquipmentSettings;
  readonly id: Uint32Array;
  readonly target: Uint32Array;
  readonly facing: Float32Array;
  readonly lastHit: Float64Array;
  readonly lastFire: Float64Array;
  readonly diedAt: Float64Array;
  readonly deathFallOffset: Float32Array;
  readonly deathRoll: Float32Array;
  readonly pendingCorpse: Uint8Array;
  /** Ring of final physics poses. The renderer can consume several retirements between frames. */
  readonly retiredCorpses: RetiredCorpse[] = [];
  retiredCorpseCount = 0;
  readonly nextFire: Float64Array;
  readonly nextSearch: Float64Array;
  readonly moving: Uint8Array;
  readonly pendingDamage: Float32Array;
  private readonly damageContacts = new Map<number, { x: number; y: number; z: number }>();
  readonly detourSide: Int8Array;
  readonly tuning: TuningValues;
  readonly rifle: { name: string; range: number; damage: number; interval: number };
  /** Live rocket launcher stats (range from tuning). Its damage is the blast damage, shown for reference. */
  readonly rocket: Weapon;
  readonly rockets = new Rockets();
  readonly projectiles = new Projectiles();
  readonly aimYaw: Float64Array;
  readonly aimElevation: Float64Array;
  readonly aimTarget: Uint32Array;
  readonly aimHeight: Float64Array;
  readonly aimTick: Int32Array;
  readonly aimStill: Float64Array;
  /** Stance, 0 = standing .. 1 = crouched (body height and muzzle scale with it; see `stature`). Only cover plans crouch. */
  readonly crouch: Float32Array;
  /** Cover peeks (v7 cover plans only; 0 otherwise): eye and muzzle offset beside the body while leaning round an
   * edge, and 1 while rising over low cover with the eye at the top of the head (muzzle at 0.95 x stature). */
  readonly leanX: Float32Array; readonly leanZ: Float32Array; readonly lift: Uint8Array;
  /** Crouch the current peek stops at (0 = standing; part way while rising over low cover). */
  readonly peekCrouch: Float32Array;
  /** The current peek's pose, fitted to its target (see fitPeek): target id (0 = not fitted yet), where a side peek
   * stops, and the crouch a peek over low cover rises to. */
  readonly peekFor: Uint32Array; readonly fitX: Float64Array; readonly fitZ: Float64Array; readonly fitCrouch: Float32Array;
  readonly shotOrdinal: Uint32Array;
  totalProjectileHits = 0;
  totalProjectileImpacts = 0;
  /** Bolts from a soldier holding a cover slot that hit cover within CONE_NEAR of the muzzle (its own cover, nearly always). */
  totalOwnCoverHits = 0;
  /** Peek shots held because the cone would clip the cover near the muzzle. */
  totalPeekHolds = 0;
  private readonly shotDirection = { x: 0, y: 0, z: 1 };
  readonly smoke = new SmokeEvents();
  totalRockets = 0;
  droppedRockets = 0;
  readonly byId = new Map<number, number>();
  readonly commands: Command[] = [];
  readonly grid: SpatialGrid;
  readonly vehicles: VehicleFleet;
  /** Every collision query of this battle (see world-collision.md). */
  readonly collision: BattleCollision;
  readonly jumpjets: Jumpjets;
  readonly shots = new ShotEvents();
  readonly events = new CombatEvents();
  readonly explosions = new ExplosionEvents();
  readonly alive = new Uint16Array(2);
  readonly rng: () => number;
  private readonly steeringRng: () => number;
  /** Jitter for decision timing (search cadence, reactions, retries); separate so it never shifts other streams. */
  private readonly aiRng: () => number;
  private readonly corpseRng: () => number;
  private retainedDeathInGroup = 0;
  readonly centerX = new Float64Array(2);
  readonly centerZ = new Float64Array(2);
  time = 0;
  tick = 0;
  used = 0;
  nextId = 1;
  totalShots = 0;
  totalUpgrades = 0;
  totalDeaths = 0;
  result: Outcome = 'running';
  weaponsEnabled = true;
  /** Allies stop shots; a blocked shooter holds fire and sidesteps for a clear lane. */
  friendlyBlocking = true;
  totalBlockedShots = 0;
  totalSidesteps = 0;
  rejectedSpawns = 0;
  rejectedExplosions = 0;
  totalExplosions = 0;
  explosionCandidates = 0;
  collisionChecks = 0;
  activeBodies = 0;
  airborne = 0;
  endedAt = Infinity;
  /**
   * Optional infantry controller (src/ai). It decides for on-foot soldiers whose `controlled` flag is set;
   * everyone else, and every truck crew, keeps the built-in behaviour. Null = the built-in behaviour for all.
   */
  infantryController: InfantryController | null = null;
  infantryObserver: InfantryObserver | null = null;
  /** Team bitmask (bit 0 = Plutonians, bit 1 = Sectoids): soldiers spawned on these teams start controlled. */
  controlledTeams = 0;
  /** Team bitmask: soldiers spawned on these teams start trained in every weapon (`skills` = ALL_SKILLS). */
  skillTeams = 0;
  readonly controlled: Uint8Array;
  readonly waitingForGo: Uint8Array;
  readonly intents: IntentBuffer;
  /** Ability zones, cooldowns and the per-soldier smoke and slow marks they leave. */
  readonly abilities: AbilityZones;
  /** Soldiers jumping from the dropship's hatch: in the air, landed, and whether more may come (hatch-jumps.ts). */
  readonly jumps = new HatchJumps();
  /** A hatch jump was accepted: the soldier has left the ship. */
  jumpAccepted?: (jump: Jump) => void;
  totalDecisions = 0;
  /** Slot of the soldier whose rocket is exploding, for hit attribution (-1 otherwise). */
  private blastOwner = -1;
  private damageSource = 0;
  /** KILL_CAUSE of the blast being resolved, beside damageSource (bookkeeping only). */
  private damageWeapon: number = KILL_CAUSE.unknown;
  private damageResolution = 0;
  private lethalSource = new Int32Array(0);
  private lethalWeapon = new Uint8Array(0);
  private lethalResolution = new Uint32Array(0);
  private lastResolution = [0, 0];
  private trackCasualties = false;
  readonly casualties: Casualty[] = [];
  rocketSpent?: (id: number) => void;
  battleAssets?: BattleAssets;
  assetSeeking?: AssetSeeking;
  enableBattleAssets(racks: readonly WeaponRackPlacement[] = []) {
    this.assetSeeking ??= new AssetSeeking(this);
    return this.battleAssets ??= new BattleAssets(this, racks);
  }
  spendRocket(i: number) {
    if (!(this.inventory[i] & ROCKET_BIT)) return;
    this.inventory[i] &= ~ROCKET_BIT;
    this.battleAssets?.spendRocket(this.id[i], this.team[i]);
    this.rocketSpent?.(this.id[i]);
  }
  upgraded?: (id: number, weapon: number) => void;
  abilityAccepted?: (id: number, command: Extract<Command, { type: 'ability' }>) => void;
  configureDrop?: (slot: number, drop: DropSoldier) => void;
  allowCommand?: (command: Command) => boolean;

  enableCasualtyTracking() {
    this.trackCasualties = true;
    this.lethalSource = new Int32Array(this.hp.length);
    this.lethalWeapon = new Uint8Array(this.hp.length);
    this.lethalResolution = new Uint32Array(this.hp.length);
  }

  get mutualWipe() {
    return this.result === 'draw' && this.lastResolution[0] !== 0 && this.lastResolution[0] === this.lastResolution[1];
  }
  get battleTime() { return Math.min(this.time, this.endedAt); }
  // Shared query scratch: all queries are synchronous.
  private nearestSlot = -1;
  private nearestDistance = Infinity;
  private nearestVisible = false;
  private readonly candidates = new Int32Array(4);
  private readonly candidateDistances = new Float64Array(4);
  constructor(perTeam = CONFIG.defaultPerTeam as number, seed = CONFIG.seed as number, capacity = CONFIG.capacity as number, tuning?: TuningValues, terrain?: Terrain, navigation?: Navigation, equipment: EquipmentSettings = defaultEquipment(), extraChassis = 0) {
    if (!validateEquipment(equipment)) throw new Error('Equipment percentages must be whole numbers from 0 to 100 for both armies.');
    this.equipment = copyEquipment(equipment);
    this.tuning = { ...DEFAULT_TUNING, ...tuning, count: perTeam, seed, columns: tuning?.columns ?? Math.max(1, Math.ceil(Math.sqrt(perTeam))) };
    const error = perTeam === 0 ? null : deploymentError(this.tuning);
    if (error) throw new Error(error);
    this.rifle = { ...WEAPONS[0], range: this.tuning.range, damage: this.tuning.damage, interval: this.tuning.fireInterval };
    this.rocket = { ...WEAPONS[WEAPON_ID.rocket], range: this.tuning.rocketRange, damage: this.tuning.rocketDamage };
    this.capacity = capacity;
    this.terrain = terrain?.cover.objects.length ? terrain.forkCover(this.tuning.radius) : terrain ?? Terrain.flat(this.tuning.halfWidth, this.tuning.halfDepth);
    this.navigation = terrain ? this.terrain !== terrain ? new Navigation(this.terrain, this.tuning.radius) : navigation ?? new Navigation(terrain, this.tuning.radius) : null;
    this.y = new Float64Array(capacity); this.previousY = new Float64Array(capacity); this.aimPitch = new Float32Array(capacity); this.visible = new Uint8Array(capacity);
    this.goals = [new Int32Array(capacity), new Int32Array(capacity)];
    this.congested = [new Int32Array(capacity), new Int32Array(capacity)];
    this.rebuildX = new Float64Array(capacity).fill(Infinity); this.rebuildZ = new Float64Array(capacity).fill(Infinity); this.lastProgress = new Float64Array(capacity);
    this.avoidanceX = new Float64Array(capacity); this.avoidanceZ = new Float64Array(capacity); this.nextRetarget = new Float64Array(capacity);
    this.nextSight = new Float64Array(capacity); this.reactUntil = new Float64Array(capacity); this.moveRetryAt = new Float64Array(capacity);
    this.updateDetourAngles();
    this.x = new Float64Array(capacity); this.z = new Float64Array(capacity);
    this.velocityX = new Float64Array(capacity); this.velocityY = new Float64Array(capacity); this.velocityZ = new Float64Array(capacity);
    this.grounded = new Uint8Array(capacity);
    this.previousX = new Float64Array(capacity); this.previousZ = new Float64Array(capacity);
    this.hp = new Float32Array(capacity); this.radius = new Float32Array(capacity);
    this.aimScale = new Float64Array(capacity).fill(1); this.speedScale = new Float64Array(capacity).fill(1); this.healthScale = new Float64Array(capacity).fill(1);
    this.team = new Uint8Array(capacity); this.weapon = new Uint8Array(capacity);
    this.inventory = new Uint32Array(capacity); this.skills = new Uint8Array(capacity);
    this.upgrades = new Uint16Array(capacity); this.upgradeWeapon = new Uint8Array(capacity).fill(NO_WEAPON);
    this.id = new Uint32Array(capacity); this.target = new Uint32Array(capacity);
    this.facing = new Float32Array(capacity); this.lastHit = new Float64Array(capacity).fill(-Infinity);
    this.lastFire = new Float64Array(capacity).fill(-Infinity); this.diedAt = new Float64Array(capacity).fill(-Infinity);
    this.deathFallOffset = new Float32Array(capacity); this.deathRoll = new Float32Array(capacity);
    this.pendingCorpse = new Uint8Array(capacity);
    this.nextFire = new Float64Array(capacity); this.nextSearch = new Float64Array(capacity);
    this.moving = new Uint8Array(capacity); this.pendingDamage = new Float32Array(capacity);
    this.detourSide = new Int8Array(capacity);
    this.anchorX = new Float32Array(capacity); this.anchorZ = new Float32Array(capacity); this.anchorTime = new Float64Array(capacity);
    this.flankX = new Float32Array(capacity); this.flankZ = new Float32Array(capacity); this.flankUntil = new Float64Array(capacity);
    this.flankTries = new Uint8Array(capacity); this.flankState = new Uint8Array(capacity); this.engaged = new Uint8Array(capacity);
    this.blockedUntil = new Float64Array(capacity);
    this.aimYaw = new Float64Array(capacity); this.aimElevation = new Float64Array(capacity);
    this.aimHeight = new Float64Array(capacity).fill(0.7); this.aimTarget = new Uint32Array(capacity); this.aimTick = new Int32Array(capacity).fill(-1);
    this.aimStill = new Float64Array(capacity).fill(1); this.shotOrdinal = new Uint32Array(capacity); this.crouch = new Float32Array(capacity);
    this.leanX = new Float32Array(capacity); this.leanZ = new Float32Array(capacity); this.lift = new Uint8Array(capacity); this.peekCrouch = new Float32Array(capacity);
    this.peekFor = new Uint32Array(capacity); this.fitX = new Float64Array(capacity); this.fitZ = new Float64Array(capacity); this.fitCrouch = new Float32Array(capacity);
    this.controlled = new Uint8Array(capacity); this.waitingForGo = new Uint8Array(capacity); this.intents = new IntentBuffer(capacity);
    this.abilities = new AbilityZones(capacity);
    this.grid = new SpatialGrid(capacity, this.tuning.halfWidth, this.tuning.halfDepth, this.team); this.rng = random(seed);
    this.vehicles = new VehicleFleet(this, extraChassis);
    this.collision = new BattleCollision(this);
    this.jumpjets = new Jumpjets(this);
    // A separate stream preserves deployment/fire randomness. Handedness has no
    // relationship to unit IDs, team, column parity, or storage order.
    this.steeringRng = random(seed ^ 0x51ed270b);
    this.aiRng = random(seed ^ 0x2c1b3c6d);
    this.corpseRng = random(seed ^ 0x5e2d58d1);
    if (!Number.isInteger(perTeam) || perTeam < 0 || perTeam * 2 > capacity || perTeam > CONFIG.maxPerTeam) throw new Error(`Supported deployment: 0–${CONFIG.maxPerTeam} per team within capacity.`);
    const columns = Math.max(1, Math.min(perTeam, this.tuning.columns));
    for (let team = 0; team < 2; team++) for (let n = 0; n < perTeam; n++) {
      const column = n % columns, row = Math.floor(n / columns), sign = team === 0 ? 1 : -1;
      // Deployment validation keeps every rank inside the configured battlefield.
      const x = (column - (columns - 1) / 2) * this.tuning.columnSpacing + (this.rng() * 2 - 1) * this.tuning.jitterX;
      const z = sign * (this.tuning.frontline + row * this.tuning.rowSpacing + this.rng() * this.tuning.jitterZ);
      if (this.spawn(team as Team, x, z) === null) throw new Error('Invalid deployment.');
    }
    this.assignEquipment(perTeam, seed);
  }

  /** Hands the listed teams' on-foot infantry (mask: bit 0 = Plutonians, bit 1 = Sectoids) to `controller`; null restores the built-in AI. */
  setInfantryController(controller: InfantryController | null, teams = 3) {
    this.infantryController = controller; this.controlledTeams = controller ? teams : 0;
    for (let i = 0; i < this.used; i++) { this.controlled[i] = (this.controlledTeams >> this.team[i]) & 1; this.intents.clear(i); }
  }
  /** After `setInfantryController`: hands one soldier to the controller (true) or back to the built-in AI (false). */
  setSoldierControlled(slot: number, on: boolean) {
    this.controlled[slot] = on && this.infantryController ? 1 : 0; this.intents.clear(slot);
  }
  /**
   * Trains the listed teams' soldiers in every weapon, now and when spawned later; the rest are untrained. Training only
   * matters for the weapons a soldier carries and the model has skills for, so a weapon issued mid-battle brings its skill.
   */
  setSkillTeams(teams: number) {
    this.skillTeams = teams;
    for (let i = 0; i < this.used; i++) this.skills[i] = (teams >> this.team[i]) & 1 ? ALL_SKILLS : 0;
  }

  weaponFor(index: number): Weapon { return index === 0 ? this.rifle : index === WEAPON_ID.rocket ? this.rocket : WEAPONS[index]; }
  /** How far weapon `index` fires at all: its effective range, or further for guns that take long shots. */
  reachOf(index: number) { const gun = this.weaponFor(index); return gun.range * (gun.longShot ?? 1); }
  /** Longest reach (long shots included) of any weapon soldier i carries. */
  longestReach(i: number) {
    let reach = 0;
    for (let w = 0; w < WEAPONS.length; w++) if (this.inventory[i] & (1 << w)) reach = Math.max(reach, this.reachOf(w));
    return reach;
  }
  private updateDetourAngles() {
    for (let i = 0; i < 6; i++) { const angle = (i < 2 ? this.tuning.shallowAngle : i < 4 ? this.tuning.wideAngle : Math.PI / 2) * (i % 2 ? -1 : 1); this.detourCos[i] = Math.cos(angle); this.detourSin[i] = Math.sin(angle); }
  }
  get blockedUnits() {
    let count = 0;
    for (let i = 0; i < this.used; i++) if (this.hp[i] > 0 && this.vehicles.onFoot(i) && (!this.weaponsEnabled || !this.visible[i]) && this.time - this.lastProgress[i] > 2) count++;
    return count;
  }

  private assignEquipment(perTeam: number, seed: number) {
    this.inventory.fill(0, 0, this.used);
    for (const team of [0, 1] as const) for (const item of ARMY_ITEMS) {
      // Independent streams avoid changing formation, fire phases, or another item's recipients.
      const count = recipientCount(perTeam, equipmentPercent(this.equipment[team], item.id));
      if (!count) continue;
      const rng = random(seed ^ Math.imul(team + 1, 0x9e3779b9) ^ Math.imul(item.slot + 1, 0x85ebca6b));
      const slots = Array.from({ length: perTeam }, (_, n) => team * perTeam + n);
      for (let n = 0; n < count; n++) {
        const picked = n + Math.floor(rng() * (perTeam - n));
        [slots[n], slots[picked]] = [slots[picked], slots[n]];
        this.inventory[slots[n]] |= 1 << item.slot;
      }
    }
    for (let i = 0; i < this.used; i++) {
      const weapon = this.selectWeapon(i, Infinity);
      // Reuse the original staggered phase, scaled to the initial weapon's interval.
      if (weapon !== NO_WEAPON) this.nextFire[i] *= this.weaponFor(weapon).interval / this.rifle.interval;
      this.weapon[i] = weapon;
    }
  }

  longestRange(i: number) {
    let range = 0;
    for (let w = 0; w < WEAPONS.length; w++) if (this.inventory[i] & (1 << w)) range = Math.max(range, this.weaponFor(w).range);
    return range;
  }

  /** Range of the highest-DPS weapon carried (ties favor reach). Soldiers advance until this weapon can fire. */
  preferredRange(i: number) {
    // A carried rocket is fired at the first chance, so close to rocket range first.
    if (this.inventory[i] & ROCKET_BIT) return this.rocket.range;
    let range = 0, score = -Infinity;
    for (let w = 0; w < WEAPONS.length; w++) if (this.inventory[i] & (1 << w)) {
      const gun = this.weaponFor(w), dps = gun.damage / gun.interval;
      if (dps > score || (dps === score && gun.range > range)) { score = dps; range = gun.range; }
    }
    return range;
  }

  /** The weapon a controlled soldier fires: the one its intent names if carried, otherwise the usual choice. */
  intentWeapon(i: number, distance: number) {
    const w = this.intents.weapon[i];
    return w !== NO_WEAPON && (this.inventory[i] & (1 << w)) ? w : this.selectWeapon(i, distance);
  }

  /** A rocket within reach comes first; then best DPS within reach; otherwise carry the longest-range weapon while approaching. */
  selectWeapon(i: number, distance: number) {
    if ((this.inventory[i] & ROCKET_BIT) && distance <= this.rocket.range) return WEAPON_ID.rocket;
    let best = NO_WEAPON, longest = NO_WEAPON, score = -Infinity, range = -Infinity;
    for (let w = 0; w < WEAPONS.length; w++) if (this.inventory[i] & (1 << w)) {
      const gun = this.weaponFor(w), dps = this.expectedDps(i, w, distance);
      if (gun.range > range) { range = gun.range; longest = w; }
      if (w !== WEAPON_ID.rocket && distance <= gun.range && dps > score) { score = dps; best = w; }
    }
    return best === NO_WEAPON ? longest : best;
  }

  applyLiveTuning(values: TuningValues) {
    const oldHealth = this.tuning.health, oldInterval = this.rifle.interval;
    const oldHulls = Object.fromEntries(VEHICLE_TYPES.map(type => [type.health, this.tuning[type.health]]));
    for (const def of TUNING) if (!def.restart) {
      this.tuning[def.key] = values[def.key];
    }
    this.updateDetourAngles();
    this.rifle.range = this.tuning.range; this.rifle.damage = this.tuning.damage; this.rifle.interval = this.tuning.fireInterval;
    this.rocket.range = this.tuning.rocketRange; this.rocket.damage = this.tuning.rocketDamage;
    this.vehicles.rescaleHealth(oldHulls);
    for (let i = 0; i < this.used; i++) if (this.hp[i] > 0) {
      if (oldHealth !== this.tuning.health) this.hp[i] = Math.min(this.maxHealth(i), this.hp[i] * this.tuning.health / oldHealth);
      if (this.weapon[i] === 0 && oldInterval !== this.rifle.interval) this.nextFire[i] = this.time + Math.max(0, this.nextFire[i] - this.time) * this.rifle.interval / oldInterval;
    }
  }

  queue(command: Command) {
    if (this.allowCommand && !this.allowCommand(command)) return;
    if (this.commands.length >= 4096) throw new Error('Battle command queue is full.');
    // Own the ID list: callers cannot change a queued command after submission.
    this.commands.push('ids' in command ? { ...command, ids: Array.from(command.ids) }
      : command.type === 'ability' ? { ...command, drop: command.drop?.map(d => ({ ...d })) }
      : command.type === 'jump' ? { ...command, drop: { ...command.drop } } : { ...command });
  }
  /** Applies noncombat commands between steps so upgrades and the first truck batch can show while paused. */
  flushCommands() {
    const paints = this.vehicles.metrics.paints, pending = this.vehicles.pendingCrews;
    this.applyCommands(false);
    if (this.vehicles.metrics.paints !== paints || this.vehicles.pendingCrews > pending) this.vehicles.place(true, true);
  }

  /** Living soldiers of `team` inside the zone who do not yet carry `weapon`. */
  upgradeCandidates(team: Team, x: number, z: number, radius: number, weapon: number) {
    let count = 0;
    if (!WEAPONS[weapon] && weapon !== JUMPJET_SLOT) return 0;
    for (let i = 0; i < this.used; i++) if (this.inArea(i, team, x, z, radius) && !(this.inventory[i] & (1 << weapon))) count++;
    return count;
  }
  private inArea(i: number, team: Team, x: number, z: number, radius: number) {
    return this.hp[i] > 0 && this.team[i] === team && (this.x[i] - x) ** 2 + (this.z[i] - z) ** 2 <= radius * radius;
  }
  canUpgrade(i: number, weapon: number) { return this.hp[i] > 0 && !(this.inventory[i] & (1 << weapon)); }
  private upgradeSlot(i: number, weapon: number) {
    if (!this.canUpgrade(i, weapon)) return;
    this.equipBattlePickup(i, weapon);
    if (this.team[i] === 0) this.battleAssets?.purchased(this.id[i], weapon);
    this.upgraded?.(this.id[i], weapon);
  }
  equipBattlePickup(i: number, weapon: number) {
    this.inventory[i] |= 1 << weapon;
    if (this.weapon[i] === NO_WEAPON) this.weapon[i] = this.selectWeapon(i, Infinity);
    this.upgradeWeapon[i] = weapon; this.upgrades[i] = (this.upgrades[i] + 1) & 0xffff;
    this.totalUpgrades++;
    // Re-evaluate targets on the next tick so the new gun's reach is used immediately.
    this.nextSearch[i] = Math.min(this.nextSearch[i], this.time);
  }

  /** Soldier i's full health: the battle's health times its Health stat. */
  maxHealth(i: number) { return this.tuning.health * this.healthScale[i]; }
  /** Soldier i's walking speed: the battle's speed times its Speed stat (before slowing effects). */
  speedOf(i: number) { return this.tuning.speed * this.movementScale * this.speedScale[i]; }
  /** Soldier i's walking speed right now: speedOf, slowing effects, and steep terrain underfoot. */
  private walkSpeed(i: number) {
    const speed = this.speedOf(i) * this.abilities.slow[i];
    return this.terrain.isSteep(this.x[i], this.z[i]) ? speed * this.tuning.steepSpeed : speed;
  }
  /** Gives a living soldier its stats and heals it to its new full health. Call at deployment, before the first tick. */
  setSoldierStats(slot: number, stats: Readonly<SoldierStats> = BASE_STATS) {
    if (slot < 0 || slot >= this.used || this.hp[slot] <= 0) return;
    this.aimScale[slot] = stats.aim; this.speedScale[slot] = stats.speed; this.healthScale[slot] = stats.health;
    this.hp[slot] = this.maxHealth(slot);
  }

  spawn(team: Team, x: number, z: number, weapon = 0): number | null {
    if ((team !== 0 && team !== 1) || !Number.isFinite(x) || !Number.isFinite(z) || !WEAPONS[weapon]) return null;
    const r = this.tuning.radius;
    if (Math.abs(x) > this.grid.halfWidth - r || Math.abs(z) > this.grid.halfDepth - r || !this.collision.canOccupy(-1, x, z, r)) return null;
    let slot = -1;
    for (let i = 0; i < this.used; i++) if (this.hp[i] <= 0 && !this.vehicles.awaitingEjection[i] && this.time - this.diedAt[i] > CONFIG.corpseLifetime) { slot = i; break; }
    if (slot < 0) { if (this.used >= this.capacity) return null; slot = this.used++; }
    else this.archiveCorpse(slot);
    if (this.id[slot]) this.byId.delete(this.id[slot]);
    const id = this.nextId++;
    this.id[slot] = id; this.byId.set(id, slot);
    this.x[slot] = this.previousX[slot] = x; this.z[slot] = this.previousZ[slot] = z;
    this.y[slot] = this.previousY[slot] = this.terrain.heightAt(x, z); this.visible[slot] = 0; this.aimPitch[slot] = 0; this.lastProgress[slot] = this.time;
    this.avoidanceX[slot] = this.avoidanceZ[slot] = this.nextRetarget[slot] = 0;
    this.nextSight[slot] = this.reactUntil[slot] = this.moveRetryAt[slot] = 0;
    this.anchorX[slot] = x; this.anchorZ[slot] = z; this.anchorTime[slot] = this.time;
    this.flankState[slot] = this.flankTries[slot] = this.engaged[slot] = 0; this.flankUntil[slot] = this.blockedUntil[slot] = 0;
    this.velocityX[slot] = this.velocityY[slot] = this.velocityZ[slot] = 0; this.grounded[slot] = 1;
    this.aimScale[slot] = this.speedScale[slot] = this.healthScale[slot] = 1;
    this.hp[slot] = this.tuning.health; this.radius[slot] = r;
    this.detourSide[slot] = this.steeringRng() < 0.5 ? -1 : 1;
    this.vehicles.crewRank[slot] = 1;
    this.team[slot] = team; this.weapon[slot] = weapon; this.inventory[slot] = 1 << weapon; this.skills[slot] = (this.skillTeams >> team) & 1 ? ALL_SKILLS : 0; this.target[slot] = 0; this.moving[slot] = 0;
    this.aimHeight[slot] = 0.7; this.aimTarget[slot] = 0; this.aimTick[slot] = -1; this.aimStill[slot] = 1; this.shotOrdinal[slot] = 0; this.crouch[slot] = 0; this.clearPeek(slot);
    this.rebuildX[slot] = this.rebuildZ[slot] = Infinity;
    this.upgrades[slot] = 0; this.upgradeWeapon[slot] = NO_WEAPON;
    this.facing[slot] = team === 0 ? Math.PI : 0;
    this.lastHit[slot] = this.lastFire[slot] = this.diedAt[slot] = -Infinity;
    this.pendingCorpse[slot] = 0; this.abilities.smoked[slot] = 0; this.abilities.slow[slot] = 1;
    this.jumpjets.readyAt[slot] = 0;
    this.nextFire[slot] = this.time + this.rng() * this.weaponFor(weapon).interval;
    this.nextSearch[slot] = this.time + this.rng() * this.tuning.initialSearchDelay;
    this.controlled[slot] = (this.controlledTeams >> team) & 1; this.waitingForGo[slot] = 0; this.intents.clear(slot);
    this.grid.insert(slot, x, z); this.alive[team]++;
    this.result = 'running';
    this.endedAt = Infinity;
    return id;
  }

  /**
   * Removes a living soldier on foot as if it never deployed: no death, no corpse, and its slot is free to reuse.
   * For pre-battle previews only; mid-battle removal should go through damage.
   */
  withdraw(slot: number) {
    if (slot < 0 || slot >= this.used || this.hp[slot] <= 0 || this.vehicles.ride[slot] >= 0) return;
    this.assetSeeking?.release(this.id[slot]);
    this.grid.remove(slot); this.alive[this.team[slot]]--;
    this.hp[slot] = 0; this.diedAt[slot] = -Infinity; this.pendingCorpse[slot] = 0; this.moving[slot] = 0;
    this.byId.delete(this.id[slot]); this.id[slot] = 0;
  }

  /** Whether model soldier `i`, stuck and stepping along (ux, uz), may pass through ally `j`: a model soldier
   * walking the opposite way. Two files meeting head-on in a gap a body or two wide otherwise deadlock for good. */
  squeezesPast(i: number, j: number, ux: number, uz: number) {
    const it = this.intents;
    if (this.team[j] !== this.team[i] || !this.controlled[j] || it.mode[j] !== MOVE || it.arrived[j]) return false;
    return (it.x[j] - this.x[j]) * ux + (it.z[j] - this.z[j]) * uz < 0;
  }

  private safeMove(i: number, x: number, z: number, squeeze = false): boolean {
    if (!this.collision.checkStep(i, x, z, squeeze)) return false;
    const ox = this.x[i], oz = this.z[i];
    let groundY = this.terrain.heightAt(x, z);
    if (this.navigation) {
      const maximumTravel = this.speedOf(i) * CONFIG.step;
      let shortened = false;
      for (let attempt = 0; attempt < 3; attempt++) {
        const travel = Math.hypot(x - ox, z - oz, groundY - this.y[i]);
        if (travel <= maximumTravel + 1e-8) break;
        const ratio = maximumTravel / travel * 0.999999;
        x = ox + (x - ox) * ratio; z = oz + (z - oz) * ratio; groundY = this.terrain.heightAt(x, z);
        shortened = true;
      }
      if (Math.hypot(x - ox, z - oz, groundY - this.y[i]) > maximumTravel + 1e-7) return false;
      if (shortened && !this.collision.checkStaticStep(i, x, z)) return false;
    }
    this.x[i] = x; this.z[i] = z; this.y[i] = groundY; this.grid.insert(i, x, z); this.lastProgress[i] = this.time;
    return true;
  }

  /**
   * Target for a soldier carrying a sniper rifle: the visible enemy nearest to SNIPER_IDEAL_MARGIN inside sniper reach,
   * so snipers pick off enemies the rifles cannot reach instead of sharing (and losing) the rifles' nearest target.
   * -1 when no enemy in reach is visible, or when an enemy is (nearly) close enough to shoot the sniper: then the usual
   * nearest-target rule applies. Tests at most four lines of sight. Shared by the built-in AI and the models.
   */
  sniperTarget(i: number): number {
    const range = this.weaponFor(WEAPON_ID.sniper).range, ideal = range - SNIPER_IDEAL_MARGIN, grid = this.grid;
    const x = this.x[i], z = this.z[i], y = this.y[i], enemy = 1 - this.team[i], best = this.sniperPicks, score = this.sniperScores, ex = this.eyeX(i), ez = this.eyeZ(i);
    best.fill(-1); score.fill(Infinity);
    const minX = grid.column(x - range), maxX = grid.column(x + range), minZ = grid.row(z - range), maxZ = grid.row(z + range);
    for (let cz = minZ; cz <= maxZ; cz++) for (let cx = minX; cx <= maxX; cx++) {
      if (!grid.teamCounts[enemy][cz * grid.columns + cx]) continue;
      for (let j = grid.heads[cz * grid.columns + cx]; j >= 0; j = grid.next[j]) {
        if (this.team[j] !== enemy || this.hp[j] <= 0 || this.abilities.smoked[j]) continue;
        const d = Math.hypot(this.x[j] - x, this.z[j] - z, this.y[j] - y);
        if (d <= this.longestRange(j) + SNIPER_THREAT_MARGIN) return -1;
        if (d > range) continue;
        const s = Math.abs(d - ideal);
        if (s >= score[3]) continue;
        let at = 3;
        while (at > 0 && s < score[at - 1]) { score[at] = score[at - 1]; best[at] = best[at - 1]; at--; }
        score[at] = s; best[at] = j;
      }
    }
    for (let n = 0; n < 4; n++) {
      const j = best[n];
      if (j >= 0 && this.collision.hasLineOfSight(ex, y + this.muzzle(i), ez, this.eyeX(j), this.y[j] + this.muzzle(j), this.eyeZ(j))) return j;
    }
    return -1;
  }
  private readonly sniperPicks = new Int32Array(4);
  private readonly sniperScores = new Float64Array(4);

  private nearest(i: number, radius: number, rangeOverride?: number, muzzleY = this.y[i] + this.muzzle(i)): number {
    this.nearestSlot = -1; this.nearestDistance = radius * radius;
    this.nearestVisible = false; this.candidates.fill(-1); this.candidateDistances.fill(radius * radius);
    const grid = this.grid;
    const x = this.x[i], z = this.z[i];
    const minX = grid.column(x - radius), maxX = grid.column(x + radius);
    const minZ = grid.row(z - radius), maxZ = grid.row(z + radius);
    for (let cz = minZ; cz <= maxZ; cz++) for (let cx = minX; cx <= maxX; cx++) {
      if (!grid.teamCounts[1 - this.team[i]][cz * grid.columns + cx]) continue;
      for (let j = grid.heads[cz * grid.columns + cx]; j >= 0; j = grid.next[j]) {
        if (this.team[j] === this.team[i] || this.abilities.smoked[j]) continue;
        const dx = this.x[j] - x, dz = this.z[j] - z, dy = this.y[j] - this.y[i], d = dx * dx + dz * dz + dy * dy;
        if (d < this.nearestDistance) { this.nearestDistance = d; this.nearestSlot = j; }
        if (this.navigation && d < this.candidateDistances[3]) {
          let at = 3;
          while (at > 0 && d < this.candidateDistances[at - 1]) { this.candidateDistances[at] = this.candidateDistances[at - 1]; this.candidates[at] = this.candidates[at - 1]; at--; }
          this.candidateDistances[at] = d; this.candidates[at] = j;
        }
      }
    }
    // Unarmed soldiers (empty inventory) have no gun range, so nothing counts as visible-in-range.
    const gunRange = rangeOverride ?? (this.weapon[i] === NO_WEAPON ? 0 : this.weaponFor(this.weapon[i]).range);
    if (this.navigation) for (let n = 0; n < 4; n++) {
      const j = this.candidates[n];
      if (j >= 0 && this.candidateDistances[n] <= gunRange ** 2
        && this.collision.hasLineOfSight(this.eyeX(i), muzzleY, this.eyeZ(i), this.eyeX(j), this.y[j] + this.muzzle(j), this.eyeZ(j))) { this.nearestVisible = true; return j; }
    }
    return this.nearestSlot;
  }

  /** Shared damage path, independent of bounded cosmetic buffers. */
  damage(id: number, amount: number) {
    const i = this.byId.get(id);
    if (i === undefined || this.hp[i] <= 0 || !Number.isFinite(amount) || amount <= 0) return;
    const factor = this.armorFactor(i);
    if (factor > 0) this.applySoldierDamage(i, amount * factor);
  }

  private armorFactor(i: number) {
    const f = this.vehicles, v = f.ride[i];
    if (v >= 0 && VEHICLE_TYPES[f.type[v]].ridersHidden || f.awaitingEjection[i]) return 0;
    return v >= 0 ? 1 - this.tuning.truckCrewArmor : 1;
  }
  queueDamage(i: number, amount: number, source = 0, weapon: number = KILL_CAUSE.unknown) {
    const damage = amount * this.armorFactor(i);
    this.accumulateDamage(i, damage, source, weapon);
    return damage > 0;
  }

  private accumulateDamage(i: number, amount: number, source: number, weapon: number = KILL_CAUSE.unknown) {
    const before = this.pendingDamage[i];
    this.pendingDamage[i] += amount;
    if (this.trackCasualties && before < this.hp[i] && this.pendingDamage[i] >= this.hp[i]) {
      this.lethalSource[i] = source;
      this.lethalWeapon[i] = weapon;
      this.lethalResolution[i] = this.damageResolution || this.tick + 1;
    }
  }

  private applySoldierDamage(i: number, amount: number, source = 0, resolution = this.tick + 1, weapon: number = KILL_CAUSE.unknown) {
    this.hp[i] = Math.max(0, this.hp[i] - amount); this.lastHit[i] = this.time;
    const team = this.team[i] as Team, id = this.id[i], x = this.x[i], y = this.y[i] + this.muzzle(i), z = this.z[i];
    const contact = this.damageContacts.get(i);
    if (this.hp[i] > 0) this.events.emit('impact', team, this.time, contact?.x ?? x, contact?.y ?? y, contact?.z ?? z, 0, id);
    this.events.emit(this.hp[i] === 0 ? 'death' : 'hit', team, this.time, x, y, z, 0, id);
    this.infantryObserver?.event(this, i, this.hp[i] === 0 ? 'died' : 'damaged', amount);
    if (this.hp[i] === 0) {
      this.battleAssets?.onDeath(i);
      this.assetSeeking?.release(id);
      this.vehicles.soldierDied(i);
      this.diedAt[i] = this.time; this.target[i] = 0; this.moving[i] = 0; this.crouch[i] = 0; this.clearPeek(i);
      if (this.intents.releaseCover(i)) this.infantryObserver?.event(this, i, 'coverRelease', COVER_RELEASE.died);
      // Pick one casualty from each group before it falls so the fade can start on time.
      const deathInGroup = this.totalDeaths % CONFIG.corpseRetentionGroup;
      if (deathInGroup === 0) this.retainedDeathInGroup = Math.floor(this.corpseRng() * CONFIG.corpseRetentionGroup);
      this.pendingCorpse[i] = Number(deathInGroup === this.retainedDeathInGroup);
      this.deathFallOffset[i] = (this.corpseRng() * 2 - 1) * Math.PI;
      this.deathRoll[i] = (this.corpseRng() * 2 - 1) * Math.PI;
      this.grid.remove(i); this.alive[this.team[i]]--; this.totalDeaths++;
      if (this.trackCasualties) {
        const team = this.team[i] as Team;
        if (!this.alive[team]) this.lastResolution[team] = resolution;
        this.casualties.push({ id: this.id[i], team, source, resolution, inventory: this.inventory[i], weapon });
      }
    }
  }

  /** Planning only: collision, not this estimate, decides damage. */
  expectedDps(i: number, weapon: number, distance: number) {
    const gun = this.weaponFor(weapon);
    return weapon === WEAPON_ID.rocket ? gun.damage : gun.damage / gun.interval * estimatedHitFraction(weapon, distance, this.aimStill[i], undefined, this.aimScale[i]);
  }

  /** Body height for collision and sight (exactly CONFIG.soldier.height when standing). */
  bodyHeight(i: number) { return CONFIG.soldier.height - CROUCH_DROP * this.crouch[i]; }
  /** Body height over standing height: scales the muzzle and the points shot at (exactly 1 when standing). */
  stature(i: number) { return this.bodyHeight(i) / CONFIG.soldier.height; }
  /** Muzzle / eye height above the feet (at the top of the head while rising over low cover). */
  muzzle(i: number) { return (this.lift[i] ? 0.95 : 0.7) * this.stature(i); }
  /** Eye and muzzle position: the body's centre, or beside it while leaning round cover. */
  eyeX(i: number) { return this.x[i] + this.leanX[i]; }
  eyeZ(i: number) { return this.z[i] + this.leanZ[i]; }
  private clearPeek(i: number) { this.leanX[i] = this.leanZ[i] = 0; this.lift[i] = 0; this.peekCrouch[i] = 0; }
  /** Where soldier i's current peek stands: its fitted side point, else the intent's peek point. */
  private peekPointX(i: number) { return this.peekFor[i] && !this.intents.peekStand[i] ? this.fitX[i] : this.intents.peekX[i]; }
  private peekPointZ(i: number) { return this.peekFor[i] && !this.intents.peekStand[i] ? this.fitZ[i] : this.intents.peekZ[i]; }
  /**
   * Fits soldier i's peek to its target, so as little of it shows as the shot allows. Over low cover: the lowest
   * stance whose eye (top of the head) sees the target's eye, PEEK_MARGIN crouch higher (standing when none does).
   * Round a side: the first point from the hidden point toward the peek point where its eye, leaned anchor.lean
   * round the edge, sees the target, LEAN_MARGIN further on (the peek point when none does).
   */
  private fitPeek(i: number, target: number, anchor: CoverAnchor) {
    const it = this.intents, tx = this.eyeX(target), ty = this.y[target] + this.muzzle(target), tz = this.eyeZ(target);
    this.peekFor[i] = this.id[target];
    const settled = coneAngle(this.weapon[i] < WEAPONS.length ? this.weapon[i] : 0, 1, this.aimScale[i]);
    if (it.peekStand[i]) {
      let fit = 0;
      for (let k = 1; k > 0; k -= PEEK_FIT_STEP) {
        const eye = 0.95 * (CONFIG.soldier.height - CROUCH_DROP * k);
        if (this.collision.hasLineOfSight(this.x[i], this.y[i] + eye, this.z[i], tx, ty, tz)
          && this.peekConeClear(this.x[i], this.y[i] + eye, this.z[i], target, settled)) { fit = Math.max(0, k - PEEK_MARGIN); break; }
      }
      this.fitCrouch[i] = fit;
      return;
    }
    const cx = it.coverX[i], cz = it.coverZ[i], length = Math.hypot(it.peekX[i] - cx, it.peekZ[i] - cz);
    this.fitX[i] = it.peekX[i]; this.fitZ[i] = it.peekZ[i];
    if (length < 1e-6) return;
    const ux = (it.peekX[i] - cx) / length, uz = (it.peekZ[i] - cz) / length, y = this.y[i] + 0.7;
    for (let d = 0; d <= length; d += LEAN_FIT_STEP) {
      const mx = cx + ux * d + anchor.leanX, mz = cz + uz * d + anchor.leanZ;
      if (!this.collision.hasLineOfSight(mx, y, mz, tx, ty, tz) || !this.peekConeClear(mx, y, mz, target, settled)) continue;
      const at = Math.min(length, d + LEAN_MARGIN);
      this.fitX[i] = cx + ux * at; this.fitZ[i] = cz + uz * at;
      return;
    }
  }

  /** Would a shot from (x, y, z) at the point of target it aims at (as launchBolts picks it) clear the near cover? */
  private peekConeClear(x: number, y: number, z: number, target: number, angle: number) {
    const tx = this.eyeX(target), tz = this.eyeZ(target), k = this.stature(target);
    for (const h of BOLT_AIM) {
      const ty = this.y[target] + h * k;
      if (!this.collision.hasLineOfSight(x, y, z, tx, ty, tz)) continue;
      const ax = tx - x, ay = ty - y, az = tz - z, d = Math.hypot(ax, ay, az);
      return d < 1e-8 || this.coneClear(x, y, z, ax / d, ay / d, az / d, angle, d);
    }
    return false;
  }
  /** Do the centre and four edges of a cone of half-angle `angle` along unit (dx, dy, dz) clear static obstacles for
   * CONE_NEAR (or `limit`, when nearer)? */
  private coneClear(x: number, y: number, z: number, dx: number, dy: number, dz: number, angle: number, limit: number) {
    const reach = Math.min(CONE_NEAR, limit) - 1e-6;
    let ux = -dz, uz = dx; const h = Math.hypot(ux, uz);
    if (h < 1e-9) { ux = 1; uz = 0; } else { ux /= h; uz /= h; }
    const vx = dy * uz, vy = dz * ux - dx * uz, vz = -dy * ux, c = Math.cos(angle), s = Math.sin(angle);
    if (this.collision.traceStatic(x, y, z, dx, dy, dz, reach + 1e-6) < reach) return false;
    for (let e = 0; e < 4; e++) {
      const sx = e < 2 ? ux : vx, sy = e < 2 ? 0 : vy, sz = e < 2 ? uz : vz, sign = e & 1 ? -s : s;
      if (this.collision.traceStatic(x, y, z, dx * c + sx * sign, dy * c + sy * sign, dz * c + sz * sign, reach + 1e-6) < reach) return false;
    }
    return true;
  }
  /** Moves soldier i's fitted peek one step further out (rise or lean); false when it is already at its limit. */
  private nudgePeek(i: number) {
    const it = this.intents;
    if (it.peekStand[i]) {
      if (!it.coverCrouch[i] || this.fitCrouch[i] <= 0) return false;
      this.fitCrouch[i] = Math.max(0, this.fitCrouch[i] - PEEK_FIT_STEP); return true;
    }
    const lx = it.peekX[i] - this.fitX[i], lz = it.peekZ[i] - this.fitZ[i], left = Math.hypot(lx, lz);
    if (left < 1e-6) return false;
    const step = Math.min(left, LEAN_FIT_STEP);
    this.fitX[i] += lx / left * step; this.fitZ[i] += lz / left * step; return true;
  }

  private trackAim(i: number, target: number, weapon: number, x: number, y: number, z: number) {
    if (this.aimTick[i] === this.tick) return;
    const elapsed = this.aimTick[i] < 0 ? CONFIG.step : (this.tick - this.aimTick[i]) * CONFIG.step;
    this.aimTick[i] = this.tick;
    const moving = Math.hypot(this.x[i] - this.previousX[i], this.y[i] - this.previousY[i], this.z[i] - this.previousZ[i]) > 0.002;
    this.aimStill[i] = moving ? 0 : Math.min(1, this.aimStill[i] + elapsed);
    const speed = ballisticsFor(weapon).speed;
    const vx = (this.x[target] - this.previousX[target]) / CONFIG.step;
    const vy = (this.y[target] - this.previousY[target]) / CONFIG.step;
    const vz = (this.z[target] - this.previousZ[target]) / CONFIG.step;
    const height = this.aimHeight[i];
    const tx = this.eyeX(target), tz = this.eyeZ(target);
    const lead = interceptTime(tx - x, this.y[target] + height - y, tz - z, vx, vy, vz, speed, this.reachOf(weapon < WEAPONS.length ? weapon : 0) / speed);
    const ax = tx + vx * lead - x, ay = this.y[target] + height + vy * lead - y, az = tz + vz * lead - z;
    const yaw = Math.atan2(ax, az), elevation = Math.atan2(ay, Math.hypot(ax, az));
    if (!this.aimTarget[i]) { this.aimYaw[i] = yaw; this.aimElevation[i] = elevation; }
    else {
      const turn = 8 * elapsed;
      const delta = Math.atan2(Math.sin(yaw - this.aimYaw[i]), Math.cos(yaw - this.aimYaw[i]));
      this.aimYaw[i] += Math.max(-turn, Math.min(turn, delta));
      this.aimElevation[i] += Math.max(-turn, Math.min(turn, elevation - this.aimElevation[i]));
    }
    this.aimTarget[i] = this.id[target];
    this.facing[i] = this.aimYaw[i]; this.aimPitch[i] = this.aimElevation[i];
  }

  /** Validate the intended lane, then launch; neither spread nor damage is corrected toward the target. */
  private launchBolts(i: number, target: number, weapon: number, x: number, y: number, z: number, range: number, damage: number, barrel: number, travel = range) {
    const profile = ballisticsFor(weapon);
    const k = this.stature(target);
    let height = 0.7 * k, clear = false;
    const tx = this.eyeX(target), tz = this.eyeZ(target);
    for (const h of BOLT_AIM) if (this.collision.hasLineOfSight(x, y, z, tx, this.y[target] + h * k, tz)) { height = h * k; clear = true; break; }
    if (!clear) { this.visible[i] = 0; this.nextSearch[i] = Math.min(this.nextSearch[i], this.time); return false; }
    const ax = tx - x, ay = this.y[target] + height - y, az = tz - z, d = Math.hypot(ax, ay, az);
    if (d < 1e-8 || d > range) return false;
    const lane = this.laneHit;
    this.collision.checkFireLane(i, x, y, z, ax / d, ay / d, az / d, d, lane);
    if (lane.kind === SOLDIER && this.team[lane.slot] === this.team[i]) { this.blockShot(i, lane.slot, ax / d, az / d); return false; }
    if (lane.kind === VEHICLE && this.vehicles.team[lane.slot] === this.team[i]) { this.totalBlockedShots++; return false; }
    if (this.aimHeight[i] !== height) { this.aimHeight[i] = height; this.aimTick[i] = Math.min(this.aimTick[i], this.tick - 1); }
    this.trackAim(i, target, weapon, x, y, z);
    const cp = Math.cos(this.aimElevation[i]), dx = Math.sin(this.aimYaw[i]) * cp, dy = Math.sin(this.aimElevation[i]), dz = Math.cos(this.aimYaw[i]) * cp;
    if (dx * ax / d + dy * ay / d + dz * az / d < Math.cos(0.18)) return false;
    // Holding a cover slot, hold a shot whose cone would clip cover near the muzzle. Walking to the slot, just wait for
    // a clear lane. At a peek, wait for the aim to settle when that clears it, else peek one step further out (and
    // fire anyway once the peek is at its limit).
    const it = this.intents, phase = it.coverPhase[i];
    if (it.coverAnchor[i] >= 0 && phase !== COVER_HIDE && !this.coneClear(x, y, z, dx, dy, dz, coneAngle(weapon, this.aimStill[i], this.aimScale[i]), d)
      && (phase === COVER_APPROACH || this.aimStill[i] < 1 && this.coneClear(x, y, z, dx, dy, dz, coneAngle(weapon, 1, this.aimScale[i]), d) || this.nudgePeek(i))) { this.totalPeekHolds++; return false; }
    // Do not let the visual barrel place a projectile through a nearby rock or hull.
    if (this.collision.traceStatic(x, y, z, dx, dy, dz, barrel + PROJECTILE_RADIUS) < barrel) return false;
    const muzzleContact = this.collision.checkFireLane(i, x, y, z, dx, dy, dz, barrel, this.laneHit), m = this.laneHit;
    if (muzzleContact < barrel && (m.kind === SOLDIER && this.team[m.slot] === this.team[i]
      || m.kind === VEHICLE && this.vehicles.team[m.slot] === this.team[i])) return false;
    // A nearby enemy may occupy the barrel's visual extent. Start just before contact rather than holding fire forever.
    const muzzle = muzzleContact < barrel ? Math.max(0, muzzleContact - PROJECTILE_RADIUS * 2) : barrel;
    if (!this.projectiles.reserve(profile.pellets)) return false;
    const ride = this.vehicles.ride[i], vehicle = ride >= 0 ? this.vehicles.id[ride] : 0;
    const mx = x + dx * muzzle, my = y + dy * muzzle, mz = z + dz * muzzle;
    const angle = coneAngle(weapon, this.aimStill[i], this.aimScale[i]), ordinal = this.shotOrdinal[i]++;
    for (let pellet = 0; pellet < profile.pellets; pellet++) {
      const dir = spreadDirection(this.shotDirection, dx, dy, dz, angle, this.tuning.seed, this.id[i], ordinal, weapon, pellet);
      this.projectiles.add(mx, my, mz, dir.x, dir.y, dir.z, profile.speed, Math.max(0, projectileTravelRange(travel) - muzzle), damage / profile.pellets, this.id[i], this.team[i], weapon, vehicle);
    }
    this.blockedUntil[i] = 0;
    if (this.flankState[i] === 3) this.flankState[i] = 0;
    this.shots.emit(mx, mz, mx, mz, this.team[i] as Team, this.time, my, my, weapon);
    this.events.emit('shot', this.team[i] as Team, this.time, mx, my, mz, weapon, this.id[i]);
    return true;
  }

  private fire(i: number, target: number) {
    if (this.weapon[i] === WEAPON_ID.rocket) return this.launch(i, target);
    const weapon = this.weapon[i], gun = this.weaponFor(weapon);
    if (!this.launchBolts(i, target, weapon, this.eyeX(i), this.y[i] + this.muzzle(i), this.eyeZ(i), this.reachOf(weapon), gun.damage, 0.44, gun.range)) return false;
    this.lastFire[i] = this.time; this.nextFire[i] = this.time + gun.interval / this.abilities.slow[i];
    this.totalShots++;
    return true;
  }

  /** Segment sweeps against moving capsules and hulls. Existing bolts move before this tick's new launches. */
  private advanceProjectiles() {
    const p = this.projectiles, g = this.grid, f = this.vehicles;
    if (!p.count) return;
    this.collision.beginBoltFlight();
    const hit = this.flightHit;
    for (let n = 0; n < p.count;) {
      const x = p.x[n], y = p.y[n], z = p.z[n], dx = p.dx[n], dy = p.dy[n], dz = p.dz[n];
      p.previousX[n] = x; p.previousY[n] = y; p.previousZ[n] = z;
      const stride = p.speed[n] * CONFIG.step, full = Math.min(stride, p.remaining[n]);
      const tickFraction = stride > 0 ? full / stride : 0;
      const exitX = Math.abs(dx) > 1e-9 ? ((dx > 0 ? g.halfWidth : -g.halfWidth) - x) / dx : Infinity;
      const exitZ = Math.abs(dz) > 1e-9 ? ((dz > 0 ? g.halfDepth : -g.halfDepth) - z) / dz : Infinity;
      const travel = this.collision.traceBolt(n, x, y, z, dx, dy, dz, Math.max(0, Math.min(full, exitX, exitZ)), full, stride, hit);
      const impact = hit.kind !== 0, coverHit = hit.kind === COVER ? hit.slot : -1, nx = hit.nx, ny = hit.ny, nz = hit.nz;
      p.x[n] = x + dx * travel; p.y[n] = y + dy * travel; p.z[n] = z + dz * travel; p.remaining[n] -= travel; p.travelled[n] += travel;
      if (impact) {
        if (coverHit >= 0) {
          this.terrain.cover.damage(coverHit, p.damage[n]);
          const o = p.travelled[n] <= CONE_NEAR ? this.byId.get(p.owner[n]) : undefined;
          if (o !== undefined && this.intents.coverAnchor[o] >= 0) this.totalOwnCoverHits++;
        }
        let soldierReaction = false;
        if (hit.kind === SOLDIER && this.team[hit.slot] !== p.team[n]) {
          soldierReaction = this.queueDamage(hit.slot, p.damage[n], p.owner[n], p.weapon[n]);
          if (soldierReaction && !this.damageContacts.has(hit.slot))
            this.damageContacts.set(hit.slot, { x: p.x[n], y: p.y[n], z: p.z[n] });
          this.totalProjectileHits++;
          this.infantryObserver?.hit?.(this, this.byId.get(p.owner[n]) ?? -1, hit.slot, p.damage[n], p.weapon[n]);
        } else if (hit.kind === VEHICLE && f.team[hit.slot] !== p.team[n]) { f.queueDamage(hit.slot, p.damage[n], p.owner[n], undefined, ballisticsFor(p.weapon[n]).damageType); this.totalProjectileHits++; }
        this.totalProjectileImpacts++;
        const splash = turretByEffect.get(p.weapon[n])?.splash;
        const cannonSplash = splash && this.tuning[splash.radius] > 0 && this.tuning[splash.damage] > 0;
        if (!soldierReaction && !cannonSplash)
          this.events.emit('impact', p.team[n] as Team, this.time, p.x[n], p.y[n], p.z[n], p.weapon[n]);
        this.shots.emit(p.x[n], p.z[n], p.x[n], p.z[n], p.team[n] as Team, this.time, p.y[n], p.y[n], p.weapon[n], 1);
        if (splash) {
          this.cannonSplash(p.x[n], p.y[n], p.z[n], p.team[n], p.owner[n], hit.kind, hit.slot, p.weapon[n], splash);
          // Pulse rounds burst on their first impact, including reflective cover.
          p.remove(n); continue;
        }
        const dot = dx * nx + dy * ny + dz * nz;
        if (coverHit >= 0 && hit.reflective && p.bounces[n] === 0 && dot < -0.01 && p.remaining[n] > 0.02) {
          // One physical bounce; retain attribution and the normal friendly-blocking policy.
          p.dx[n] = dx - 2 * dot * nx; p.dy[n] = dy - 2 * dot * ny; p.dz[n] = dz - 2 * dot * nz;
          p.damage[n] *= 0.65; p.bounces[n] = 1;
          p.x[n] += nx * 0.025; p.y[n] += ny * 0.025; p.z[n] += nz * 0.025;
          p.previousX[n] = p.x[n]; p.previousY[n] = p.y[n]; p.previousZ[n] = p.z[n]; p.travelled[n] = 0;
          n++; continue;
        }
      }
      if (impact || p.remaining[n] <= 1e-6 || travel < full - 1e-8) { p.remove(n); continue; }
      n++;
    }
  }

  /** Caller-owned results of this simulation's lane and flight queries (see world-collision.md). */
  private readonly laneHit = new WorldHit();
  private readonly flightHit = new WorldHit();
  private readonly blastContacts = new BlastContacts();
  private readonly bodyHit = new WorldHit();
  /** Small secondary blast; the direct target already received the cannon's full hit. */
  private cannonSplash(x: number, y: number, z: number, team: number, owner: number, directKind: number, directSlot: number,
    weapon: number, splash: NonNullable<VehicleTurret['splash']>) {
    const radius = this.tuning[splash.radius], peak = this.tuning[splash.damage];
    if (radius <= 0 || peak <= 0) return;
    const contacts = this.blastContacts, fleet = this.vehicles;
    this.collision.queryBlast(x, y, z, radius, contacts);
    for (let n = 0; n < contacts.count; n++) {
      const kind = contacts.kind[n], slot = contacts.slot[n];
      if (kind === directKind && slot === directSlot) continue;
      let distance = contacts.distance[n];
      if (kind === SOLDIER) {
        if (this.hp[slot] <= 0 || this.team[slot] === team) continue;
        distance = Math.hypot(this.x[slot] - x, this.y[slot] + CONFIG.soldier.height / 2 - y, this.z[slot] - z);
      } else if (kind === VEHICLE && fleet.team[slot] === team) continue;
      const damage = peak * Math.max(0, 1 - distance / radius);
      if (damage <= 0) continue;
      if (kind === SOLDIER) {
        this.queueDamage(slot, damage, owner, weapon);
        this.infantryObserver?.hit?.(this, this.byId.get(owner) ?? -1, slot, damage, weapon);
      } else if (kind === VEHICLE) fleet.queueDamage(slot, damage, owner, undefined, 'cannon');
      else if (kind === COVER) this.terrain.cover.damage(slot, damage);
    }
    this.explosions.emit({ x, y, z, radius, damage: peak, impulse: 0 }, this.time);
    this.events.emit('explosion', team as Team, this.time, x, y, z, weapon);
    this.totalExplosions++;
  }
  /** Checks a planned firing position without changing cooldowns, aim, or damage. */
  turretLane(i: number, x: number, y: number, z: number, target: number, range: number) {
    const ax = this.x[target] - x, ay = this.y[target] + 0.7 - y, az = this.z[target] - z, d = Math.hypot(ax, ay, az);
    if (d < 1e-7 || d > range) return false;
    const dx = ax / d, dy = ay / d, dz = az / d;
    const terrain = this.collision.traceSight(x, y, z, dx, dy, dz, d);
    if (terrain < d - 1e-5) return false;
    const lane = this.laneHit;
    this.collision.checkFireLane(i, x, y, z, dx, dy, dz, terrain, lane);
    return lane.kind === SOLDIER ? this.team[lane.slot] !== this.team[i] : lane.kind !== VEHICLE || this.vehicles.team[lane.slot] !== this.team[i];
  }
  /**
   * Launches the soldier's single rocket at the lowest point of the target he can see. The lane is checked for
   * allies exactly like a laser; allies (or the shooter) near the target are not considered. The launcher leaves his inventory.
   */
  private launch(i: number, target: number) {
    if (this.rockets.count >= this.rockets.capacity) { this.droppedRockets++; return false; }
    const x = this.eyeX(i), z = this.eyeZ(i), y = this.y[i] + this.muzzle(i), k = this.stature(target);
    let dx = 0, dy = 0, dz = 0, distance = 0;
    for (let n = 0; n < ROCKET_AIM.length && !distance; n++) {
      const ax = this.eyeX(target) - x, ay = this.y[target] + ROCKET_AIM[n] * k - y, az = this.eyeZ(target) - z, d = Math.hypot(ax, ay, az);
      if (d < 1e-6) continue;
      if (this.collision.traceSight(x, y, z, ax / d, ay / d, az / d, d) >= d - 1e-5) { dx = ax / d; dy = ay / d; dz = az / d; distance = d; }
    }
    if (!distance) { this.visible[i] = 0; this.nextSearch[i] = Math.min(this.nextSearch[i], this.time); return false; }
    const lane = this.laneHit;
    this.collision.checkFireLane(i, x, y, z, dx, dy, dz, distance, lane);
    if (lane.kind === SOLDIER && this.team[lane.slot] === this.team[i]) { this.blockShot(i, lane.slot, dx, dz); return false; }
    if (lane.kind === VEHICLE && this.vehicles.team[lane.slot] === this.team[i]) { this.totalBlockedShots++; return false; }
    this.blockedUntil[i] = 0;
    if (this.flankState[i] === 3) this.flankState[i] = 0;
    const muzzle = 0.44, mx = x + dx * muzzle, my = y + dy * muzzle, mz = z + dz * muzzle;
    // Ground and rocks are static. Destructible cover is tested during flight, so a newly opened gap stays open.
    const fuse = this.rocket.range * ROCKET_FUSE + 2;
    let limit = this.collision.traceStatic(mx, my, mz, dx, dy, dz, fuse, false), detonate = true;
    const hw = this.grid.halfWidth, hd = this.grid.halfDepth;
    const exitX = Math.abs(dx) > 1e-9 ? ((dx > 0 ? hw : -hw) - mx) / dx : Infinity;
    const exitZ = Math.abs(dz) > 1e-9 ? ((dz > 0 ? hd : -hd) - mz) / dz : Infinity;
    if (Math.min(exitX, exitZ) < limit) { limit = Math.max(0, Math.min(exitX, exitZ)); detonate = false; }
    const v = this.vehicles.ride[i];
    this.rockets.add(mx, my, mz, dx, dy, dz, limit, detonate, this.id[i], this.team[i], v >= 0 ? this.vehicles.id[v] : 0);
    this.spendRocket(i); this.totalRockets++;
    this.lastFire[i] = this.time; this.nextFire[i] = this.time + this.rocket.interval / this.abilities.slow[i];
    this.facing[i] = Math.atan2(dx, dz); this.totalShots++;
    this.aimPitch[i] = Math.atan2(dy, Math.hypot(dx, dz));
    this.events.emit('shot', this.team[i] as Team, this.time, mx, my, mz, WEAPON_ID.rocket, this.id[i]);
    this.weapon[i] = this.selectWeapon(i, Math.hypot(this.x[target] - this.x[i], this.z[target] - this.z[i], this.y[target] - this.y[i]));
    return true;
  }

  /** Moves every rocket one tick. Cover, smoke, hulls and soldiers stop it; ground, fuse and field edge were resolved at launch. */
  private advanceRockets() {
    const r = this.rockets, stride = this.tuning.rocketSpeed * CONFIG.step, hit = this.flightHit;
    for (let n = 0; n < r.count;) {
      const x = r.x[n], y = r.y[n], z = r.z[n], dx = r.dx[n], dy = r.dy[n], dz = r.dz[n];
      r.previousX[n] = x; r.previousY[n] = y; r.previousZ[n] = z;
      const travel = this.collision.traceRocket(n, x, y, z, dx, dy, dz, Math.max(0, Math.min(stride, r.limit[n] - r.travelled[n])), hit), struck = hit.blocked;
      r.x[n] = x + dx * travel; r.y[n] = y + dy * travel; r.z[n] = z + dz * travel; r.travelled[n] += travel;
      if (struck || r.travelled[n] >= r.limit[n] - 1e-6) {
        this.blastOwner = this.byId.get(r.owner[n]) ?? -1;
        this.damageSource = r.owner[n]; this.damageWeapon = KILL_CAUSE.rocket;
        if (struck || r.detonate[n]) this.explode({ x: r.x[n], y: r.y[n], z: r.z[n], radius: this.tuning.rocketRadius, damage: this.tuning.rocketDamage, impulse: this.tuning.rocketImpulse }, undefined, this.tuning.rocketVehicleDamage);
        this.damageSource = 0; this.damageWeapon = KILL_CAUSE.unknown; this.blastOwner = -1; r.remove(n); continue;
      }
      // A puff about every 0.35 u keeps fast rockets' trails continuous.
      const puffs = Math.min(4, Math.max(1, Math.ceil(travel / 0.35)));
      for (let p = 1; p <= puffs; p++) {
        const back = travel * (1 - p / puffs) + 0.2;
        this.smoke.emit(r.x[n] - dx * back, r.y[n] - dy * back, r.z[n] - dz * back, this.time - (1 - p / puffs) * CONFIG.step);
      }
      n++;
    }
  }

  /**
   * Holds fire behind an ally and, budget permitting, commits to a short sidestep away from it, perpendicular
   * to the shot. Deliberately no immediate retarget: the shot is retried on the normal fire interval.
   */
  private blockShot(i: number, ally: number, dx: number, dz: number) {
    this.totalBlockedShots++;
    this.blockedUntil[i] = this.time + 0.75;
    // A controlled soldier's controller chooses its own repositioning.
    if (this.waitingForGo[i] || this.controlled[i] && this.infantryController) return;
    if (!this.vehicles.onFoot(i) || !this.grounded[i] || this.flankState[i] === 3 || this.flankBudget <= 0) return;
    // Step to the side of the ray the ally is not on; personal handedness breaks a dead-centre block.
    const lx = -dz, lz = dx, offset = (this.x[ally] - this.x[i]) * lx + (this.z[ally] - this.z[i]) * lz;
    const preferred = Math.abs(offset) < 0.05 ? this.detourSide[i] : offset > 0 ? -1 : 1;
    const distance = this.radius[ally] + this.radius[i] + 0.2;
    for (let n = 0; n < 2; n++) {
      const side = n === 0 ? preferred : -preferred;
      const wx = this.x[i] + lx * side * distance, wz = this.z[i] + lz * side * distance;
      if (!this.flankReachable(i, wx, wz)) continue;
      this.flankBudget--; this.totalSidesteps++;
      this.flankX[i] = wx; this.flankZ[i] = wz; this.flankState[i] = 3;
      this.flankUntil[i] = this.blockedUntil[i] = this.time + 0.75;
      this.resetAnchor(i);
      return;
    }
  }

  private fireTurrets() {
    const f = this.vehicles;
    if (!f.count) return;
    const started = performance.now();
    for (let n = 0; n < f.count; n++) {
      const v = f.active[n], i = f.gunner(v);
      if (i < 0 || this.abilities.smoked[i]) continue;
      const kind = VEHICLE_TYPES[f.type[v]], gun = kind.turret;
      if (!gun) continue;
      const interval = this.tuning[gun.interval], range = this.tuning[gun.range];
      if (kind.crew.full && !f.operational(v)) continue;
      const x = f.x[v] + f.cos[v] * gun.x + f.sin[v] * gun.z;
      const y = f.y[v] + gun.y, z = f.z[v] - f.sin[v] * gun.x + f.cos[v] * gun.z;
      if (isWalker(f.type[v])) {
        const target = nearestWorldTarget(this, i, x, y, z, this.tuning.walkerCannonRange);
        if (!target) continue;
        f.walker.targets.set(v, target.ref);
        if (f.nextTurretShot[v] <= this.time && fireWorldTarget(this, i, target, gun.effect, x, y, z, this.tuning.walkerCannonRange, this.tuning.walkerCannonDamage, gun.barrel, v)) {
          f.walkerBurstVolley[v] = (f.walkerBurstVolley[v] + 1) % this.tuning.walkerBurstVolleys;
          f.nextTurretShot[v] = this.time + (f.walkerBurstVolley[v] ? this.tuning.walkerBurstInterval : interval);
          f.metrics.shots += 2;
        }
        f.turretYaw[v] = this.aimYaw[i]; f.turretPitch[v] = this.aimElevation[i];
        continue;
      }
      if (gun.splash) {
        const previous = f.cannonTargets.get(v);
        let target = previous ? resolveTarget(this, previous) : null;
        if (this.time >= f.nextTurretSearch[v] || previous && !target) {
          target = nearestWorldTarget(this, i, x, y, z, range);
          if (target) f.cannonTargets.set(v, target.ref);
          else f.cannonTargets.delete(v);
          f.nextTurretSearch[v] = this.time + .26 + (f.id[v] % 13) * .012;
        }
        if (!target || target.team === f.team[v]) continue;
        const side = (gun.barrelOffset ?? 0) * (f.walkerBurstVolley[v] ? -1 : 1), aim = Math.atan2(target.x - x, target.z - z);
        if (fireWorldTarget(this, i, target, gun.effect, x + Math.cos(aim) * side, y, z - Math.sin(aim) * side,
          range, this.tuning[gun.damage], gun.barrel, -1, f.nextTurretShot[v] <= this.time)) {
          f.nextTurretShot[v] = this.time + interval;
          f.walkerBurstVolley[v] ^= 1;
          f.metrics.shots++;
        }
        f.turretYaw[v] = this.aimYaw[i]; f.turretPitch[v] = this.aimElevation[i];
        continue;
      }
      if (range === null) continue;
      const vehicleTarget = nearestWorldTarget(this, i, x, y, z, range, true);
      if (vehicleTarget && f.nextTurretShot[v] <= this.time && fireWorldTarget(this, i, vehicleTarget, gun.effect, x, y, z, range, this.tuning[gun.damage], gun.barrel)) {
        f.nextTurretShot[v] = this.time + interval; f.metrics.shots++; continue;
      }
      let j = this.byId.get(this.target[i]) ?? -1;
      const valid = j >= 0 && this.hp[j] > 0 && this.team[j] !== this.team[i] && !this.abilities.smoked[j];
      if (this.time >= f.nextTurretSearch[v]) {
        if (!valid || Math.hypot(this.x[j] - x, this.z[j] - z, this.y[j] + 0.7 - y) > range) {
          j = this.nearest(i, range + 3.5, range, y);
          this.target[i] = j >= 0 ? this.id[j] : 0;
        }
        f.nextTurretSearch[v] = this.time + 0.28 + (f.id[v] % 13) * 0.012;
      } else if (!valid) j = -1;
      if (j < 0) continue;
      const ax = this.x[j] - x, ay = this.y[j] + 0.7 - y, az = this.z[j] - z, d = Math.hypot(ax, ay, az);
      if (d <= 1e-6) continue;
      this.trackAim(i, j, gun.effect, x, y, z);
      f.turretYaw[v] = this.aimYaw[i]; f.turretPitch[v] = this.aimElevation[i];
      if (d > range || f.nextTurretShot[v] > this.time) continue;
      if (!this.launchBolts(i, j, gun.effect, x, y, z, range, this.tuning[gun.damage], gun.barrel)) {
        f.nextTurretShot[v] = this.time + Math.min(0.05, interval); continue;
      }
      this.lastFire[i] = this.time; f.nextTurretShot[v] = this.time + interval / this.abilities.slow[i];
      this.totalShots++; f.metrics.shots++;
    }
    f.metrics.firingMs += performance.now() - started;
  }

  /** O(n) per tick: each army's firing-line frame, from last tick's engaged soldiers (or the whole army before contact). */
  private updateLines() {
    for (let team = 0; team < 2; team++) {
      let fx = this.centerX[1 - team] - this.centerX[team], fz = this.centerZ[1 - team] - this.centerZ[team];
      const length = Math.hypot(fx, fz);
      if (length > 1e-6) { fx /= length; fz /= length; } else { fx = 0; fz = team === 0 ? -1 : 1; }
      this.lineForwardX[team] = fx; this.lineForwardZ[team] = fz;
    }
    let min0 = Infinity, max0 = -Infinity, depth0 = 0, count0 = 0, allMin0 = Infinity, allMax0 = -Infinity, front0 = -Infinity;
    let min1 = Infinity, max1 = -Infinity, depth1 = 0, count1 = 0, allMin1 = Infinity, allMax1 = -Infinity, front1 = -Infinity;
    for (let i = 0; i < this.used; i++) {
      if (this.hp[i] <= 0) continue;
      const team = this.team[i], fx = this.lineForwardX[team], fz = this.lineForwardZ[team];
      const rx = this.x[i] - this.centerX[team], rz = this.z[i] - this.centerZ[team];
      const lateral = fx * rz - fz * rx, forward = fx * rx + fz * rz;
      if (team === 0) {
        if (lateral < allMin0) allMin0 = lateral; if (lateral > allMax0) allMax0 = lateral; if (forward > front0) front0 = forward;
        if (this.engaged[i]) { if (lateral < min0) min0 = lateral; if (lateral > max0) max0 = lateral; depth0 += forward; count0++; }
      } else {
        if (lateral < allMin1) allMin1 = lateral; if (lateral > allMax1) allMax1 = lateral; if (forward > front1) front1 = forward;
        if (this.engaged[i]) { if (lateral < min1) min1 = lateral; if (lateral > max1) max1 = lateral; depth1 += forward; count1++; }
      }
    }
    if (count0) { this.lineMin[0] = min0; this.lineMax[0] = max0; this.lineDepth[0] = depth0 / count0; }
    else { this.lineMin[0] = allMin0; this.lineMax[0] = allMax0; this.lineDepth[0] = front0; }
    if (count1) { this.lineMin[1] = min1; this.lineMax[1] = max1; this.lineDepth[1] = depth1 / count1; }
    else { this.lineMin[1] = allMin1; this.lineMax[1] = allMax1; this.lineDepth[1] = front1; }
  }

  private resetAnchor(i: number) { this.anchorX[i] = this.x[i]; this.anchorZ[i] = this.z[i]; this.anchorTime[i] = this.time; }

  /** A soldier that is not walking this tick (airborne, idle or firing) is never stuck; firing also ends any flank. */
  private holdFlank(i: number, engaged: number) {
    this.engaged[i] = engaged;
    if (engaged) this.flankState[i] = this.flankTries[i] = 0;
    this.resetAnchor(i);
  }

  /**
   * Runs stuck detection and flank commitment for a walking soldier. Returns true while it should steer
   * toward its waypoint, leaving the unit direction in flankDirX/Z and the remaining distance in flankDistance.
   */
  private steerFlank(i: number): boolean {
    this.engaged[i] = 0;
    let state = this.flankState[i];
    if (state && this.time >= this.flankUntil[i]) { if (state === 1 && this.flankTries[i] < 255) this.flankTries[i]++; state = this.flankState[i] = 0; }
    // Too little net displacement over the window counts as stuck, even if it shuffled every tick.
    if (this.time - this.anchorTime[i] >= this.tuning.flankStuckTime) {
      const stuck = Math.hypot(this.x[i] - this.anchorX[i], this.z[i] - this.anchorZ[i]) < this.speedOf(i) * this.tuning.flankStuckTime * 0.25;
      if (!stuck) this.resetAnchor(i);
      else if (this.flankBudget > 0) {
        this.flankBudget--;
        if (state === 1 && this.flankTries[i] < 255) this.flankTries[i]++;
        this.chooseFlank(i); state = this.flankState[i]; this.resetAnchor(i);
      }
    }
    if (!state) return false;
    const wx = this.flankX[i] - this.x[i], wz = this.flankZ[i] - this.z[i], wd = Math.hypot(wx, wz);
    // Arrival hands back to normal pursuit, now with open space beside the line.
    if (wd < (state === 3 ? 0.08 : 0.5)) {
      if (state === 2) this.flankTries[i] = 0;
      if (state === 3) this.blockedUntil[i] = 0;
      this.flankState[i] = 0; return false;
    }
    this.flankDirX = wx / wd; this.flankDirZ = wz / wd; this.flankDistance = wd;
    return true;
  }

  /** Bounded check of a flank waypoint: inside the field and, on terrain, walkable with a clear first stretch. */
  private flankReachable(i: number, wx: number, wz: number) {
    const r = this.radius[i];
    if (Math.abs(wx) > this.grid.halfWidth - r - 0.05 || Math.abs(wz) > this.grid.halfDepth - r - 0.05) return false;
    const nav = this.navigation; if (!nav) return true;
    if (!nav.walkable[this.terrain.cell(wx, wz)]) return false;
    const dx = wx - this.x[i], dz = wz - this.z[i], length = Math.hypot(dx, dz), probe = Math.min(1, 4 / (length || 1));
    return this.collision.static.checkMovement(this.x[i], this.z[i], this.x[i] + dx * probe, this.z[i] + dz * probe, r);
  }

  /** Commit a blocked soldier to a point just beyond the nearer edge of its own line, or back off when boxed in. */
  private chooseFlank(i: number) {
    const team = this.team[i], fx = this.lineForwardX[team], fz = this.lineForwardZ[team], lx = -fz, lz = fx;
    const cx = this.centerX[team], cz = this.centerZ[team], rx = this.x[i] - cx, rz = this.z[i] - cz;
    const lateral = lx * rx + lz * rz, forward = fx * rx + fz * rz;
    const tries = this.flankTries[i];
    if (tries <= 3) {
      const gap = this.tuning.flankSpacing * (1 + tries), min = this.lineMin[team], max = this.lineMax[team];
      const toMin = lateral - min, toMax = max - lateral;
      // Split the pile down the middle; personal handedness breaks near-ties.
      const preferred = Math.abs(toMin - toMax) < 0.5 ? this.detourSide[i] : toMin < toMax ? -1 : 1;
      // Ease toward the line's depth while mostly travelling sideways around it.
      const depth = forward + Math.max(0, this.lineDepth[team] - 0.8 - forward) * 0.35;
      for (let n = 0; n < 2; n++) {
        const side = n === 0 ? preferred : -preferred, edge = side < 0 ? min - gap : max + gap;
        const wx = cx + lx * edge + fx * depth, wz = cz + lz * edge + fz * depth;
        if (this.flankReachable(i, wx, wz)) {
          this.flankX[i] = wx; this.flankZ[i] = wz; this.flankState[i] = 1;
          this.flankUntil[i] = this.time + this.tuning.flankTimeout; this.totalFlanks++;
          return;
        }
      }
    }
    // Only commit to a retreat the soldier can reach. A cliff behind it may leave the route ahead as its only exit.
    const backX = this.x[i] - fx * 1.5, backZ = this.z[i] - fz * 1.5;
    const side = this.detourSide[i];
    this.flankTries[i] = 0;
    for (const offset of [side * 0.75, 0, -side * 0.75]) {
      const wx = backX + lx * offset, wz = backZ + lz * offset;
      if (!this.flankReachable(i, wx, wz)) continue;
      this.flankX[i] = wx; this.flankZ[i] = wz; this.flankState[i] = 2;
      this.flankUntil[i] = this.time + 1;
      return;
    }
    this.flankState[i] = 0;
  }

  private updateNavigation() {
    const nav = this.navigation; if (!nav) return;
    if (this.tick === 1 || this.tick % 60 === 0) {
      this.goalCounts.fill(0); this.congestedCounts.fill(0);
      // Stationary = covered under a quarter of a second's walk since the last rebuild (firing, holding or stuck).
      const still = this.tuning.speed * this.movementScale * 0.25;
      for (let i = 0; i < this.used; i++) if (this.hp[i] > 0) {
        const team = 1 - this.team[i], cell = this.terrain.cell(this.x[i], this.z[i]);
        const node = nav.walkable[cell] ? cell : nav.nodeAt(this.x[i], this.z[i]);
        if (node >= 0) {
          this.goals[team][this.goalCounts[team]++] = node;
          if (Math.hypot(this.x[i] - this.rebuildX[i], this.z[i] - this.rebuildZ[i]) < still) this.congested[this.team[i]][this.congestedCounts[this.team[i]]++] = node;
        }
        this.rebuildX[i] = this.x[i]; this.rebuildZ[i] = this.z[i];
      }
      // Only stationary friendlies congest a team's field: a column on the march should not repel itself.
      // Rifle range also seeds vantage points with a shot at the enemy, whether or not a short walk reaches it.
      for (let team = 0; team < 2; team++) nav.beginField(team, this.goals[team], this.goalCounts[team], this.congested[team], this.congestedCounts[team], this.tuning.congestionCost, this.tuning.range);
    }
    nav.advance(1024);
  }

  /** Positions stay unchanged while commands accumulate, so simultaneous blasts add. Infantry mass = 1. */
  private explode(e: Explosion, formerCrew?: readonly number[], hullDamage = e.damage) {
    if (!validExplosion(e)) { this.rejectedExplosions++; return; }
    const contacts = this.blastContacts, cover = this.terrain.cover;
    this.collision.queryBlast(e.x, e.y, e.z, e.radius, contacts, formerCrew);
    const damage = e.damage * 3, vehicleDamage = this.result === 'running', resolution = this.damageResolution || this.tick + 1;
    for (let n = 0; n < contacts.count; n++) {
      const kind = contacts.kind[n], slot = contacts.slot[n];
      if (kind === COVER) cover.damage(slot, damage * (1 - contacts.distance[n] / e.radius));
      else if (kind === SOLDIER) this.blastBody(slot, e);
      else if (kind === VEHICLE && vehicleDamage) this.vehicles.queueDamage(slot, hullDamage, this.damageSource, resolution, 'explosive');
    }
    this.explosions.emit(e, this.time); this.totalExplosions++;
    this.events.emit('explosion', 0, this.time, e.x, e.y, e.z);
  }

  private blastBody(i: number, e: Explosion) {
    this.explosionCandidates++;
    const dx = this.x[i] - e.x, dy = this.y[i] + CONFIG.soldier.height / 2 - e.y, dz = this.z[i] - e.z;
    const d = Math.hypot(dx, dy, dz);
    if (d > e.radius) return;
    if (this.hp[i] > 0) { this.queueDamage(i, e.damage, this.damageSource, this.damageWeapon); this.infantryObserver?.hit?.(this, this.blastOwner, i, e.damage, WEAPON_ID.rocket); }
    if (this.vehicles.ride[i] >= 0) return;
    const impulse = e.impulse * Math.max(0, 1 - d / e.radius);
    if (d > 1e-9) { this.velocityX[i] += dx / d * impulse; this.velocityY[i] += dy / d * impulse; this.velocityZ[i] += dz / d * impulse; }
    else this.velocityY[i] += impulse;
  }

  private wreckBlast(e: Wreck) {
    if (e.safeExit) { this.vehicles.walker.exits.push(e); return; }
    this.damageSource = e.source; this.damageWeapon = KILL_CAUSE.wreck;
    this.damageResolution = e.resolution;
    for (const id of e.crew) {
      const i = this.byId.get(id);
      if (i === undefined) continue;
      this.vehicles.awaitingEjection[i] = 0; this.grounded[i] = 0;
      if (this.hp[i] > 0) { this.vehicles.ejected[i] = 1; this.accumulateDamage(i, e.damage, e.source, KILL_CAUSE.wreck); }
      const dx = this.x[i] - e.x, dz = this.z[i] - e.z, len = Math.hypot(dx, dz);
      this.velocityX[i] += e.impulse * 0.62 * (len > 1e-6 ? dx / len : Math.sin(e.yaw));
      this.velocityZ[i] += e.impulse * 0.62 * (len > 1e-6 ? dz / len : Math.cos(e.yaw));
      this.velocityY[i] += e.impulse * 0.65;
    }
    this.explode(e, e.crew);
    this.damageSource = this.damageResolution = 0; this.damageWeapon = KILL_CAUSE.unknown;
  }

  private applyPendingDamage() {
    const f = this.vehicles;
    if (f.count) f.applyDamage();
    for (let i = 0; i < this.used; i++) if (this.pendingDamage[i] > 0) {
      if (this.hp[i] > 0) this.applySoldierDamage(i, this.pendingDamage[i], this.lethalSource[i], this.lethalResolution[i], this.lethalWeapon[i]);
      this.pendingDamage[i] = 0;
    }
    this.damageContacts.clear();
  }

  private settleDamage() {
    const f = this.vehicles;
    this.applyPendingDamage();
    let budget = WRECKS_PER_TICK;
    while (budget && f.pendingDestructions) {
      const wave = Math.min(budget, f.pendingDestructions);
      for (let n = 0; n < wave; n++) this.wreckBlast(f.takeWreck());
      budget -= wave; this.applyPendingDamage();
    }
    if (!f.pendingDestructions) f.walker.finishExits();
  }

  /** Swept upright capsules: their Minkowski sum is another vertical capsule. */
  private moveBody(i: number) {
    let remaining = CONFIG.step;
    for (let attempt = 0; attempt < CONFIG.physics.contactIterations && remaining > 1e-8; attempt++) {
      const vx = this.velocityX[i], vy = this.velocityY[i], vz = this.velocityZ[i], speed = Math.hypot(vx, vy, vz);
      if (speed < 1e-8) break;
      const dx = vx / speed, dy = vy / speed, dz = vz / speed, length = speed * remaining;
      const x = this.x[i], y = this.y[i], z = this.z[i];
      const support = this.terrain.heightAt(x, z), hit = this.bodyHit;
      const distance = this.collision.sweepBody(i, dx, dy, dz, length, hit);
      // Rocks and unwalkable slopes act as walls, so landed soldiers always stay on navigable ground.
      if (hit.kind === WALL) { this.velocityX[i] = this.velocityZ[i] = 0; continue; }
      const nx = hit.nx, ny = hit.ny, nz = hit.nz;
      const travel = Math.max(0, distance - (nx || ny || nz ? 1e-6 : 0));
      this.x[i] += dx * travel; this.y[i] += dy * travel; this.z[i] += dz * travel;
      if (this.hp[i] > 0) this.grid.insert(i, this.x[i], this.z[i]);
      if (!(nx || ny || nz)) break;
      remaining *= Math.max(0, 1 - distance / length);
      const inward = vx * nx + vy * ny + vz * nz;
      if (inward >= 0) break;
      this.velocityX[i] -= inward * nx; this.velocityY[i] -= inward * ny; this.velocityZ[i] -= inward * nz;
      // Let a perfectly centered head landing slide off instead of balancing forever.
      if (ny > 0.5 && y > support + 0.01 && Math.hypot(this.velocityX[i], this.velocityZ[i]) < 0.01) this.velocityX[i] += this.detourSide[i] * 0.25;
    }
  }

  private archiveCorpse(i: number) {
    if (!this.pendingCorpse[i]) return;
    this.pendingCorpse[i] = 0;
    this.retiredCorpses[this.retiredCorpseCount++ % CONFIG.retainedCorpses] = {
      id: this.id[i], at: this.diedAt[i] + CONFIG.corpseLifetime,
      x: this.x[i], y: this.y[i], z: this.z[i], velocityY: this.velocityY[i],
      yaw: this.facing[i], fallOffset: this.deathFallOffset[i], roll: this.deathRoll[i],
      aimPitch: this.aimPitch[i], radius: this.radius[i],
      team: this.team[i] as Team, weapon: this.weapon[i],
    };
  }

  private integrateBodies() {
    this.activeBodies = this.airborne = 0;
    for (let n = 0; n < this.used; n++) {
      const i = (this.tick + (this.tick % 2 ? n : this.used - 1 - n)) % this.used;
      if (!this.vehicles.onFoot(i)) continue;
      if (this.jumpjets.flying.size && this.jumpjets.advance(i)) { this.lastProgress[i] = this.time; continue; }
      if (this.hp[i] <= 0 && this.time - this.diedAt[i] >= CONFIG.corpseLifetime) {
        this.archiveCorpse(i);
        continue;
      }
      const ground = this.terrain.heightAt(this.x[i], this.z[i]);
      if (this.y[i] <= ground + 1e-5 && this.velocityY[i] <= 0) { this.y[i] = ground; this.velocityY[i] = 0; this.grounded[i] = 1; }
      else { this.grounded[i] = 0; this.velocityY[i] -= this.tuning.gravity * CONFIG.step; }
      if (this.velocityX[i] || this.velocityY[i] || this.velocityZ[i] || !this.grounded[i]) {
        this.activeBodies++; this.moveBody(i);
        const support = this.terrain.heightAt(this.x[i], this.z[i]);
        // Rising terrain lifts a sliding or falling body onto the surface.
        if (this.y[i] <= support + 1e-5 && this.velocityY[i] <= 0) { this.y[i] = support; this.velocityY[i] = 0; this.grounded[i] = 1; }
        else if (this.y[i] < support) this.y[i] = support;
        if (this.grounded[i]) {
          const speed = Math.hypot(this.velocityX[i], this.velocityZ[i]);
          const scale = speed > 0 ? Math.max(0, 1 - CONFIG.physics.friction * CONFIG.step / speed) : 0;
          this.velocityX[i] *= scale; this.velocityZ[i] *= scale;
        }
        if (this.hp[i] > 0) this.lastProgress[i] = this.time;
      }
      if (!this.grounded[i]) this.airborne++;
      else this.vehicles.ejected[i] = 0;
    }
  }

  step() {
    const fleet = this.vehicles;
    this.pendingDamage.fill(0, 0, this.used);
    this.explosionCandidates = this.collisionChecks = 0;
    this.time += CONFIG.step; this.tick++;
    fleet.savePrevious();
    this.centerX.fill(0); this.centerZ.fill(0);
    for (let i = 0; i < this.used; i++) {
      this.previousX[i] = this.x[i]; this.previousY[i] = this.y[i]; this.previousZ[i] = this.z[i]; this.moving[i] = 0;
      if (this.hp[i] > 0) { this.centerX[this.team[i]] += this.x[i]; this.centerZ[this.team[i]] += this.z[i]; }
    }
    this.applyCommands();
    this.updateAbilities();
    if (this.jumps.airborne.length) this.landJumps();
    fleet.place(true);
    this.updateNavigation();
    fleet.updateNavigation();
    this.integrateBodies();
    // Rockets already in flight keep flying after the result; their blasts then only move bodies.
    if (this.result !== 'running') { this.advanceRockets(); this.commitCover(); return; }
    for (let team = 0; team < 2; team++) if (this.alive[team]) { this.centerX[team] /= this.alive[team]; this.centerZ[team] /= this.alive[team]; }
    this.updateLines();
    // Caps waypoint selection so a sudden pile-up cannot spike a frame.
    this.flankBudget = Math.max(8, this.used >> 4);
    if (this.infantryController) this.decideInfantry();
    const seekInterval = Math.max(1, Math.round(this.tuning.searchInterval / CONFIG.step));
    // Alternate direction and rotate priority to avoid a permanent first-mover advantage.
    for (let n = 0; n < this.used; n++) {
      const i = (this.tick + (this.tick % 2 ? n : this.used - 1 - n)) % this.used;
      if (this.hp[i] <= 0) continue;
      if (fleet.awaitingEjection[i] || fleet.ejected[i] || !fleet.canUseHandWeapons(i)) continue;
      const opportunity = this.assetSeeking?.target(i);
      if (opportunity) { this.seekPoint(i, opportunity.x, opportunity.z, .04); continue; }
      if (!this.waitingForGo[i] && this.controlled[i] && this.infantryController) {
        if (fleet.ride[i] < 0 && fleet.reservedVehicle[i] < 0) { this.followIntent(i); continue; }
        // Boarding hands the soldier back to the built-in crew behaviour.
        if (this.intents.decidedAt[i] >= 0) { this.intents.clear(i); this.crouch[i] = 0; this.clearPeek(i); this.infantryObserver?.event(this, i, 'cleared'); }
      }
      let target = this.byId.get(this.target[i]) ?? -1;
      if (this.assetSeeking && (this.battleAssets?.pickups.size || fleet.hasContestable) && (this.tick + this.id[i] * 5) % seekInterval === 0) {
        const ordinary = target >= 0 && this.hp[target] > 0 ? Math.hypot(this.x[target] - this.x[i], this.z[target] - this.z[i]) : Infinity;
        const option = this.assetSeeking.suggest(i);
        const priority = this.weaponsEnabled && ordinary <= this.preferredRange(i) ? .20 : 0;
        if (option && option.value > priority && this.assetSeeking.commit(i, option)) continue;
      }
      const range = this.longestRange(i);
      const distance = target >= 0 ? Math.hypot(this.x[target] - this.x[i], this.z[target] - this.z[i], this.y[target] - this.y[i]) : Infinity;
      const valid = target >= 0 && this.hp[target] > 0 && this.team[target] !== this.team[i] && !this.abilities.smoked[target];
      const weapons = this.inventory[i] & ((1 << WEAPONS.length) - 1);
      const multipleWeapons = (weapons & (weapons - 1)) !== 0;
      // A shooter whose target just fell takes a moment to notice and pick another, instead of snapping on the next tick.
      if (!valid && this.target[i] !== 0 && this.engaged[i] && this.tuning.reactionDelay > 0) {
        this.target[i] = 0;
        this.reactUntil[i] = this.nextSearch[i] = this.time + this.tuning.reactionDelay * (0.5 + this.aiRng());
      }
      if (!valid || ((distance > range || multipleWeapons || this.navigation && !this.visible[i] && this.time >= this.nextRetarget[i]) && this.time >= this.nextSearch[i])) {
        if (this.time >= this.nextSearch[i] || this.target[i] !== 0) {
          // Snipers take a far enemy in reach when they can see one; everyone else (and a sniper with none) the nearest.
          const far = this.inventory[i] & SNIPER_BIT ? this.sniperTarget(i) : -1;
          // Targets within reach (long shots included) count as in sight; movement still closes to the effective range.
          const reachAll = this.longestReach(i);
          target = far >= 0 ? far : this.nearest(i, Math.max(range, reachAll) + this.tuning.searchPadding, reachAll);
          if (far >= 0) this.nearestVisible = true;
          this.target[i] = target >= 0 ? this.id[target] : 0;
          // Random ±25% spreads searches across ticks and keeps soldiers from deciding in lockstep.
          this.nextSearch[i] = this.time + this.tuning.searchInterval * (0.75 + 0.5 * this.aiRng());
          this.nextSight[i] = this.time + SIGHT_INTERVAL * (1 + (i % 5) * 0.05);
          this.visible[i] = +(target >= 0 && (!this.navigation || this.nearestVisible));
          this.nextRetarget[i] = this.time + Math.max(0.48, this.tuning.searchInterval * 1.5);
        } else target = -1;
      } else if (this.navigation && this.time >= this.nextSight[i]) {
        this.visible[i] = +this.collision.hasLineOfSight(this.eyeX(i), this.y[i] + this.muzzle(i), this.eyeZ(i), this.eyeX(target), this.y[target] + this.muzzle(target), this.eyeZ(target));
        this.nextSight[i] = this.time + SIGHT_INTERVAL * (1 + (i % 5) * 0.05);
      }
      if (this.time < this.reactUntil[i]) { this.holdFlank(i, 1); continue; }
      const tx = target >= 0 ? this.x[target] : this.centerX[1 - this.team[i]];
      const tz = target >= 0 ? this.z[target] : this.centerZ[1 - this.team[i]];
      const dx = tx - this.x[i], dz = tz - this.z[i], d = Math.hypot(dx, dz);
      const reach = target >= 0 ? Math.hypot(d, this.y[target] - this.y[i]) : d;
      this.weapon[i] = this.selectWeapon(i, reach);
      // Fire whatever reaches (above), but keep closing until the best weapon carried can fire.
      const gunRange = this.weapon[i] === NO_WEAPON ? 0 : this.preferredRange(i);
      if (d > 0.001) this.facing[i] = Math.atan2(dx, dz);
      if (this.waitingForGo[i]) { this.holdFlank(i, 1); continue; }
      if (fleet.ride[i] >= 0) continue;
      // Airborne soldiers can still aim and fire, but cannot walk until they land.
      if (!this.grounded[i]) { this.holdFlank(i, 0); continue; }
      if (fleet.reservedVehicle[i] >= 0) { this.seekTruck(i, fleet.reservedVehicle[i]); continue; }
      const inRange = gunRange > 0 && target >= 0 && (!this.navigation || this.visible[i]) && reach <= gunRange - 0.12;
      const blocked = this.time < this.blockedUntil[i];
      const engage = inRange && !blocked;
      if (this.weaponsEnabled && engage) { this.holdFlank(i, 1); continue; }
      // Blocked with no sidestep committed: hold still rather than shove into the crowd (cheap, and the lane often clears).
      if (this.weaponsEnabled && inRange && this.flankState[i] !== 3) { this.holdFlank(i, 0); continue; }
      if (d < 0.001 || !this.alive[1 - this.team[i]]) { this.holdFlank(i, 0); continue; }
      if (this.jumpjets.tryJump(i, tx, tz, d - (this.weaponsEnabled && target >= 0 ? gunRange : 0))) { this.holdFlank(i, 0); continue; }
      const stride = this.walkSpeed(i) * CONFIG.step;
      let step = Math.min(stride, Math.max(0, this.weaponsEnabled && engage ? d - gunRange + 0.08 : d));
      if (step <= 0) { this.holdFlank(i, 0); continue; }
      // Boxed in last attempt: wait it out. The anchor is left alone so stuck detection still sees the stall,
      // and a soldier committed to a flank or sidestep keeps pushing, since that is how piles clear.
      if (this.time < this.moveRetryAt[i] && !this.flankState[i]) { this.engaged[i] = 0; continue; }
      let vx = dx / d, vz = dz / d, separationX = 0, separationZ = 0;
      if (this.steerFlank(i)) { vx = this.flankDirX; vz = this.flankDirZ; step = Math.min(stride, this.flankDistance); }
      else if (this.navigation) {
        if (this.navigation.direction(this.team[i], this.x[i], this.z[i])) {
          const length = Math.hypot(this.navigation.directionX, this.navigation.directionZ);
          vx = this.navigation.directionX / length; vz = this.navigation.directionZ / length;
        } else if (!this.navigation.fields[this.team[i]].ready) { this.holdFlank(i, 0); continue; }
      }
      const refreshAvoidance = !this.navigation || (this.tick + i) % 2 === 0;
      if (refreshAvoidance) {
        const reach = this.tuning.avoidanceDistance, minX = this.grid.column(this.x[i] - reach), maxX = this.grid.column(this.x[i] + reach);
        const minZ = this.grid.row(this.z[i] - reach), maxZ = this.grid.row(this.z[i] + reach);
        for (let row = minZ; row <= maxZ; row++) for (let column = minX; column <= maxX; column++) {
          for (let j = this.grid.heads[row * this.grid.columns + column]; j >= 0; j = this.grid.next[j]) {
            if (j === i || !fleet.onFoot(j)) continue;
            if (!this.grounded[j] && Math.abs(this.y[i] - this.y[j]) >= CONFIG.soldier.height) continue;
            const ox = this.x[i] - this.x[j], oz = this.z[i] - this.z[j];
            // An axis alone outside the avoidance radius cannot contribute a force.
            if (Math.abs(ox) >= reach || Math.abs(oz) >= reach) continue;
            const dd = Math.hypot(ox, oz);
            if (dd > 1e-6 && dd < reach) { const force = (reach - dd) / reach * this.tuning.avoidanceStrength; separationX += ox / dd * force; separationZ += oz / dd * force; }
          }
        }
        this.avoidanceX[i] = separationX; this.avoidanceZ[i] = separationZ;
      } else { separationX = this.avoidanceX[i]; separationZ = this.avoidanceZ[i]; }
      vx += separationX; vz += separationZ;
      const magnitude = Math.hypot(vx, vz); vx /= magnitude || 1; vz /= magnitude || 1;
      const ox = this.x[i], oz = this.z[i];
      let moved = this.safeMove(i, ox + vx * step, oz + vz * step);
      if (!moved) {
        const side = this.detourSide[i];
        // Bounded alternatives let columns spill sideways without contact penetration.
        for (let attempt = 0; attempt < 6 && !moved; attempt++) {
          const c = this.detourCos[attempt], s = this.detourSin[attempt] * side;
          moved = this.safeMove(i, ox + (vx * c - vz * s) * step, oz + (vx * s + vz * c) * step);
        }
      }
      if (moved) this.moving[i] = 1;
      else if (this.tuning.moveRetryDelay > 0) this.moveRetryAt[i] = this.time + this.tuning.moveRetryDelay * (0.5 + this.aiRng());
    }
    if (this.alive[0] && this.alive[1]) fleet.step();
    this.advanceProjectiles();
    if (this.weaponsEnabled) for (let i = 0; i < this.used; i++) {
      if (this.hp[i] <= 0) continue;
      if (fleet.awaitingEjection[i] || fleet.ejected[i] || !fleet.canUseHandWeapons(i)) continue;
      if (fleet.count && fleet.onFoot(i) && !this.abilities.smoked[i] && (this.waitingForGo[i] || !this.controlled[i] || this.intents.fire[i])) {
        const tagged = this.intents.worldTargets.get(i);
        const target = tagged ? resolveTarget(this, tagged) : nearestWorldTarget(this, i, this.x[i], this.y[i] + this.muzzle(i), this.z[i], this.longestReach(i), true);
        if (target) {
          const distance = Math.hypot(target.x - this.x[i], target.z - this.z[i]), weapon = this.selectWeapon(i, distance);
          if (weapon !== NO_WEAPON && this.nextFire[i] <= this.time && fireWorldTarget(this, i, target, weapon, this.x[i], this.y[i] + this.muzzle(i), this.z[i], this.reachOf(weapon), this.weaponFor(weapon).damage, 0.44)) {
            this.weapon[i] = weapon; this.nextFire[i] = this.time + this.weaponFor(weapon).interval / this.abilities.slow[i]; continue;
          }
          if (weapon !== NO_WEAPON) continue;
        }
      }
      if (!this.waitingForGo[i] && this.controlled[i] && this.infantryController && fleet.ride[i] < 0 && fleet.reservedVehicle[i] < 0) { this.fireIntent(i); continue; }
      const target = this.byId.get(this.target[i]);
      // Re-evaluate after movement so the gun fired always matches the resolved range.
      this.weapon[i] = this.selectWeapon(i, target === undefined ? Infinity : Math.hypot(this.x[target] - this.x[i], this.z[target] - this.z[i], this.y[target] - this.y[i]));
      if (target !== undefined && this.hp[target] > 0 && this.weapon[i] !== NO_WEAPON && this.weapon[i] !== WEAPON_ID.rocket)
        this.trackAim(i, target, this.weapon[i], this.eyeX(i), this.y[i] + this.muzzle(i), this.eyeZ(i));
      // Soldiers inside smoke cannot shoot out.
      if (this.weapon[i] === NO_WEAPON || this.nextFire[i] > this.time || this.abilities.smoked[i]) continue;
      if (target !== undefined && this.hp[target] > 0 && this.team[target] !== this.team[i] && !this.abilities.smoked[target]
        && (!this.navigation || this.visible[i])
        && Math.hypot(this.x[target] - this.x[i], this.z[target] - this.z[i], this.y[target] - this.y[i]) <= this.reachOf(this.weapon[i])
        && this.fire(i, target)) continue;
      // Stay ready and retry shortly. Skipping a whole interval cost a sniper 1.8 s every time its target fell to rifle
      // fire just before its shot (a mission replay: one sniper fired 0 shots in 33 s).
      this.nextFire[i] = Math.max(this.nextFire[i], this.time + FIRE_RETRY_TICKS * CONFIG.step - 1e-9);
    }
    if (this.weaponsEnabled && fleet.count) this.fireTurrets();
    // After firing, so a rocket that lands this tick adds its blast to the same simultaneous damage pass.
    this.advanceRockets();
    this.settleDamage();
    this.commitCover();
    if ((!this.alive[0] || !this.alive[1]) && !fleet.pendingDestructions && !this.projectiles.count && !this.rockets.count && !this.hatchHolds()) {
      this.result = !this.alive[0] && !this.alive[1] ? 'draw' : this.alive[0] ? 'plutonians' : 'sectoids';
      this.endedAt = this.time; fleet.place();
    }
  }

  /** Publish collision, anchors and navigation together, batching every impact from this tick. */
  private commitCover() {
    if (this.terrain.cover.commit()) {
      if (this.navigation) this.navigation = new Navigation(this.terrain, this.tuning.radius);
      this.terrain.cover.buildAnchors(this.tuning.radius);
      this.rebuildX.fill(Infinity); this.rebuildZ.fill(Infinity);
      for (const i of this.intents.remapCover(this.terrain.cover.anchors, this.used)) {
        this.intents.redecide[i] = Math.max(this.intents.redecide[i], 1);
        this.infantryObserver?.event(this, i, 'coverRelease', COVER_RELEASE.destroyed);
      }
    }
  }

  /**
   * Scheduled controller decisions, all taken from the state at the start of this tick (before any movement).
   * Each soldier decides every `decisionInterval` ticks, staggered by ID; a blocked waypoint, a dead target or a
   * first decision asks for an early slot, within a per-tick budget. Slot order keeps ties stable.
   */
  private decideInfantry() {
    const controller = this.infantryController!, it = this.intents, f = this.vehicles, observer = this.infantryObserver;
    // Early slots (between scheduled ones): first decisions and lost targets first (the soldier has stopped shooting),
    // blocked walkers within a smaller share. Small battles keep a floor of 8.
    const budget = Math.max(8, this.used >> 5), blockedBudget = Math.max(8, this.used >> 7), router = controller as InfantryController & { intervalOf?(id: number): number };
    let prepared = false, early = 0, blockedEarly = 0;
    for (let i = 0; i < this.used; i++) {
      if (this.waitingForGo[i] || !this.controlled[i] || this.hp[i] <= 0 || f.ride[i] >= 0 || f.reservedVehicle[i] >= 0 || f.awaitingEjection[i] || f.ejected[i]) continue;
      const id = this.id[i], interval = Math.max(1, router.intervalOf?.(id) ?? controller.decisionInterval);
      if ((this.tick + id * 5) % interval !== 0) {
        const urgent = it.decidedAt[i] < 0 || it.redecide[i] === 2;
        if (!(urgent || it.redecide[i]) || early >= budget || (!urgent && blockedEarly >= blockedBudget)) continue;
        early++; if (!urgent) blockedEarly++;
      }
      if (!prepared) { controller.prepare?.(this); prepared = true; }
      const intent = controller.decide(this, id);
      if (!it.set(i, intent, this.tick, this.terrain.cover.anchors.length, this.hp)) observer?.event(this, i, 'coverRelease', COVER_RELEASE.replaced);
      this.totalDecisions++;
      observer?.decided?.(this, i, intent);
    }
  }

  /** Executes a controlled soldier's movement and aim for this tick using the shared steering and collision code. */
  private followIntent(i: number) {
    const it = this.intents, observer = this.infantryObserver;
    const worldRef = it.worldTargets.get(i);
    if (worldRef && !resolveTarget(this, worldRef)) { it.worldTargets.delete(i); it.redecide[i] = 2; }
    let target = it.target[i] ? this.byId.get(it.target[i]) ?? -1 : -1;
    if (it.target[i] && (target < 0 || this.hp[target] <= 0 || this.team[target] === this.team[i] || this.abilities.smoked[target])) {
      it.target[i] = 0; it.redecide[i] = 2; target = -1; observer?.event(this, i, 'targetLost');
    }
    this.target[i] = target >= 0 ? this.id[target] : 0;
    let reach = Infinity;
    if (target >= 0) {
      const dx = this.x[target] - this.x[i], dz = this.z[target] - this.z[i], d = Math.hypot(dx, dz);
      reach = Math.hypot(d, this.y[target] - this.y[i]);
      if (d > 0.001) this.facing[i] = Math.atan2(dx, dz);
    }
    this.weapon[i] = this.intentWeapon(i, reach);
    if (it.coverAnchor[i] >= 0 || this.crouch[i] > 0 || this.lift[i] || this.leanX[i] || this.leanZ[i]) this.coverStep(i, target);
    const aiming = it.fire[i] && target >= 0 ? 1 : 0;
    // Airborne soldiers can still aim and fire, but cannot walk until they land.
    const ox = this.x[i], oz = this.z[i], dx = it.x[i] - ox, dz = it.z[i] - oz, d = Math.hypot(dx, dz);
    // Knocked off a waypoint it had reached (a blast, a shove): walk back to it.
    if (it.arrived[i] && it.mode[i] === MOVE && d > 0.4) { it.arrived[i] = 0; it.stall[i] = 0; it.best[i] = Infinity; }
    if (!this.grounded[i] || it.mode[i] !== MOVE || it.arrived[i]) { this.holdFlank(i, aiming); return; }
    if (d < 0.05) { it.arrived[i] = 1; observer?.event(this, i, 'arrived'); this.holdFlank(i, aiming); return; }
    if (it.jump[i] === 2) {
      it.jump[i] = 1;
      const started = this.jumpjets.start(i, it.x[i], it.z[i]);
      if (started) this.infantryObserver?.event(this, i, 'jumped');
      if (!started) { it.mode[i] = 0; it.redecide[i] = 1; this.infantryObserver?.event(this, i, 'blocked'); }
      this.holdFlank(i, 0); return;
    }
    if (it.jump[i] === 0 && this.jumpjets.tryJump(i, it.x[i], it.z[i], d)) { this.holdFlank(i, 0); return; }
    if (target < 0) this.facing[i] = Math.atan2(dx, dz);
    this.engaged[i] = 0;
    const step = Math.min(this.walkSpeed(i) * CONFIG.step, d), sx = dx / d * step, sz = dz / d * step;
    let moved = this.safeMove(i, ox + sx, oz + sz);
    for (let n = 0; n < 6 && !moved; n++) {
      const c = this.detourCos[n], s = this.detourSin[n] * this.detourSide[i];
      moved = this.safeMove(i, ox + sx * c - sz * s, oz + sx * s + sz * c);
    }
    // Still for half a second: squeeze past allies walking head-on into it, straight on or by the detours.
    if (!moved && this.time - this.lastProgress[i] >= SQUEEZE_AFTER) {
      moved = this.safeMove(i, ox + sx, oz + sz, true);
      for (let n = 0; n < 6 && !moved; n++) {
        const c = this.detourCos[n], s = this.detourSin[n] * this.detourSide[i];
        moved = this.safeMove(i, ox + sx * c - sz * s, oz + sx * s + sz * c, true);
      }
    }
    if (moved) this.moving[i] = 1;
    // Blocked = no new best distance to the waypoint for 30 ticks (sliding or jittering against an obstacle counts).
    // A full stop reports sooner (6 ticks).
    const left = Math.hypot(it.x[i] - this.x[i], it.z[i] - this.z[i]);
    if (left < it.best[i] - 0.01) { it.best[i] = left; it.stall[i] = 0; }
    else if (++it.stall[i] >= (moved ? 30 : 6)) { it.stall[i] = 0; it.best[i] = left; it.redecide[i] = Math.max(it.redecide[i], 1); observer?.event(this, i, 'blocked'); }
  }

  /**
   * Runs a cover plan for one tick (see Intent.cover): approach -> hide -> peek -> hide, moving the intent's waypoint
   * between the protected point and the peek point, and the stance between crouched and standing. Ends the plan on
   * expiry, a lapsed reservation, knockback, or repeated peeks without a shot (a blocked lane).
   */
  private coverStep(i: number, target: number) {
    const it = this.intents, observer = this.infantryObserver, tick = this.tick;
    let goal = 0;
    this.clearPeek(i);
    if (it.coverAnchor[i] >= 0) {
      let phase = it.coverPhase[i], reason = -1;
      if (tick > it.coverUntil[i]) reason = COVER_RELEASE.expired;
      else if (!this.grounded[i] && phase !== COVER_APPROACH) reason = COVER_RELEASE.knocked;
      else if (phase === COVER_APPROACH && tick > it.claimUntil[i]) reason = COVER_RELEASE.expired;
      else if (phase === COVER_APPROACH && it.stall[i] === 0) it.claimUntil[i] = tick + COVER_HOLD_TICKS;
      if (reason < 0 && phase === COVER_APPROACH && Math.hypot(this.x[i] - it.coverX[i], this.z[i] - it.coverZ[i]) < COVER_ARRIVE) {
        phase = it.coverPhase[i] = COVER_HIDE; it.phaseAt[i] = tick; observer?.event(this, i, 'coverHide');
      }
      if (reason < 0 && phase !== COVER_APPROACH) {
        it.claimUntil[i] = tick + COVER_HOLD_TICKS;
        const elapsed = (tick - it.phaseAt[i]) * CONFIG.step;
        if (phase === COVER_HIDE) {
          // Hidden time counts from getting back to the protected point (a side peek walks back first).
          if (Math.hypot(this.x[i] - it.coverX[i], this.z[i] - it.coverZ[i]) >= COVER_ARRIVE) it.phaseAt[i] = tick;
          if (it.fire[i] && target >= 0 && this.weapon[i] !== NO_WEAPON && elapsed >= MIN_HIDE && this.nextFire[i] - this.time <= PEEK_LEAD) {
            phase = it.coverPhase[i] = COVER_PEEK; it.phaseAt[i] = tick; it.peekShots[i] = 0; this.peekFor[i] = 0; observer?.event(this, i, 'coverPeek');
          }
        } else {
          const cooldown = this.nextFire[i] - this.time, longest = PEEK_MAX + (it.peekStand[i] ? 0 : PEEK_STEP);
          if (it.peekShots[i] && (cooldown > PEEK_HIDE_COOLDOWN || elapsed >= PEEK_MIN) || elapsed >= longest || !it.fire[i] || target < 0) {
            const missed = !it.peekShots[i] && it.fire[i] && target >= 0;
            it.peekFails[i] = missed ? it.peekFails[i] + 1 : 0;
            if (it.peekFails[i] >= 2) reason = COVER_RELEASE.laneBlocked;
            else { phase = it.coverPhase[i] = COVER_HIDE; it.phaseAt[i] = tick; observer?.event(this, i, 'coverHide'); }
          }
        }
      }
      if (reason >= 0) {
        it.releaseCover(i); it.redecide[i] = Math.max(it.redecide[i], 1);
        observer?.event(this, i, 'coverRelease', reason);
      } else {
        const out = phase === COVER_PEEK && !it.peekStand[i], anchor = it.coverSpot[i] ?? this.terrain.cover.anchors[it.coverAnchor[i]];
        // Each peek is fitted to its target (refitted when the target changes).
        if (phase === COVER_PEEK && target >= 0 && anchor && this.peekFor[i] !== this.id[target]) this.fitPeek(i, target, anchor);
        const sideX = this.peekPointX(i), sideZ = this.peekPointZ(i);
        // Walk round the corner first when the cover stands in the way; passed once within COVER_VIA of it.
        if (phase === COVER_APPROACH && Number.isFinite(it.viaX[i]) && Math.hypot(this.x[i] - it.viaX[i], this.z[i] - it.viaZ[i]) < COVER_VIA) it.viaX[i] = it.viaZ[i] = NaN;
        const via = phase === COVER_APPROACH && Number.isFinite(it.viaX[i]);
        const wx = via ? it.viaX[i] : out ? sideX : it.coverX[i], wz = via ? it.viaZ[i] : out ? sideZ : it.coverZ[i];
        if (it.x[i] !== wx || it.z[i] !== wz) { it.x[i] = wx; it.z[i] = wz; it.arrived[i] = 0; it.stall[i] = 0; it.best[i] = Infinity; }
        // Low cover: crouched while hidden, and on a side peek until a standing muzzle would have a line to the target
        // (or the peek point is reached), so the head does not show over the cover before the rifle clears its edge.
        let low = phase === COVER_HIDE;
        if (!low && out && Math.hypot(this.x[i] - sideX, this.z[i] - sideZ) >= COVER_ARRIVE)
          low = target < 0 || !this.collision.hasLineOfSight(this.x[i], this.y[i] + 0.7, this.z[i], this.x[target], this.y[target] + this.muzzle(target), this.z[target]);
        goal = it.coverCrouch[i] && low ? 1 : 0;
        if (phase === COVER_PEEK && anchor && this.peekFor[i]) {
          if (it.peekStand[i] && it.coverCrouch[i]) {
            // Over low cover: rise only until the eye (top of the head) sees the target; head and shoulders show.
            this.lift[i] = 1; this.peekCrouch[i] = this.fitCrouch[i]; goal = this.peekCrouch[i];
          } else if (out && Math.hypot(this.x[i] - sideX, this.z[i] - sideZ) < COVER_ARRIVE) {
            // At a side peek: lean the eye and muzzle round the edge.
            this.leanX[i] = anchor.leanX; this.leanZ[i] = anchor.leanZ;
          }
        }
      }
    }
    // Ramp toward the goal (exactly reaching it: peekCrouch is stored at the same Float32 precision as crouch).
    const rate = CONFIG.step / CROUCH_TIME, crouch = this.crouch[i];
    this.crouch[i] = crouch < goal ? Math.min(goal, crouch + rate) : Math.max(goal, crouch - rate);
  }
  /** Peeking and standing fully up; a side peek fires from its peek point, or wherever it stopped short of it (not on
   * the move: a moving aim has twice the spread, and the edge of the cover clips it). */
  private inPeekPose(i: number) {
    const it = this.intents;
    return it.coverPhase[i] === COVER_PEEK && this.crouch[i] === this.peekCrouch[i]
      && (it.peekStand[i] || !this.moving[i] || Math.hypot(this.x[i] - this.peekPointX(i), this.z[i] - this.peekPointZ(i)) < COVER_ARRIVE);
  }

  /** Pulls the trigger for a controlled soldier when its intent asks and the game's rules allow it. */
  private fireIntent(i: number) {
    const it = this.intents, observer = this.infantryObserver, target = it.target[i] ? this.byId.get(it.target[i]) : undefined;
    if (target === undefined || this.hp[target] <= 0 || this.abilities.smoked[target] || this.abilities.smoked[i]) return;
    const distance = Math.hypot(this.x[target] - this.x[i], this.z[target] - this.z[i], this.y[target] - this.y[i]);
    this.weapon[i] = this.intentWeapon(i, distance);
    if (this.weapon[i] !== NO_WEAPON && this.weapon[i] !== WEAPON_ID.rocket) this.trackAim(i, target, this.weapon[i], this.eyeX(i), this.y[i] + this.muzzle(i), this.eyeZ(i));
    if (this.weapon[i] === NO_WEAPON || this.nextFire[i] > this.time) return;
    // Out of effective range, a soldier that sees its target takes the long shot (the decision never weighed one);
    // inside it, holding fire is the controller's call.
    const range = this.weaponFor(this.weapon[i]).range;
    if (!it.fire[i] && distance <= range) { observer?.event(this, i, 'holdFire'); return; }
    // In cover: shoot only from the peek pose (standing, or at the peek point), never from the hidden one. Walking
    // there, it fires on the move like any walk.
    if (it.coverAnchor[i] >= 0 && it.coverPhase[i] !== COVER_APPROACH && !this.inPeekPose(i)) return;
    if (distance > this.reachOf(this.weapon[i])) { observer?.event(this, i, 'outOfRange'); return; }
    const blocked = this.totalBlockedShots;
    if (this.fire(i, target)) {
      // A peek's burst time (PEEK_MIN, PEEK_MAX) counts from its first shot, not from leaving the hidden point.
      if (it.coverAnchor[i] >= 0 && it.peekShots[i]++ === 0) it.phaseAt[i] = this.tick;
      observer?.event(this, i, 'fired', this.weapon[i]); return;
    }
    observer?.event(this, i, this.totalBlockedShots !== blocked ? 'shotBlockedFriendly' : 'shotBlockedTerrain');
    // Retry a blocked lane every few ticks rather than casting every tick.
    this.nextFire[i] = Math.max(this.nextFire[i], this.time + FIRE_RETRY_TICKS * CONFIG.step - 1e-9);
  }

  private seekTruck(i: number, v: number) {
    this.seekPoint(i, this.vehicles.x[v], this.vehicles.z[v], 1.1 + this.radius[i]);
  }
  private seekPoint(i: number, x: number, z: number, reach: number) {
    const ox = this.x[i], oz = this.z[i], dx = x - ox, dz = z - oz;
    const distance = Math.hypot(dx, dz);
    this.holdFlank(i, 0);
    if (distance <= reach) return;
    const stride = Math.min(distance, this.walkSpeed(i) * CONFIG.step), sx = dx / distance * stride, sz = dz / distance * stride;
    let moved = this.safeMove(i, ox + sx, oz + sz);
    for (let n = 0; n < 6 && !moved; n++) {
      const c = this.detourCos[n], s = this.detourSin[n] * this.detourSide[i];
      moved = this.safeMove(i, ox + sx * c - sz * s, oz + sx * s + sz * c);
    }
    this.moving[i] = +moved;
  }

  private cast(c: Extract<Command, { type: 'ability' }>) {
    const a = this.abilities, kind: number | undefined = ABILITY[c.ability], teams = c.teams & 3;
    if (kind === undefined || !teams || this.result !== 'running' || !Number.isFinite(c.x) || !Number.isFinite(c.z)
      || !(c.radius > 0) || !Number.isFinite(c.radius) || a.readyTime(teams, kind) > this.time + 1e-9) { a.rejectedCasts++; return; }
    const strengthKey = kind === ABILITY.plasma ? 'plasmaDamage' : kind === ABILITY.smoke ? 'smokeDuration' : undefined;
    if (c.strength !== undefined && (!strengthKey || !validValue(strengthKey, c.strength))) { a.rejectedCasts++; return; }
    const t = ABILITY_TUNING[kind];
    const duration = kind === ABILITY.smoke ? c.strength ?? this.tuning.smokeDuration : this.tuning[t.duration];
    const slot = a.add(kind, teams, c.x, c.z, castRadius(c.ability, c.radius), this.time, this.tuning[t.delay], duration);
    if (slot < 0) { a.rejectedCasts++; return; }
    a.plasmaDamage[slot] = kind === ABILITY.plasma && c.strength !== undefined ? c.strength : -1;
    if (kind === ABILITY.plasma) {
      // The bolt lands uniformly within the scatter disc. Seeded by zone id, so it is fixed at cast time and replays match.
      const roll = random(this.tuning.seed ^ Math.imul(a.zoneId[slot], 0x9e3779b9)), d = PLASMA.scatter * Math.sqrt(roll()), angle = roll() * Math.PI * 2;
      a.impactX[slot] = c.x + Math.cos(angle) * d; a.impactZ[slot] = c.z + Math.sin(angle) * d;
    }
    for (let team = 0; team < 2; team++) if (teams & (1 << team)) a.readyAt[team * ABILITY_TUNING.length + kind] = this.time + this.tuning[t.cooldown];
    if (kind === ABILITY.reinforce) a.drops.set(a.zoneId[slot], c.drop ?? []);
    a.lastCast = a.zoneId[slot]; a.totalCasts++;
    this.abilityAccepted?.(a.lastCast, c);
  }

  /** Smoking craters (biome props) on this map: positions and when each next puffs smoke. Built on first use. */
  private craters: { x: Float64Array; z: Float64Array; next: Float64Array; smoke: CraterSmoke } | null = null;
  /** Each smoking crater puffs the Smoke Screen ability's smoke over itself on its biome's timer (biomes.ts). */
  private updateCraterSmoke() {
    if (!this.craters) {
      const list = this.terrain.cover.objects.filter(o => o.kind === 'smoking-crater');
      const smoke = biomeById(this.terrain.biome ?? undefined)?.craterSmoke ?? CRATER_SMOKE;
      this.craters = { x: Float64Array.from(list, o => o.x), z: Float64Array.from(list, o => o.z), smoke,
        next: Float64Array.from(list, (_, k) => smoke.first + k * smoke.stagger % smoke.every) };
    }
    const { x, z, next, smoke } = this.craters;
    if (!next.length || this.result !== 'running') return;
    for (let k = 0; k < next.length; k++) if (this.time >= next[k] - 1e-9) {
      next[k] += smoke.every;
      // Both teams' bits: the smoke belongs to no one. A full pool simply skips this puff.
      this.abilities.add(ABILITY.smoke, 3, x[k], z[k], smoke.radius, this.time, 0, smoke.lasts);
    }
  }

  /** Resolves due zones and marks the soldiers inside active ones. Runs right after commands, before anyone moves. */
  private updateAbilities() {
    const a = this.abilities;
    this.updateCraterSmoke();
    a.resetMarks(this.used);
    if (!a.used) return;
    for (let n = 0; n < a.capacity; n++) {
      if (a.state[n] === ZONE_FREE) continue;
      if (a.state[n] === ZONE_PENDING && this.time >= a.resolveAt[n] - 1e-9) {
        // A battle that ended first cancels the cast; the client refunds failed zones.
        const before = a.evacuated.length, ok = this.result === 'running' && this.resolveAbility(n);
        a.state[n] = ok ? ZONE_ACTIVE : ZONE_FAILED;
        a.results.set(a.zoneId[n], { ok, evacuated: a.evacuated.length - before });
      }
      if (a.state[n] === ZONE_ACTIVE) {
        if (this.time >= a.endAt[n] - 1e-9) a.state[n] = ZONE_DONE;
        else this.markZone(n);
      }
      if (a.state[n] === ZONE_DONE && this.time >= a.endAt[n] + ZONE_LINGER || a.state[n] === ZONE_FAILED && this.time >= a.resolveAt[n] + ZONE_LINGER) a.free(n);
    }
  }

  private insideZone(i: number, n: number) {
    const a = this.abilities, dx = this.x[i] - a.x[n], dz = this.z[i] - a.z[n];
    return this.hp[i] > 0 && dx * dx + dz * dz <= a.radius[n] * a.radius[n];
  }

  /** One tick of an active zone's effect on everyone inside, friend or foe (only smoke lasts; plasma strikes once). */
  private markZone(n: number) {
    const a = this.abilities, kind = a.kind[n];
    if (kind === ABILITY.smoke) {
      for (let i = 0; i < this.used; i++) if (this.insideZone(i, n)) { a.smoked[i] = 1; a.marked = true; }
    }
  }

  /** The moment a zone takes effect. False = the cast fails (a teleport with an enemy inside). */
  private resolveAbility(n: number) {
    const a = this.abilities, kind = a.kind[n], teams = a.teams[n];
    if (kind === ABILITY.teleport) {
      for (let i = 0; i < this.used; i++) if (this.insideZone(i, n) && !(teams & (1 << this.team[i]))) return false;
      for (let i = 0; i < this.used; i++) if (this.insideZone(i, n) && this.vehicles.ride[i] < 0) this.evacuate(i);
    } else if (kind === ABILITY.reinforce) this.landPod(n);
    else if (kind === ABILITY.plasma) this.plasmaStrike(n);
    return true;
  }

  /** The plasma bolt hits: one blast, friend or foe, at the landing spot drawn when the zone was cast. */
  private plasmaStrike(n: number) {
    const a = this.abilities, x = a.impactX[n], z = a.impactZ[n];
    this.damageSource = -1; this.damageWeapon = KILL_CAUSE.ability;
    this.explode({ x, y: this.terrain.heightAt(x, z) + 0.5, z, radius: PLASMA.boltRadius,
      damage: a.plasmaDamage[n] >= 0 ? a.plasmaDamage[n] : this.tuning.plasmaDamage, impulse: this.tuning.plasmaImpulse, look: EXPLOSION_LOOK.plasma });
    this.damageSource = 0; this.damageWeapon = KILL_CAUSE.unknown;
  }

  /** Takes a living soldier off the battlefield: no corpse, no death; the slot can be reused. */
  private evacuate(i: number) {
    this.abilities.evacuated.push({ id: this.id[i], team: this.team[i] as 0 | 1, inventory: this.inventory[i] });
    this.abilities.evacuatedIds.add(this.id[i]);
    this.vehicles.soldierDied(i);
    this.hp[i] = 0; this.pendingDamage[i] = 0; this.diedAt[i] = -Infinity; this.pendingCorpse[i] = 0;
    this.target[i] = 0; this.moving[i] = 0;
    this.intents.clear(i);
    this.grid.remove(i); this.alive[this.team[i]]--;
    if (!this.alive[this.team[i]]) this.lastResolution[this.team[i]] = 0;
  }

  /** The pod's blast (half a rocket's across), then its passengers on open ground in a spiral around the impact. */
  private landPod(n: number) {
    const a = this.abilities, cx = a.x[n], cz = a.z[n], zoneId = a.zoneId[n];
    const drops = a.drops.get(zoneId) ?? [], landed: { tag: number; id: number }[] = [];
    a.drops.delete(zoneId);
    this.damageSource = -1; this.damageWeapon = KILL_CAUSE.ability;
    this.explode({ x: cx, y: this.terrain.heightAt(cx, cz) + 0.4, z: cz,
      radius: CONFIG.podBlastRadius, damage: this.tuning.podDamage, impulse: this.tuning.podImpulse });
    this.damageSource = 0; this.damageWeapon = KILL_CAUSE.unknown;
    const reach = Math.max(3, a.radius[n] + 1);
    let spot = 0;
    for (const drop of drops) {
      let id: number | null = null;
      for (; spot < 600 && id === null; spot++) {
        const r = 0.62 * Math.sqrt(spot), angle = spot * 2.399963;
        if (r > reach) { spot = 600; break; }
        id = this.spawn(drop.team, cx + Math.cos(angle) * r, cz + Math.sin(angle) * r);
      }
      if (id !== null && drop.inventory !== undefined) {
        const slot = this.byId.get(id)!;
        this.inventory[slot] = drop.inventory;
        this.weapon[slot] = this.selectWeapon(slot, Infinity);
        if (this.weapon[slot] !== NO_WEAPON) this.nextFire[slot] = this.time + (this.nextFire[slot] - this.time) * this.weaponFor(this.weapon[slot]).interval / this.rifle.interval;
      }
      if (id !== null) this.configureDrop?.(this.byId.get(id)!, drop);
      landed.push({ tag: drop.tag, id: id ?? 0 });
    }
    a.landed.set(zoneId, landed);
  }

  /**
   * Hatch jumps keep the battle open: it is not decided while anyone is still in the air (victory waits for them to land,
   * so they are counted), nor while the player's field is empty but they can still send someone.
   */
  private hatchHolds() {
    const jumps = this.jumps;
    return jumps.airborne.length > 0 || jumps.open && !this.alive[0] && this.alive[1] > 0;
  }

  private acceptJump(c: Extract<Command, { type: 'jump' }>) {
    const jumps = this.jumps, drop = c.drop;
    if (this.result !== 'running' || !drop || (drop.team !== 0 && drop.team !== 1) || !Number.isFinite(c.x) || !Number.isFinite(c.z)
      || Math.abs(c.x) > this.grid.halfWidth || Math.abs(c.z) > this.grid.halfDepth || !(c.flight >= 0) || !Number.isFinite(c.flight)) { jumps.rejected++; return; }
    const jump: Jump = { id: jumps.nextId++, drop: { ...drop }, x: c.x, z: c.z, landAt: this.time + c.flight, ...(c.bought === undefined ? {} : { bought: c.bought }) };
    // Kept in landing order, so landJumps only looks at the front.
    let index = jumps.airborne.length;
    while (index && jumps.airborne[index - 1].landAt > jump.landAt) index--;
    jumps.airborne.splice(index, 0, jump);
    this.jumpAccepted?.(jump);
  }

  /** Jumpers whose flight is over touch down: on their spot, or the nearest open ground around it if someone took it. */
  private landJumps() {
    const airborne = this.jumps.airborne;
    while (airborne.length && airborne[0].landAt <= this.time + 1e-9) {
      const { id: jumpId, drop, x, z, bought } = airborne.shift()!;
      let id: number | null = null;
      for (let spot = 0; spot < 200 && id === null; spot++) {
        const r = 0.62 * Math.sqrt(spot), angle = spot * 2.399963;
        if (r > 6) break;
        id = this.spawn(drop.team, x + Math.cos(angle) * r, z + Math.sin(angle) * r);
      }
      if (id !== null) {
        const slot = this.byId.get(id)!;
        if (drop.inventory !== undefined) {
          this.inventory[slot] = drop.inventory;
          this.weapon[slot] = this.selectWeapon(slot, Infinity);
          if (this.weapon[slot] !== NO_WEAPON) this.nextFire[slot] = this.time + (this.nextFire[slot] - this.time) * this.weaponFor(this.weapon[slot]).interval / this.rifle.interval;
        }
        this.configureDrop?.(slot, drop);
        if (bought !== undefined && drop.team === 0) this.battleAssets?.purchased(id, bought);
      }
      this.jumps.landed.set(jumpId, id ?? 0);
    }
  }

  private applyCommands(combat = true) {
    let deferred = 0;
    for (const command of this.commands) {
      if (command.type === 'spawn') { if (this.spawn(command.team, command.x, command.z, command.weapon) === null) this.rejectedSpawns++; }
      else if (command.type === 'explode') {
        if (!combat) this.commands[deferred++] = command;
        else if (this.result === 'running') this.explode(command);
      }
      else if (command.type === 'ability') this.cast(command);
      else if (command.type === 'jump') this.acceptJump(command);
      else if (command.type === 'hatch') this.jumps.open = command.open === true;
      else if (command.type === 'squadGo') {
        if (this.result !== 'running') continue;
        for (const id of command.ids) {
          const i = this.byId.get(id);
          if (i === undefined || this.team[i] !== 0 || !this.waitingForGo[i]) continue;
          this.waitingForGo[i] = 0; this.intents.clear(i); this.intents.redecide[i] = 2;
          this.crouch[i] = 0; this.clearPeek(i); this.nextSearch[i] = 0;
        }
      }
      else if (command.type === 'deployVehicles' || command.type === 'deployVehicleCrew'
        || command.type === 'deployWalkers' || command.type === 'deployWalkerCrew'
        || command.type === 'deployTrucks' || command.type === 'deployTruckCrew') {
        if (this.result !== 'running') continue;
        const vehicle = deploymentVehicle(command)!;
        const kind = VEHICLE_TYPES[vehicle];
        if (!Number.isInteger(vehicle) || !kind?.purchasable) continue;
        if ('ids' in command) {
          const ids = kind.crew.full ? command.ids : [...new Set(command.ids)].filter(id => {
            const slot = this.byId.get(id);
            return slot !== undefined && this.vehicles.canAssignTruck(slot);
          });
          this.vehicles.deployCrews([ids], undefined, vehicle);
        } else this.vehicles.paintVehicles(vehicle, command.x, command.z, command.radius, command.teams, 'solo' in command ? command.solo : undefined, command.limit);
      }
      else if (!WEAPONS[command.weapon] && (command.weapon !== JUMPJET_SLOT || command.type === 'equip')) continue;
      else if (command.type === 'equip') for (const id of command.ids) {
        const i = this.byId.get(id);
        if (i !== undefined && this.hp[i] > 0) { this.inventory[i] = 1 << command.weapon; this.weapon[i] = command.weapon; }
      }
      else if (this.result !== 'running') continue;
      else if (command.type === 'upgrade') for (const id of command.ids) {
        const i = this.byId.get(id);
        if (i !== undefined) this.upgradeSlot(i, command.weapon);
      }
      else if (Number.isFinite(command.x) && Number.isFinite(command.z) && command.radius >= 0) {
        for (let i = 0; i < this.used; i++) if (this.inArea(i, command.team, command.x, command.z, command.radius)) this.upgradeSlot(i, command.weapon);
      }
    }
    this.commands.length = deferred;
  }
}
