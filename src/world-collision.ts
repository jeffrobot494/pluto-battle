import { isWalker, VEHICLE_TYPES } from './vehicle-types.ts';
// The one collision API for simulation, AI, tools and rendering. See world-collision.md.
// Every question about "what is in the way" goes through a StaticCollisionView (terrain, rocks, cover)
// or a BattleCollision (the static world plus soldiers, vehicles, smoke and the field edge).
// The backends (terrain.ts, cover.ts, collision.ts, vehicles.ts, truck-controller.ts, abilities.ts) are
// internal adapters: their algorithms, tolerances and tie precedence are preserved exactly here.
import { walkerClear, checkWalker, footContacts, walkerFootArc, walkerLanding } from './walker-collision.ts';
import { WALKER } from './vehicle-types.ts';
import type { TuningValues } from './tuning.ts';
import { CONFIG } from './config.ts';
import { rayCapsule, raySegmentCapsule } from './collision.ts';
import { PROJECTILE_RADIUS } from './projectiles.ts';
import type { Terrain } from './terrain.ts';
import type { Footprint } from './cover.ts';
import type { TruckBlocker } from './vehicle-types.ts';
import type { BattleSimulation } from './simulation.ts';

function fWalker(s: BattleSimulation, i: number) { const v = s.vehicles.ride[i]; return v >= 0 && VEHICLE_TYPES[s.vehicles.type[v]].ridersHidden; }

/** Obstacle categories. Numeric so hot loops compare integers; `KIND_NAMES` gives the readable name. */
export const NONE = 0, TERRAIN = 1, COVER = 2, MAP_EDGE = 3, SOLDIER = 4, VEHICLE = 5, SMOKE = 6, WALL = 7;
export type ObstacleKind = typeof NONE | typeof TERRAIN | typeof COVER | typeof MAP_EDGE | typeof SOLDIER | typeof VEHICLE | typeof SMOKE | typeof WALL;
/** `terrain` is the ground heightfield and rocks together: the terrain ray does not tell them apart.
 * `wall` is a footprint the static world refuses (rock, unwalkable slope, cover) found by a support test, not a ray. */
export const KIND_NAMES = ['none', 'terrain', 'cover', 'map-edge', 'soldier', 'vehicle', 'smoke', 'wall'] as const;

/** Why a query is asked. Each purpose has a fixed answer for every obstacle category (see POLICY_MATRIX). */
export type QueryPolicy =
  | 'sight' | 'static-sight' | 'sight-trace' | 'launch-lane' | 'muzzle' | 'rocket-limit' | 'bolt-flight' | 'rocket-flight'
  | 'foot-occupy' | 'foot-step' | 'foot-static' | 'nav-static' | 'vehicle-drive' | 'walker-move' | 'walker-contact' | 'walker-landing' | 'body-sweep' | 'blast' | 'pick-vehicle' | 'placement';
/** What a category does under a policy:
 * blocks: always stops the query. ignored: never considered. friendly-policy: enemies block; allies block only while
 * `friendlyBlocking` is on. reported: returned to the caller, which decides (lanes, blasts). gated: only on terrain maps
 * (a battle with navigation; flat test fields have no static obstacles). static-only: rocks and slopes but not hulls. */
export type PolicyAnswer = 'blocks' | 'ignored' | 'friendly-policy' | 'reported' | 'gated' | 'exits' | 'profile';
export type ObstacleCategory = 'ground' | 'rock' | 'cover' | 'map-edge' | 'soldier' | 'vehicle' | 'smoke';
export const OBSTACLE_CATEGORIES: readonly ObstacleCategory[] = ['ground', 'rock', 'cover', 'map-edge', 'soldier', 'vehicle', 'smoke'];
export const QUERY_POLICIES: readonly QueryPolicy[] = ['sight', 'static-sight', 'sight-trace', 'launch-lane', 'muzzle', 'rocket-limit', 'bolt-flight', 'rocket-flight',
  'foot-occupy', 'foot-step', 'foot-static', 'nav-static', 'vehicle-drive', 'walker-move', 'walker-contact', 'walker-landing', 'body-sweep', 'blast', 'pick-vehicle', 'placement'];
