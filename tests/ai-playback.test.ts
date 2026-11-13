import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { ALL_SKILLS, BattleSimulation } from '../src/simulation.ts';
import { stateHash } from '../src/replay.ts';
import { ScenarioRun, type Scenario } from '../src/ai/scenario.ts';
import { ModelController } from '../src/ai/model-controller.ts';
import { parseModel, withSkills } from '../src/ai/model.ts';
import { DecisionTrace } from '../src/ai/trace.ts';
import { recordScenarioReplay } from '../src/ai/replay-v2.ts';
import { ScenarioAnalysis, openScenarioReplay } from '../src/ai/playback.ts';
import { TeamController, installSideModels, installSoldierAi, type SoldierAi } from '../src/ai/game-controllers.ts';

const weights = (name: string) => parseModel(JSON.parse(readFileSync(existsSync(`ai/weights/${name}.json`) ? `ai/weights/${name}.json` : `ai/weights/retired/${name}.json`, 'utf8')), name);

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

test('per-soldier AI: built-in and model soldiers share a side, skills follow the profile, later spawns follow their side', () => {
  const v4 = weights('v4'), file = (n: string) => JSON.parse(readFileSync(n, 'utf8'));
  const skilled = parseModel(withSkills(file('ai/weights/v4.json'), [file('ai/skills/sniper-range.json'), file('ai/skills/rocket-crowd.json')]));
  const builtIn: SoldierAi = { model: null, skills: false };
  // Everyone built-in: no controller, and the battle plays exactly as without one.
  const plain = new BattleSimulation(20, 3), none = new BattleSimulation(20, 3);
  assert.equal(installSoldierAi(none, [builtIn], () => 0, [0, 0]), null);
  // A profile per side matches installSideModels.
  const bySide = new BattleSimulation(20, 3), byProfile = new BattleSimulation(20, 3);
  installSideModels(bySide, [null, v4]);
  installSoldierAi(byProfile, [builtIn, { model: v4, skills: false }], i => byProfile.team[i], [0, 1]);
  for (let t = 0; t < 300; t++) { plain.step(); none.step(); bySide.step(); byProfile.step(); }
  assert.equal(stateHash(none), stateHash(plain));
  assert.equal(stateHash(byProfile), stateHash(bySide));
  // Mixed: alternate Plutonians built-in / skilled v4; Sectoids plain v4. Deterministic, and each soldier is set up as its profile says.
  const mixed = () => {
    const sim = new BattleSimulation(20, 3), profiles: SoldierAi[] = [builtIn, { model: skilled, skills: true }, { model: v4, skills: false }];
    const c = installSoldierAi(sim, profiles, i => sim.team[i] === 1 ? 2 : i % 2, [1, 2]);
    assert.ok(c instanceof TeamController);
    for (let i = 0; i < sim.used; i++) {
      const p = sim.team[i] === 1 ? 2 : i % 2;
      assert.equal(sim.controlled[i], p ? 1 : 0);
      assert.equal(sim.skills[i], p === 1 ? ALL_SKILLS : 0);
    }
    for (let t = 0; t < 300; t++) sim.step();
    let id: number | null = null;
    for (let z = 4; id === null && z < 40; z += 1.5) id = sim.spawn(0, 3, z);
    const spawned = sim.byId.get(id!)!;
    assert.equal(sim.controlled[spawned], 1, 'a later Plutonian follows its side default (skilled v4)');
    assert.equal(sim.skills[spawned], ALL_SKILLS);
    for (let t = 0; t < 60; t++) sim.step();
    assert.ok(sim.alive[0] > 0 && sim.alive[1] > 0);
    return stateHash(sim);
  };
  assert.equal(mixed(), mixed());
});
