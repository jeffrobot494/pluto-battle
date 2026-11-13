import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BattleSimulation } from '../src/simulation.ts';
import { ReplayRecorder } from '../src/replay.ts';
import { CONFIG } from '../src/config.ts';
import { DEFAULT_TUNING } from '../src/tuning.ts';
import { defaultEquipment } from '../src/equipment.ts';
import { prepareTerrain } from '../src/navigation.ts';
import { parseModel } from '../src/ai/model.ts';
import { installSideModels } from '../src/ai/game-controllers.ts';
import { createFlag, extractScenario, isFlag } from '../src/ai/flag.ts';
import { ScenarioRun } from '../src/ai/scenario.ts';
import { ModelController } from '../src/ai/model-controller.ts';

/** Records a battle the way the game does (model on the Plutonians) and flags a living Plutonian at `tick`. */
function flagBattle(tick: number) {
  const model = parseModel(JSON.parse(readFileSync('ai/weights/retired/v2.json', 'utf8')), 'v2');
  const tuning = { ...DEFAULT_TUNING, count: 30, columns: 6, seed: 5 }, terrainSeed = 1234;
  const prepared = prepareTerrain(tuning, terrainSeed);
  const sim = new BattleSimulation(tuning.count, tuning.seed, CONFIG.capacity, tuning, prepared.terrain, prepared.navigation, defaultEquipment());
  installSideModels(sim, [model, null]);
  const recorder = new ReplayRecorder({
    version: 1, perTeam: tuning.count, seed: tuning.seed, terrainSeed, flat: false, tuning: { ...sim.tuning }, equipment: defaultEquipment(), roster: '',
    soldierAi: [{ name: model.name, hash: model.hash, file: model.file }, null], recordedAt: 'test', screen: { width: 1, height: 1 },
  }, sim);
  while (sim.tick < tick) sim.step();
  let id = 0;
  for (let i = 0; i < sim.used && !id; i++) if (sim.team[i] === 0 && sim.hp[i] > 0 && sim.vehicles.onFoot(i)) id = sim.id[i];
  return { flag: JSON.parse(JSON.stringify(createFlag(recorder.finish(), sim, id, 'stood in the open'))), model };
}

test('a flagged moment re-runs exactly and becomes a runnable scenario', () => {
  const { flag, model } = flagBattle(600);
  assert.ok(isFlag(flag));
  assert.equal(flag.soldier.controller, 'model:v2');
  const { scenario, reproduced, notes } = extractScenario(flag, { back: 2, radius: 20 });
  assert.ok(reproduced, notes.join('\n'));
  assert.equal(scenario.soldiers[0].name, 'subject');
  assert.ok(scenario.soldiers.length > 1);
  assert.match(scenario.description!, /stood in the open/);
  assert.deepEqual(scenario.controllers, { candidate: 'model', opponent: 'legacy' });
  // The subject starts where it stood two seconds before the flag, on the same map.
  const run = new ScenarioRun(scenario, {}, { model: new ModelController(model) });
  const i = run.slot('subject');
  assert.ok(i >= 0);
  assert.ok(Math.abs(run.sim.x[i] - scenario.soldiers[0].x) < 0.01);
  const card = run.run();
  assert.equal(card.checks.length, 3);
  assert.ok(card.ticks > 0);
});

test('flags on dead or missing soldiers are refused with a clear message', () => {
  const { flag } = flagBattle(120);
  assert.throws(() => extractScenario({ ...flag, soldierId: 999999 }, { back: 1 }), /not alive/);
});