/** Explicit for every pair, so adding a category or a policy forces a decision (the contract test checks completeness). */
export const POLICY_MATRIX: Readonly<Record<QueryPolicy, Readonly<Record<ObstacleCategory, PolicyAnswer>>>> = {
  // Can a soldier see another: hasLineOfSight.
  'sight': { ground: 'blocks', rock: 'blocks', cover: 'blocks', 'map-edge': 'ignored', soldier: 'ignored', vehicle: 'ignored', smoke: 'blocks' },
  // Static-world sight (navigation vantage points, jumpjet arcs): smoke and bodies change too fast to bake.
  'static-sight': { ground: 'blocks', rock: 'blocks', cover: 'blocks', 'map-edge': 'ignored', soldier: 'ignored', vehicle: 'ignored', smoke: 'ignored' },
  // Distance a shot can see along a ray (turret lanes, rocket aim points): traceSight.
  'sight-trace': { ground: 'blocks', rock: 'blocks', cover: 'blocks', 'map-edge': 'ignored', soldier: 'ignored', vehicle: 'ignored', smoke: 'blocks' },
  // First body on an intended firing lane: checkFireLane reports it; the caller holds fire for allies.
  'launch-lane': { ground: 'ignored', rock: 'ignored', cover: 'ignored', 'map-edge': 'ignored', soldier: 'reported', vehicle: 'reported', smoke: 'ignored' },
  // The visual barrel must not poke through a rock or cover: traceStatic with cover.
  'muzzle': { ground: 'blocks', rock: 'blocks', cover: 'blocks', 'map-edge': 'ignored', soldier: 'ignored', vehicle: 'ignored', smoke: 'ignored' },
  // A rocket's static fuse limit: ground and rocks at launch; cover is tested in flight so a new gap stays open.
  'rocket-limit': { ground: 'blocks', rock: 'blocks', cover: 'ignored', 'map-edge': 'exits', soldier: 'ignored', vehicle: 'ignored', smoke: 'ignored' },
  // A bolt in flight: traceBolt. Smoke hides, it does not stop bullets. Allies stop bolts only with friendly blocking.
  'bolt-flight': { ground: 'blocks', rock: 'blocks', cover: 'blocks', 'map-edge': 'exits', soldier: 'friendly-policy', vehicle: 'friendly-policy', smoke: 'ignored' },
  // A rocket in flight: traceRocket. Ground and edge were resolved at launch; rockets strike allies too.
  'rocket-flight': { ground: 'ignored', rock: 'ignored', cover: 'blocks', 'map-edge': 'ignored', soldier: 'blocks', vehicle: 'blocks', smoke: 'blocks' },
  // Can a body stand here now: canOccupy.
  'foot-occupy': { ground: 'gated', rock: 'gated', cover: 'gated', 'map-edge': 'ignored', soldier: 'blocks', vehicle: 'blocks', smoke: 'ignored' },
  // One walking step: checkStep (bodies that squeeze past or step away are exempt, see the method).
  'foot-step': { ground: 'gated', rock: 'gated', cover: 'gated', 'map-edge': 'blocks', soldier: 'blocks', vehicle: 'blocks', smoke: 'ignored' },
  // Static standing and walking (AI candidates, flanks, boarding, orders): StaticCollisionView.
  'foot-static': { ground: 'blocks', rock: 'blocks', cover: 'blocks', 'map-edge': 'ignored', soldier: 'ignored', vehicle: 'ignored', smoke: 'ignored' },
  // Navigation graph predicates: the same static answers, at the profile's radius.
  'nav-static': { ground: 'blocks', rock: 'blocks', cover: 'blocks', 'map-edge': 'ignored', soldier: 'ignored', vehicle: 'ignored', smoke: 'ignored' },
  // Truck footprint along a drive segment: checkDrive (truck/infantry traffic is the controller's own sweep).
  'vehicle-drive': { ground: 'blocks', rock: 'blocks', cover: 'blocks', 'map-edge': 'blocks', soldier: 'ignored', vehicle: 'ignored', smoke: 'ignored' },
  // Ground steps, low-obstacle crossings and full foot arcs are validated by the walker profile.
  'walker-move': { ground: 'profile', rock: 'profile', cover: 'profile', 'map-edge': 'blocks', soldier: 'reported', vehicle: 'blocks', smoke: 'ignored' },
  'walker-contact': { ground: 'ignored', rock: 'ignored', cover: 'ignored', 'map-edge': 'ignored', soldier: 'reported', vehicle: 'ignored', smoke: 'ignored' },
  'walker-landing': { ground: 'blocks', rock: 'blocks', cover: 'blocks', 'map-edge': 'blocks', soldier: 'reported', vehicle: 'blocks', smoke: 'ignored' },
  // Physics of a free body (knockback, landing): sweepBody.
  'body-sweep': { ground: 'blocks', rock: 'gated', cover: 'gated', 'map-edge': 'blocks', soldier: 'blocks', vehicle: 'blocks', smoke: 'ignored' },
  // Who an explosion reaches: queryBlast reports, the simulation applies damage and impulse. No occlusion.
  'blast': { ground: 'ignored', rock: 'ignored', cover: 'reported', 'map-edge': 'ignored', soldier: 'reported', vehicle: 'reported', smoke: 'ignored' },
  // Camera picking of a truck: terrain and cover hide hulls behind them.
  'pick-vehicle': { ground: 'blocks', rock: 'blocks', cover: 'blocks', 'map-edge': 'ignored', soldier: 'ignored', vehicle: 'reported', smoke: 'ignored' },
  // Authoring placement of cover: support and footprint only.
  'placement': { ground: 'blocks', rock: 'blocks', cover: 'blocks', 'map-edge': 'ignored', soldier: 'ignored', vehicle: 'ignored', smoke: 'ignored' },
};

/** A stable reference to a world object. `id` survives slot reuse; resolve it before use. */
export interface WorldObjectRef { kind: ObstacleKind; id: number }

/** Result of a ray or sweep. Caller-owned and reused: copy what must outlive the next query.
 * `slot` is the storage index at query time only (soldier, vehicle or cover index); `id` is the stable id. */
export class WorldHit {
  kind: ObstacleKind = NONE;
  slot = -1;
  id = 0;
  distance = Infinity;
  x = 0; y = 0; z = 0;
  nx = 0; ny = 0; nz = 0;
  reflective = false;
  reset(distance = Infinity) { this.kind = NONE; this.slot = -1; this.id = 0; this.distance = distance; this.nx = this.ny = this.nz = 0; this.reflective = false; return this; }
  /** Whether the query ended on something solid (not just range or the field edge). */
  get blocked() { return this.kind !== NONE && this.kind !== MAP_EDGE; }
  ref(): WorldObjectRef { return { kind: this.kind, id: this.id }; }
}

export const OK = 0, OUT_OF_BOUNDS = 1, ZERO_LENGTH = 2, BLOCKED_STATIC = 3, BLOCKED_SOLDIER = 4, BLOCKED_VEHICLE = 5;
export const MOVE_REASONS = ['ok', 'out-of-bounds', 'zero-length', 'blocked-static', 'blocked-soldier', 'blocked-vehicle'] as const;
/** Result of a movement check. Caller-owned; `blockerSlot` is valid only until the world changes. */
export class MovementResult {
  allowed = true;
  reason = OK;
  blockerKind: ObstacleKind = NONE;
  blockerSlot = -1;
  set(reason: number, kind: ObstacleKind = NONE, slot = -1) { this.allowed = reason === OK; this.reason = reason; this.blockerKind = kind; this.blockerSlot = slot; return this.allowed; }
}

