import { WalkerController } from './walker-controller.ts';
import { crewSizeOk, crewRankOk } from './vehicle-crew.ts';
import { CONFIG } from './config.ts';
import { SpatialGrid } from './spatial-grid.ts';
import type { BattleSimulation } from './simulation.ts';
import type { Explosion } from './explosions.ts';
import { TANK_ARMOR, type DamageType } from './damage-types.ts';
import { TruckController } from './truck-controller.ts';
import { TruckTactics } from './truck-tactics.ts';
import { TruckTrace } from './truck-trace.ts';
import { TruckRecovery } from './truck-recovery.ts';
import { TruckFields, TruckGraph, needsTruckGraph } from './truck-navigation.ts';
import type { Navigation } from './navigation.ts';
import { isWalker, angleDelta, DOZER_TYPE, DRIVER, GUNNER, isGround, Maneuver, MAX_REACH, PASSENGER, PULL_AWAY, SEAT_COUNT, TRUCK_TYPE, WALKER_TYPE, VEHICLE_TYPES } from './vehicle-types.ts';
import type { WorldObjectRef } from './world-collision.ts';
import type { TuningKey } from './tuning.ts';

const POSES_PER_CREW = 8, CREWS_PER_TICK = 16;
const GROUP_DISTANCE = 2.6, REMAINDER_DISTANCE = 4.2;
const BOARD_REACH = 1.28;
const RING_ANGLES = [0, 0.55, -0.55, 1.1, -1.1, 1.65, -1.65, 2.2, -2.2, 2.7, -2.7, Math.PI];

interface Deployment {
  readonly id: number;
  readonly selected: number[];
  readonly deadline: number;
  left: number;
  boarded: number;
  trucks: number;
}
/** Where a queued crew's vehicle starts: its facing, and (optionally) the ground kept for it, else the crew's middle. */
export interface CrewStart { outward: number; x?: number; z?: number }
export const NEUTRAL_VEHICLE = 2;
export type ChassisOrigin = 'owned' | 'map' | 'bought' | 'enemy';
interface BoardingClaim { soldier: number; arrived: number; until: number }
const tankArmorKey = {
  laser: 'tankArmorLaser', ballistic: 'tankArmorBallistic', cannon: 'tankArmorCannon', explosive: 'tankArmorExplosive', impact: 'tankArmorImpact',
} as const satisfies Record<DamageType, TuningKey>;
interface Crew {
  readonly job: Deployment;
  readonly ids: number[];
  readonly outward: number;
  readonly at?: { x: number; z: number };
  readonly carriedId?: number;
  readonly type?: number;
  pose: number;
  retry: number;
}
export interface DeploymentReport { id: number; selected: number; boarded: number; onFoot: number; trucks: number }
export interface Wreck extends Explosion {
  readonly safeExit?: boolean;
  readonly exitAnchors?: readonly { x: number; z: number }[];
  readonly crew: readonly number[];
  readonly yaw: number;
  readonly source: number;
  readonly resolution: number;
}

function boxRay(x: number, y: number, z: number, dx: number, dy: number, dz: number,
  w: number, bottom: number, top: number, length: number, limit: number) {
  let enter = 0, leave = limit;
  if (Math.abs(dx) < 1e-10) { if (Math.abs(x) > w) return Infinity; }
  else {
    const a = (-w - x) / dx, b = (w - x) / dx;
    enter = Math.max(enter, Math.min(a, b)); leave = Math.min(leave, Math.max(a, b));
  }
  if (Math.abs(dz) < 1e-10) { if (Math.abs(z) > length) return Infinity; }
  else {
    const a = (-length - z) / dz, b = (length - z) / dz;
    enter = Math.max(enter, Math.min(a, b)); leave = Math.min(leave, Math.max(a, b));
  }
  if (Math.abs(dy) < 1e-10) { if (y < bottom || y > top) return Infinity; }
  else {
    const a = (bottom - y) / dy, b = (top - y) / dy;
    enter = Math.max(enter, Math.min(a, b)); leave = Math.min(leave, Math.max(a, b));
  }
  return enter <= leave ? enter : Infinity;
}

/** Stable public IDs, recycled storage slots, dense active iteration, and explicit links in both directions. */
export class VehicleFleet {
  readonly grid: SpatialGrid;
  readonly ground: TruckController;
  readonly walker: WalkerController;
  readonly crewRank: Uint8Array;
  readonly walkerMinCrewRank: number;
  readonly tactics: TruckTactics;
  readonly recovery: TruckRecovery;
  readonly byId = new Map<number, number>();
  readonly active: Int32Array;
  readonly id: Uint32Array;
  readonly persistentId: Float64Array;
  readonly origin: ChassisOrigin[] = [];
  readonly authoredIds = new Map<string, number>();
  readonly cannonTargets = new Map<number, WorldObjectRef>();
  readonly controlled = new Set<number>();
  private readonly claims = new Map<number, [BoardingClaim[], BoardingClaim[]]>();
  get hasContestable() { return this.count > this.controlled.size; }
  private hullReach = 0;
  readonly type: Uint8Array;
  readonly team: Uint8Array;
  readonly hp: Float32Array;
  readonly pendingDamage: Float32Array;
  private readonly lethalSource: Int32Array;
  private readonly lethalResolution: Uint32Array;
  onDeploy?: (id: number, team: number, carriedId?: number, type?: number) => void;
  readonly x: Float64Array;
  readonly y: Float64Array;
  readonly z: Float64Array;
  readonly previousX: Float64Array;
  readonly previousY: Float64Array;
  readonly previousZ: Float64Array;
  readonly yaw: Float64Array;
  readonly previousYaw: Float64Array;
  readonly sin: Float64Array;
  readonly cos: Float64Array;
  readonly vx: Float64Array;
  readonly vz: Float64Array;
  readonly desiredYaw: Float64Array;
  readonly turnRate: Float64Array;
  readonly desiredSpeed: Float64Array;
  readonly mode: Uint8Array;
  readonly exitLeft: Float64Array;
  readonly due: Float64Array;
  readonly committedUntil: Float64Array;
  readonly blocked: Uint8Array;
  readonly stalledTicks: Uint8Array;
  readonly urgent: Uint8Array;
  readonly recoverAt: Float64Array;
  readonly turretYaw: Float64Array;
  readonly previousTurretYaw: Float64Array;
  readonly turretPitch: Float64Array;
  readonly nextTurretShot: Float64Array;
  readonly walkerBurstVolley: Uint8Array;
  readonly nextTurretSearch: Float64Array;
  readonly ride: Int32Array;
  readonly role: Int8Array;
  readonly awaitingEjection: Uint8Array;
  readonly ejected: Uint8Array;
  readonly reservedVehicle: Int32Array;
  private readonly reservedRole: Int8Array;
  private readonly seatSlots: Int32Array;
  private readonly reservedSlots: Int32Array;
  private readonly reservedUntil: Float64Array;
  private readonly paintFor: Uint32Array;
  private readonly groupMark: Uint8Array;
  private readonly groupDistance: Float64Array;
  private readonly activeIndex: Int32Array;
  private readonly free: Int32Array;
  private freeCount = 0;
  private used = 0;
  private nextId = 1;
  count = 0;
  totalDeployed = 0;
  trace: TruckTrace | null = null;
  private readonly placement: Crew[] = [];
  private placementHead = 0;
  private nextPaintId = 1;
  private placedThisTick = 0;
  lastDeployment: DeploymentReport | null = null;
  deploymentRevision = 0;
  private readonly crewScratch: number[] = [];
  private readonly wrecks: Wreck[] = [];
  private wreckHead = 0;
  private readonly rayStamp: Uint32Array;
  private rayQuery = 0;
  rayHit = -1;
  readonly metrics = {
    paints: 0, painted: 0, boarded: 0, unplaced: 0, groupingMs: 0, placementMs: 0, placementChecks: 0,
    planningMs: 0, decisions: 0, detailedPaths: 0, queueDelay: 0, maxQueueDelay: 0,
    contactChecks: 0, contacts: 0, rams: 0, firingMs: 0, shots: 0, destructions: 0, peakTrucks: 0,
    /** Recovery: trucks that stalled past the stuck bound, ladder loops at one spot, and each ladder step taken. */
    stuck: 0, livelocks: 0, yields: 0, retreats: 0, crawls: 0, makeWay: 0, displaced: 0, placementIsolated: 0,
    /** Routing: plans that read the truck field, how they aimed, and why the rest fell back to straight lines. */
    routeQueries: 0, routeUsed: 0, routeStraight: 0,
    fallbackDisabled: 0, fallbackNoGraph: 0, fallbackNotReady: 0, fallbackUnknownCell: 0,
    /** Truck graph and fields: graph builds and their time, field expansions (total and the busiest tick), and how field builds ended. */
    graphBuilds: 0, graphBuildMs: 0, fieldExpansions: 0, peakFieldExpansions: 0, fieldEarlyStops: 0, fieldFullSweeps: 0,
  };

