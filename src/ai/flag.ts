/**
 * Flagged moments: a player marks a soldier doing something wrong in an ordinary battle, and the moment becomes a
 * small scenario the harness can test. The flag file carries the battle replay so far, so the moment can be re-run
 * exactly; `extractScenario` re-runs it headlessly and cuts out the local fight around the soldier. DOM-free.
 */
import { BattleSimulation } from '../simulation.ts';
import { prepareTerrain } from '../navigation.ts';
import { CONFIG, WEAPONS } from '../config.ts';
import { INFANTRY_ITEM_ID } from '../equipment.ts';
import { DEFAULT_TUNING, type TuningValues } from '../tuning.ts';
import { ReplayPlayer, stateHash, validReplay, type Replay } from '../replay.ts';
import { parseModel, type Model } from './model.ts';
import { installSideModels } from './game-controllers.ts';
import { ScenarioRun, type Check, type Scenario, type ScenarioSoldier, type WeaponName } from './scenario.ts';

export interface FlagFile {
  format: 'pluto-flag'; version: 1;
  /** Simulation tick (60 per second) the player flagged, and the soldier they had selected. */
  tick: number; soldierId: number;
  /** The player's description of the mistake. */
  note: string;
  flaggedAt: string;
  /** State hash at `tick`, so the re-run can confirm it reached the same battle. */
  hash: number;
  /** The flagged soldier as the player saw it. */
  soldier: { team: number; x: number; z: number; hp: number; weapon: string; controller: string };
  replay: Replay;
}

export function isFlag(data: unknown): data is FlagFile {
  const f = data as FlagFile;
  return !!f && f.format === 'pluto-flag' && f.version === 1 && Number.isInteger(f.tick) && Number.isInteger(f.soldierId) && validReplay(f.replay);
}

const SIDE = ['Plutonians', 'Sectoids'];
/** Name of the controller driving a side's infantry in a replay. */
export const sideController = (replay: Replay, team: number) => {
  const s = replay.header.soldierAi?.[team];
  return s ? `model:${s.name}` : 'legacy';
};

export function createFlag(replay: Replay, sim: BattleSimulation, soldierId: number, note: string): FlagFile {
  const i = sim.byId.get(soldierId);
  if (i === undefined) throw new Error(`No soldier #${soldierId}`);
  return {
    format: 'pluto-flag', version: 1, tick: sim.tick, soldierId, note: note.trim(), flaggedAt: new Date().toISOString(), hash: stateHash(sim),
    soldier: { team: sim.team[i], x: +sim.x[i].toFixed(2), z: +sim.z[i].toFixed(2), hp: Math.round(sim.hp[i]), weapon: sim.weaponFor(sim.weapon[i]).name, controller: sideController(replay, sim.team[i]) },
    replay,
  };
}

/** The models a battle replay used, parsed from the weight files it carries. */
export function replayModels(replay: Replay): [Model | null, Model | null] {
  const sides = replay.header.soldierAi ?? [null, null];
  return [0, 1].map(n => { const s = sides[n]; return s ? parseModel(s.file, `replay:${s.name}`) : null; }) as [Model | null, Model | null];
}
/** Which sides of a battle replay were trained in their weapons. */
export const replaySkills = (replay: Replay) => [0, 1].map(n => !!replay.header.soldierAi?.[n]?.skills) as [boolean, boolean];

/** Rebuilds a battle replay headlessly, the same way the game's restart() does, ready to step. */
export function openBattleReplay(replay: Replay) {
  const h = replay.header, tuning: TuningValues = { ...h.tuning, seed: h.seed };
  const prepared = h.flat ? null : prepareTerrain(tuning, h.terrainSeed, h.archetype);
  const sim = new BattleSimulation(tuning.count, h.seed, CONFIG.capacity, tuning, prepared?.terrain, prepared?.navigation, h.equipment);
  const models = replayModels(replay);
  installSideModels(sim, models, replaySkills(replay));
  const player = new ReplayPlayer(replay, sim, () => {});
  return { sim, player, models };
}

export interface ExtractOptions {
  /** Seconds before the flagged tick to start the scenario (default 2): players flag after they see the mistake. */
  back?: number;
  /** Soldiers within this distance of the flagged soldier are kept (default 25 u). */
  radius?: number;
  /** Most enemies and allies to keep, nearest first (defaults 16 and 8). */
  enemies?: number; allies?: number;
  /** Scenario length in seconds (default back + 6). */
  seconds?: number;
  name?: string;
}

export interface Extracted {
  scenario: Scenario;
  /** Facts and limitations to read before trusting the scenario. */
  notes: string[];
  /** The battle re-run reached the flagged tick with the recorded state. */
  reproduced: boolean;
  models: [Model | null, Model | null];
}