/** Blast contacts in application order: cover, soldiers in grid order, corpses, vehicles. Growable, caller-owned. */
export class BlastContacts {
  count = 0;
  kind = new Uint8Array(64);
  slot = new Int32Array(64);
  distance = new Float64Array(64);
  clear() { this.count = 0; }
  push(kind: ObstacleKind, slot: number, distance: number) {
    if (this.count === this.kind.length) {
      const size = this.count * 2, k = new Uint8Array(size), s = new Int32Array(size), d = new Float64Array(size);
      k.set(this.kind); s.set(this.slot); d.set(this.distance); this.kind = k; this.slot = s; this.distance = d;
    }
    this.kind[this.count] = kind; this.slot[this.count] = slot; this.distance[this.count++] = distance;
  }
}

/** The static world of one Terrain: ground, rocks and cover. Bind with `staticWorld(terrain)`. */
export class StaticCollisionView {
  private readonly walkerPieces: Footprint[] = [];
  checkWalker(x: number, z: number, tx: number, tz: number, tuning: TuningValues) { return walkerClear(this, x, z, tx, tz, tuning, this.walkerPieces); }
  checkWalkerFootArc(x: number, y: number, z: number, tx: number, ty: number, tz: number, tuning: TuningValues) { return walkerFootArc(this, x, y, z, tx, ty, tz, tuning, this.walkerPieces); }
  readonly terrain: Terrain;
  constructor(terrain: Terrain) { this.terrain = terrain; }
  /** Ground height under (x, z). */
  sampleSupport(x: number, z: number) { return this.terrain.heightAt(x, z); }
  /** A footprint of `radius` fits on walkable ground clear of rocks and cover. */
  canOccupy(x: number, z: number, radius: number) { return this.terrain.canStand(x, z, radius); }
  /** A foot body of `radius` can walk the straight segment. */
  checkMovement(x: number, z: number, tx: number, tz: number, radius: number) { return this.terrain.canTraverse(x, z, tx, tz, radius); }
  /** A truck disk can drive the segment within `slope`; `blocker` (when given) records what refused it. */
  checkDrive(x: number, z: number, tx: number, tz: number, radius: number, slope: number, blocker?: TruckBlocker) { return this.terrain.driveClear(x, z, tx, tz, radius, slope, blocker); }
  /** Static sight: ground, rocks and cover; no smoke or bodies. */
  hasLineOfSight(x: number, y: number, z: number, tx: number, ty: number, tz: number) { return this.terrain.visible(x, y, z, tx, ty, tz); }
  /** Distance along a unit ray to ground or rock, and cover when `includeCover`. `limit` when clear. */
  traceStatic(x: number, y: number, z: number, dx: number, dy: number, dz: number, limit: number, includeCover = true) { return this.terrain.raycast(x, y, z, dx, dy, dz, limit, includeCover); }
  /** First cover piece along a ray, inflated by `padding`. Fills `hit` (slot = cover index) and returns the distance. */
  traceCover(x: number, y: number, z: number, dx: number, dy: number, dz: number, limit: number, padding: number, hit: WorldHit) {
    const c = this.terrain.cover, d = c.raycast(x, y, z, dx, dy, dz, limit, padding);
    hit.reset(d);
    if (c.hit >= 0) { hit.kind = COVER; hit.slot = c.hit; hit.id = c.objects[c.hit].id; hit.reflective = c.reflective; hit.nx = c.normalX; hit.ny = c.normalY; hit.nz = c.normalZ; }
    hit.x = x + dx * d; hit.y = y + dy * d; hit.z = z + dz * d;
    return d;
  }
  /** Cover pieces an explosion reaches, with their surface distance, appended to `out`. */
  /** Top-down outlines (with height span) of every rock and solid cover piece within `radius` of (x, z), for shadow
   * planning (src/ai/shadow-map.ts). Appends to `out`. */
  coverFootprints(x: number, z: number, radius: number, out: Footprint[]) {
    this.terrain.rockFootprints(x - radius, z - radius, x + radius, z + radius, out);
    this.terrain.cover.footprints(x - radius, z - radius, x + radius, z + radius, out);
  }
  queryCoverBlast(x: number, y: number, z: number, radius: number, out: BlastContacts) { this.terrain.cover.blastContacts(x, y, z, radius, out); }
}

const views = new WeakMap<Terrain, StaticCollisionView>();
let lastTerrain: Terrain | null = null, lastView: StaticCollisionView | null = null;
/** The static view of a terrain (each battle's forked cover has its own Terrain, hence its own view). */
export function staticWorld(terrain: Terrain): StaticCollisionView {
  if (terrain === lastTerrain) return lastView!;
  let view = views.get(terrain);
  if (!view) { view = new StaticCollisionView(terrain); views.set(terrain, view); }
  lastTerrain = terrain; lastView = view;
  return view;
}

/** The whole battle world: static view, soldiers, vehicles, smoke and the field edge, with the battle's policies. */
export class BattleCollision {
  readonly static: StaticCollisionView;
  private readonly beamStamp: Uint32Array;
  private beamQuery = 0;
  private boltPadding = 0;
  private boltHullMotion = 0;
  private readonly coverHit = new WorldHit();
  readonly sim: BattleSimulation;
  constructor(sim: BattleSimulation) {
    this.sim = sim;
    this.static = staticWorld(sim.terrain);
    this.beamStamp = new Uint32Array(sim.capacity);
  }

  // --- Sight ('sight', 'sight-trace', 'muzzle', 'rocket-limit') ---

  /** Sight through terrain, cover and temporary smoke, ignoring soldiers and vehicles. */
  hasLineOfSight(x: number, y: number, z: number, tx: number, ty: number, tz: number) {
    const distance = Math.hypot(tx - x, ty - y, tz - z);
    return this.static.hasLineOfSight(x, y, z, tx, ty, tz)
      && (distance < 1e-8 || this.sim.abilities.raycastSmoke(x, z, (tx - x) / distance, (tz - z) / distance, distance) >= distance - 1e-5);
  }
  /** How far a shot can see along a unit ray: terrain, cover, then smoke. */
  traceSight(x: number, y: number, z: number, dx: number, dy: number, dz: number, distance: number) {
    return this.sim.abilities.raycastSmoke(x, z, dx, dz, this.static.traceStatic(x, y, z, dx, dy, dz, distance));
  }
  /** Static-only trace (muzzle and rocket-limit policies). */
  traceStatic(x: number, y: number, z: number, dx: number, dy: number, dz: number, limit: number, includeCover = true) {
    return this.static.traceStatic(x, y, z, dx, dy, dz, limit, includeCover);
  }

