import type { Specialty } from './progression.ts';
import type { TuningKey, TuningValues } from './tuning.ts';

/**
 * Player-triggered battlefield abilities. Each one paints a zone, waits `delay`, resolves, then lasts `duration`.
 * Zones live in a small structure-of-arrays pool owned by the simulation, so they are deterministic and replayable;
 * credits (cost = factor × zone area) are charged by the game client, never by the simulation.
 */
export const ABILITY_IDS = ['plasma', 'smoke', 'teleport', 'reinforce'] as const;
export type AbilityId = typeof ABILITY_IDS[number];
export const ABILITY = { plasma: 0, smoke: 1, teleport: 2, reinforce: 3 } as const satisfies Record<AbilityId, number>;

/** Zone lifecycle. Failed and finished zones stay a moment so their effects can fade out. */
export const ZONE_FREE = 0, ZONE_PENDING = 1, ZONE_ACTIVE = 2, ZONE_DONE = 3, ZONE_FAILED = 4;
/** Seconds a finished or failed zone stays visible after it ends. */
export const ZONE_LINGER = 1.5;

/**
 * Plasma bombardment is one bolt: the player aims a fixed targeting circle, and after the delay the bolt lands at a
 * seeded random spot within `scatter` of the aim point and blasts everything within `boltRadius`. Units are world units.
 */
export const PLASMA = { targetRadius: 2.5, boltRadius: 1.5, scatter: 1.5 } as const;
/** Zone radius a cast of `ability` actually uses: plasma's targeting circle is fixed, the others take the painted size. */
export function castRadius(ability: AbilityId, requested: number) {
  return ability === 'plasma' ? PLASMA.targetRadius : requested;
}

/** Tuning keys per ability, in ABILITY order. */
export const ABILITY_TUNING = ABILITY_IDS.map(id => ({
  cost: `${id}Cost` as TuningKey, cooldown: `${id}Cooldown` as TuningKey,
  delay: `${id}Delay` as TuningKey, duration: `${id}Duration` as TuningKey,
}));

/** Credits for a zone of `radius`: the ability's cost factor (cr per square unit) × area, rounded up. */
export function abilityCost(tuning: TuningValues, ability: AbilityId, radius: number) {
  return Math.ceil(tuning[ABILITY_TUNING[ABILITY[ability]].cost] * Math.PI * radius * radius - 1e-9);
}
/** Soldiers a reinforcement zone of `radius` brings down: `reinforceDensity` per square unit, at least one. */
export function reinforcementCount(tuning: TuningValues, radius: number) {
  return Math.max(1, Math.floor(Math.PI * radius * radius * tuning.reinforceDensity + 1e-9));
}

/** One soldier riding a drop pod. `tag` is the caller's own reference (the mission's reserve index). */
export interface DropSoldier { team: 0 | 1; inventory?: number; rank?: number; specialty?: Specialty; tag: number }
/** A pod soldier once the pod lands: `id` 0 = no room to stand, the soldier stays in reserve. */
export interface Landed { tag: number; id: number }
/** A soldier beamed off the battlefield alive. */
export interface Evacuee { id: number; team: 0 | 1; inventory: number }

