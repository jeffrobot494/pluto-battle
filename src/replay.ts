import { isWalker } from './vehicle-types.ts';
/**
 * Prototype battle replays (see replay-and-physics-plan.md). A replay is the battle's starting
 * values plus every input stamped with the sim tick it arrived on, so re-running the same
 * deterministic sim reproduces the battle. Camera moves and taps ride along for viewing.
 *
 * Prototype limits: same-device playback only (no det-math yet), battles only (no menus),
 * and inputs made while paused play back instantly.
 */
import { COMBAT_VERSION } from './projectiles.ts';
import { ALL_COVER_KINDS } from './cover.ts';
import type { BattleSimulation, Command } from './simulation.ts';
import type { TuningValues } from './tuning.ts';
import type { EquipmentSettings } from './equipment.ts';
import type { WeightFile } from './ai/model.ts';

export interface ReplayHeader {
  version: 1;
  combatVersion?: number;
  perTeam: number; seed: number; terrainSeed: number;
  flat: boolean; archetype?: string;
  tuning: TuningValues; equipment: EquipmentSettings; roster: string;
  recordedAt: string; screen: { width: number; height: number };
  /**
   * Model controlling each side's infantry, with its full weight file (skills included); absent when both sides use the
   * built-in AI. `skills`: that side's soldiers are trained in their weapons (absent = untrained).
   */
  soldierAi?: ({ name: string; hash: string; file: WeightFile; skills?: true } | null)[];
}
type Vec = [number, number, number];
export type ReplayEvent =
  | { at: number; kind: 'command'; command: Command }
  | { at: number; kind: 'flush' }
  | { at: number; kind: 'tuning'; tuning: TuningValues }
  /** `x`/`y` are 0–1 fractions of the screen; keys have no position. */
  | { at: number; kind: 'tap'; x?: number; y?: number; label: string }
  | { at: number; kind: 'camera'; position: Vec; target: Vec; zoom: number }
  | { at: number; kind: 'hash'; hash: number };
/** Starting values (`header`) plus every input; sandbox battles use ReplayHeader, missions their own (mission-replay.ts). */
export interface BattleReplay<H> { header: H; events: ReplayEvent[]; endTick: number; outcome: string }
export type Replay = BattleReplay<ReplayHeader>;

const HASH_EVERY = 60;
/** FNV-1a over positions, health, aim and in-flight combat, so playback detects trajectory drift. */
export function stateHash(sim: BattleSimulation) {
  let h = 0x811c9dc5;
  const mix = (v: number) => { h = Math.imul(h ^ (Math.round(v * 1000) | 0), 0x01000193); };
  for (let i = 0; i < sim.used; i++) { mix(sim.id[i]); mix(sim.x[i]); mix(sim.y[i]); mix(sim.z[i]); mix(sim.hp[i]); mix(sim.aimYaw[i]); mix(sim.aimElevation[i]); mix(sim.aimStill[i]); mix(sim.aimTarget[i]); mix(sim.aimHeight[i]); mix(sim.aimTick[i]); mix(sim.shotOrdinal[i]); if (sim.crouch[i]) mix(sim.crouch[i] + 7); }
  const fleet = sim.vehicles, w = fleet.walker;
  // Keep legacy hashes identical when no soldier is waiting for an order.
  for (let i = 0; i < sim.used; i++) if (sim.waitingForGo[i]) { mix(sim.id[i]); mix(71); }
  fleet.checksumInto(mix);
  mix(fleet.count); mix(fleet.walkerMinCrewRank); mix(fleet.pendingCrews); mix(fleet.pendingDestructions);
  sim.battleAssets?.checksumInto(mix);
  sim.assetSeeking?.checksumInto(mix);
  for (let n = 0; n < fleet.count; n++) {
    const v = fleet.active[n];
    for (const a of [fleet.id, fleet.persistentId, fleet.type, fleet.team, fleet.hp, fleet.x, fleet.y, fleet.z, fleet.yaw, fleet.turretYaw, fleet.turretPitch, fleet.nextTurretShot, fleet.walkerBurstVolley, fleet.nextTurretSearch, fleet.due]) mix(a[v]);
    for (let role = 0; role < fleet.seatCount(v); role++) mix(fleet.seat(v, role));
    if (isWalker(fleet.type[v])) { mix(w.phase[v]); for (let leg = 0; leg < 2; leg++) {
      const k = v * 2 + leg;
      for (const a of [w.footX, w.footY, w.footZ, w.goalX, w.goalY, w.goalZ, w.startX, w.startY, w.startZ, w.stepId]) mix(a[k]);
      for (const id of w.hits.get(k) ?? []) mix(id);
    } }
  }
  for (let i = 0; i < sim.used; i++) { mix(fleet.crewRank[i]); mix(fleet.ride[i]); mix(fleet.role[i]); mix(fleet.awaitingEjection[i]); const target = sim.intents.worldTargets.get(i); mix(target?.kind ?? 0); mix(target?.id ?? 0); }
  for (const e of w.exits) { mix(e.x); mix(e.z); for (const id of e.crew) mix(id); }
  mix(sim.alive[0]); mix(sim.alive[1]);
  const p = sim.projectiles;
  mix(p.count);
  for (let n = 0; n < p.count; n++) for (const a of [p.x, p.y, p.z, p.dx, p.dy, p.dz, p.speed, p.remaining, p.damage, p.owner, p.ownerVehicle, p.team, p.weapon, p.bounces]) mix(a[n]);
  const r = sim.rockets;
  mix(r.count);
  for (let n = 0; n < r.count; n++) for (const a of [r.x, r.y, r.z, r.dx, r.dy, r.dz, r.limit, r.travelled, r.owner, r.ownerVehicle, r.team]) mix(a[n]);
  mix(sim.terrain.cover.objects.length);
  for (const o of sim.terrain.cover.objects) { mix(o.id); mix(ALL_COVER_KINDS.indexOf(o.kind)); mix(o.style === 'sectoid' ? 1 : 0); mix(o.x); mix(o.z); mix(o.angle); mix(o.hp); mix(o.state); }
  return h >>> 0;
}

