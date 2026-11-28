/**
 * Scenario fixtures (ai/scenarios/*.json): a small battle described as data, built on the real simulation, with
 * checks that record the tick they passed or failed. Shared by the headless runner and the browser replay inspector.
 */
import { BattleSimulation } from '../simulation.ts';
import { Terrain, type Rock } from '../terrain.ts';
import type { CoverKind, CoverStyle } from '../cover.ts';
import { Navigation, prepareTerrain } from '../navigation.ts';
import { DEFAULT_TUNING, type TuningValues } from '../tuning.ts';
import { CONFIG, WEAPONS, NO_WEAPON } from '../config.ts';
import { INFANTRY_ITEM_ID } from '../equipment.ts';
import { stateHash } from '../replay.ts';
import { ControllerRouter, type InfantryController, type InfantryObserver, type Intent, type IntentEventKind } from './intent.ts';
import { ScriptedController, evaluate, clearLine, slotOfName, type Condition, type NameTable, type ScriptStep } from './scripted.ts';

export type Role = 'candidate' | 'opponent';
export type ControllerKind = 'model' | 'legacy' | 'scripted';
export type WeaponName = keyof typeof INFANTRY_ITEM_ID;

/** Extra weapons and training for every army soldier of a role (army soldiers start with the laser rifle). */
export interface ArmyLoadout { weapons?: WeaponName[]; skills?: WeaponName[] }

export interface ScenarioSoldier {
  name: string; team: 0 | 1; x: number; z: number;
  /** First weapon is the one drawn at spawn; the rest join the inventory. */
  weapons?: WeaponName[];
  /** Weapons this soldier is trained in (read by model skills, ai/skills). */
  skills?: WeaponName[];
  hp?: number;
  /** Which side of the comparison this soldier is on. Default: team 0 = candidate, team 1 = opponent. */
  role?: Role;
  /** Steps used when this soldier's controller is 'scripted'. */
  script?: ScriptStep[];
}

export type ScenarioEvent =
  | { at: number; type: 'explode'; x: number; z: number; y?: number; radius?: number; damage?: number; impulse?: number }
  | { at: number; type: 'damage'; soldier: string; amount: number }
  | { at: number; type: 'upgrade'; soldier: string; weapon: WeaponName };

export type Check =
  | { name: string; type: 'jumps'; soldier: string; min: number; max?: number; before?: number }
  | { name: string; type: 'survives'; soldier: string }
  /** Enemy fire only; damage from scripted events (blasts, `damage`) counts when `includeEvents` is set. */
  | { name: string; type: 'noDamageWhile'; soldier: string; while: Condition; includeEvents?: boolean }
  /** `before` is a simulation tick (60 per second), like event `at`. */
  | { name: string; type: 'hits'; soldier: string; target?: string; min?: number; before?: number }
  | { name: string; type: 'kills'; soldier: string; target?: string; before?: number }
  /** Fails when a ready weapon has a clear, in-range lane to an enemy for `graceTicks` without firing. */
  | { name: string; type: 'takesSafeShot'; soldier: string; graceTicks?: number; when?: Condition }
  /** Fails when the waypoint direction reverses more than `maxReversals` times within `windowTicks`. */
  | { name: string; type: 'noShuffle'; soldier: string; maxReversals?: number; windowTicks?: number }
  | { name: string; type: 'teamSurvives'; team: 0 | 1; min: number }
  /** At least `min` deaths (on `team`, or both sides when omitted) by tick `before` (or by the end of the run). */
  | { name: string; type: 'casualties'; team?: 0 | 1; min: number; before?: number }
  /** Reaches a cover slot (hiding or peeking at it) by tick `before` (or by the end of the run). */
  | { name: string; type: 'takesCover'; soldier: string; before?: number }
  /** Every soldier listed takes a cover slot, and no two ever hold the same slot at once. */
  | { name: string; type: 'separateSlots'; soldiers: string[] }
  /** After tick `after`, leaves the cover slot it holds then (takes another, walks 2 u+ from where it stood, or stays out of any slot 1 s) by tick `before`. */
  | { name: string; type: 'relocates'; soldier: string; after: number; before?: number }
  /** Share of the soldier's alive time spent exposed (an enemy in weapon range with a clear line to its head) is at most `max`. */
  | { name: string; type: 'maxExposure'; soldier: string; max: number };

export interface ScenarioCover { kind: CoverKind; x: number; z: number; angle?: number; style?: CoverStyle; id?: number }