  private readonly crewTuning: BattleSimulation['tuning'];
  readonly sim: BattleSimulation;
  /** Builds and owns the truck graph; null on flat, rockless battles, where straight lines are already best. */
  readonly truckGraph: TruckGraph | null;
  /** Truck flow fields on the truck graph (unused while it is null). */
  readonly truckFields: TruckFields;
  private readonly tankPaths = new Map<number, { graph: TruckGraph; fields: TruckFields }>();
  constructor(sim: BattleSimulation, extraChassis = 0) {
    this.sim = sim;
    this.crewTuning = { ...sim.tuning };
    this.crewRank = new Uint8Array(sim.capacity).fill(1);
    this.walkerMinCrewRank = sim.tuning.walkerMinCrewRank;
    // Started with the terrain, not on the first paint, so painting trucks never stalls a frame on a graph build.
    this.truckGraph = sim.navigation && needsTruckGraph(sim.terrain) ? new TruckGraph(sim.terrain) : null;
    const n = sim.capacity + extraChassis, seats = n * SEAT_COUNT;
    this.active = new Int32Array(n); this.activeIndex = new Int32Array(n).fill(-1); this.free = new Int32Array(n);
    this.persistentId = new Float64Array(n); this.id = new Uint32Array(n); this.type = new Uint8Array(n); this.team = new Uint8Array(n);
    this.hp = new Float32Array(n); this.pendingDamage = new Float32Array(n);
    this.lethalSource = new Int32Array(n); this.lethalResolution = new Uint32Array(n);
    this.x = new Float64Array(n); this.y = new Float64Array(n); this.z = new Float64Array(n);
    this.previousX = new Float64Array(n); this.previousY = new Float64Array(n); this.previousZ = new Float64Array(n);
    this.yaw = new Float64Array(n); this.previousYaw = new Float64Array(n); this.sin = new Float64Array(n); this.cos = new Float64Array(n);
    this.vx = new Float64Array(n); this.vz = new Float64Array(n);
    this.desiredYaw = new Float64Array(n); this.turnRate = new Float64Array(n);
    this.desiredSpeed = new Float64Array(n); this.mode = new Uint8Array(n);
    this.exitLeft = new Float64Array(n); this.due = new Float64Array(n); this.committedUntil = new Float64Array(n);
    this.blocked = new Uint8Array(n); this.stalledTicks = new Uint8Array(n); this.urgent = new Uint8Array(n); this.recoverAt = new Float64Array(n);
    this.turretYaw = new Float64Array(n); this.previousTurretYaw = new Float64Array(n); this.turretPitch = new Float64Array(n);
    this.nextTurretShot = new Float64Array(n); this.nextTurretSearch = new Float64Array(n);
    this.walkerBurstVolley = new Uint8Array(n);
    this.ride = new Int32Array(sim.capacity).fill(-1); this.role = new Int8Array(sim.capacity).fill(-1);
    this.awaitingEjection = new Uint8Array(sim.capacity); this.ejected = new Uint8Array(sim.capacity);
    this.reservedVehicle = new Int32Array(sim.capacity).fill(-1); this.reservedRole = new Int8Array(sim.capacity).fill(-1);
    this.seatSlots = new Int32Array(seats).fill(-1); this.reservedSlots = new Int32Array(seats).fill(-1); this.reservedUntil = new Float64Array(seats);
    this.paintFor = new Uint32Array(n); this.groupMark = new Uint8Array(n); this.groupDistance = new Float64Array(n); this.rayStamp = new Uint32Array(n);
    this.grid = new SpatialGrid(n, sim.grid.halfWidth, sim.grid.halfDepth, this.team);
    this.walker = new WalkerController(this);
    this.ground = new TruckController(this); this.tactics = new TruckTactics(this);
    this.recovery = new TruckRecovery(this);
    this.truckFields = new TruckFields(this);
  }

  get range() { return this.sim.tuning.turretRange; }
  rangeOf(v: number) { const gun = VEHICLE_TYPES[this.type[v]].turret; return gun ? this.sim.tuning[gun.range] : this.range; }
  driveFields(type: number) { return this.tankPaths.get(type)?.fields ?? this.truckFields; }
  /** The published truck graph: null on flat battles and until the first build completes. */
  get truckNavigation(): Navigation | null { return this.truckGraph?.navigation ?? null; }
  /** Advances the truck graph build a budgeted slice (a live `truckSlope` change starts a rebuild), then the truck fields. */
  updateNavigation() {
    this.walker.updateNavigation();
    if (!this.truckGraph) return;
    const graph = this.truckGraph, m = this.metrics, builds = graph.builds;
    graph.update(this.sim.tuning.truckSlope);
    if (graph.builds !== builds) { m.graphBuilds++; m.graphBuildMs += graph.navigation!.buildMs; }
    this.truckFields.update(graph.navigation);
    for (const { graph: tankGraph, fields } of this.tankPaths.values()) {
      tankGraph.update(this.sim.tuning.truckSlope, 100);
      fields.update(tankGraph.navigation);
    }
  }
  checksumInto(mix: (n: number) => void) {
    mix(this.nextId); mix(this.nextPaintId);
    for (let n = this.placementHead; n < this.placement.length; n++) {
      const c = this.placement[n]; mix(c.type ?? 0); mix(c.carriedId ?? 0); mix(c.pose); mix(c.retry); mix(c.outward); mix(c.job.id); mix(c.job.deadline); mix(c.job.left);
      for (const id of c.ids) mix(id);
    }
    for (let n = this.wreckHead; n < this.wrecks.length; n++) { const w = this.wrecks[n]; mix(w.safeExit ? 1 : 0); mix(w.x); mix(w.y); mix(w.z); for (const id of w.crew) mix(id); }
    for (let i = 0; i < this.sim.used; i++) { mix(this.paintFor[i]); mix(this.reservedVehicle[i]); mix(this.reservedRole[i]); }
    for (const [id, sides] of this.claims) {
      mix(id);
      for (const side of sides) { mix(side.length); for (const claim of side) { mix(claim.soldier); mix(claim.arrived); mix(claim.until); } }
    }
  }
  get pendingCrews() { return this.placement.length - this.placementHead; }
  /** Unbought player chassis still waiting for placement (carried vehicles are already owned). */
  get pendingPurchases() {
    return this.placement.slice(this.placementHead).filter(crew => crew.carriedId === undefined
      && this.sim.team[this.sim.byId.get(crew.ids[0])!] === 0).map(crew => crew.type ?? TRUCK_TYPE);
  }
  /** Prebattle walker pairs either commit before the clock or release their reservations. */
  prepareFullCrews() {
    const keep: Crew[] = [];
    for (let n = this.placementHead; n < this.placement.length; n++) {
      const crew = this.placement[n];
      if (!VEHICLE_TYPES[crew.type ?? TRUCK_TYPE].crew.full) { keep.push(crew); continue; }
      for (let attempt = 0; attempt < 32; attempt++) if (this.placeCrew(crew)) break;
      this.finishCrew(crew);
    }
    this.placement.length = 0; this.placement.push(...keep); this.placementHead = 0;
  }
  /** Compatibility for tools using the previous fleet API. */
  prepareWalkers() { this.prepareFullCrews(); }
  get pendingDestructions() { return this.wrecks.length - this.wreckHead; }
  onFoot(i: number) { return this.ride[i] < 0 && !this.awaitingEjection[i]; }
  canUseHandWeapons(i: number) {
    const v = this.ride[i];
    return v < 0 || this.role[i] === PASSENGER && !VEHICLE_TYPES[this.type[v]].ridersHidden;
  }
  canAssignTruck(i: number) { return this.sim.hp[i] > 0 && this.onFoot(i) && !this.paintFor[i] && this.reservedVehicle[i] < 0; }
  seatCount(v: number) { return VEHICLE_TYPES[this.type[v]].seats.length; }
  maxHealth(v: number) { return this.sim.tuning[VEHICLE_TYPES[this.type[v]].health]; }
  canAssignVehicle(i: number, type: number) {
    return this.canAssignTruck(i) && crewRankOk(type, this.crewRank[i], this.crewTuning);
  }
  canAssignWalker(i: number) { return this.canAssignVehicle(i, WALKER_TYPE); }
  seat(v: number, role: number) { return this.seatSlots[v * SEAT_COUNT + role]; }
  reservation(v: number, role: number) { return this.reservedSlots[v * SEAT_COUNT + role]; }
  hasReservation(v: number) {
    for (let role = 0; role < this.seatCount(v); role++) if (this.reservation(v, role) >= 0) return true;
    return false;
  }
  operational(v: number) {
    if (this.seat(v, DRIVER) < 0) return false;
    const kind = VEHICLE_TYPES[this.type[v]];
    if (!kind.crew.full) return true;
    for (let role = 1; role < kind.crew.minimum; role++) if (this.seat(v, role) < 0) return false;
    return true;
  }
  /** Who works the turret: the gunner, or the driver of a solo-gunner kind (tanks) when that seat is empty. */
  gunner(v: number) {
    const gunner = this.seat(v, GUNNER);
    return gunner >= 0 || !VEHICLE_TYPES[this.type[v]].crew.soloGunner ? gunner : this.seat(v, DRIVER);
  }
  speed(v: number) { return Math.hypot(this.vx[v], this.vz[v]); }