interface CameraLike { camera: { position: { x: number; y: number; z: number; set(x: number, y: number, z: number): unknown }; zoom: number; updateProjectionMatrix(): void }; controls: { target: { x: number; y: number; z: number; set(x: number, y: number, z: number): unknown }; update(): void } }
const round = (v: number) => Math.round(v * 100) / 100;

export class ReplayRecorder<H = ReplayHeader> {
  readonly events: ReplayEvent[] = [];
  private lastCamera = '';
  private lastCameraTick = -Infinity;
  readonly header: H;
  readonly sim: BattleSimulation;

  constructor(header: H, sim: BattleSimulation) {
    this.header = { ...header, combatVersion: COMBAT_VERSION }; this.sim = sim;
    const queue = sim.queue.bind(sim), flush = sim.flushCommands.bind(sim), tune = sim.applyLiveTuning.bind(sim), step = sim.step.bind(sim);
    sim.queue = command => {
      const before = sim.commands.length;
      queue(command);
      if (sim.commands.length > before) this.events.push({ at: sim.tick, kind: 'command', command: structuredClone(sim.commands[before]) });
    };
    sim.flushCommands = () => { this.events.push({ at: sim.tick, kind: 'flush' }); flush(); };
    sim.applyLiveTuning = values => { this.events.push({ at: sim.tick, kind: 'tuning', tuning: { ...values } }); tune(values); };
    sim.step = () => { step(); if (sim.tick % HASH_EVERY === 0) this.events.push({ at: sim.tick, kind: 'hash', hash: stateHash(sim) }); };
  }
  tap(label: string, x?: number, y?: number) {
    this.events.push(x === undefined || y === undefined ? { at: this.sim.tick, kind: 'tap', label } : { at: this.sim.tick, kind: 'tap', x: round(x), y: round(y), label });
  }
  /** Samples the camera at most every 3 ticks, and only when it moved. */
  camera(view: CameraLike) {
    if (this.sim.tick - this.lastCameraTick < 3 && this.lastCamera) return;
    const { camera, controls } = view, position: Vec = [round(camera.position.x), round(camera.position.y), round(camera.position.z)];
    const target: Vec = [round(controls.target.x), round(controls.target.y), round(controls.target.z)], zoom = round(camera.zoom);
    const key = `${position}|${target}|${zoom}`;
    if (key === this.lastCamera) return;
    this.lastCamera = key; this.lastCameraTick = this.sim.tick;
    this.events.push({ at: this.sim.tick, kind: 'camera', position, target, zoom });
  }
  finish(): BattleReplay<H> { return { header: this.header, events: this.events.slice(), endTick: this.sim.tick, outcome: this.sim.result }; }
}