export interface Scenario {
  version: 1;
  name: string;
  description?: string;
  seed: number;
  terrain:
    /** `cover`: placed cover objects (cover.ts kinds; style defaults to human, angle to 0, id to its index + 1). Any cover or
     * rocks give the flat map cover anchors for slot-taking models. */
    | { kind: 'flat'; halfWidth: number; halfDepth: number; rocks?: Rock[]; cover?: ScenarioCover[]; navigation?: boolean }
    | { kind: 'generated'; seed: number; archetype?: string };
  tuning?: Partial<TuningValues>;
  /** Default controller per role; the runner's flags override these. */
  controllers?: Partial<Record<Role, ControllerKind>>;
  soldiers: ScenarioSoldier[];
  events?: ScenarioEvent[];
  /** Fixed duration in seconds. The run also ends when one side is wiped out. */
  timeLimit: number;
  checks?: Check[];
  /** Soldiers whose decisions are traced in full by default. */
  watch?: string[];
  /** Optional army battle on top of named soldiers (`perTeam` legacy-deployed soldiers per side, assigned to `armyRole`). */
  army?: { perTeam: number; roles: [Role, Role]; loadout?: Partial<Record<Role, ArmyLoadout>> };
}

export interface CheckResult { name: string; type: string; status: 'pass' | 'fail' | 'pending'; tick: number | null; seconds: number | null; detail: string }

export interface SoldierMetrics {
  name: string; id: number; team: number; role: Role; controller: string;
  alive: boolean; hp: number; diedAt: number | null;
  damageTaken: number; damageDealt: number; hits: number; kills: number; shots: number;
  firstHitTick: number | null; decisions: number; blocked: number; holdFire: number; shotBlocked: number; reversals: number;
  /** Named soldiers: seconds alive, and seconds exposed (an enemy in weapon range with a clear line to the head). */
  aliveSeconds: number; exposedSeconds: number;
  /** Cover plans: seconds hidden or peeking at a slot, peeks, slots taken (churn), and seconds in a slot 1.5 s+ after the last shot. */
  coverSeconds: number; peeks: number; slotsTaken: number; coverIdleSeconds: number;
}

export interface LogEntry { tick: number; id: number; kind: IntentEventKind | 'hit' | 'decide' | 'scripted'; detail?: number | string; other?: number }

export interface Scorecard {
  scenario: string; seed: number; controllers: Record<Role, string>;
  result: string; ticks: number; seconds: number; timedOut: boolean;
  checks: CheckResult[]; soldiers: SoldierMetrics[];
  sides: Record<Role, { soldiers: number; survivors: number; kills: number; damageTaken: number; damageDealt: number; firstEffectiveShot: number | null }>;
  digest: string; finalHash: number;
}

/** `opponentModel` drives the opponent role when it is 'model' (a head-to-head between two weight files); otherwise both roles share `model`. */
export interface ControllerSet { model?: InfantryController; opponentModel?: InfantryController; legacy?: null; resolve?: (kind: ControllerKind) => InfantryController | null }

const nameTable = (ids: Map<string, number>): NameTable => {
  // Soldiers are named after the table is made, so the reverse map is rebuilt whenever it falls behind.
  const reverse = new Map<number, string>();
  return {
    idOf: n => ids.get(n),
    nameOf: id => {
      if (reverse.size !== ids.size) { reverse.clear(); for (const [n, x] of ids) reverse.set(x, n); }
      return reverse.get(id);
    },
  };
};

export function validateScenario(data: unknown): asserts data is Scenario {
  const s = data as Scenario, fail = (m: string) => { throw new Error(`Scenario ${s?.name ?? '?'}: ${m}`); };
  if (!s || s.version !== 1) fail('version must be 1');
  if (typeof s.name !== 'string' || !Number.isInteger(s.seed)) fail('needs a name and an integer seed');
  if (!s.terrain || (s.terrain.kind !== 'flat' && s.terrain.kind !== 'generated')) fail('terrain.kind must be flat or generated');
  if (!Array.isArray(s.soldiers)) fail('soldiers must be a list');
  const names = new Set<string>();
  for (const u of s.soldiers) {
    if (!u.name || names.has(u.name)) fail(`duplicate or missing soldier name ${u.name}`);
    names.add(u.name);
    if (u.team !== 0 && u.team !== 1) fail(`${u.name}: team must be 0 or 1`);
    for (const w of [...u.weapons ?? [], ...u.skills ?? []]) if (!(w in INFANTRY_ITEM_ID)) fail(`${u.name}: unknown weapon ${w}`);
  }
  for (const [role, l] of Object.entries(s.army?.loadout ?? {})) for (const w of [...l?.weapons ?? [], ...l?.skills ?? []]) if (!(w in INFANTRY_ITEM_ID)) fail(`army ${role}: unknown weapon ${w}`);
  if (!(s.timeLimit > 0)) fail('timeLimit must be positive seconds');
}