  startTrace() { return this.trace ??= new TruckTrace(this); }
  stopTrace() {
    const report = this.trace?.report() ?? null;
    this.trace = null;
    return report;
  }

  savePrevious() {
    for (let n = 0; n < this.count; n++) {
      const v = this.active[n];
      this.previousX[v] = this.x[v]; this.previousY[v] = this.y[v]; this.previousZ[v] = this.z[v];
      this.previousYaw[v] = this.yaw[v]; this.previousTurretYaw[v] = this.turretYaw[v];
    }
  }

  setPose(v: number, x: number, z: number, yaw: number, y?: number) {
    this.x[v] = x; this.z[v] = z; this.yaw[v] = yaw;
    this.sin[v] = Math.sin(yaw); this.cos[v] = Math.cos(yaw);
    this.y[v] = y ?? this.ground.supportHeight(x, z, this.sin[v], this.cos[v], this.type[v]);
    this.grid.insert(v, x, z);
    for (let role = 0; role < this.seatCount(v); role++) {
      const i = this.seat(v, role);
      if (i >= 0) this.positionRider(v, role, i);
    }
  }

  private positionRider(v: number, role: number, i: number) {
    const s = VEHICLE_TYPES[this.type[v]].seats[role], sim = this.sim, sn = this.sin[v], cs = this.cos[v];
    sim.x[i] = this.x[v] + s.x * cs + s.z * sn; sim.z[i] = this.z[v] - s.x * sn + s.z * cs; sim.y[i] = this.y[v] + s.y;
    if (role === DRIVER) sim.facing[i] = this.yaw[v];
    if (role === GUNNER) sim.facing[i] = this.turretYaw[v];
    if (VEHICLE_TYPES[this.type[v]].ridersHidden) sim.grid.remove(i);
    else sim.grid.insert(i, sim.x[i], sim.z[i]);
  }

  private board(v: number, role: number, i: number) {
    this.release(v, role);
    const sim = this.sim;
    sim.assetSeeking?.release(sim.id[i]);
    this.seatSlots[v * SEAT_COUNT + role] = i; this.ride[i] = v; this.role[i] = role; this.paintFor[i] = 0;
    sim.velocityX[i] = sim.velocityY[i] = sim.velocityZ[i] = 0;
    sim.grounded[i] = sim.moving[i] = sim.flankState[i] = sim.visible[i] = 0;
    sim.aimYaw[i] = this.yaw[v]; sim.aimElevation[i] = 0;
    sim.target[i] = 0; sim.nextSearch[i] = sim.time; sim.blockedUntil[i] = 0;
    this.positionRider(v, role, i);
    sim.previousX[i] = sim.x[i]; sim.previousY[i] = sim.y[i]; sim.previousZ[i] = sim.z[i];
    if (role === GUNNER) this.nextTurretSearch[v] = sim.time;
  }

  spawnEmpty(x: number, z: number, yaw: number, type: number, ownership: { ownedId: number } | { localId: string }) {
    if (!VEHICLE_TYPES[type] || ![x, z, yaw].every(Number.isFinite)) return undefined;
    if ('localId' in ownership && this.authoredIds.has(ownership.localId)) return undefined;
    const ownedId = 'ownedId' in ownership ? ownership.ownedId : undefined;
    const slot = this.createChassis(x, z, yaw, type, NEUTRAL_VEHICLE, ownedId === undefined ? 'map' : 'owned', ownedId);
    if (slot === undefined) return undefined;
    if (isWalker(type)) this.walker.initialize(slot);
    if ('localId' in ownership) this.authoredIds.set(ownership.localId, this.id[slot]);
    return this.id[slot];
  }

  private createChassis(x: number, z: number, yaw: number, type: number, team: number, origin: ChassisOrigin, carriedId?: number) {
    if (!this.freeCount && this.used >= this.active.length) return undefined;
    const v = this.freeCount ? this.free[--this.freeCount] : this.used++, sim = this.sim, t = sim.tuning;
    const id = this.nextId++;
    this.persistentId[v] = carriedId ?? (origin === 'map' ? 0 : id);
    this.hullReach = Math.max(this.hullReach, VEHICLE_TYPES[type].reach);
    this.id[v] = id; this.byId.set(id, v); this.type[v] = type; this.team[v] = team; this.origin[v] = origin;
    if (team !== NEUTRAL_VEHICLE) this.controlled.add(v);
    if (this.truckGraph && !VEHICLE_TYPES[type].purchasable && isGround(type) && !this.tankPaths.has(type)) {
      this.tankPaths.set(type, { graph: new TruckGraph(sim.terrain, type), fields: new TruckFields(this, type) });
    }
    this.hp[v] = this.maxHealth(v); this.pendingDamage[v] = 0; this.vx[v] = this.vz[v] = 0;
    this.activeIndex[v] = this.count; this.active[this.count++] = v;
    this.totalDeployed++;
    this.metrics.peakTrucks = Math.max(this.metrics.peakTrucks, this.count);
    this.turretYaw[v] = this.previousTurretYaw[v] = this.previousYaw[v] = this.desiredYaw[v] = yaw; this.turretPitch[v] = 0;
    this.turnRate[v] = 0; this.desiredSpeed[v] = team === NEUTRAL_VEHICLE ? 0 : 2.25;
    this.exitLeft[v] = team === NEUTRAL_VEHICLE ? 0 : PULL_AWAY;
    this.mode[v] = team === NEUTRAL_VEHICLE ? Maneuver.Hold : Maneuver.Exit;
    const phase = (Math.imul(id, 0x9e3779b1) >>> 0) / 0x100000000;
    this.due[v] = sim.time + (0.15 + 0.85 * phase) * t.truckDecisionInterval;
    this.nextTurretShot[v] = sim.time + phase * t.turretInterval; this.committedUntil[v] = this.recoverAt[v] = sim.time;
    this.walkerBurstVolley[v] = 0;
    this.blocked[v] = this.urgent[v] = this.stalledTicks[v] = 0;
    this.setPose(v, x, z, yaw);
    this.previousX[v] = x; this.previousY[v] = this.y[v]; this.previousZ[v] = z;
    return v;
  }