  checkWalker(v: number, x: number, z: number, yaw: number, tx: number, tz: number, tyaw: number, ignore: readonly number[] = [], placing = false) {
    return checkWalker(this, v, x, z, yaw, tx, tz, tyaw, ignore, placing);
  }
  walkerLanding(x: number, z: number, yaw: number, side: number) {
    return walkerLanding(this.static, x, z, yaw, side, this.sim.tuning);
  }
  walkerAlliesAhead(v: number, x: number, z: number) {
    const s = this.sim, g = s.grid;
    for (let row = g.row(z - 1); row <= g.row(z + 1); row++) for (let col = g.column(x - 1); col <= g.column(x + 1); col++) {
      for (let i = g.heads[row * g.columns + col]; i >= 0; i = g.next[i]) if (s.vehicles.onFoot(i) && s.team[i] === s.vehicles.team[v] && Math.hypot(s.x[i] - x, s.z[i] - z) < 1) return true;
    }
    return false;
  }
  sweepWalkerFoot(x: number, y: number, z: number, tx: number, ty: number, tz: number, visit: (i: number) => void) { footContacts(this, x, y, z, tx, ty, tz, visit); }
  separateWalkerFoot(i: number, x: number, z: number) {
    const s = this.sim, r = s.radius[i] + WALKER.footRadius + 0.02;
    for (let n = 0; n < 12; n++) {
      const angle = Math.atan2(s.x[i] - x, s.z[i] - z) + n * Math.PI / 6, tx = x + Math.sin(angle) * r, tz = z + Math.cos(angle) * r;
      if (this.canOccupy(i, tx, tz, s.radius[i], this.static.sampleSupport(tx, tz))) { s.x[i] = tx; s.z[i] = tz; s.y[i] = this.static.sampleSupport(tx, tz); s.grid.insert(i, tx, tz); return; }
    }
  }
  private exitPosition(i: number, x: number, z: number, maxRadius: number, avoid?: { x: number; z: number }) {
    const s = this.sim;
    for (let ring = 0; ring <= Math.ceil(maxRadius / 0.6); ring++) {
      const radius = ring * 0.6, count = Math.max(1, Math.ceil(radius * Math.PI * 2 / 0.6));
      for (let k = 0; k < count; k++) {
        const angle = k * Math.PI * 2 / count, tx = x + Math.sin(angle) * radius, tz = z + Math.cos(angle) * radius;
        if (avoid && Math.hypot(tx - avoid.x, tz - avoid.z) < s.radius[i] * 2 + 0.1) continue;
        if (Math.abs(tx) > s.grid.halfWidth - s.radius[i] || Math.abs(tz) > s.grid.halfDepth - s.radius[i]) continue;
        if (this.canOccupy(i, tx, tz, s.radius[i], this.static.sampleSupport(tx, tz)) && this.static.canOccupy(tx, tz, s.radius[i])) return { x: tx, z: tz };
      }
    }
    return undefined;
  }
  /** Nondamaging crowd yielding, only when a nearby supported exit has infantry in it. */
  private yieldExit(i: number, x: number, z: number) {
    const s = this.sim, f = s.vehicles, extent = Math.hypot(s.grid.halfWidth * 2, s.grid.halfDepth * 2);
    for (let n = 0; n < 24; n++) {
      const angle = n * Math.PI / 12, tx = x + Math.sin(angle) * 1.4, tz = z + Math.cos(angle) * 1.4;
      const base = this.static.sampleSupport(tx, tz);
      if (!this.static.canOccupy(tx, tz, s.radius[i]) || f.ground.blocksFoot(tx, base, tz, s.radius[i])) continue;
      const blockers: number[] = [];
      for (let j = 0; j < s.used; j++) if (j !== i && s.hp[j] > 0 && f.onFoot(j) && Math.hypot(s.x[j] - tx, s.z[j] - tz) < s.radius[i] + s.radius[j] + .01) blockers.push(j);
      for (const j of blockers) {
        const to = this.exitPosition(j, tx, tz, extent, { x: tx, z: tz });
        if (!to) break;
        s.x[j] = s.previousX[j] = to.x; s.z[j] = s.previousZ[j] = to.z; s.y[j] = s.previousY[j] = this.static.sampleSupport(to.x, to.z);
        s.velocityX[j] = s.velocityY[j] = s.velocityZ[j] = 0; s.grounded[j] = 1; s.grid.insert(j, to.x, to.z); f.metrics.displaced++;
      }
      if (this.canOccupy(i, tx, tz, s.radius[i], base)) return { x: tx, z: tz };
    }
    return undefined;
  }
  /** Protected until every destroying event has resolved; nearby safe feet, crowd yield, then map search. */
  exitWalkerCrew(ids: readonly number[], x: number, z: number, anchors: readonly { x: number; z: number }[] = []) {
    const s = this.sim, f = s.vehicles;
    for (const id of ids) {
      const i = s.byId.get(id); if (i === undefined || s.hp[i] <= 0) continue;
      let found: { x: number; z: number } | undefined;
      for (const p of anchors) {
        if (this.static.canOccupy(p.x, p.z, s.radius[i]) && this.canOccupy(i, p.x, p.z, s.radius[i], this.static.sampleSupport(p.x, p.z))) { found = p; break; }
      }
      found ??= this.exitPosition(i, x, z, 3.6);
      found ??= this.yieldExit(i, x, z);
      found ??= this.exitPosition(i, x, z, Math.hypot(s.grid.halfWidth * 2, s.grid.halfDepth * 2));
      if (!found) throw new Error('Walker emergency exit invariant: no supported infantry space.');
      s.x[i] = s.previousX[i] = found.x; s.z[i] = s.previousZ[i] = found.z; s.y[i] = s.previousY[i] = this.static.sampleSupport(found.x, found.z);
      s.velocityX[i] = s.velocityY[i] = s.velocityZ[i] = 0; s.grounded[i] = 1; s.target[i] = 0; s.nextSearch[i] = s.time;
      f.awaitingEjection[i] = 0; f.ejected[i] = 1; s.grid.insert(i, found.x, found.z);
    }
  }