/** A built scenario: the simulation plus the per-tick hooks that drive events and checks. */
export class ScenarioRun implements InfantryObserver {
  readonly scenario: Scenario;
  readonly sim: BattleSimulation;
  readonly ids = new Map<string, number>();
  readonly names: NameTable;
  readonly router: ControllerRouter | null;
  readonly scripted: ScriptedController;
  readonly controllerOf = new Map<number, string>();
  readonly roleOf = new Map<number, Role>();
  readonly kinds: Record<Role, ControllerKind>;
  readonly log: LogEntry[] = [];
  /** Extra observers (decision traces). */
  readonly listeners: InfantryObserver[] = [];
  /** State hash every 60 ticks, for replay drift detection. */
  readonly checkpoints: { tick: number; hash: number }[] = [];
  readonly limitTicks: number;
  private readonly metrics = new Map<number, SoldierMetrics>();
  /** IDs of the scenario's named soldiers (exposure and cover time are measured for them only). */
  private readonly named: number[] = [];
  private readonly lastSlot = new Map<number, number>();
  private readonly lastShooter: Int32Array;
  private readonly checks: { def: Check; result: CheckResult; state: Record<string, number> }[] = [];
  private conditionsBefore: boolean[] = [];
  private lastWaypoint = new Map<number, { dx: number; dz: number; tick: number }>();
  private reversalTicks = new Map<number, number[]>();
  private eventCursor = 0;
  private readonly events: ScenarioEvent[];

  constructor(scenario: Scenario, kinds: Partial<Record<Role, ControllerKind>> = {}, controllers: ControllerSet = {}) {
    validateScenario(scenario);
    this.scenario = scenario;
    this.kinds = { candidate: kinds.candidate ?? scenario.controllers?.candidate ?? 'model', opponent: kinds.opponent ?? scenario.controllers?.opponent ?? 'scripted' };
    // Scenarios compare models, so both sides get the same battlefield unless a scenario asks otherwise.
    // Relief stays at the original height so recorded results remain comparable; a scenario can raise it.
    const tuning: TuningValues = { ...DEFAULT_TUNING, symmetricTerrain: 1, terrainRelief: 1, ...scenario.tuning };
    let terrain: Terrain, navigation: Navigation | undefined;
    if (scenario.terrain.kind === 'flat') {
      tuning.halfWidth = scenario.terrain.halfWidth; tuning.halfDepth = scenario.terrain.halfDepth;
      terrain = Terrain.flat(tuning.halfWidth, tuning.halfDepth);
      for (const r of scenario.terrain.rocks ?? []) terrain.rocks.push({ ...r });
      terrain.rebuild();
      const cover = scenario.terrain.cover ?? [];
      cover.forEach((c, n) => terrain.cover.add({ id: c.id ?? n + 1, kind: c.kind, style: c.style ?? 'human', x: c.x, z: c.z, angle: c.angle ?? 0, version: 1 }));
      if (cover.length) terrain.cover.buildAnchors(tuning.radius);
      if (scenario.terrain.navigation) navigation = new Navigation(terrain, tuning.radius);
    } else {
      const prepared = prepareTerrain(tuning, scenario.terrain.seed, scenario.terrain.archetype);
      terrain = prepared.terrain; navigation = prepared.navigation;
    }
    const perTeam = scenario.army?.perTeam ?? 0;
    const capacity = Math.max(64, perTeam * 2 + scenario.soldiers.length + 16);
    this.sim = new BattleSimulation(perTeam, scenario.seed, capacity, tuning, terrain, navigation);
    this.names = nameTable(this.ids);
    this.scripted = new ScriptedController(this.names);
    const resolve = (kind: ControllerKind): InfantryController | null => {
      if (controllers.resolve) return controllers.resolve(kind);
      if (kind === 'legacy') return null;
      if (kind === 'scripted') return this.scripted;
      if (!controllers.model) throw new Error('A model controller is needed (pass --weights).');
      return controllers.model;
    };
    const roleControllers: Record<Role, InfantryController | null> = {
      candidate: resolve(this.kinds.candidate),
      opponent: this.kinds.opponent === 'model' && controllers.opponentModel ? controllers.opponentModel : resolve(this.kinds.opponent),
    };
    const any = roleControllers.candidate ?? roleControllers.opponent;
    const distinct = [...new Set([roleControllers.candidate, roleControllers.opponent].filter((c): c is InfantryController => !!c))];
    this.router = any ? new ControllerRouter(any, distinct) : null;
    if (this.router) this.sim.setInfantryController(this.router, 0);
    // Observe every run, legacy-only baselines included, so hits, damage and kills are measured the same way.
    this.sim.infantryObserver = this;
    this.lastShooter = new Int32Array(capacity).fill(-1);
    const sim = this.sim;
    // Army soldiers deployed by the constructor take their side's role.
    if (scenario.army) for (let i = 0; i < sim.used; i++) {
      const role = scenario.army.roles[sim.team[i]], kit = scenario.army.loadout?.[role];
      for (const w of kit?.weapons ?? []) sim.inventory[i] |= 1 << INFANTRY_ITEM_ID[w];
      for (const w of kit?.skills ?? []) sim.skills[i] |= 1 << INFANTRY_ITEM_ID[w];
      this.register(i, `army${sim.team[i]}-${sim.id[i]}`, role, roleControllers, false);
    }
    for (const u of scenario.soldiers) {
      const weapons = u.weapons?.length ? u.weapons : ['rifle' as WeaponName];
      const id = sim.spawn(u.team, u.x, u.z, INFANTRY_ITEM_ID[weapons.find(w => w !== 'jumpjets') ?? 'rifle']);
      if (id === null) throw new Error(`Scenario ${scenario.name}: cannot place ${u.name} at ${u.x}, ${u.z}`);
      const slot = sim.byId.get(id)!;
      for (const w of weapons) sim.inventory[slot] |= 1 << INFANTRY_ITEM_ID[w];
      for (const w of u.skills ?? []) sim.skills[slot] |= 1 << INFANTRY_ITEM_ID[w];
      if (u.hp !== undefined) sim.hp[slot] = u.hp;
      this.ids.set(u.name, id);
      const role = u.role ?? (u.team === 0 ? 'candidate' : 'opponent');
      this.register(slot, u.name, role, roleControllers, true);
      if (u.script) this.scripted.assign(id, u.script);
    }
    this.events = [...(scenario.events ?? [])].sort((a, b) => a.at - b.at);
    this.limitTicks = Math.round(scenario.timeLimit / CONFIG.step);
    for (const def of scenario.checks ?? []) this.checks.push({ def, state: {}, result: { name: def.name, type: def.type, status: 'pending', tick: null, seconds: null, detail: '' } });
  }