  private spawn(x: number, z: number, yaw: number, crew: readonly number[], carriedId?: number, type = TRUCK_TYPE) {
    const team = this.sim.team[crew[0]], origin = carriedId !== undefined ? 'owned' : team === 0 ? 'bought' : 'enemy';
    const v = this.createChassis(x, z, yaw, type, team, origin, carriedId);
    if (v === undefined) return false;
    crew.forEach((i, role) => this.board(v, role, i));
    if (isWalker(type)) this.walker.initialize(v);
    this.recovery.reset(v);
    this.trace?.observe(v);
    this.onDeploy?.(this.id[v], this.team[v], carriedId, type);
    return true;
  }

  boardingReach(v: number) {
    return Math.max(BOARD_REACH, VEHICLE_TYPES[this.type[v]].reach + .25);
  }

  clearFootprint(x: number, z: number, radius: number) {
    const grid = this.grid, reach = MAX_REACH + radius;
    for (let row = grid.row(z - reach); row <= grid.row(z + reach); row++) for (let col = grid.column(x - reach); col <= grid.column(x + reach); col++) {
      for (let v = grid.heads[row * grid.columns + col]; v >= 0; v = grid.next[v]) {
        const kind = VEHICLE_TYPES[this.type[v]], min = kind.radius + radius;
        for (const offset of kind.disks) {
          if (Math.hypot(x - this.x[v] - this.sin[v] * offset, z - this.z[v] - this.cos[v] * offset) < min) return false;
        }
      }
    }
    return true;
  }

  private atBoardingPoint(v: number, i: number) {
    const sim = this.sim;
    return this.canAssignVehicle(i, this.type[v]) && !!sim.grounded[i] && !sim.waitingForGo[i]
      && Math.hypot(this.x[v] - sim.x[i], this.z[v] - sim.z[i]) <= this.boardingReach(v) + sim.radius[i]
      && Math.abs(this.y[v] - sim.y[i]) < .75
      && sim.collision.static.checkMovement(sim.x[i], sim.z[i], this.x[v], this.z[v], sim.radius[i]);
  }

  /** Attempts are collected before evaluating either side, so order within a simulation tick cannot break a tie. */
  requestBoard(id: number, soldier: number) {
    const v = this.byId.get(id), i = this.sim.byId.get(soldier);
    if (this.sim.result !== 'running' || v === undefined || i === undefined || this.team[v] !== NEUTRAL_VEHICLE || !this.atBoardingPoint(v, i)) return false;
    let sides = this.claims.get(id);
    if (!sides) { sides = [[], []]; this.claims.set(id, sides); }
    const side = sides[this.sim.team[i]], now = this.sim.time;
    if (side.some(claim => claim.soldier === soldier)) return true;
    side.push({ soldier, arrived: this.sim.tick, until: now + this.sim.tuning.truckReservationTime });
    side.sort((a, b) => a.arrived - b.arrived || a.soldier - b.soldier);
    side.length = Math.min(side.length, VEHICLE_TYPES[this.type[v]].crew.minimum);
    return side.some(claim => claim.soldier === soldier);
  }
  cancelBoarding(id: number, soldier: number) {
    const sides = this.claims.get(id);
    if (!sides) return;
    for (const side of sides) {
      const index = side.findIndex(claim => claim.soldier === soldier);
      if (index >= 0) side.splice(index, 1);
    }
  }

  resolveBoarding() {
    const sim = this.sim;
    for (const [id, sides] of [...this.claims].sort(([a], [b]) => a - b)) {
      const v = this.byId.get(id);
      if (v === undefined) { this.claims.delete(id); continue; }
      const required = VEHICLE_TYPES[this.type[v]].crew.minimum;
      const ready = sides.map(side => side.filter(c => {
        const i = sim.byId.get(c.soldier);
        return c.until > sim.time && i !== undefined && this.atBoardingPoint(v, i);
      }).sort((a, b) => a.arrived - b.arrived || a.soldier - b.soldier));
      const winner = ready.filter(side => side.length >= required).sort((a, b) =>
        a[required - 1].arrived - b[required - 1].arrived || a[0].arrived - b[0].arrived || a[0].soldier - b[0].soldier)[0];
      if (!winner) {
        if (ready.some(side => side.length)) this.claims.set(id, [ready[0], ready[1]]);
        else this.claims.delete(id);
        continue;
      }
      this.takeOver(v, winner.slice(0, required).map(claim => sim.byId.get(claim.soldier)!));
      this.claims.delete(id);
    }
  }

  /**
   * Seats `soldiers` (simulation IDs, driver first) in empty chassis `id` before the battle starts: the crew a hangar
   * reserved for an active vehicle. Fails unless the chassis is empty and the crew is alive, on foot and large enough.
   */
  seatCrew(id: number, soldiers: readonly number[]) {
    const v = this.byId.get(id), sim = this.sim;
    if (v === undefined || this.team[v] !== NEUTRAL_VEHICLE) return false;
    const crew = soldiers.map(soldier => sim.byId.get(soldier));
    if (crew.length < VEHICLE_TYPES[this.type[v]].crew.minimum || crew.length > this.seatCount(v)
      || crew.some(i => i === undefined || sim.hp[i] <= 0 || !this.onFoot(i))) return false;
    this.takeOver(v, crew as number[]);
    return true;
  }

  private takeOver(v: number, crew: readonly number[]) {
    this.grid.remove(v);
    this.team[v] = this.sim.team[crew[0]];
    this.controlled.add(v);
    this.grid.insert(v, this.x[v], this.z[v]);
    crew.forEach((i, role) => this.board(v, role, i));
    if (isWalker(this.type[v])) this.walker.initialize(v);
    this.recovery.reset(v);
    this.due[v] = this.sim.time;
  }