  // --- Firing lanes ('launch-lane') ---

  /** First body on shooter i's lane: hulls (ignoring the shooter's own vehicle, and allies without friendly blocking),
   * then soldiers, which win ties against hulls. Returns the contact distance (or `distance`); `hit` says what. */
  checkFireLane(i: number, x: number, y: number, z: number, dx: number, dy: number, dz: number, distance: number, hit: WorldHit) {
    const s = this.sim, f = s.vehicles, v = f.ride[i];
    hit.reset(distance);
    if (f.count) {
      distance = f.castHull(x, y, z, dx, dy, dz, distance, v >= 0 ? f.id[v] : 0, s.friendlyBlocking ? -1 : s.team[i]);
      if (f.rayHit >= 0) { hit.kind = VEHICLE; hit.slot = f.rayHit; hit.id = f.id[f.rayHit]; }
    }
    const closest = this.castBeam(i, x, y, z, dx, dy, dz, distance, hit);
    hit.distance = closest; hit.x = x + dx * closest; hit.y = y + dy * closest; hit.z = z + dz * closest;
    return closest;
  }
  /** First soldier (enemy, or ally while friendly blocking is on) along a ray from shooter i. */
  private castBeam(i: number, x: number, y: number, z: number, dx: number, dy: number, dz: number, distance: number, out: WorldHit) {
    const s = this.sim, grid = s.grid;
    let hit = -1, closest = distance;
    const blocking = s.friendlyBlocking, ride = s.vehicles.ride, own = ride[i];
    if (++this.beamQuery === 0xffffffff) { this.beamStamp.fill(0); this.beamQuery = 1; }
    // Traverse just the cells crossed by the beam. Neighboring cells account for circle radius.
    let cx = grid.column(x), cz = grid.row(z);
    const sx = dx >= 0 ? 1 : -1, sz = dz >= 0 ? 1 : -1, cell = grid.cellSize;
    const deltaX = Math.abs(dx) > 1e-9 ? cell / Math.abs(dx) : Infinity;
    const deltaZ = Math.abs(dz) > 1e-9 ? cell / Math.abs(dz) : Infinity;
    let tX = Math.abs(dx) > 1e-9 ? ((cx + (sx > 0 ? 1 : 0)) * cell - grid.halfWidth - x) / dx : Infinity;
    let tZ = Math.abs(dz) > 1e-9 ? ((cz + (sz > 0 ? 1 : 0)) * cell - grid.halfDepth - z) / dz : Infinity;
    let t = 0;
    while (t <= closest && cx >= 0 && cx < grid.columns && cz >= 0 && cz < grid.rows) {
      for (let row = Math.max(0, cz - 1); row <= Math.min(grid.rows - 1, cz + 1); row++) {
        for (let column = Math.max(0, cx - 1); column <= Math.min(grid.columns - 1, cx + 1); column++) {
          const cellIndex = row * grid.columns + column;
          if (!grid.teamCounts[1 - s.team[i]][cellIndex] && !(blocking && grid.teamCounts[s.team[i]][cellIndex])) continue;
          for (let j = grid.heads[cellIndex]; j >= 0; j = grid.next[j]) {
            if (fWalker(s, j) || j === i || own >= 0 && ride[j] === own || (!blocking && s.team[j] === s.team[i])) continue;
            if (this.beamStamp[j] === this.beamQuery) continue;
            this.beamStamp[j] = this.beamQuery;
            const d = rayCapsule(x, y, z, dx, dy, dz, s.x[j], s.y[j], s.z[j], s.radius[j], s.bodyHeight(j));
            if (d < closest) { closest = d; hit = j; }
          }
        }
      }
      if (tX < tZ) { t = tX; tX += deltaX; cx += sx; } else { t = tZ; tZ += deltaZ; cz += sz; }
    }
    if (hit >= 0) { out.kind = SOLDIER; out.slot = hit; out.id = s.id[hit]; }
    return closest;
  }

  // --- Projectiles ('bolt-flight', 'rocket-flight') ---