  private register(slot: number, name: string, role: Role, controllers: Record<Role, InfantryController | null>, named: boolean) {
    const sim = this.sim, id = sim.id[slot], controller = controllers[role];
    if (!named) this.ids.set(name, id);
    this.roleOf.set(id, role); this.controllerOf.set(id, controller ? controller.name : 'legacy');
    sim.controlled[slot] = controller ? 1 : 0;
    if (controller && this.router) this.router.assign(id, controller);
    this.metrics.set(id, {
      name, id, team: sim.team[slot], role, controller: controller ? controller.name : 'legacy', alive: true, hp: sim.hp[slot], diedAt: null,
      damageTaken: 0, damageDealt: 0, hits: 0, kills: 0, shots: 0, firstHitTick: null, decisions: 0, blocked: 0, holdFire: 0, shotBlocked: 0, reversals: 0,
      aliveSeconds: 0, exposedSeconds: 0, coverSeconds: 0, peeks: 0, slotsTaken: 0, coverIdleSeconds: 0,
    });
    if (named) this.named.push(id);
  }

  slot(name: string) { return slotOfName(this.sim, this.names, name); }
  get done() { return this.sim.tick >= this.limitTicks || this.sim.result !== 'running'; }

  // ---- Observer -------------------------------------------------------------------------------------------
  event(sim: BattleSimulation, slot: number, kind: IntentEventKind, detail?: number) {
    const id = sim.id[slot], m = this.metrics.get(id);
    this.log.push({ tick: sim.tick, id, kind, detail });
    if (m) {
      if (kind === 'blocked') m.blocked++;
      else if (kind === 'holdFire') m.holdFire++;
      else if (kind === 'coverPeek') m.peeks++;
      else if (kind === 'shotBlockedFriendly' || kind === 'shotBlockedTerrain') m.shotBlocked++;
      else if (kind === 'damaged' || kind === 'died') {
        m.damageTaken += detail ?? 0;
        if (kind === 'died') {
          m.alive = false; m.diedAt = sim.tick;
          const killer = this.lastShooter[slot], km = killer >= 0 ? this.metrics.get(sim.id[killer]) : undefined;
          if (km) { km.kills++; this.log.push({ tick: sim.tick, id: km.id, kind: 'hit', detail: 'kill', other: id }); }
          for (const c of this.checks) this.onDeath(c, slot, killer);
        } else for (const c of this.checks) this.onDamage(c, slot);
      }
    }
    for (const l of this.listeners) l.event(sim, slot, kind, detail);
  }
  hit(sim: BattleSimulation, shooter: number, victim: number, damage: number, weapon: number) {
    this.lastShooter[victim] = shooter;
    const m = shooter >= 0 ? this.metrics.get(sim.id[shooter]) : undefined;
    this.log.push({ tick: sim.tick, id: shooter >= 0 ? sim.id[shooter] : 0, kind: 'hit', detail: damage, other: sim.id[victim] });
    if (m && sim.team[victim] !== sim.team[shooter]) {
      m.hits++; m.damageDealt += damage; m.firstHitTick ??= sim.tick;
      for (const c of this.checks) this.onHit(c, shooter, victim);
    }
    for (const l of this.listeners) l.hit?.(sim, shooter, victim, damage, weapon);
  }
  decided(sim: BattleSimulation, slot: number, intent: Intent) {
    const id = sim.id[slot], m = this.metrics.get(id);
    if (m) m.decisions++;
    this.log.push({ tick: sim.tick, id, kind: 'decide', detail: intent.moveTo ? `${intent.moveTo.x.toFixed(3)},${intent.moveTo.z.toFixed(3)}` : 'hold', other: intent.aimAt * 2 + (intent.fire ? 1 : 0) });
    // Reversal: the new waypoint points away (>135°) from the previous waypoint's direction.
    if (intent.moveTo) {
      const dx = intent.moveTo.x - sim.x[slot], dz = intent.moveTo.z - sim.z[slot], d = Math.hypot(dx, dz);
      if (d > 0.3) {
        const prev = this.lastWaypoint.get(id);
        if (prev && (prev.dx * dx + prev.dz * dz) / d < -0.707) {
          if (m) m.reversals++;
          const list = this.reversalTicks.get(id) ?? []; list.push(sim.tick); this.reversalTicks.set(id, list);
        }
        this.lastWaypoint.set(id, { dx: dx / d, dz: dz / d, tick: sim.tick });
      }
    }
    for (const l of this.listeners) l.decided?.(sim, slot, intent);
  }