  /**
   * Snapshot at command dispatch, with one exclusive pending seat per soldier. `type` is a ground vehicle kind; a
   * one-seat kind (the dozer) takes each soldier alone.
   */
  paint(x: number, z: number, radius: number, teams: number, solo = false, limit = Infinity, type = TRUCK_TYPE) {
    if (!VEHICLE_TYPES[type]?.purchasable || !isGround(type) || !Number.isFinite(x) || !Number.isFinite(z) || !(radius >= 0) || !(teams & 3)) return;
    if (VEHICLE_TYPES[type].seats.length === 1) solo = true;
    const start = performance.now(), sim = this.sim, grid = sim.grid, id = this.nextPaintId++;
    const job: Deployment = { id, selected: [], deadline: sim.time + sim.tuning.truckPlacementRetry, left: 0, boarded: 0, trucks: 0 };
    const left = grid.column(x - radius), right = grid.column(x + radius), near = grid.row(z - radius), far = grid.row(z + radius);
    const slots: number[][] = [[], []];
    for (let row = near; row <= far; row++) for (let col = left; col <= right; col++) {
      for (let i = grid.heads[row * grid.columns + col]; i >= 0; i = grid.next[i]) {
        if (!(teams & (1 << sim.team[i])) || !this.canAssignTruck(i)
          || (sim.x[i] - x) ** 2 + (sim.z[i] - z) ** 2 > radius * radius) continue;
        this.paintFor[i] = id; this.groupMark[i] = 1;
        slots[sim.team[i]].push(i); job.selected.push(sim.id[i]);
      }
    }
    const crews: { crew: Crew; outside: number }[] = [];
    for (let team = 0; team < 2; team++) {
      const candidates = slots[team];
      if (!candidates.length) continue;
      let cx = 0, cz = 0;
      for (const i of candidates) { cx += sim.x[i]; cz += sim.z[i]; }
      cx /= candidates.length; cz /= candidates.length;
      const distances = this.groupDistance;
      for (const i of candidates) distances[i] = (sim.x[i] - cx) ** 2 + (sim.z[i] - cz) ** 2;
      const outside = (i: number) => distances[i];
      candidates.sort((a, b) => outside(b) - outside(a) || sim.id[a] - sim.id[b]);
      for (let pass = 0; pass < 2; pass++) for (const i of candidates) {
        if (!this.groupMark[i]) continue;
        const ix = sim.x[i], iz = sim.z[i], d = pass ? REMAINDER_DISTANCE : GROUP_DISTANCE;
        let a = -1, b = -1, da = d * d, db = d * d;
        const near = grid.row(iz - d), far = grid.row(iz + d), left = grid.column(ix - d), right = grid.column(ix + d);
        if (!solo) for (let r = near; r <= far; r++) for (let c = left; c <= right; c++) {
          for (let j = grid.heads[r * grid.columns + c]; j >= 0; j = grid.next[j]) {
            if (j === i || sim.team[j] !== team || this.paintFor[j] !== id || !this.groupMark[j]) continue;
            const distance = (sim.x[j] - ix) ** 2 + (sim.z[j] - iz) ** 2;
            if (distance < da || distance === da && a >= 0 && sim.id[j] < sim.id[a]) { b = a; db = da; a = j; da = distance; }
            else if (distance < db || distance === db && b >= 0 && sim.id[j] < sim.id[b]) { b = j; db = distance; }
          }
        }
        // Leave incomplete groups available to the second, wider sweep through the remainder.
        if (!solo && !pass && (VEHICLE_TYPES[type].seats.length > 2 ? b < 0 : a < 0)) continue;
        const crewSlots = [i];
        if (a >= 0) crewSlots.push(a);
        if (b >= 0 && VEHICLE_TYPES[type].seats.length > 2) crewSlots.push(b);
        let dx = 0, dz = 0;
        for (const j of crewSlots) { this.groupMark[j] = 0; dx += sim.x[j] - cx; dz += sim.z[j] - cz; }
        const outward = Math.hypot(dx, dz) > 0.12 ? Math.atan2(dx, dz) : team === 0 ? Math.PI : 0;
        crews.push({ crew: { job, ids: crewSlots.map(j => sim.id[j]), outward, ...(type === TRUCK_TYPE ? {} : { type }), pose: 0, retry: sim.tick }, outside: outside(i) });
      }
    }
    crews.sort((a, b) => b.outside - a.outside || a.crew.ids[0] - b.crew.ids[0]);
    for (const [index, { crew }] of crews.entries()) {
      if (index < limit) { this.placement.push(crew); job.left++; }
      else for (const id of crew.ids) this.paintFor[sim.byId.get(id)!] = 0;
    }
    if (!job.left) this.reportDeployment(job);
    this.metrics.paints++; this.metrics.painted += job.selected.length; this.metrics.groupingMs += performance.now() - start;
  }

  /** `starts`, when given, is where each pair's walker starts (see `deployCrews`). */
  assignWalkers(ids: readonly number[], limit = Infinity, starts?: readonly (CrewStart | undefined)[]) {
    return this.assignFullCrews(ids, WALKER_TYPE, limit, starts);
  }
  private assignFullCrews(ids: readonly number[], type: number, limit = Infinity, starts?: readonly (CrewStart | undefined)[]) {
    const size = VEHICLE_TYPES[type].seats.length;
    const pairs: number[][] = [], seen = new Set<number>(), teams: number[][] = [[], []];
    for (const id of ids) {
      const i = this.sim.byId.get(id);
      if (seen.has(id) || i === undefined || !this.canAssignVehicle(i, type)) continue;
      seen.add(id); teams[this.sim.team[i]].push(id);
    }
    for (const selected of teams) for (let n = 0; n + size <= selected.length && pairs.length < limit; n += size) pairs.push(selected.slice(n, n + size));
    this.deployCrews(pairs, undefined, type, starts);
    return pairs.length;
  }
  paintWalkers(x: number, z: number, radius: number, teams: number, limit = Infinity) {
    this.paintVehicles(WALKER_TYPE, x, z, radius, teams, false, limit);
  }
  paintVehicles(type: number, x: number, z: number, radius: number, teams: number, solo = false, limit = Infinity) {
    if (!VEHICLE_TYPES[type]?.purchasable) return;
    if (!VEHICLE_TYPES[type].crew.full) { this.paint(x, z, radius, teams, solo, limit, type); return; }
    if (![x, z, radius].every(Number.isFinite) || radius < 0) return;
    const s = this.sim, ids: number[] = [];
    for (let i = 0; i < s.used; i++) if ((teams & (1 << s.team[i])) && this.canAssignVehicle(i, type) && (s.x[i] - x) ** 2 + (s.z[i] - z) ** 2 <= radius ** 2) ids.push(s.id[i]);
    this.assignFullCrews(ids.sort((a, b) => a - b), type, limit);
  }
  /**
   * Queues specifically assigned crews, preserving who shares a truck between missions. `starts` gives a crew's
   * vehicle its facing and the spot to search from (an enemy formation's front and kept ground); absent, it faces its
   * team's way from the crew's middle.
   */
  deployCrews(crews: readonly (readonly number[])[], carriedIds?: readonly number[], type = TRUCK_TYPE, starts?: readonly (CrewStart | undefined)[]) {
    if (!VEHICLE_TYPES[type]?.purchasable) return;
    const job: Deployment = { id: this.nextPaintId++, selected: [], deadline: this.sim.time + this.sim.tuning.truckPlacementRetry, left: 0, boarded: 0, trucks: 0 };
    for (const [index, ids] of crews.entries()) {
      const slots = ids.map(id => this.sim.byId.get(id)).filter((slot): slot is number => slot !== undefined);
      if (!slots.length || slots.length !== ids.length || slots.length > VEHICLE_TYPES[type].seats.length) continue;
      if (new Set(ids).size !== ids.length) continue;
      if (!crewSizeOk(type, slots.length) || slots.some(i => !this.canAssignVehicle(i, type))) continue;
      const team = this.sim.team[slots[0]];
      if (slots.some(slot => this.sim.team[slot] !== team || this.paintFor[slot] || this.sim.hp[slot] <= 0 || !this.onFoot(slot))) continue;
      for (const slot of slots) this.paintFor[slot] = job.id;
      this.placement.push({ job, ids: [...ids], outward: starts?.[index]?.outward ?? (team === 0 ? Math.PI : 0),
        at: starts?.[index]?.x === undefined ? undefined : { x: starts[index]!.x!, z: starts[index]!.z! }, carriedId: carriedIds?.[index], type, pose: 0, retry: this.sim.tick });
      job.selected.push(...ids); job.left++;
    }
  }

  private reportDeployment(job: Deployment) {
    const sim = this.sim;
    let onFoot = 0;
    for (const id of job.selected) {
      const i = sim.byId.get(id);
      if (i !== undefined && sim.hp[i] > 0 && this.onFoot(i)) onFoot++;
    }
    this.lastDeployment = { id: job.id, selected: job.selected.length, boarded: job.boarded, onFoot, trucks: job.trucks };
    this.deploymentRevision++; this.metrics.unplaced += onFoot;
  }