  /** Once per tick before tracing bolts: swept padding for this tick's soldier and hull motion. */
  beginBoltFlight() {
    const s = this.sim, f = s.vehicles;
    let padding = s.tuning.radius + PROJECTILE_RADIUS, hullMotion = 0;
    for (let i = 0; i < s.used; i++) if (s.hp[i] > 0) padding = Math.max(padding, s.radius[i] + PROJECTILE_RADIUS + Math.hypot(s.x[i] - s.previousX[i], s.z[i] - s.previousZ[i]));
    for (let n = 0; n < f.count; n++) { const v = f.active[n]; hullMotion = Math.max(hullMotion, Math.hypot(f.x[v] - f.previousX[v], f.z[v] - f.previousZ[v])); }
    this.boltPadding = padding; this.boltHullMotion = hullMotion;
  }
  /**
   * Bolt n's flight this tick from (x, y, z) along (dx, dy, dz), at most `travel` (range and field edge already applied)
   * of a `full` step of `stride`. Precedence on equal distances: terrain, then cover, then hulls, then soldiers
   * (each later test must be strictly nearer). Soldiers and hulls are swept by their motion this tick.
   * Returns the distance travelled; `hit.kind` is NONE when nothing solid was struck.
   */
  traceBolt(n: number, x: number, y: number, z: number, dx: number, dy: number, dz: number, travel: number, full: number, stride: number, hit: WorldHit) {
    const s = this.sim, p = s.projectiles, g = s.grid, f = s.vehicles, padding = this.boltPadding;
    const tickFraction = stride > 0 ? full / stride : 0;
    hit.reset();
    // The tiny bolt radius is included in terrain clearance as well as dynamic contacts.
    const terrain = Math.min(this.static.traceStatic(x, y, z, dx, dy, dz, travel, false), this.static.traceStatic(x, y - PROJECTILE_RADIUS, z, dx, dy, dz, travel, false));
    if (terrain < travel) hit.kind = TERRAIN;
    travel = terrain;
    const cover = this.coverHit;
    const coverDistance = this.static.traceCover(x, y, z, dx, dy, dz, travel, PROJECTILE_RADIUS, cover);
    if (cover.kind === COVER) {
      travel = coverDistance; hit.kind = COVER; hit.slot = cover.slot; hit.id = cover.id;
      hit.reflective = cover.reflective; hit.nx = cover.nx; hit.ny = cover.ny; hit.nz = cover.nz;
    }
    if (full > 1e-10 && f.count) {
      travel = f.castHull(x, y, z, dx, dy, dz, travel, p.ownerVehicle[n], s.friendlyBlocking ? -1 : p.team[n], stride, this.boltHullMotion, PROJECTILE_RADIUS);
      if (f.rayHit >= 0) { hit.kind = VEHICLE; hit.slot = f.rayHit; hit.id = f.id[f.rayHit]; }
    }
    const endX = x + dx * travel, endZ = z + dz * travel;
    const minX = g.column(Math.min(x, endX) - padding), maxX = g.column(Math.max(x, endX) + padding);
    const minZ = g.row(Math.min(z, endZ) - padding), maxZ = g.row(Math.max(z, endZ) + padding);
    for (let row = minZ; row <= maxZ; row++) for (let col = minX; col <= maxX; col++) {
      for (let j = g.heads[row * g.columns + col]; j >= 0; j = g.next[j]) {
        const ride = f.ride[j];
        if (fWalker(s, j) || s.id[j] === p.owner[n] || p.ownerVehicle[n] && ride >= 0 && f.id[ride] === p.ownerVehicle[n] || !s.friendlyBlocking && s.team[j] === p.team[n]) continue;
        const rx = dx * full - (s.x[j] - s.previousX[j]) * tickFraction, ry = dy * full - (s.y[j] - s.previousY[j]) * tickFraction, rz = dz * full - (s.z[j] - s.previousZ[j]) * tickFraction;
        const length = Math.hypot(rx, ry, rz);
        const contact = raySegmentCapsule(x, y, z, length > 1e-10 ? rx / length : 0, length > 1e-10 ? ry / length : 1, length > 1e-10 ? rz / length : 0,
          s.previousX[j], s.previousY[j] + s.radius[j], s.previousY[j] + s.bodyHeight(j) - s.radius[j], s.previousZ[j], s.radius[j] + PROJECTILE_RADIUS);
        const distance = length > 1e-10 ? contact / length * full : contact === 0 ? 0 : Infinity;
        if (distance < travel) { travel = distance; hit.kind = SOLDIER; hit.slot = j; hit.id = s.id[j]; }
      }
    }
    if (hit.kind !== COVER) { hit.reflective = false; hit.nx = hit.ny = hit.nz = 0; }
    hit.distance = travel; hit.x = x + dx * travel; hit.y = y + dy * travel; hit.z = z + dz * travel;
    return travel;
  }
  /**
   * Rocket n's flight this tick, at most `travel`. Smoke, cover, hulls (not the owner's), then any soldier but the
   * owner and the owner's crew; soldiers win ties (`<=`). Returns the distance; `hit.blocked` says whether it struck.
   */
  traceRocket(n: number, x: number, y: number, z: number, dx: number, dy: number, dz: number, travel: number, hit: WorldHit) {
    const s = this.sim, r = s.rockets, grid = s.grid, reach = s.tuning.radius + 0.01;
    hit.reset();
    const smokeHit = s.abilities.raycastSmoke(x, z, dx, dz, travel);
    if (smokeHit < travel) { travel = smokeHit; hit.kind = SMOKE; }
    const cover = this.coverHit;
    const coverDistance = this.static.traceCover(x, y, z, dx, dy, dz, travel, 0, cover);
    if (cover.kind === COVER) { travel = coverDistance; hit.kind = COVER; hit.slot = cover.slot; hit.id = cover.id; }
    const f = s.vehicles, owner = r.ownerVehicle[n];
    if (f.count) {
      travel = f.castHull(x, y, z, dx, dy, dz, travel, owner);
      if (f.rayHit >= 0) { hit.kind = VEHICLE; hit.slot = f.rayHit; hit.id = f.id[f.rayHit]; }
    }
    const ex = x + dx * travel, ez = z + dz * travel;
    const minX = grid.column(Math.min(x, ex) - reach), maxX = grid.column(Math.max(x, ex) + reach);
    const minZ = grid.row(Math.min(z, ez) - reach), maxZ = grid.row(Math.max(z, ez) + reach);
    for (let row = minZ; row <= maxZ; row++) for (let col = minX; col <= maxX; col++) {
      for (let j = grid.heads[row * grid.columns + col]; j >= 0; j = grid.next[j]) {
        if (fWalker(s, j) || s.id[j] === r.owner[n] || owner && f.ride[j] >= 0 && f.id[f.ride[j]] === owner) continue;
        const t = rayCapsule(x, y, z, dx, dy, dz, s.x[j], s.y[j], s.z[j], s.radius[j], s.bodyHeight(j));
        if (t <= travel) { travel = t; hit.kind = SOLDIER; hit.slot = j; hit.id = s.id[j]; }
      }
    }
    hit.distance = travel; hit.x = x + dx * travel; hit.y = y + dy * travel; hit.z = z + dz * travel;
    return travel;
  }

  // --- Movement ('foot-occupy', 'foot-step', 'body-sweep') ---