  // ---- Per-tick hooks ---------------------------------------------------------------------------------------
  /** Call before every `sim.step()`. Applies scripted events and samples conditions at the tick boundary. */
  beforeStep() {
    const sim = this.sim;
    while (this.eventCursor < this.events.length && this.events[this.eventCursor].at <= sim.tick) {
      const e = this.events[this.eventCursor++];
      this.log.push({ tick: sim.tick, id: 0, kind: 'scripted', detail: e.type });
      if (e.type === 'explode') {
        sim.queue({ type: 'explode', x: e.x, z: e.z, y: e.y ?? sim.terrain.heightAt(e.x, e.z), radius: e.radius ?? sim.tuning.rocketRadius, damage: e.damage ?? sim.tuning.rocketDamage, impulse: e.impulse ?? sim.tuning.rocketImpulse });
      } else if (e.type === 'damage') { const id = this.ids.get(e.soldier); if (id !== undefined) { const s = sim.byId.get(id)!; this.lastShooter[s] = -1; sim.damage(id, e.amount); } }
      else if (e.type === 'upgrade') { const id = this.ids.get(e.soldier); if (id !== undefined) sim.queue({ type: 'upgrade', ids: [id], weapon: INFANTRY_ITEM_ID[e.weapon] }); }
    }
    this.conditionsBefore = this.checks.map(c => c.def.type === 'noDamageWhile' ? evaluate(sim, this.names, c.def.while) : false);
  }