const weaponName = (index: number) => (Object.keys(INFANTRY_ITEM_ID) as WeaponName[]).find(k => INFANTRY_ITEM_ID[k] === index);
const r2 = (v: number) => Math.round(v * 100) / 100;

/** Re-runs the flagged battle and cuts the local fight around the soldier into a scenario. */
export function extractScenario(flag: FlagFile, options: ExtractOptions = {}): Extracted {
  const back = options.back ?? 2, radius = options.radius ?? 25, limits = [options.allies ?? 8, options.enemies ?? 16];
  const startTick = Math.max(0, flag.tick - Math.round(back / CONFIG.step));
  const { sim, player, models } = openBattleReplay(flag.replay);
  const notes: string[] = [];
  while (sim.tick < startTick) sim.step();
  const subject = sim.byId.get(flag.soldierId);
  if (subject === undefined || sim.hp[subject] <= 0) throw new Error(`Soldier #${flag.soldierId} is not alive at tick ${startTick}; try a smaller --back.`);
  if (!sim.vehicles.onFoot(subject)) throw new Error(`Soldier #${flag.soldierId} is in a vehicle at tick ${startTick}; only soldiers on foot can be extracted.`);
  const team = sim.team[subject], sx = sim.x[subject], sz = sim.z[subject];

  // Soldiers on foot near the subject, nearest first, allies and enemies kept separately so a crowd of friends
  // cannot crowd out the fight.
  const near: { i: number; d: number }[][] = [[], []];
  let nearestEnemy = Infinity;
  for (let i = 0; i < sim.used; i++) {
    if (i === subject || sim.hp[i] <= 0 || !sim.vehicles.onFoot(i)) continue;
    const d = Math.hypot(sim.x[i] - sx, sim.z[i] - sz), side = sim.team[i] === team ? 0 : 1;
    if (side) nearestEnemy = Math.min(nearestEnemy, d);
    if (d <= radius) near[side].push({ i, d });
  }
  const kept: { i: number; d: number }[] = [];
  near.forEach((list, side) => {
    list.sort((a, b) => a.d - b.d);
    const word = side ? 'enemies' : 'allies';
    if (list.length > limits[side]) notes.push(`${list.length} ${word} within ${radius} u; kept the nearest ${limits[side]} (out to ${list[limits[side] - 1].d.toFixed(1)} u). Use --${word} to keep more.`);
    kept.push(...list.slice(0, limits[side]));
  });
  if (!near[1].length) notes.unshift(`WARNING: no enemies within ${radius} u (nearest ${Number.isFinite(nearestEnemy) ? nearestEnemy.toFixed(1) + ' u' : 'none'}). There is no fight to test here; try a larger --radius or a later flag.`);
  let vehiclesNear = 0;
  for (let k = 0; k < sim.vehicles.count; k++) {
    const v = sim.vehicles.active[k];
    if (sim.vehicles.hp[v] > 0 && Math.hypot(sim.vehicles.x[v] - sx, sim.vehicles.z[v] - sz) <= radius) vehiclesNear++;
  }
  if (vehiclesNear) notes.push(`${vehiclesNear} vehicle(s) within ${radius} u are left out (scenarios have no vehicles yet); their crews and fire are missing.`);
  let far = 0;
  for (let i = 0; i < sim.used; i++) if (sim.hp[i] > 0 && sim.team[i] !== team) far++;
  far -= kept.filter(k => sim.team[k.i] !== team).length;
  if (far) notes.push(`${far} other living enemies are left out; fire from them is missing.`);

  const counters = [0, 0];
  const soldier = (i: number, name: string): ScenarioSoldier => {
    const drawn = weaponName(sim.weapon[i]);
    const carried = WEAPONS.map((_, w) => w).filter(w => w !== sim.weapon[i] && sim.inventory[i] & (1 << w)).map(weaponName).filter((w): w is WeaponName => !!w);
    const trained = WEAPONS.map((_, w) => w).filter(w => sim.skills[i] & sim.inventory[i] & (1 << w)).map(weaponName).filter((w): w is WeaponName => !!w);
    return {
      name, team: sim.team[i] as 0 | 1, x: r2(sim.x[i]), z: r2(sim.z[i]),
      ...(drawn ? { weapons: [drawn, ...carried] } : carried.length ? { weapons: carried } : {}),
      ...(trained.length ? { skills: trained } : {}),
      ...(Math.round(sim.hp[i]) !== sim.tuning.health ? { hp: Math.max(1, Math.round(sim.hp[i])) } : {}),
      role: sim.team[i] === team ? 'candidate' : 'opponent',
    };
  };
  const soldiers = [soldier(subject, 'subject'), ...kept.map(({ i }) => soldier(i, `${sim.team[i] === team ? 'ally' : 'enemy'}${++counters[sim.team[i] === team ? 0 : 1]}`))];
  // Crowds overlap a little in battle, but spawning needs clear space: push later soldiers out of earlier ones.
  const gap = 2 * sim.tuning.radius + 0.02;
  let nudged = 0;
  for (let a = 1; a < soldiers.length; a++) for (let b = 0; b < a; b++) {
    const s = soldiers[a], o = soldiers[b], dx = s.x - o.x, dz = s.z - o.z, d = Math.hypot(dx, dz);
    if (d >= gap) continue;
    const ux = d > 1e-6 ? dx / d : 1, uz = d > 1e-6 ? dz / d : 0;
    s.x = r2(o.x + ux * (gap + 0.01)); s.z = r2(o.z + uz * (gap + 0.01)); nudged++; b = -1;
  }
  if (nudged) notes.push(`Moved ${nudged} overlapping soldier(s) apart (to ${gap.toFixed(2)} u) so they can be placed.`);
  const unarmed = soldiers.filter(s => !s.weapons?.length);
  if (unarmed.length) notes.push(`Unarmed in the battle: ${unarmed.map(s => s.name).join(', ')} (scenarios arm them with a rifle).`);
  notes.push('Not carried over: cooldowns, momentum, recent damage memory, current orders and targets, corpses, zones and pending commands.');

  // Continue to the flagged tick to confirm the re-run is the battle the player saw.
  while (sim.tick < flag.tick) sim.step();
  const reproduced = stateHash(sim) === flag.hash && player.desyncTick === null;
  if (!reproduced) notes.unshift(`WARNING: the re-run does not match the recorded battle (${player.desyncTick !== null ? `drift at tick ${player.desyncTick}` : 'state hash differs at the flagged tick'}). The snapshot may not be what the player saw.`);

  // Tuning that differs from the defaults, so the terrain and rules match the battle.
  const tuning: Partial<TuningValues> = {};
  for (const key of Object.keys(sim.tuning) as (keyof TuningValues)[]) if (sim.tuning[key] !== DEFAULT_TUNING[key]) (tuning as Record<string, unknown>)[key] = sim.tuning[key];
  const h = flag.replay.header;
  const enemy = 1 - team, theirs = sideController(flag.replay, enemy), ours = sideController(flag.replay, team);
  if (ours === 'legacy') notes.push('The flagged soldier was on the built-in AI; the scenario puts its side on the model, so it tests what the model would do here.');
  const seconds = options.seconds ?? back + 6;
  const checks: Check[] = [
    { name: 'subject survives', type: 'survives', soldier: 'subject' },
    { name: 'no waypoint shuffling', type: 'noShuffle', soldier: 'subject' },
    { name: 'takes a safe shot', type: 'takesSafeShot', soldier: 'subject' },
  ];
  const at = (flag.tick * CONFIG.step).toFixed(1);
  const scenario: Scenario = {
    version: 1,
    name: options.name ?? `flag-${h.terrainSeed}-t${flag.tick}-s${flag.soldierId}`,
    description: `Flagged at ${at}s in a ${h.perTeam} v ${h.perTeam} battle (soldier #${flag.soldierId}, ${SIDE[team]}, ${sideController(flag.replay, team)}; enemy ${theirs}). Scenario starts ${back}s before the flag. Player's note: "${flag.note || '(none)'}". The checks are placeholders: replace them with what the soldier should have done.`,
    seed: flag.replay.header.seed,
    terrain: h.flat ? { kind: 'flat', halfWidth: sim.tuning.halfWidth, halfDepth: sim.tuning.halfDepth } : { kind: 'generated', seed: h.terrainSeed, ...(h.archetype ? { archetype: h.archetype } : {}) },
    tuning,
    controllers: { candidate: 'model', opponent: theirs === 'legacy' ? 'legacy' : 'model' },
    soldiers, timeLimit: seconds, checks, watch: ['subject'],
  };
  // Build it once to be sure every soldier can be placed; leave out any that cannot (in rock, off the map).
  const dropped: string[] = [];
  for (;;) {
    try { new ScenarioRun(scenario, { candidate: 'legacy', opponent: 'legacy' }); break; }
    catch (error) {
      const name = /cannot place (\S+)/.exec(String((error as Error).message))?.[1];
      if (!name || name === 'subject') throw error;
      scenario.soldiers = scenario.soldiers.filter(s => s.name !== name); dropped.push(name);
    }
  }
  if (dropped.length) notes.push(`Could not place ${dropped.join(', ')}; left out.`);
  return { scenario, notes, reproduced, models };
}
