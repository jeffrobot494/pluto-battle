/**
 * Sniper distance-keeping metrics (see ai/README.md, sniper-range). Runs scenarios and reports, for every named soldier
 * carrying a sniper rifle (or listed in the scenario's `watch`), measured from the moment it holds one:
 *
 *   out     first decision whose waypoint lies farther from the nearest enemy than the soldier stands (s after the rifle)
 *   band    first time the nearest enemy is at least --band (default 0.9) x sniper range away (s after the rifle)
 *   near    nearest-enemy distance: mean and minimum while alive with the rifle (3D, every tick)
 *   inside  seconds with an enemy inside that enemy's own effective range of the sniper
 *   inBand  share of time with the nearest enemy between --band and 1.0 x sniper range
 *   shots / sniperShots / kills, and whether it survived (with its death time)
 *
 *   node --experimental-strip-types --no-warnings scripts/ai-sniper.ts --suite sniper --weights ai/weights/v4.json --skills sniper-range
 *   ... --scenario sniper-assign --weights ai/weights/v6.json --skills sniper-range [--opponent-weights W] [--json out.json]
 *
 * Every scenario runs twice; a digest mismatch between the runs is a determinism bug (exit code 1).
 */
import { writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { ScenarioRun, validateScenario, type Scenario } from '../src/ai/scenario.ts';
import { loadModel, readJson } from '../src/ai/model-file.ts';
import { ModelController } from '../src/ai/model-controller.ts';
import { WEAPON_ID } from '../src/config.ts';
import type { BattleSimulation } from '../src/simulation.ts';

interface Options { scenarios: string[]; suite?: string; weights?: string; skills: string[]; opponentWeights?: string; opponentSkills: string[]; band: number; json?: string }

function parse(argv: string[]): Options {
  const o: Options = { scenarios: [], skills: [], opponentSkills: [], band: 0.9 };
  for (let n = 0; n < argv.length; n++) {
    const a = argv[n], v = () => { const x = argv[++n]; if (x === undefined) throw new Error(`${a} needs a value`); return x; };
    if (a === '--scenario') o.scenarios.push(v());
    else if (a === '--suite') o.suite = v();
    else if (a === '--weights') o.weights = v();
    else if (a === '--skills') o.skills = v().split(',').filter(Boolean);
    else if (a === '--opponent-weights') o.opponentWeights = v();
    else if (a === '--opponent-skills') o.opponentSkills = v().split(',').filter(Boolean);
    else if (a === '--band') o.band = Number(v());
    else if (a === '--json') o.json = v();
    else throw new Error(`Unknown flag ${a}`);
  }
  return o;
}

export interface SniperMetrics {
  scenario: string; soldier: string; armedAt: number | null; outAfter: number | null; bandAfter: number | null;
  meanNear: number; minNear: number; insideSeconds: number; inBandShare: number; aliveSeconds: number;
  shots: number; sniperShots: number; hits: number; kills: number; survived: boolean; diedAt: number | null;
  teamKills: number; teamDeaths: number; result: string; seconds: number; digest: string;
}

const SNIPER = 1 << WEAPON_ID.sniper;

function nearestEnemy(sim: BattleSimulation, i: number) {
  let best = -1, bestD = Infinity;
  for (let j = 0; j < sim.used; j++) {
    if (sim.hp[j] <= 0 || sim.team[j] === sim.team[i] || !sim.vehicles.onFoot(j)) continue;
    const d = Math.hypot(sim.x[j] - sim.x[i], sim.z[j] - sim.z[i], sim.y[j] - sim.y[i]);
    if (d < bestD) { bestD = d; best = j; }
  }
  return { j: best, d: bestD };
}

function runScenario(scenario: Scenario, model: ModelController | undefined, opponent: ModelController | undefined, band: number) {
  const run = new ScenarioRun(scenario, {}, { model, opponentModel: opponent });
  const sim = run.sim, range = sim.weaponFor(WEAPON_ID.sniper).range;
  const names = scenario.soldiers.filter(u => (u.weapons ?? []).includes('sniper') || scenario.events?.some(e => e.type === 'upgrade' && e.soldier === u.name && e.weapon === 'sniper') || scenario.watch?.includes(u.name)).map(u => u.name);
  const state = new Map(names.map(name => [name, { armedAt: null as number | null, outAfter: null as number | null, bandAfter: null as number | null, sum: 0, min: Infinity, ticks: 0, inside: 0, inBand: 0, sniperShots: 0 }]));
  const slotName = new Map<number, string>();
  run.listeners.push({
    event(s, slot, kind, detail) {
      const name = slotName.get(s.id[slot]);
      if (name && kind === 'fired' && detail === WEAPON_ID.sniper) state.get(name)!.sniperShots++;
    },
    decided(s, slot, intent) {
      const name = slotName.get(s.id[slot]), st = name ? state.get(name)! : null;
      if (!st || st.armedAt === null || st.outAfter !== null || !intent.moveTo) return;
      const { j, d } = nearestEnemy(s, slot);
      if (j < 0) return;
      if (Math.hypot(s.x[j] - intent.moveTo.x, s.z[j] - intent.moveTo.z) > Math.hypot(s.x[j] - s.x[slot], s.z[j] - s.z[slot]) + 0.5 && d < band * range)
        st.outAfter = s.time - st.armedAt;
    },
  });
  for (const name of names) slotName.set(run.ids.get(name)!, name);
  const card = run.run(() => {
    for (const name of names) {
      const i = run.slot(name), st = state.get(name)!;
      if (i < 0 || sim.hp[i] <= 0) continue;
      if (st.armedAt === null && sim.inventory[i] & SNIPER) st.armedAt = sim.time;
      if (st.armedAt === null) continue;
      const { j, d } = nearestEnemy(sim, i);
      if (j < 0) continue;
      st.ticks++; st.sum += d; st.min = Math.min(st.min, d);
      if (d >= band * range && d <= range) st.inBand++;
      if (st.bandAfter === null && d >= band * range) st.bandAfter = sim.time - st.armedAt;
      let inside = false;
      for (let k = 0; k < sim.used && !inside; k++) if (sim.hp[k] > 0 && sim.team[k] !== sim.team[i] && sim.vehicles.onFoot(k))
        inside = Math.hypot(sim.x[k] - sim.x[i], sim.z[k] - sim.z[i], sim.y[k] - sim.y[i]) <= sim.longestRange(k);
      if (inside) st.inside++;
    }
  });
  const step = 1 / 60, team0 = card.sides.candidate, team1 = card.sides.opponent;
  return names.map((name): SniperMetrics => {
    const st = state.get(name)!, m = card.soldiers.find(s => s.name === name)!;
    return {
      scenario: scenario.name, soldier: name, armedAt: st.armedAt, outAfter: st.outAfter, bandAfter: st.bandAfter,
      meanNear: st.ticks ? st.sum / st.ticks : NaN, minNear: st.min, insideSeconds: st.inside * step, inBandShare: st.ticks ? st.inBand / st.ticks : 0,
      aliveSeconds: st.ticks * step, shots: m.shots, sniperShots: st.sniperShots, hits: m.hits, kills: m.kills, survived: m.alive, diedAt: m.diedAt === null ? null : m.diedAt * step,
      teamKills: team1.soldiers - team1.survivors, teamDeaths: team0.soldiers - team0.survivors, result: card.result, seconds: card.seconds, digest: card.digest,
    };
  });
}

const f = (v: number | null, d = 1) => v === null || !Number.isFinite(v) ? '-' : v.toFixed(d);

async function main() {
  const o = parse(process.argv.slice(2));
  const refs = [...o.scenarios];
  if (o.suite) refs.push(...((await readJson('ai/scenarios/suites.json')) as Record<string, string[]>)[o.suite] ?? []);
  if (!refs.length) throw new Error('Pass --scenario <name> or --suite <name>.');
  const model = o.weights ? await loadModel(o.weights, o.skills) : undefined;
  const opponentModel = o.opponentWeights ? await loadModel(o.opponentWeights, o.opponentSkills) : undefined;
  const all: SniperMetrics[] = [];
  let mismatch = false;
  console.log(`weights ${model ? `${model.name} ${model.hash.slice(0, 8)}` : '-'}${o.skills.length ? ` + ${o.skills.join(',')}` : ''}; band ${o.band}`);
  console.log('scenario                 soldier    out   band  meanNear minNear inside inBand shots snip kills alive    team K-D  result');
  for (const ref of refs) {
    const path = existsSync(ref) ? ref : join('ai/scenarios', `${ref}.json`);
    const scenario = await readJson(path) as Scenario;
    validateScenario(scenario);
    const make = () => [model ? new ModelController(model) : undefined, opponentModel ? new ModelController(opponentModel) : undefined] as const;
    const [a1, b1] = make(), first = runScenario(scenario, a1, b1, o.band);
    const [a2, b2] = make(), second = runScenario(scenario, a2, b2, o.band);
    const same = first.every((m, n) => m.digest === second[n]?.digest);
    if (!same) mismatch = true;
    for (const m of first) {
      console.log(`${m.scenario.padEnd(24)} ${m.soldier.padEnd(9)} ${f(m.outAfter, 2).padStart(5)} ${f(m.bandAfter).padStart(5)} ${f(m.meanNear).padStart(8)} ${f(m.minNear).padStart(7)} ${f(m.insideSeconds).padStart(6)} ${(m.inBandShare * 100).toFixed(0).padStart(5)}% ${String(m.shots).padStart(5)} ${String(m.sniperShots).padStart(4)} ${String(m.kills).padStart(5)} ${m.survived ? 'yes  ' : `${f(m.diedAt)}s`.padEnd(5)} ${String(m.teamKills).padStart(4)}-${String(m.teamDeaths).padEnd(3)} ${m.result} ${f(m.seconds)}s ${same ? '' : 'MISMATCH'}`);
      all.push(m);
    }
  }
  if (o.json) await writeFile(o.json, JSON.stringify({ weights: model ? { name: model.name, hash: model.hash } : null, skills: o.skills, band: o.band, runs: all }, null, 1));
  if (mismatch) { console.error('Determinism check failed: repeated runs differ.'); process.exitCode = 1; }
}

main().catch(e => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; });