  private finishCrew(crew: Crew) {
    for (const id of crew.ids) {
      const i = this.sim.byId.get(id);
      if (i !== undefined && this.paintFor[i] === crew.job.id) this.paintFor[i] = 0;
    }
    if (--crew.job.left === 0) this.reportDeployment(crew.job);
  }

  place(resetBudget = false, searchOnAssignment = false) {
    if (resetBudget) this.placedThisTick = 0;
    if (!this.pendingCrews) return;
    const start = performance.now(), end = this.placement.length, sim = this.sim;
    while (this.placementHead < end) {
      const crew = this.placement[this.placementHead++];
      if (sim.time >= crew.job.deadline || sim.result !== 'running') this.finishCrew(crew);
      else if (crew.retry > sim.tick || this.placedThisTick >= CREWS_PER_TICK) {
        this.placement.push(crew);
        // Deadlines still advance in simulation time even if a placement queue is saturated.
      } else {
        this.placedThisTick++;
        if (this.placeCrew(crew, searchOnAssignment)) this.finishCrew(crew);
        else { crew.retry = sim.tick + 5; this.placement.push(crew); }
      }
    }
    this.placement.splice(0, this.placementHead); this.placementHead = 0;
    this.metrics.placementMs += performance.now() - start;
  }

  private placeCrew(crew: Crew, searchOnAssignment = false) {
    const sim = this.sim, t = sim.tuning, slots = this.crewScratch;
    slots.length = 0;
    let x = 0, z = 0;
    for (const id of crew.ids) {
      const i = sim.byId.get(id);
      if (i === undefined || sim.hp[i] <= 0 || !this.onFoot(i) || this.paintFor[i] !== crew.job.id) continue;
      slots.push(i); x += sim.x[i]; z += sim.z[i];
    }
    if (!crewSizeOk(crew.type ?? TRUCK_TYPE, slots.length) || slots.some(i => !crewRankOk(crew.type ?? TRUCK_TYPE, this.crewRank[i], this.crewTuning))) return true;
    if (!slots.length) return true;
    if (slots.some(i => !sim.grounded[i])) return false;
    x /= slots.length; z /= slots.length;
    if (crew.at) ({ x, z } = crew.at);
    const rings = Math.ceil(t.truckPlacementDistance / (isWalker(crew.type) ? 1.2 : 0.65)), poses = RING_ANGLES.length * (rings + 1);
    // Explicit orders search every ring once so a paused tap can find ground outside a crowded squad.
    // Prebattle crews and later retries keep their normal budget and deployment timing.
    const poseBudget = searchOnAssignment && crew.pose === 0 ? poses : isWalker(crew.type) ? 32 : POSES_PER_CREW;
    for (let n = 0; n < poseBudget; n++) {
      const pose = crew.pose++ % poses, ring = Math.floor(pose / RING_ANGLES.length), k = pose % RING_ANGLES.length;
      const distance = ring * t.truckPlacementDistance / rings, direction = crew.outward + RING_ANGLES[k];
      const tx = x + Math.sin(direction) * distance, tz = z + Math.cos(direction) * distance;
      // Rotate the search slightly on every lap through it. An opening needn't align to a fixed compass heading.
      const yaw = direction + (Math.floor((crew.pose - 1) / poses) % 3 - 1) * 0.29;
      this.metrics.placementChecks++;
      if (isWalker(crew.type)) {
        if (!sim.collision.checkWalker(-1, tx, tz, yaw, tx, tz, yaw, slots, true)) continue;
        if (slots.some(i => Math.hypot(tx - sim.x[i], tz - sim.z[i]) > t.truckPlacementDistance)) continue;
        if (!this.spawn(tx, tz, yaw, slots, crew.carriedId, crew.type)) return false;
        crew.job.boarded += 2; crew.job.trucks++; this.metrics.boarded += 2;
        return true;
      }
      const type = crew.type ?? TRUCK_TYPE;
      if (!this.ground.clear(-1, tx, tz, yaw, tx, tz, yaw, 0.025, 'all', slots, undefined, type)) continue;
      if (!this.ground.clear(-1, tx, tz, yaw, tx + Math.sin(yaw) * PULL_AWAY, tz + Math.cos(yaw) * PULL_AWAY, yaw, 0.025, 'all', slots, undefined, type)) continue;
      if (slots.some(i => Math.hypot(tx - sim.x[i], tz - sim.z[i]) > t.truckPlacementDistance + 1e-6
        || (sim.navigation && !sim.collision.static.checkMovement(sim.x[i], sim.z[i], tx, tz, sim.radius[i])))) continue;
      if (!this.reachesFight(sim.team[slots[0]], tx, tz)) { this.metrics.placementIsolated++; continue; }
      if (!this.spawn(tx, tz, yaw, slots, crew.carriedId, type)) return false;
      crew.job.boarded += slots.length; crew.job.trucks++; this.metrics.boarded += slots.length;
      return true;
    }
    return false;
  }

  /**
   * A truck placed where the truck graph cannot reach the enemy or a firing position would never take part.
   * Passes when the graph is not built yet, or there is nothing to reach.
   */
  private reachesFight(team: number, x: number, z: number) {
    const nav = this.truckNavigation;
    if (!nav) return true;
    const node = nav.nodeAt(x, z);
    if (node < 0) return false;
    const field = this.truckFields.ready(team)?.fields[team].distance;
    if (field && Number.isFinite(field[node])) return true;
    const regions = this.enemyRegions(team, nav);
    return regions.size === 0 || regions.has(nav.regions[node]);
  }

  private readonly regionCache = [new Set<number>(), new Set<number>()];
  private readonly regionTick = [-1, -1];
  private regionGraph: Navigation | null = null;
  /** Truck-graph regions that hold the team's enemies (soldiers on foot and trucks), refreshed once per tick. */
  private enemyRegions(team: number, nav: Navigation) {
    const sim = this.sim, regions = this.regionCache[team];
    if (this.regionTick[team] === sim.tick && this.regionGraph === nav) return regions;
    if (this.regionGraph !== nav) { this.regionGraph = nav; this.regionTick[0] = this.regionTick[1] = -1; }
    this.regionTick[team] = sim.tick; regions.clear();
    for (let i = 0; i < sim.used; i++) {
      if (sim.hp[i] <= 0 || sim.team[i] === team || !this.onFoot(i)) continue;
      const node = nav.nodeAt(sim.x[i], sim.z[i]);
      if (node >= 0) regions.add(nav.regions[node]);
    }
    for (let n = 0; n < this.count; n++) {
      const v = this.active[n];
      if (this.team[v] === team || this.team[v] === NEUTRAL_VEHICLE) continue;
      const node = nav.nodeAt(this.x[v], this.z[v]);
      if (node >= 0) regions.add(nav.regions[node]);
    }
    return regions;
  }

  private release(v: number, role: number) {
    const index = v * SEAT_COUNT + role, i = this.reservedSlots[index];
    if (i < 0) return;
    this.reservedSlots[index] = -1; this.reservedVehicle[i] = this.reservedRole[i] = -1;
  }
  private abandon(v: number) {
    if (!this.sim.battleAssets || this.team[v] === NEUTRAL_VEHICLE) return;
    for (let role = 0; role < this.seatCount(v); role++) if (this.seat(v, role) >= 0) return;
    for (let role = 0; role < this.seatCount(v); role++) this.release(v, role);
    this.grid.remove(v);
    this.team[v] = NEUTRAL_VEHICLE;
    this.controlled.delete(v);
    this.grid.insert(v, this.x[v], this.z[v]);
    this.desiredSpeed[v] = this.vx[v] = this.vz[v] = 0;
    this.exitLeft[v] = this.urgent[v] = 0;
  }

  canWaitForPickup(v: number) {
    if (this.seat(v, DRIVER) < 0) return true;
    return this.exitLeft[v] <= 0 && this.tactics.enemiesNear(this.x[v], this.z[v], this.team[v], this.sim.rifle.range * 0.72) === 0;
  }

