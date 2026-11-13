import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BattleSimulation } from '../src/simulation.ts';
import { stateHash } from '../src/replay.ts';
import { ScenarioRun, type Scenario } from '../src/ai/scenario.ts';
import { ModelController } from '../src/ai/model-controller.ts';
import { parseModel } from '../src/ai/model.ts';
import { DecisionTrace } from '../src/ai/trace.ts';
import { recordScenarioReplay } from '../src/ai/replay-v2.ts';
import { ScenarioAnalysis, openScenarioReplay } from '../src/ai/playback.ts';
import { TeamController, installSideModels } from '../src/ai/game-controllers.ts';

const weights = (name: string) => parseModel(JSON.parse(readFileSync(`ai/weights/${name}.json`, 'utf8')), name);

test('a recorded scenario replay plays back in sync and reproduces its trace', () => {
  const scenario: Scenario = JSON.parse(readFileSync('ai/scenarios/wounded-shotgunner.json', 'utf8'));
  const model = weights('v2'), controller = new ModelController(model);
  const run = new ScenarioRun(scenario, { candidate: 'model', opponent: 'scripted' }, { model: controller });
  const trace = new DecisionTrace(run, scenario.watch ?? []);
  controller.recorder = trace; run.listeners.push(trace);
  const card = run.run();
  const replay = JSON.parse(JSON.stringify(recordScenarioReplay(scenario, { candidate: 'model', opponent: 'scripted', model }, run, 'test', { trace: trace.export(), scorecard: card })));
  const analysis = new ScenarioAnalysis(openScenarioReplay(replay));
  while (!analysis.advance(240));
  assert.equal(analysis.tick, replay.endTick);
  assert.equal(analysis.playback.desyncTick, null);
  assert.ok(analysis.playback.checkedHashes > 0);
  assert.ok(analysis.traceChecked > 0);
  assert.equal(analysis.traceMismatch, null);
  const watched = run.ids.get(scenario.watch![0])!;
  assert.ok(analysis.log.soldiers.get(watched)!.decisions.length > 0);
});

test('side models: legacy sides unchanged, one controller for equal weights, a router for different ones', () => {
  const plain = new BattleSimulation(20, 3), none = new BattleSimulation(20, 3);
  assert.equal(installSideModels(none, [null, null]), null);
  for (let t = 0; t < 300; t++) { plain.step(); none.step(); }
  assert.equal(stateHash(none), stateHash(plain));
  const v1 = weights('v1'), v2 = weights('v2');
  const same = new BattleSimulation(20, 3), mixed = new BattleSimulation(20, 3), half = new BattleSimulation(20, 3);
  assert.ok(installSideModels(same, [v2, v2]) instanceof ModelController);
  assert.ok(installSideModels(mixed, [v1, v2]) instanceof TeamController);
  installSideModels(half, [null, v2]);
  for (let t = 0; t < 300; t++) { same.step(); mixed.step(); half.step(); }
  for (const sim of [same, mixed, half]) assert.ok(sim.alive[0] > 0 && sim.alive[1] > 0);
});