export class AbilityZones {
  readonly capacity = 64;
  readonly kind = new Uint8Array(this.capacity);
  /** Team mask of the caster: bit 0 = Plutonians, bit 1 = Sectoids. */
  readonly teams = new Uint8Array(this.capacity);
  readonly state = new Uint8Array(this.capacity);
  readonly zoneId = new Uint32Array(this.capacity);
  readonly x = new Float32Array(this.capacity);
  readonly z = new Float32Array(this.capacity);
  readonly radius = new Float32Array(this.capacity);
  /** Blast damage of a customized plasma cast. Negative values use live tuning. */
  readonly plasmaDamage = new Float64Array(this.capacity).fill(-1);
  /** Where a plasma bolt lands: drawn from the seed when the zone is cast, so replays match. */
  readonly impactX = new Float32Array(this.capacity);
  readonly impactZ = new Float32Array(this.capacity);
  readonly startAt = new Float64Array(this.capacity);
  readonly resolveAt = new Float64Array(this.capacity);
  readonly endAt = new Float64Array(this.capacity);
  /** Per team × ability: battle time the ability can next be cast. */
  readonly readyAt = new Float64Array(2 * ABILITY_IDS.length);
  /** Per soldier slot, rebuilt each tick: 1 = inside smoke (untargetable, cannot fire). */
  readonly smoked: Uint8Array;
  /** Per soldier slot, rebuilt each tick: movement and fire-rate multiplier (1 = unaffected). No ability slows today. */
  readonly slow: Float32Array;
  /** Pod passengers by zone id, until the pod lands; then what landed. */
  readonly drops = new Map<number, readonly DropSoldier[]>();
  readonly landed = new Map<number, Landed[]>();
  readonly evacuated: Evacuee[] = [];
  /** Ids of everyone in `evacuated`: they left alive, so rosters must not count them as fallen. */
  readonly evacuatedIds = new Set<number>();
  /** By zone id, once a zone resolves: whether it took effect, and how many soldiers it beamed out. */
  readonly results = new Map<number, { ok: boolean; evacuated: number }>();
  /** Zones in use (any state but free) — the renderer and the per-tick update skip the pool when 0. */
  used = 0;
  nextZoneId = 1;
  /** Zone id of the last accepted cast (0 = none), so a client can follow the zone it just queued and flushed. */
  lastCast = 0;
  /** Whether last tick marked any soldier, so clean ticks skip the reset. */
  marked = false;
  totalCasts = 0;
  rejectedCasts = 0;

  constructor(soldiers: number) {
    this.smoked = new Uint8Array(soldiers);
    this.slow = new Float32Array(soldiers).fill(1);
  }

  /** Battle time when `ability` is ready for every team in `teams`. */
  readyTime(teams: number, ability: number) {
    let at = -Infinity;
    for (let team = 0; team < 2; team++) if (teams & (1 << team)) at = Math.max(at, this.readyAt[team * ABILITY_IDS.length + ability]);
    return at;
  }
  /** Pool slot of a zone by id, or -1 once it has been freed. */
  slotOf(zoneId: number) {
    for (let n = 0; n < this.capacity; n++) if (this.state[n] !== ZONE_FREE && this.zoneId[n] === zoneId) return n;
    return -1;
  }
  /** First contact with active smoke along a 3D unit ray, using the zone's ground footprint. */
  raycastSmoke(x: number, z: number, dx: number, dz: number, distance: number) {
    if (!this.used) return distance;
    const direction = dx * dx + dz * dz;
    for (let n = 0; n < this.capacity; n++) {
      if (this.state[n] !== ZONE_ACTIVE || this.kind[n] !== ABILITY.smoke) continue;
      const ox = x - this.x[n], oz = z - this.z[n], c = ox * ox + oz * oz - this.radius[n] ** 2;
      if (c <= 0) return 0;
      const b = ox * dx + oz * dz, discriminant = b * b - direction * c;
      if (direction < 1e-14 || b >= 0 || discriminant < 0) continue;
      distance = Math.min(distance, Math.max(0, (-b - Math.sqrt(discriminant)) / direction));
    }
    return distance;
  }
  /** Registers a zone; -1 when the pool is full. Validation is the simulation's job. */
  add(kind: number, teams: number, x: number, z: number, radius: number, time: number, delay: number, duration: number) {
    let slot = -1;
    for (let n = 0; n < this.capacity && slot < 0; n++) if (this.state[n] === ZONE_FREE) slot = n;
    if (slot < 0) return -1;
    this.kind[slot] = kind; this.teams[slot] = teams; this.state[slot] = ZONE_PENDING; this.zoneId[slot] = this.nextZoneId++;
    this.x[slot] = x; this.z[slot] = z; this.radius[slot] = radius; this.impactX[slot] = x; this.impactZ[slot] = z;
    this.startAt[slot] = time; this.resolveAt[slot] = time + delay; this.endAt[slot] = time + delay + duration;
    this.used++;
    return slot;
  }
  free(slot: number) { this.state[slot] = ZONE_FREE; this.used--; }
  cancelPending() {
    for (let slot = 0; slot < this.capacity; slot++) {
      if (this.state[slot] !== ZONE_PENDING) continue;
      const id = this.zoneId[slot];
      this.state[slot] = ZONE_FAILED;
      this.drops.delete(id);
      this.results.set(id, { ok: false, evacuated: 0 });
    }
  }
  /** Clears per-soldier marks left from last tick. */
  resetMarks(count: number) {
    if (!this.marked) return;
    this.smoked.fill(0, 0, count); this.slow.fill(1, 0, count); this.marked = false;
  }
}
