/**
 * Army sweep battles, shared by scripts/ai-sweep.ts (one sweep from the command line) and scripts/ai-results.ts (the
 * results library). One battle: a generated map, two armies, each side's infantry driven by a model or the built-in AI.
 * Besides the outcome it measures how each side behaved (when it made contact, how bunched it arrived, what it chose),
 * which is what describes a model's character. Measuring never changes the fight: the digest is the same either way.
 */
import { ScenarioRun, type Scenario, type Role, type WeaponName } from './scenario.ts';
import { ModelController } from './model-controller.ts';
import type { BattleSimulation } from '../simulation.ts';
import type { Model } from './model.ts';
import { CONFIG } from '../config.ts';
import { INFANTRY_ITEM_ID } from '../equipment.ts';
import type { TuningValues } from '../tuning.ts';

/** The tuning AI tests run at by default: the user's play settings (low health, long rifle range), not the code defaults. */
export const PLAY_TUNING: Partial<TuningValues> = { health: 20, range: 18 };
/** A soldier counts as wounded below 40% health. */
export const woundedAt = (health: number) => 0.4 * health;

export const MAP_SETS: Record<string, [string, number][]> = {
  // The maps v3, v4 and both skills were tuned and reported on. craters:3 is left out: it is the validation army map.
  tune: [['craters', 5], ['badlands', 7], ['mesas', 11], ['craters', 13], ['badlands', 17], ['mesas', 19], ['canyon', 23], ['fortress', 29]],
  validation: [['craters', 3]],
  // Archetypes no weights were tuned on, for a generalisation check.
  holdout: [['terraces', 31], ['valley', 37], ['blades', 41], ['escarpment', 43], ['ice', 47], ['massif', 53]],
  // The set the rocket-crowd and sniper-range results in ai/README.md were measured on (craters:3 instead of craters:13).
  // Kept only to reproduce those numbers; new work reports on tune.
  'skill-reports': [['craters', 3], ['craters', 5], ['badlands', 7], ['mesas', 11], ['badlands', 17], ['mesas', 19], ['canyon', 23], ['fortress', 29]],
};
MAP_SETS.quick = MAP_SETS.tune.slice(0, 4);
MAP_SETS.all = [...MAP_SETS.tune, ...MAP_SETS.validation, ...MAP_SETS.holdout];

export function maps(spec: string): [string, number][] {
  if (MAP_SETS[spec]) return MAP_SETS[spec];
  return spec.split(',').map(m => {
    const [archetype, seed] = m.split(':');
    if (!archetype || !Number.isInteger(Number(seed))) throw new Error(`Map ${m}: use archetype:seed, or one of ${Object.keys(MAP_SETS).join(', ')}`);
    return [archetype, Number(seed)];
  });
}

export interface BattleSpec {
  /** null = the built-in AI. */
  candidate: Model | null;
  /** null = the built-in AI; 'self' = the candidate's own controller on both sides. */
  opponent: Model | null | 'self';
  archetype: string; terrainSeed: number; swapped: boolean;
  perTeam: number; time: number; seed: number;
  /** Extra weapons for every `every`th soldier per side (`specialists` picks the sides), trained per `train`. */
  weapons: WeaponName[]; every: number; specialists: 'both' | 'cand'; train: 'cand' | 'both' | 'none';
  /** A soldier that ever drops below this HP counts as wounded. */
  wounded: number;
  /** Tuning overrides (e.g. the play tuning PLAY_TUNING); unset keys use the game defaults. */
  tuning?: Partial<TuningValues>;
  /** Real-time limit in seconds; past it the battle stops and is reported as timed out (default none). */
  wallClock?: number;
  /** Called after every tick, for diagnostics (read only: it must not change the battle). */
  probe?: (sim: BattleSimulation, controllers: ModelController[]) => void;
}

export interface SideStats { soldiers: number; survivors: number; dead: number; woundedSaved: number; woundedLost: number; friendlyHits: number; specialists: number; specialistsDead: number; damageDealt: number }
/** How a side behaved. `decisions` and `kinds` stay empty for the built-in AI, which makes no model decisions. */
export interface Behaviour {
  hits: number; decisions: number; kinds: Record<string, number>;
  /** Share of the side's soldiers within 5 u (along the line of advance) of its most forward soldier at first contact. */
  cohesion: number | null;
  /** How far the side's centre had moved toward the enemy's start by first contact, as a share of half the gap. */
  advance: number | null;
  /** Cohesion again `LATER` s after first contact: does the side stay together once fighting, or string out? */
  cohesionLater: number | null;
  /** The side's share of all guns in reach (soldiers with an enemy inside their weapon range), averaged each second over
   *  the `GUN_WINDOW` s after first contact. Above 0.5 means it brought more guns to bear than the enemy: the advantage. */
  gunShare: number | null;
}
export const LATER = 10, GUN_WINDOW = 20;
export interface RunResult {
  label: string; archetype: string; terrainSeed: number; swapped: boolean; result: string; seconds: number;
  firstDeath: number | null; firstContact: number | null; timedOut: boolean; wallSeconds: number; digest: string;
  candidate: SideStats; opponent: SideStats; behaviour: { candidate: Behaviour; opponent: Behaviour };
}