  /** Call after every `sim.step()`. */
  afterStep() {
    const sim = this.sim, it = sim.intents;
    if (sim.tick % 60 === 0) this.checkpoints.push({ tick: sim.tick, hash: stateHash(sim) });
    for (const id of this.named) {
      const i = sim.byId.get(id), m = this.metrics.get(id)!;
      if (i === undefined || sim.hp[i] <= 0) continue;
      m.aliveSeconds += CONFIG.step;
      if (this.exposed(i)) m.exposedSeconds += CONFIG.step;
      const a = it.coverAnchor[i];
      if (a >= 0 && it.coverPhase[i] !== 0) {
        m.coverSeconds += CONFIG.step;
        if (sim.time - sim.lastFire[i] > 1.5) m.coverIdleSeconds += CONFIG.step;
        if (this.lastSlot.get(id) !== a) { m.slotsTaken++; this.lastSlot.set(id, a); }
      }
    }
    for (let n = 0; n < this.checks.length; n++) {
      const c = this.checks[n], def = c.def, r = c.result;
      if (r.status !== 'pending') continue;
      if (def.type === 'noDamageWhile') {
        // Record when the protected window first closed, for the scorecard.
        const now = evaluate(sim, this.names, def.while);
        if (this.conditionsBefore[n] && !now && c.state.closed === undefined) c.state.closed = sim.tick;
      } else if (def.type === 'takesSafeShot') this.trackSafeShot(c);
      else if (def.type === 'jumps') {
        const count = this.log.filter(e => e.kind === 'jumped' && e.id === this.ids.get(def.soldier) && (def.before === undefined || e.tick <= def.before)).length;
        if (def.max !== undefined && count > def.max) this.settle(c.result, 'fail', `${count} jumps (maximum ${def.max})`);
        else if (def.before !== undefined && sim.tick >= def.before) this.settle(c.result, count >= def.min ? 'pass' : 'fail', `${count} jumps by tick ${def.before}`);
      }
      else if (def.type === 'noShuffle') {
        const id = this.ids.get(def.soldier), list = id === undefined ? [] : this.reversalTicks.get(id) ?? [];
        const window = def.windowTicks ?? 180, max = def.maxReversals ?? 2, recent = list.filter(t => t > sim.tick - window);
        if (recent.length > max) this.settle(r, 'fail', `${recent.length} waypoint reversals within ${window} ticks`);
      } else if (def.type === 'takesCover') {
        const i = this.slot(def.soldier);
        if (i >= 0 && sim.hp[i] > 0 && it.coverAnchor[i] >= 0 && it.coverPhase[i] !== 0) this.settle(r, 'pass', `in slot ${it.coverAnchor[i]} at ${(sim.tick * CONFIG.step).toFixed(1)} s`);
        else if (def.before !== undefined && sim.tick >= def.before) this.settle(r, 'fail', `no cover slot by tick ${def.before}`);
      } else if (def.type === 'separateSlots') {
        const held = new Map<number, string>();
        for (const name of def.soldiers) {
          const i = this.slot(name);
          if (i < 0 || sim.hp[i] <= 0 || it.coverAnchor[i] < 0 || it.coverPhase[i] === 0) continue;
          c.state['took:' + name] = 1;
          const other = held.get(it.coverAnchor[i]);
          if (other) { this.settle(r, 'fail', `${other} and ${name} share slot ${it.coverAnchor[i]}`); break; }
          held.set(it.coverAnchor[i], name);
        }
      } else if (def.type === 'relocates') {
        const i = this.slot(def.soldier);
        if (i >= 0 && sim.hp[i] > 0) {
          const inSlot = it.coverAnchor[i] >= 0 && it.coverPhase[i] !== 0 ? it.coverAnchor[i] : -1;
          if (sim.tick === def.after) { c.state.slot = inSlot; c.state.x = sim.x[i]; c.state.z = sim.z[i]; }
          else if (sim.tick > def.after && c.state.slot !== undefined) {
            if (c.state.slot < 0) this.settle(r, 'fail', `not in a cover slot at tick ${def.after}`);
            else if (inSlot >= 0 && inSlot !== c.state.slot) this.settle(r, 'pass', `slot ${c.state.slot} -> ${inSlot}`);
            else if (Math.hypot(sim.x[i] - c.state.x, sim.z[i] - c.state.z) > 2) this.settle(r, 'pass', `left slot ${c.state.slot}`);
            else if (inSlot < 0 && (c.state.out = (c.state.out ?? 0) + 1) >= 60) this.settle(r, 'pass', `dropped slot ${c.state.slot} for 1 s`);
            else if (def.before !== undefined && sim.tick >= def.before) this.settle(r, 'fail', `still at slot ${c.state.slot} by tick ${def.before}`);
            if (inSlot >= 0) c.state.out = 0;
          }
        }
      } else if ((def.type === 'hits' || def.type === 'kills' || def.type === 'casualties') && def.before !== undefined && sim.tick >= def.before) {
        this.settle(r, 'fail', `none by tick ${def.before} (${c.state.count ?? 0})`);
      }
    }
  }

  private trackSafeShot(c: { def: Check; result: CheckResult; state: Record<string, number> }) {
    const def = c.def as Extract<Check, { type: 'takesSafeShot' }>, sim = this.sim, i = this.slot(def.soldier);
    if (i < 0 || sim.hp[i] <= 0) return;
    if (def.when && !evaluate(sim, this.names, def.when)) { c.state.open = 0; return; }
    const shot = this.availableShot(i);
    if (shot < 0 || sim.lastFire[i] >= sim.time - CONFIG.step / 2) { c.state.open = 0; return; }
    c.state.open = (c.state.open ?? 0) + 1;
    c.state.offered = (c.state.offered ?? 0) + 1;
    if (c.state.open >= (def.graceTicks ?? 30)) this.settle(c.result, 'fail', `ready, in range and clear on ${this.label(sim.id[shot])} for ${c.state.open} ticks without firing`);
  }

  /** An enemy the soldier could hit right now (ready weapon, in range, clear terrain and no friendly in the lane); -1 if none. */
  availableShot(i: number) {
    const sim = this.sim;
    if (sim.nextFire[i] > sim.time) return -1;
    for (let j = 0; j < sim.used; j++) {
      if (sim.hp[j] <= 0 || sim.team[j] === sim.team[i]) continue;
      const d = Math.hypot(sim.x[j] - sim.x[i], sim.z[j] - sim.z[i], sim.y[j] - sim.y[i]), w = sim.selectWeapon(i, d);
      if (w === NO_WEAPON || d > sim.weaponFor(w).range || !clearLine(sim, i, j) || friendlyInLane(sim, i, j)) continue;
      return j;
    }
    return -1;
  }