  /** Whether a foot body of `radius` (ignoring soldier `ignore`) can occupy (x, z) at height `base`:
   * static footprint (terrain maps only), hulls, then other foot soldiers' capsules. */
  canOccupy(ignore: number, x: number, z: number, radius: number, base = ignore >= 0 ? this.sim.y[ignore] : this.static.sampleSupport(x, z), out?: MovementResult): boolean {
    const s = this.sim, grid = s.grid;
    if (s.navigation && !this.static.canOccupy(x, z, radius)) return out ? out.set(BLOCKED_STATIC, WALL) : false;
    if (s.vehicles.count && s.vehicles.ground.blocksFoot(x, base, z, radius)) return out ? out.set(BLOCKED_VEHICLE, VEHICLE) : false;
    const reach = radius + s.tuning.radius + 0.002;
    const minX = grid.column(x - reach), maxX = grid.column(x + reach);
    const minZ = grid.row(z - reach), maxZ = grid.row(z + reach);
    for (let cz = minZ; cz <= maxZ; cz++) for (let cx = minX; cx <= maxX; cx++) {
      for (let j = grid.heads[cz * grid.columns + cx]; j >= 0; j = grid.next[j]) {
        if (j === ignore || !s.vehicles.onFoot(j)) continue;
        const verticalGap = Math.max(0, Math.abs(base - s.y[j]) - (CONFIG.soldier.height - radius - s.radius[j]));
        const dx = x - s.x[j], dz = z - s.z[j], minimum = radius + s.radius[j] + 0.001;
        if (dx * dx + dz * dz + verticalGap * verticalGap < minimum * minimum - 1e-10) return out ? out.set(BLOCKED_SOLDIER, SOLDIER, j) : false;
      }
    }
    return out ? out.set(OK) : true;
  }
  clearVehicleFootprint(x: number, z: number, radius: number) { return this.sim.vehicles.clearFootprint(x, z, radius); }

  /**
   * One walking step of grounded soldier i to (x, z): field edge, hulls, foot soldiers, then the static world
   * (terrain maps only). Exempt bodies: with `squeeze`, an ally the simulation lets i squeeze past; for a model
   * soldier, a body it already overlaps when the step moves away from it. Airborne bodies block only where the
   * upright capsules overlap. Speed limits are the caller's.
   */
  checkStep(i: number, x: number, z: number, squeeze = false, out?: MovementResult): boolean {
    const s = this.sim, grid = s.grid, r = s.radius[i];
    if (Math.abs(x) > grid.halfWidth - r || Math.abs(z) > grid.halfDepth - r) return out ? out.set(OUT_OF_BOUNDS, MAP_EDGE) : false;
    const ox = s.x[i], oz = s.z[i], dx = x - ox, dz = z - oz, length = Math.hypot(dx, dz);
    if (length < 1e-9) return out ? out.set(ZERO_LENGTH) : false;
    const ux = dx / length, uz = dz / length;
    if (s.vehicles.count && s.vehicles.ground.sweepFoot(ox, s.y[i], oz, ux, 0, uz, length, r) < length) return out ? out.set(BLOCKED_VEHICLE, VEHICLE) : false;
    const midX = ox + dx * 0.5, midZ = oz + dz * 0.5, halfX = Math.abs(dx) * 0.5, halfZ = Math.abs(dz) * 0.5;
    const minX = grid.column(Math.min(ox, x) - r * 2 - 0.01), maxX = grid.column(Math.max(ox, x) + r * 2 + 0.01);
    const minZ = grid.row(Math.min(oz, z) - r * 2 - 0.01), maxZ = grid.row(Math.max(oz, z) + r * 2 + 0.01);
    for (let cz = minZ; cz <= maxZ; cz++) for (let cx = minX; cx <= maxX; cx++) {
      for (let j = grid.heads[cz * grid.columns + cx]; j >= 0; j = grid.next[j]) {
        if (j === i || !s.vehicles.onFoot(j)) continue;
        const minimum = r + s.radius[j] + 0.001;
        if (Math.abs(s.x[j] - midX) > minimum + halfX || Math.abs(s.z[j] - midZ) > minimum + halfZ) continue;
        if (squeeze && s.squeezesPast(i, j, ux, uz)) continue;
        if (!s.grounded[j]) {
          // Airborne bodies block only where their upright capsule overlaps the walker's.
          if (Math.abs(s.y[i] - s.y[j]) >= CONFIG.soldier.height + 0.002) continue;
          const axial = CONFIG.soldier.height - r - s.radius[j];
          if (raySegmentCapsule(ox, s.y[i], oz, ux, 0, uz, s.x[j], s.y[j] - axial, s.y[j] + axial, s.z[j], minimum) < length + 1e-9) return out ? out.set(BLOCKED_SOLDIER, SOLDIER, j) : false;
          continue;
        }
        const jx = s.x[j] - ox, jz = s.z[j] - oz, along = Math.max(0, Math.min(length, jx * ux + jz * uz));
        const cx = jx - ux * along, cz = jz - uz * along, limit = minimum * minimum - 1e-10;
        // A model soldier left overlapping a body (after squeezing past it) may step away from it, never closer.
        if (cx * cx + cz * cz < limit && !(s.controlled[i] && jx * jx + jz * jz < limit && (x - s.x[j]) ** 2 + (z - s.z[j]) ** 2 >= jx * jx + jz * jz)) return out ? out.set(BLOCKED_SOLDIER, SOLDIER, j) : false;
      }
    }
    if (s.navigation && !this.static.checkMovement(ox, oz, x, z, r)) return out ? out.set(BLOCKED_STATIC, WALL) : false;
    return out ? out.set(OK) : true;
  }
  /** The static part of a foot move (terrain maps only): used again after the caller shortens a step. */
  checkStaticStep(i: number, x: number, z: number) {
    const s = this.sim;
    return !s.navigation || this.static.checkMovement(s.x[i], s.z[i], x, z, s.radius[i]);
  }