export function runBattle(s: BattleSpec): RunResult {
  const mirror = s.opponent === 'self', opponentModel = mirror ? null : s.opponent as Model | null;
  const label = `${s.archetype}:${s.terrainSeed}${s.swapped ? ' swapped' : ''}`;
  const roles: [Role, Role] = s.swapped ? ['opponent', 'candidate'] : ['candidate', 'opponent'];
  const scenario: Scenario = {
    version: 1, name: `sweep-${s.archetype}-${s.terrainSeed}`, seed: s.seed, terrain: { kind: 'generated', seed: s.terrainSeed, archetype: s.archetype },
    controllers: { candidate: s.candidate ? 'model' : 'legacy', opponent: mirror || opponentModel ? 'model' : 'legacy' },
    army: { perTeam: s.perTeam, roles }, soldiers: [], timeLimit: s.time, checks: [], tuning: s.tuning,
  };
  const controller = s.candidate ? new ModelController(s.candidate) : undefined;
  const opponentController = opponentModel ? new ModelController(opponentModel) : undefined;
  const run = new ScenarioRun(scenario, scenario.controllers, { model: controller, opponentModel: opponentController });
  const sim = run.sim, roleOf = (slot: number) => run.roleOf.get(sim.id[slot])!;

  // Specialists: every nth army soldier per side gets the weapons, and training per `train`.
  const mask = s.weapons.reduce((m, w) => m | (1 << INFANTRY_ITEM_ID[w]), 0);
  const specialist = new Set<number>(), count = [0, 0];
  if (mask) for (let i = 0; i < sim.used; i++) {
    const role = roleOf(i);
    if (s.specialists === 'cand' && role !== 'candidate') continue;
    if (count[sim.team[i]]++ % s.every) continue;
    sim.inventory[i] |= mask; specialist.add(sim.id[i]);
    if (s.train === 'both' || (s.train === 'cand' && role === 'candidate')) sim.skills[i] |= mask;
  }

  // Behaviour: recorded beside the run, never fed back into it.
  const fresh = (): Behaviour => ({ hits: 0, decisions: 0, kinds: {}, cohesion: null, advance: null, cohesionLater: null, gunShare: null });
  const behaviour: Record<Role, Behaviour> = { candidate: fresh(), opponent: fresh() } as Record<Role, Behaviour>;
  for (const c of new Set([controller, opponentController])) if (c) c.recorder = { record(r) {
    const b = behaviour[run.roleOf.get(r.observation.id)!];
    if (!b) return;
    const kind = r.observation.candidates[r.chosen].kind;
    b.decisions++; b.kinds[kind] = (b.kinds[kind] ?? 0) + 1;
  } };
  let contactTick = -1;
  run.listeners.push({
    event() {},
    hit(sm, shooter, victim) {
      if (shooter < 0 || sm.team[shooter] === sm.team[victim]) return;
      const b = behaviour[roleOf(shooter)];
      if (b) b.hits++;
      if (contactTick < 0) contactTick = sm.tick;
    },
  });
  const centre = [0, 1].map(t => { let x = 0, z = 0, n = 0; for (let i = 0; i < sim.used; i++) if (sim.team[i] === t && sim.hp[i] > 0) { x += sim.x[i]; z += sim.z[i]; n++; } return { x: x / n, z: z / n }; });
  const gap = Math.hypot(centre[1].x - centre[0].x, centre[1].z - centre[0].z) || 1;
  const formation = (t: number) => {
    const ax = (centre[1 - t].x - centre[t].x) / gap, az = (centre[1 - t].z - centre[t].z) / gap, along: number[] = [];
    for (let i = 0; i < sim.used; i++) if (sim.team[i] === t && sim.hp[i] > 0) along.push((sim.x[i] - centre[t].x) * ax + (sim.z[i] - centre[t].z) * az);
    if (!along.length) return { cohesion: null, advance: null };
    const front = Math.max(...along), mean = along.reduce((a, b) => a + b, 0) / along.length;
    return { cohesion: +(along.filter(a => front - a <= 5).length / along.length).toFixed(3), advance: +(mean / (gap / 2)).toFixed(3) };
  };

  const reach = (t: number) => {
    let n = 0;
    for (let i = 0; i < sim.used; i++) {
      if (sim.team[i] !== t || sim.hp[i] <= 0) continue;
      const range = sim.weaponFor(sim.weapon[i])?.range ?? sim.tuning.range;
      for (let j = 0; j < sim.used; j++) if (sim.hp[j] > 0 && sim.team[j] !== t && Math.hypot(sim.x[j] - sim.x[i], sim.z[j] - sim.z[i]) <= range) { n++; break; }
    }
    return n;
  };
  const guns: [number, number][] = [], second = Math.round(1 / CONFIG.step);
  const wounded = new Set<number>(), total = sim.used, started = Date.now();
  let firstDeath: number | null = null, timedOut = false;
  while (!run.done) {
    run.beforeStep(); sim.step(); run.afterStep();
    for (let i = 0; i < sim.used; i++) if (sim.hp[i] > 0 && sim.hp[i] < s.wounded) wounded.add(sim.id[i]);
    if (firstDeath === null && sim.alive[0] + sim.alive[1] < total) firstDeath = +(sim.tick * CONFIG.step).toFixed(1);
    if (contactTick === sim.tick) for (const t of [0, 1]) Object.assign(behaviour[roles[t]], formation(t));
    if (contactTick >= 0 && sim.tick === contactTick + LATER * second) for (const t of [0, 1]) behaviour[roles[t]].cohesionLater = formation(t).cohesion;
    if (contactTick >= 0 && sim.tick <= contactTick + GUN_WINDOW * second && (sim.tick - contactTick) % second === 0) guns.push([reach(0), reach(1)]);
    s.probe?.(sim, [controller, opponentController].filter(c => !!c) as ModelController[]);
    if (s.wallClock && sim.tick % 60 === 0 && Date.now() - started > s.wallClock * 1000) { timedOut = true; break; }
  }
  const inReach = guns.filter(([a, b]) => a + b > 0);
  if (inReach.length) for (const t of [0, 1]) behaviour[roles[t]].gunShare = +(inReach.reduce((s, g) => s + g[t] / (g[0] + g[1]), 0) / inReach.length).toFixed(3);
  const card = run.scorecard();
  const side = (role: Role): SideStats => {
    const list = card.soldiers.filter(m => m.role === role);
    return {
      soldiers: list.length, survivors: list.filter(m => m.alive).length, dead: list.filter(m => !m.alive).length,
      woundedSaved: list.filter(m => wounded.has(m.id) && m.alive).length, woundedLost: list.filter(m => wounded.has(m.id) && !m.alive).length,
      friendlyHits: run.log.filter(e => e.kind === 'hit' && typeof e.detail === 'number' && e.other !== undefined && run.roleOf.get(e.id) === role && run.roleOf.get(e.other) === role).length,
      specialists: list.filter(m => specialist.has(m.id)).length, specialistsDead: list.filter(m => specialist.has(m.id) && !m.alive).length,
      damageDealt: card.sides[role].damageDealt,
    };
  };
  return {
    label, archetype: s.archetype, terrainSeed: s.terrainSeed, swapped: s.swapped, result: timedOut ? 'timedOut' : card.result, seconds: card.seconds,
    firstDeath, firstContact: contactTick < 0 ? null : +(contactTick * CONFIG.step).toFixed(1), timedOut, wallSeconds: +((Date.now() - started) / 1000).toFixed(1),
    digest: card.digest, candidate: side('candidate'), opponent: side('opponent'), behaviour,
  };
}

