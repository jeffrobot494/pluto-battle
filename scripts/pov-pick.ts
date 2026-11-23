/**
 * Records a headless sandbox battle, then runs the soldier's-eye pick over its replay and prints the ranking.
 * Usage: node --experimental-strip-types --no-warnings scripts/pov-pick.ts [perTeam=25] [seed=7] [terrainSeed=11]
 */
import { CONFIG } from '../src/config.ts';
import { DEFAULT_TUNING, expandDeployment, type TuningValues } from '../src/tuning.ts';
import { defaultEquipment } from '../src/equipment.ts';
import { prepareTerrain } from '../src/navigation.ts';
import { BattleSimulation } from '../src/simulation.ts';
import { ReplayRecorder, type ReplayHeader } from '../src/replay.ts';
import { pickPovSoldier } from '../src/replay-pov.ts';

const [perTeam = 25, seed = 7, terrainSeed = 11] = process.argv.slice(2).map(Number);
// Play tuning for AI baselines: health 20, range 18.
const base: TuningValues = { ...DEFAULT_TUNING, health: 20, range: 18, count: perTeam, columns: Math.ceil(Math.sqrt(perTeam)), seed } as TuningValues;
const tuning = { ...base, ...expandDeployment(base) };
const equipment = defaultEquipment();
const prepared = prepareTerrain(tuning, terrainSeed);
const sim = new BattleSimulation(perTeam, seed, CONFIG.capacity, tuning, prepared.terrain, prepared.navigation, equipment);
const header: ReplayHeader = { version: 1, perTeam, seed, terrainSeed, flat: false, tuning: { ...sim.tuning }, equipment, roster: '', recordedAt: new Date().toISOString(), screen: { width: 1, height: 1 } };
const recorder = new ReplayRecorder(header, sim);
const t0 = performance.now();
while (sim.result === 'running' && sim.tick < 60 * 60 * 4) sim.step();
const replay = recorder.finish();
console.log(`battle: ${replay.outcome} after ${(sim.tick * CONFIG.step).toFixed(1)}s, alive ${sim.alive[0]}/${sim.alive[1]}, ${(performance.now() - t0).toFixed(0)} ms`);
const pick = await pickPovSoldier(replay, 0);
console.log(`pick pass: ${pick.ms.toFixed(0)} ms, desync ${pick.desyncTick ?? 'none'}`);
for (const s of pick.ranked.slice(0, 8)) console.log(`#${s.id} score ${s.score.toFixed(1)} kills ${s.kills} dealt ${s.damageDealt.toFixed(0)} taken ${s.damageTaken.toFixed(0)} targeted ${s.targetedSeconds.toFixed(1)}s close ${s.closeCalls} blasts ${s.blastsNear} shots ${s.shots}`);