  private onDamage(c: { def: Check; result: CheckResult; state: Record<string, number> }, slot: number) {
    const def = c.def;
    if (def.type === 'noDamageWhile' && this.slot(def.soldier) === slot && c.result.status === 'pending') {
      if (this.lastShooter[slot] < 0 && !def.includeEvents) return;
      const n = this.checks.indexOf(c);
      if (this.conditionsBefore[n]) this.settle(c.result, 'fail', `hit while protected window held (from ${this.label(this.sim.id[this.lastShooter[slot]] ?? 0)})`);
    }
  }
  private onDeath(c: { def: Check; result: CheckResult; state: Record<string, number> }, slot: number, killer: number) {
    const def = c.def, sim = this.sim, name = this.label(sim.id[slot]);
    if (def.type === 'survives' && this.slot(def.soldier) === slot) this.settle(c.result, 'fail', `died (killed by ${killer >= 0 ? this.label(sim.id[killer]) : 'explosion/event'})`);
    if (def.type === 'noDamageWhile' && this.slot(def.soldier) === slot) this.onDamage(c, slot);
    if (def.type === 'kills' && this.slot(def.soldier) === killer && (!def.target || def.target === name)) this.settle(c.result, 'pass', `killed ${name}`);
    if (def.type === 'teamSurvives' && sim.alive[def.team] < def.min) this.settle(c.result, 'fail', `team ${def.team} down to ${sim.alive[def.team]}`);
    if (def.type === 'casualties' && (def.team === undefined || sim.team[slot] === def.team)) {
      c.state.count = (c.state.count ?? 0) + 1;
      if (c.state.count >= def.min) this.settle(c.result, 'pass', `${c.state.count} dead by ${(sim.tick * CONFIG.step).toFixed(1)} s`);
    }
    if (def.type === 'kills' && def.target === name && c.result.status === 'pending' && this.slot(def.soldier) !== killer) this.settle(c.result, 'fail', `${name} died to someone else`);
  }
  private onHit(c: { def: Check; result: CheckResult; state: Record<string, number> }, shooter: number, victim: number) {
    const def = c.def;
    if (def.type !== 'hits' || this.slot(def.soldier) !== shooter || (def.target && this.slot(def.target) !== victim)) return;
    c.state.count = (c.state.count ?? 0) + 1;
    if (c.state.count >= (def.min ?? 1)) this.settle(c.result, 'pass', `${c.state.count} hit(s) on ${this.label(this.sim.id[victim])}`);
  }
  private settle(r: CheckResult, status: 'pass' | 'fail', detail: string) {
    if (r.status !== 'pending') return;
    r.status = status; r.tick = this.sim.tick; r.seconds = +(this.sim.tick * CONFIG.step).toFixed(3); r.detail = detail;
  }
  label(id: number) { return this.names.nameOf(id) ?? `#${id}`; }

  /** An enemy has soldier i in weapon range and a clear line from its muzzle to i's head. */
  private exposed(i: number) {
    const sim = this.sim, top = sim.y[i] + 0.95 * sim.stature(i);
    for (let j = 0; j < sim.used; j++) {
      if (sim.hp[j] <= 0 || sim.team[j] === sim.team[i]) continue;
      const w = sim.weapon[j];
      if (w === NO_WEAPON || Math.hypot(sim.x[j] - sim.x[i], sim.z[j] - sim.z[i]) > sim.weaponFor(w).range) continue;
      if (sim.collision.hasLineOfSight(sim.x[j], sim.y[j] + sim.muzzle(j), sim.z[j], sim.x[i], top, sim.z[i])) return true;
    }
    return false;
  }