export interface Tally {
  runs: number; wins: number; losses: number; draws: number; timedOut: number;
  candidateDead: number; opponentDead: number; woundedSaved: number; woundedLost: number; opponentWoundedSaved: number; opponentWoundedLost: number;
  candidateFriendlyHits: number; opponentFriendlyHits: number; candidateSpecialists: string; opponentSpecialists: string; meanSeconds: number;
}
export function tallyRuns(results: RunResult[]): Tally {
  const sum = (f: (r: RunResult) => number) => results.reduce((a, r) => a + f(r), 0);
  return {
    runs: results.length,
    wins: results.filter(r => r.candidate.survivors > r.opponent.survivors).length,
    losses: results.filter(r => r.candidate.survivors < r.opponent.survivors).length,
    draws: results.filter(r => r.candidate.survivors === r.opponent.survivors).length,
    timedOut: results.filter(r => r.timedOut).length,
    candidateDead: sum(r => r.candidate.dead), opponentDead: sum(r => r.opponent.dead),
    woundedSaved: sum(r => r.candidate.woundedSaved), woundedLost: sum(r => r.candidate.woundedLost),
    opponentWoundedSaved: sum(r => r.opponent.woundedSaved), opponentWoundedLost: sum(r => r.opponent.woundedLost),
    candidateFriendlyHits: sum(r => r.candidate.friendlyHits), opponentFriendlyHits: sum(r => r.opponent.friendlyHits),
    candidateSpecialists: `${sum(r => r.candidate.specialistsDead)}/${sum(r => r.candidate.specialists)}`, opponentSpecialists: `${sum(r => r.opponent.specialistsDead)}/${sum(r => r.opponent.specialists)}`,
    meanSeconds: +(sum(r => r.seconds) / Math.max(1, results.length)).toFixed(1),
  };
}