  /**
   * Sweeps free body i from its position along the unit direction for `length`: ground support (falling only), field
   * edge, then (terrain maps) a static wall test at the reach, then hulls and other foot soldiers (living bodies only).
   * `hit.kind` WALL means the static world refused the reach: the caller stops horizontal motion. Otherwise
   * `hit.distance` is the free distance and the normal is set when something was touched.
   */
  sweepBody(i: number, dx: number, dy: number, dz: number, length: number, hit: WorldHit) {
    const s = this.sim, grid = s.grid, r = s.radius[i], height = CONFIG.soldier.height;
    const x = s.x[i], y = s.y[i], z = s.z[i];
    let distance = length, nx = 0, ny = 0, nz = 0, kind: ObstacleKind = NONE, slot = -1;
    hit.reset(length);
    if (dy < 0) { const t = Math.max(0, (this.static.sampleSupport(x, z) - y) / dy); if (t <= distance) { distance = t; ny = 1; kind = TERRAIN; } }
    const boundX = grid.halfWidth - r, boundZ = grid.halfDepth - r;
    if (Math.abs(dx) > 1e-12) { const t = Math.max(0, ((dx > 0 ? boundX : -boundX) - x) / dx); if (t <= distance) { distance = t; nx = dx > 0 ? -1 : 1; ny = nz = 0; kind = MAP_EDGE; } }
    if (Math.abs(dz) > 1e-12) { const t = Math.max(0, ((dz > 0 ? boundZ : -boundZ) - z) / dz); if (t <= distance) { distance = t; nz = dz > 0 ? -1 : 1; nx = ny = 0; kind = MAP_EDGE; } }
    // Rocks and unwalkable slopes act as walls, so landed soldiers always stay on navigable ground.
    if (s.navigation && (dx || dz) && !this.static.canOccupy(x + dx * distance, z + dz * distance, r)) {
      hit.kind = WALL; hit.distance = 0; return 0;
    }
    const fleet = s.vehicles;
    if (fleet.count && s.hp[i] > 0) {
      const hull = fleet.ground.sweepFoot(x, y, z, dx, dy, dz, distance, r);
      if (hull < distance) { distance = hull; nx = fleet.ground.footNX; ny = fleet.ground.footNY; nz = fleet.ground.footNZ; kind = VEHICLE; slot = -1; }
    }
    if (s.hp[i] > 0) {
      const reach = r + s.tuning.radius + 0.002, ex = x + dx * distance, ez = z + dz * distance;
      const minX = grid.column(Math.min(x, ex) - reach), maxX = grid.column(Math.max(x, ex) + reach);
      const minZ = grid.row(Math.min(z, ez) - reach), maxZ = grid.row(Math.max(z, ez) + reach);
      for (let row = minZ; row <= maxZ; row++) for (let col = minX; col <= maxX; col++) {
        for (let j = grid.heads[row * grid.columns + col]; j >= 0; j = grid.next[j]) {
          if (j === i || !fleet.onFoot(j)) continue;
          s.collisionChecks++;
          const axial = height - r - s.radius[j], radius = r + s.radius[j] + 0.001;
          const low = s.y[j] - axial, high = s.y[j] + axial;
          const ox = x - s.x[j], oy = y - Math.max(low, Math.min(high, y)), oz = z - s.z[j];
          // A touching body can move away or tangent; it must not glue to its neighbor.
          if (ox * ox + oy * oy + oz * oz <= (radius + 1e-6) ** 2 && ox * dx + oy * dy + oz * dz >= -1e-9) continue;
          const t = raySegmentCapsule(x, y, z, dx, dy, dz, s.x[j], low, high, s.z[j], radius);
          if (t > distance) continue;
          const tx = x + dx * t - s.x[j], ty = y + dy * t - Math.max(low, Math.min(high, y + dy * t)), tz = z + dz * t - s.z[j];
          const norm = Math.hypot(tx, ty, tz);
          if (norm < 1e-9) continue;
          distance = t; nx = tx / norm; ny = ty / norm; nz = tz / norm; kind = SOLDIER; slot = j;
        }
      }
    }
    hit.kind = kind; hit.slot = slot; hit.id = slot >= 0 ? s.id[slot] : 0;
    hit.distance = distance; hit.nx = nx; hit.ny = ny; hit.nz = nz;
    hit.x = x + dx * distance; hit.y = y + dy * distance; hit.z = z + dz * distance;
    return distance;
  }

  // --- Explosions ('blast') ---

  /** Everything an explosion reaches, in application order: cover pieces within the radius (surface distance),
   * then every soldier candidate in the grid cells the blast spans, then corpses still in their physical lifetime,
   * then vehicles whose hull is within the radius (only while vehicles exist). Soldier candidates are reported with
   * distance -1: the body test (and its diagnostics counter) is the caller's. `exclude` lists soldier ids to skip. */
  queryBlast(x: number, y: number, z: number, radius: number, out: BlastContacts, exclude?: readonly number[]) {
    const s = this.sim, grid = s.grid;
    out.clear();
    this.static.queryCoverBlast(x, y, z, radius, out);
    const minX = grid.column(x - radius), maxX = grid.column(x + radius);
    const minZ = grid.row(z - radius), maxZ = grid.row(z + radius);
    for (let row = minZ; row <= maxZ; row++) for (let col = minX; col <= maxX; col++) {
      for (let i = grid.heads[row * grid.columns + col]; i >= 0; i = grid.next[i]) if (!fWalker(s, i) && !s.vehicles.awaitingEjection[i] && !exclude?.includes(s.id[i])) out.push(SOLDIER, i, -1);
    }
    // Corpses leave the combat grid immediately but retain their bounded physical lifetime.
    for (let i = 0; i < s.used; i++) if (s.hp[i] <= 0 && s.time - s.diedAt[i] < CONFIG.corpseLifetime && !exclude?.includes(s.id[i])) out.push(SOLDIER, i, -1);
    if (s.vehicles.count) s.vehicles.blastContacts(x, y, z, radius, out);
  }

  // --- Picking ('pick-vehicle') ---

  /** The vehicle slot a camera ray hits first, in front of terrain and cover; -1 for none. */
  pickVehicle(x: number, y: number, z: number, dx: number, dy: number, dz: number, far: number) {
    const f = this.sim.vehicles;
    if (!f.count) return -1;
    f.castHull(x, y, z, dx, dy, dz, this.static.traceStatic(x, y, z, dx, dy, dz, far));
    return f.rayHit;
  }
}