  recruit(v: number) {
    if (VEHICLE_TYPES[this.type[v]].crew.full || this.team[v] === NEUTRAL_VEHICLE) return;
    const sim = this.sim, grid = sim.grid, x = this.x[v], z = this.z[v], radius = sim.tuning.truckRecruitRadius;
    if (!this.canWaitForPickup(v)) return;
    for (let role = 0; role < this.seatCount(v); role++) {
      if (this.seat(v, role) >= 0 || this.reservation(v, role) >= 0) continue;
      let best = -1, distance = radius * radius;
      for (let row = grid.row(z - radius); row <= grid.row(z + radius); row++) for (let col = grid.column(x - radius); col <= grid.column(x + radius); col++) {
        const cell = row * grid.columns + col;
        if (!grid.teamCounts[this.team[v]][cell]) continue;
        for (let i = grid.heads[cell]; i >= 0; i = grid.next[i]) {
          if (sim.waitingForGo[i] || sim.team[i] !== this.team[v] || !this.onFoot(i) || this.paintFor[i] || !sim.grounded[i]
            || this.reservedVehicle[i] >= 0 && (role !== DRIVER || this.reservedRole[i] === DRIVER)) continue;
          const d = (sim.x[i] - x) ** 2 + (sim.z[i] - z) ** 2;
          if (d < distance && (!sim.navigation || sim.collision.static.checkMovement(sim.x[i], sim.z[i], x, z, sim.radius[i]))) { best = i; distance = d; }
        }
      }
      if (best < 0) continue;
      if (this.reservedVehicle[best] >= 0) this.release(this.reservedVehicle[best], this.reservedRole[best]);
      const k = v * SEAT_COUNT + role;
      this.reservedSlots[k] = best; this.reservedUntil[k] = sim.time + sim.tuning.truckReservationTime;
      this.reservedVehicle[best] = v; this.reservedRole[best] = role;
    }
  }

  private boardRecruits(v: number) {
    if (!this.hasReservation(v)) return;
    const sim = this.sim, speed = this.speed(v);
    // A recruit approaching head-on must be able to board from outside the Dozer's blade.
    const reach = this.type[v] === DOZER_TYPE ? this.boardingReach(v) : BOARD_REACH;
    for (let role = 0; role < this.seatCount(v); role++) {
      const k = v * SEAT_COUNT + role, i = this.reservedSlots[k];
      if (i < 0) continue;
      const distance = Math.hypot(this.x[v] - sim.x[i], this.z[v] - sim.z[i]);
      if (sim.waitingForGo[i] || sim.hp[i] <= 0 || !this.onFoot(i) || this.seat(v, role) >= 0 || sim.time >= this.reservedUntil[k]
        || distance > sim.tuning.truckRecruitRadius * 1.4 || this.seat(v, DRIVER) >= 0 && !this.canWaitForPickup(v)) this.release(v, role);
      else if (distance <= reach + sim.radius[i] && Math.abs(this.y[v] - sim.y[i]) < 0.6 && sim.grounded[i]
        && speed <= sim.tuning.truckBoardingSpeed) {
        this.board(v, role, i);
        if (role === DRIVER) { this.blocked[v] = 1; this.due[v] = sim.time; this.urgent[v] = 1; }
      }
    }
  }

  requestRecovery(v: number) {
    // A trail retreat steers itself until it ends, then asks for a fresh plan.
    if (this.recovery.retreating(v)) return;
    this.blocked[v] = 1;
    if (this.urgent[v]) return;
    this.urgent[v] = 1; this.due[v] = Math.max(this.sim.time, this.recoverAt[v]);
  }

  soldierDied(i: number) {
    this.paintFor[i] = this.ejected[i] = 0;
    if (this.reservedVehicle[i] >= 0) this.release(this.reservedVehicle[i], this.reservedRole[i]);
    const v = this.ride[i], role = this.role[i], sim = this.sim;
    if (v < 0) return;
    this.seatSlots[v * SEAT_COUNT + role] = -1; this.ride[i] = this.role[i] = -1;
    sim.velocityX[i] = this.vx[v]; sim.velocityZ[i] = this.vz[v]; sim.velocityY[i] = 0.5;
    if (VEHICLE_TYPES[this.type[v]].crew.full) {
      this.desiredSpeed[v] = this.vx[v] = this.vz[v] = 0;
      this.abandon(v);
      return;
    }
    if (role === DRIVER) {
      const replacement = this.seat(v, PASSENGER) >= 0 ? PASSENGER : GUNNER, next = this.seat(v, replacement);
      if (next >= 0) {
        this.seatSlots[v * SEAT_COUNT + replacement] = -1;
        this.board(v, DRIVER, next);
      } else { this.desiredSpeed[v] = 0; this.exitLeft[v] = 0; }
    }
    this.due[v] = Math.min(this.due[v], sim.time + 0.1);
    this.abandon(v);
    this.trace?.observe(v);
  }

  step() {
    if (!this.count) return;
    if (this.claims.size) this.resolveBoarding();
    this.tactics.schedule();
    this.ground.releaseContacts();
    for (let n = 0; n < this.count; n++) {
      const v = this.active[(this.sim.tick + (this.sim.tick % 2 ? n : this.count - n - 1)) % this.count];
      if (this.team[v] === NEUTRAL_VEHICLE) continue;
      // Waiting crew hold the chassis; the turret remains free to defend it.
      let waiting = false;
      for (let role = 0; role < this.seatCount(v); role++) {
        const i = this.seat(v, role);
        if (i >= 0 && this.sim.waitingForGo[i]) { waiting = true; break; }
      }
      if (waiting) continue;
      if (isWalker(this.type[v])) { this.walker.step(v); continue; }
      if (VEHICLE_TYPES[this.type[v]].crew.full && !this.operational(v)) continue;
      if (!this.recovery.steer(v)) this.ground.drive(v);
      this.recovery.update(v);
      this.boardRecruits(v);
      this.trace?.observe(v);
    }
  }

  /** After a live tuning change: ground hulls keep their share of health. `old` holds each health key's previous value. */
  rescaleHealth(old: Readonly<Partial<Record<TuningKey, number>>>) {
    for (let n = 0; n < this.count; n++) {
      const v = this.active[n], key = VEHICLE_TYPES[this.type[v]].health, hp = this.sim.tuning[key], before = old[key];
      if (!isGround(this.type[v]) || before === undefined || hp === before) continue;
      this.hp[v] = Math.min(hp, this.hp[v] * hp / before);
    }
  }

  damage(id: number, amount: number, source = 0, resolution = this.sim.tick + 1) {
    const v = this.byId.get(id);
    if (v === undefined || !Number.isFinite(amount) || amount <= 0) return;
    this.hp[v] = Math.max(0, this.hp[v] - amount);
    if (!this.hp[v]) this.destroy(v, source, resolution);
  }

  /** Armor applies once here; pending damage and the eventual HP subtraction are already resolved. */
  queueDamage(v: number, amount: number, source: number, resolution = this.sim.tick + 1, damageType: DamageType = 'impact') {
    const armor = VEHICLE_TYPES[this.type[v]].armor;
    amount *= armor === TANK_ARMOR ? this.sim.tuning[tankArmorKey[damageType]] : armor[damageType];
    const before = this.pendingDamage[v];
    this.pendingDamage[v] += amount;
    if (before < this.hp[v] && this.pendingDamage[v] >= this.hp[v]) {
      this.lethalSource[v] = source;
      this.lethalResolution[v] = resolution;
    }
  }

  applyDamage() {
    for (let n = 0; n < this.count;) {
      const v = this.active[n], damage = this.pendingDamage[v];
      this.pendingDamage[v] = 0;
      if (damage > 0) this.damage(this.id[v], damage, this.lethalSource[v], this.lethalResolution[v]);
      if (this.hp[v] > 0) n++;
    }
  }