  /** Finishes pending checks at the end of the run and returns the scorecard. */
  scorecard(): Scorecard {
    const sim = this.sim;
    for (const c of this.checks) {
      const def = c.def, r = c.result;
      if (r.status !== 'pending') continue;
      if (def.type === 'survives') this.settle(r, 'pass', `alive with ${sim.hp[this.slot(def.soldier)]?.toFixed(0)} hp`);
      else if (def.type === 'noDamageWhile') this.settle(r, 'pass', c.state.closed !== undefined ? `no damage while protected; window closed at tick ${c.state.closed}` : 'no damage while protected');
      else if (def.type === 'hits' || def.type === 'kills') this.settle(r, 'fail', def.type === 'hits' ? `${c.state.count ?? 0} hit(s)` : 'no kill');
      else if (def.type === 'takesSafeShot') this.settle(r, 'pass', `never passed up a ready shot (${c.state.offered ?? 0} ticks with one available)`);
      else if (def.type === 'jumps') {
        const count = this.log.filter(e => e.kind === 'jumped' && e.id === this.ids.get(def.soldier) && (def.before === undefined || e.tick <= def.before)).length;
        this.settle(r, count >= def.min && (def.max === undefined || count <= def.max) ? 'pass' : 'fail', `${count} jumps`);
      }
      else if (def.type === 'noShuffle') this.settle(r, 'pass', 'no repeated waypoint reversals');
      else if (def.type === 'teamSurvives') this.settle(r, sim.alive[def.team] >= def.min ? 'pass' : 'fail', `${sim.alive[def.team]} alive`);
      else if (def.type === 'casualties') this.settle(r, 'fail', `${c.state.count ?? 0} dead (needed ${def.min})`);
      else if (def.type === 'takesCover') this.settle(r, 'fail', 'never reached a cover slot');
      else if (def.type === 'relocates') this.settle(r, 'fail', c.state.slot === undefined ? `dead or absent at tick ${def.after}` : `stayed at slot ${c.state.slot}`);
      else if (def.type === 'separateSlots') {
        const missing = def.soldiers.filter(n => !c.state['took:' + n]);
        this.settle(r, missing.length ? 'fail' : 'pass', missing.length ? `never in a slot: ${missing.join(', ')}` : 'each took its own slot');
      } else if (def.type === 'maxExposure') {
        const m = this.metrics.get(this.ids.get(def.soldier) ?? -1), share = m && m.aliveSeconds > 0 ? m.exposedSeconds / m.aliveSeconds : 1;
        this.settle(r, share <= def.max ? 'pass' : 'fail', `exposed ${(share * 100).toFixed(0)}% of ${(m?.aliveSeconds ?? 0).toFixed(1)} s (max ${(def.max * 100).toFixed(0)}%)`);
      }
    }
    const soldiers = [...this.metrics.values()].map(m => {
      const s = sim.byId.get(m.id);
      return { ...m, hp: s === undefined ? 0 : +sim.hp[s].toFixed(2), alive: s !== undefined && sim.hp[s] > 0, damageTaken: +m.damageTaken.toFixed(2), damageDealt: +m.damageDealt.toFixed(2),
        aliveSeconds: +m.aliveSeconds.toFixed(2), exposedSeconds: +m.exposedSeconds.toFixed(2), coverSeconds: +m.coverSeconds.toFixed(2), coverIdleSeconds: +m.coverIdleSeconds.toFixed(2) };
    });
    for (const e of this.log) if (e.kind === 'fired') { const m = this.metrics.get(e.id); if (m) m.shots++; }
    const sides = {} as Scorecard['sides'];
    for (const role of ['candidate', 'opponent'] as Role[]) {
      const list = soldiers.filter(m => m.role === role), first = list.map(m => m.firstHitTick).filter((t): t is number => t !== null);
      sides[role] = {
        soldiers: list.length, survivors: list.filter(m => m.alive).length, kills: list.reduce((a, m) => a + m.kills, 0),
        damageTaken: +list.reduce((a, m) => a + m.damageTaken, 0).toFixed(2), damageDealt: +list.reduce((a, m) => a + m.damageDealt, 0).toFixed(2),
        firstEffectiveShot: first.length ? Math.min(...first) : null,
      };
    }
    return {
      scenario: this.scenario.name, seed: this.scenario.seed,
      controllers: { candidate: this.kinds.candidate, opponent: this.kinds.opponent },
      result: sim.result, ticks: sim.tick, seconds: +(sim.tick * CONFIG.step).toFixed(3), timedOut: sim.result === 'running',
      checks: this.checks.map(c => ({ ...c.result })), soldiers: soldiers.map(m => ({ ...m, shots: this.metrics.get(m.id)!.shots })), sides,
      digest: this.digest(), finalHash: stateHash(sim),
    };
  }

  /** FNV-1a over the event log and final state: equal digests mean matching events and outcome. */
  digest() {
    let h = 0x811c9dc5;
    const mix = (s: string) => { for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193); };
    for (const e of this.log) mix(`${e.tick}|${e.id}|${e.kind}|${e.detail ?? ''}|${e.other ?? ''};`);
    mix(`${this.sim.result}|${this.sim.tick}|${stateHash(this.sim)}`);
    return (h >>> 0).toString(16).padStart(8, '0');
  }

  /** Runs to the time limit (or a decided result) headlessly. */
  run(onStep?: () => void) {
    while (!this.done) { this.beforeStep(); this.sim.step(); this.afterStep(); onStep?.(); }
    return this.scorecard();
  }
}

/** Is a living ally of `i` near the line from `i` to `j` (within body radius plus a margin), before the target? */
export function friendlyInLane(sim: BattleSimulation, i: number, j: number) {
  const ax = sim.x[i], az = sim.z[i], dx = sim.x[j] - ax, dz = sim.z[j] - az, len2 = dx * dx + dz * dz;
  if (len2 < 1e-9) return false;
  const reach = sim.tuning.radius + 0.12;
  for (let k = 0; k < sim.used; k++) {
    if (k === i || sim.hp[k] <= 0 || sim.team[k] !== sim.team[i]) continue;
    const t = ((sim.x[k] - ax) * dx + (sim.z[k] - az) * dz) / len2;
    if (t <= 0 || t >= 1) continue;
    const px = ax + dx * t - sim.x[k], pz = az + dz * t - sim.z[k];
    if (px * px + pz * pz < reach * reach) return true;
  }
  return false;
}

export const weaponNames = (inventory: number) => Object.entries(INFANTRY_ITEM_ID).filter(([, slot]) => inventory & (1 << slot)).map(([name]) => name);