export class ReplayPlayer<R extends BattleReplay<unknown> = Replay> {
  speed = 1;
  followCamera = true;
  desyncTick: number | null = null;
  checkedHashes = 0;
  private cursor = 0;
  private readonly hashes = new Map<number, number>();
  private readonly cameras: Extract<ReplayEvent, { kind: 'camera' }>[];
  private readonly queue: (command: Command) => void;
  private readonly flush: () => void;
  private readonly tune: (values: TuningValues) => void;
  readonly replay: R;
  readonly sim: BattleSimulation;
  private readonly onTap: (tap: Extract<ReplayEvent, { kind: 'tap' }>) => void;

  constructor(replay: R, sim: BattleSimulation, onTap: (tap: Extract<ReplayEvent, { kind: 'tap' }>) => void) {
    if ((replay.header as { combatVersion?: number })?.combatVersion !== COMBAT_VERSION) throw new Error('This replay uses an incompatible combat version. Record a new replay with current projectile rules.');
    this.replay = replay; this.sim = sim; this.onTap = onTap;
    this.queue = sim.queue.bind(sim); this.flush = sim.flushCommands.bind(sim); this.tune = sim.applyLiveTuning.bind(sim);
    // The viewer's own clicks must not change the recorded battle.
    sim.queue = () => {}; sim.flushCommands = () => {}; sim.applyLiveTuning = () => {};
    for (const e of replay.events) if (e.kind === 'hash') this.hashes.set(e.at, e.hash);
    this.cameras = replay.events.filter((e): e is Extract<ReplayEvent, { kind: 'camera' }> => e.kind === 'camera');
    const step = sim.step.bind(sim);
    sim.step = () => {
      this.feed(); step();
      const expected = this.hashes.get(sim.tick);
      if (expected !== undefined) { this.checkedHashes++; if (expected !== stateHash(sim) && this.desyncTick === null) this.desyncTick = sim.tick; }
    };
  }
  get endTick() { return this.replay.endTick; }
  get finished() { return this.sim.tick >= this.replay.endTick && this.cursor >= this.replay.events.length; }
  /** Applies every recorded input that arrived on or before the current tick. */
  feed() {
    const events = this.replay.events;
    while (this.cursor < events.length && events[this.cursor].at <= this.sim.tick) {
      const e = events[this.cursor++];
      if (e.kind === 'command') this.queue(structuredClone(e.command));
      else if (e.kind === 'flush') this.flush();
      else if (e.kind === 'tuning') this.tune({ ...e.tuning });
      else if (e.kind === 'tap') this.onTap(e);
    }
  }
  /** Moves the camera to where the player had it, interpolating between samples. */
  applyCamera(view: CameraLike, tick: number) {
    if (!this.followCamera || !this.cameras.length) return;
    let hi = this.cameras.findIndex(c => c.at > tick);
    if (hi === -1) hi = this.cameras.length - 1;
    const b = this.cameras[hi], a = this.cameras[Math.max(0, hi - 1)];
    const t = b.at === a.at ? 1 : Math.min(1, Math.max(0, (tick - a.at) / (b.at - a.at)));
    const lerp = (i: 0 | 1 | 2, from: Vec, to: Vec) => from[i] + (to[i] - from[i]) * t;
    view.controls.target.set(lerp(0, a.target, b.target), lerp(1, a.target, b.target), lerp(2, a.target, b.target));
    view.camera.position.set(lerp(0, a.position, b.position), lerp(1, a.position, b.position), lerp(2, a.position, b.position));
    view.camera.zoom = a.zoom + (b.zoom - a.zoom) * t; view.camera.updateProjectionMatrix();
    view.controls.update();
  }
}

export function validReplay(data: unknown): data is Replay {
  const r = data as Replay;
  return !!r && r.header?.version === 1 && r.header.combatVersion === COMBAT_VERSION && Number.isInteger(r.header.perTeam) && Array.isArray(r.events) && Number.isInteger(r.endTick);
}