  private destroy(v: number, source: number, resolution: number) {
    const sim = this.sim, t = sim.tuning, crew: number[] = [];
    this.trace?.destroy(v);
    for (let role = 0; role < this.seatCount(v); role++) {
      this.release(v, role);
      const k = v * SEAT_COUNT + role, i = this.seatSlots[k];
      if (i < 0) continue;
      this.seatSlots[k] = -1; this.ride[i] = this.role[i] = -1; this.awaitingEjection[i] = 1;
      sim.velocityX[i] = this.vx[v] * 0.45; sim.velocityZ[i] = this.vz[v] * 0.45;
      crew.push(sim.id[i]);
    }
    const exitAnchors = isWalker(this.type[v]) ? [0, 1].map(leg => ({ x: this.walker.goalX[v * 2 + leg], z: this.walker.goalZ[v * 2 + leg] })) : undefined;
    this.wrecks.push({ safeExit: isWalker(this.type[v]), exitAnchors, x: this.x[v], y: this.y[v] + 0.44, z: this.z[v], radius: t.truckBlastRadius,
      damage: t.truckBlastDamage, impulse: t.truckBlastImpulse, yaw: this.yaw[v], crew, source, resolution });
    this.metrics.destructions++;
    this.controlled.delete(v);
    this.claims.delete(this.id[v]);
    this.cannonTargets.delete(v);
    this.byId.delete(this.id[v]); this.grid.remove(v);
    const index = this.activeIndex[v], last = this.active[--this.count];
    this.active[index] = last; this.activeIndex[last] = index; this.activeIndex[v] = -1;
    this.free[this.freeCount++] = v;
  }

  takeWreck() {
    const wreck = this.wrecks[this.wreckHead++];
    if (this.wreckHead === this.wrecks.length) { this.wrecks.length = this.wreckHead = 0; }
    else if (this.wreckHead >= 128) { this.wrecks.splice(0, this.wreckHead); this.wreckHead = 0; }
    return wreck;
  }

  /** World-collision adapter: hulls within `radius` of a blast point, as (VEHICLE, slot, distance), in grid order. */
  blastContacts(x: number, y: number, z: number, blastRadius: number, out: { push(kind: number, slot: number, distance: number): void }) {
    const grid = this.grid, radius = blastRadius + MAX_REACH;
    for (let row = grid.row(z - radius); row <= grid.row(z + radius); row++) for (let col = grid.column(x - radius); col <= grid.column(x + radius); col++) {
      for (let v = grid.heads[row * grid.columns + col]; v >= 0; v = grid.next[v]) {
        if (isWalker(this.type[v])) {
          const distance = this.walker.blastDistance(v, x, y, z);
          if (distance <= blastRadius) out.push(5, v, distance);
          continue;
        }
        const rx = x - this.x[v], ry = y - this.y[v], rz = z - this.z[v], h = VEHICLE_TYPES[this.type[v]].hull;
        const dx = Math.max(0, Math.abs(rx * this.cos[v] - rz * this.sin[v]) - h.halfWidth);
        const dz = Math.max(0, Math.abs(rx * this.sin[v] + rz * this.cos[v]) - h.halfLength);
        const dy = Math.max(0, h.bottom - ry, ry - h.top);
        if (dx * dx + dy * dy + dz * dz <= blastRadius * blastRadius) out.push(5, v, Math.sqrt(dx * dx + dy * dy + dz * dz));
      }
    }
  }

  castHull(x: number, y: number, z: number, dx: number, dy: number, dz: number, limit: number, ignoreId = 0, ignoreTeam = -1, sweepLength = 0, motion = 0, radius = 0) {
    this.rayHit = -1;
    if (!this.count) return limit;
    if (++this.rayQuery === 0xffffffff) { this.rayStamp.fill(0); this.rayQuery = 1; }
    const g = this.grid, sx = dx >= 0 ? 1 : -1, sz = dz >= 0 ? 1 : -1;
    const neighbors = Math.max(1, Math.ceil(this.hullReach / g.cellSize)) + Math.ceil((motion + radius) / g.cellSize);
    let col = g.column(x), row = g.row(z), t = 0;
    const ddx = Math.abs(dx) > 1e-9 ? g.cellSize / Math.abs(dx) : Infinity, ddz = Math.abs(dz) > 1e-9 ? g.cellSize / Math.abs(dz) : Infinity;
    let tx = ddx === Infinity ? Infinity : ((col + (sx > 0 ? 1 : 0)) * g.cellSize - g.halfWidth - x) / dx;
    let tz = ddz === Infinity ? Infinity : ((row + (sz > 0 ? 1 : 0)) * g.cellSize - g.halfDepth - z) / dz;
    // Camera rays can start outside the grid. Clip the DDA start to its horizontal envelope.
    if (Math.abs(x) > g.halfWidth || Math.abs(z) > g.halfDepth) {
      const entry = boxRay(x, 0, z, dx, 0, dz, g.halfWidth, -1, 1, g.halfDepth, limit);
      if (!Number.isFinite(entry)) return limit;
      t = entry;
      col = g.column(x + dx * t); row = g.row(z + dz * t);
      tx = ddx === Infinity ? Infinity : ((col + (sx > 0 ? 1 : 0)) * g.cellSize - g.halfWidth - x) / dx;
      tz = ddz === Infinity ? Infinity : ((row + (sz > 0 ? 1 : 0)) * g.cellSize - g.halfDepth - z) / dz;
    }
    while (t <= limit && col >= 0 && col < g.columns && row >= 0 && row < g.rows) {
      for (let r = Math.max(0, row - neighbors); r <= Math.min(g.rows - 1, row + neighbors); r++) for (let c = Math.max(0, col - neighbors); c <= Math.min(g.columns - 1, col + neighbors); c++) {
        for (let v = g.heads[r * g.columns + c]; v >= 0; v = g.next[v]) {
          if (this.id[v] === ignoreId || this.team[v] === ignoreTeam || this.rayStamp[v] === this.rayQuery) continue;
          this.rayStamp[v] = this.rayQuery;
          const swept = sweepLength > 0, sn = this.sin[v], cs = this.cos[v];
          const rx = x - (swept ? this.previousX[v] : this.x[v]), ry = y - (swept ? this.previousY[v] : this.y[v]), rz = z - (swept ? this.previousZ[v] : this.z[v]);
          const vx = dx - (swept ? (this.x[v] - this.previousX[v]) / sweepLength : 0);
          const vy = dy - (swept ? (this.y[v] - this.previousY[v]) / sweepLength : 0);
          const vz = dz - (swept ? (this.z[v] - this.previousZ[v]) / sweepLength : 0);
          const lx = rx * cs - rz * sn, lz = rx * sn + rz * cs, ux = vx * cs - vz * sn, uz = vx * sn + vz * cs;
          const { hull: h, turret: gun } = VEHICLE_TYPES[this.type[v]];
          // Conservative angular envelope while the hull turns during this tick.
          const pad = radius + (swept ? Math.hypot(h.halfWidth, h.halfLength) * Math.abs(angleDelta(this.yaw[v], this.previousYaw[v])) : 0);
          const d = isWalker(this.type[v]) ? this.walker.cast(v, x, y, z, dx, dy, dz, limit, pad, swept ? sweepLength : 0) : Math.min(boxRay(lx, ry, lz, ux, vy, uz, h.halfWidth + pad, h.bottom - pad, h.top + pad, h.halfLength + pad, limit),
            gun ? boxRay(lx - gun.x, ry, lz - gun.z, ux, vy, uz, gun.radius + pad, h.top - pad, gun.y + 0.09 + pad, gun.radius + pad, limit) : Infinity);
          if (d < limit) { limit = d; this.rayHit = v; }
        }
      }
      if (tx < tz) { t = tx; tx += ddx; col += sx; } else { t = tz; tz += ddz; row += sz; }
    }
    return limit;
  }
}
