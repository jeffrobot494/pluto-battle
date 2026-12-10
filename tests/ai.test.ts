import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { BattleSimulation } from '../src/simulation.ts';
import { stateHash } from '../src/replay.ts';
import { ScenarioRun, type Scenario } from '../src/ai/scenario.ts';
import { ModelController } from '../src/ai/model-controller.ts';
import { decisionScore, parseModel, withSkills, type SkillFile, type WeightFile } from '../src/ai/model.ts';
import { WEAPON_ID } from '../src/config.ts';
import { DecisionTrace } from '../src/ai/trace.ts';
import { findDecision, rescore } from '../src/ai/rescore.ts';
import { sha256 } from '../src/ai/sha256.ts';
import { ControllerRouter, type InfantryController } from '../src/ai/intent.ts';
import { prepareTerrain } from '../src/navigation.ts';
import { DEFAULT_TUNING } from '../src/tuning.ts';

const rockFight = (): Scenario => JSON.parse(readFileSync('ai/scenarios/wounded-shotgunner.json', 'utf8'));
const v1File = (): WeightFile => JSON.parse(readFileSync('ai/weights/retired/v1.json', 'utf8'));
const checks = (card: ReturnType<ScenarioRun['scorecard']>) => Object.fromEntries(card.checks.map(c => [c.name, c.status]));
const events = (run: ScenarioRun, name: string, kind: string) => run.log.filter(e => e.id === run.ids.get(name) && e.kind === kind).length;

test('sha256 matches known vectors', () => {
  assert.equal(sha256(''), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  assert.equal(sha256('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.equal(sha256('a'.repeat(1000)), '41edece42d63e8d9bf515a9ba6932e1c20cbc9f5a5d134645adb5db1b9737ea3');
});

test('an idle controller boundary leaves legacy battles unchanged', () => {
  const idle: InfantryController = { name: 'idle', decisionInterval: 6, decide: () => ({ moveTo: null, aimAt: 0, fire: false }) };
  const plain = new BattleSimulation(30, 7), routed = new BattleSimulation(30, 7);
  routed.setInfantryController(new ControllerRouter(idle, []), 0); // installed, but no team controlled
  for (let n = 0; n < 900; n++) { plain.step(); routed.step(); }
  assert.equal(stateHash(routed), stateHash(plain));
  assert.equal(routed.totalDecisions, 0);
});

test('a bad decision and a good decision the game cannot execute leave different evidence', () => {
  // Bad decision: walk into the open toward the rifleman. The game carries it out (arrives, no blocks) and the soldier dies.
  const bad = rockFight();
  bad.soldiers[0].script = [{ label: 'walk into the open', moveTo: [3.5, -4], aimAt: 'rifleman', fire: true }, { hold: true, aimAt: 'rifleman', fire: true }];
  const badRun = new ScenarioRun(bad, { candidate: 'scripted' });
  const badCard = badRun.run();
  assert.equal(checks(badCard)['shotgunner survives'], 'fail');
  assert.equal(checks(badCard)['protected while outranged'], 'fail');
  assert.ok(events(badRun, 'shotgunner', 'arrived') >= 1, 'the move was executed');
  assert.equal(events(badRun, 'shotgunner', 'blocked'), 0);

  // Good decision the game cannot execute: a waypoint inside the rock. The soldier reports `blocked` and never arrives.
  const stuck = rockFight();
  stuck.soldiers[0].script = [{ label: 'hide inside the rock', moveTo: [0, 0.2], aimAt: 'rifleman', fire: true, until: { dead: 'rifleman' } }];
  const stuckRun = new ScenarioRun(stuck, { candidate: 'scripted' });
  stuckRun.run();
  assert.ok(events(stuckRun, 'shotgunner', 'blocked') >= 1, 'execution failure is reported');
  assert.equal(events(stuckRun, 'shotgunner', 'arrived'), 0);

  // And a shot the soldier wants but terrain refuses is reported as such, not as a hold.
  assert.ok(events(stuckRun, 'shotgunner', 'shotBlockedTerrain') >= 1);
});

test('v1 weights complete the rock fight deterministically under projectile combat', () => {
  const model = parseModel(v1File(), 'ai/weights/retired/v1.json');
  const cards = [0, 1].map(() => new ScenarioRun(rockFight(), {}, { model: new ModelController(model) }).run());
  assert.equal(cards[0].digest, cards[1].digest);
  assert.deepEqual(Object.values(checks(cards[0])), Array(6).fill('pass'));
  const legacy = new ScenarioRun(rockFight(), { candidate: 'legacy' }).run();
  // A particular legacy casualty is no longer guaranteed once either side can miss.
  const again = new ScenarioRun(rockFight(), { candidate: 'legacy' }).run();
  assert.equal(legacy.digest, again.digest);
});

test('rescoring a saved observation with edited weights changes the choice', () => {
  const model = parseModel(v1File());
  const controller = new ModelController(model), run = new ScenarioRun(rockFight(), {}, { model: controller });
  const trace = new DecisionTrace(run, ['shotgunner']);
  controller.recorder = trace; run.listeners.push(trace);
  run.run();
  const saved = JSON.parse(JSON.stringify(trace.export()));
  const { decision } = findDecision(saved, 'shotgunner', 60);
  const same = rescore(decision, model);
  assert.equal(same.chosen, decision.chosen, 'the same weights reproduce the recorded choice');
  assert.equal(decision.candidates[decision.chosen].kind, 'holdShoot');
  // A restless edit: make walking anywhere look valuable instead of costly.
  const restless = v1File();
  restless.name = 'restless';
  (restless.output.units[1].weights as Record<string, number>).travel = 8;
  const edited = parseModel(restless);
  assert.notEqual(edited.hash, model.hash);
  const changed = rescore(decision, edited);
  assert.notEqual(changed.chosen, decision.chosen);
  assert.ok(decision.candidates[changed.chosen].move, 'the edited weights pick a move');
});

test('weight files are validated and hashed by content, not name', () => {
  const a = v1File(), b = v1File();
  b.name = 'renamed'; b.notes = 'different notes';
  assert.equal(parseModel(a).hash, parseModel(b).hash);
  const bad = v1File();
  (bad.hidden.units[0].weights as Record<string, number>).noSuchFeature = 1;
  assert.throws(() => parseModel(bad), /unknown input "noSuchFeature"/);
  const bands = v1File(); bands.decision.riskBands = [0.5, 0.2];
  assert.throws(() => parseModel(bands), /riskBands/);
});

test('terrain gentle-cell fast path gives the same canStand/canTraverse answers as sampling', () => {
  let fast = 0;
  for (const archetype of ['canyon', 'craters', 'fortress', 'mesas']) {
    const { terrain } = prepareTerrain(DEFAULT_TUNING, 7, archetype);
    const t = terrain as unknown as { gentle: (...a: number[]) => boolean }, gentle = t.gentle.bind(t), r = DEFAULT_TUNING.radius;
    let s = 12345;
    const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
    for (let n = 0; n < 3000; n++) {
      const x = (rnd() * 2 - 1) * terrain.halfWidth, z = (rnd() * 2 - 1) * terrain.halfDepth, a = rnd() * 6.283, l = rnd() * 3.2;
      const tx = x + Math.cos(a) * l, tz = z + Math.sin(a) * l;
      if (gentle(Math.min(x, tx) - r, Math.min(z, tz) - r, Math.max(x, tx) + r, Math.max(z, tz) + r)) fast++;
      t.gentle = gentle; const quick = [terrain.canStand(x, z, r), terrain.canTraverse(x, z, tx, tz, r)];
      t.gentle = () => false; const sampled = [terrain.canStand(x, z, r), terrain.canTraverse(x, z, tx, tz, r)];
      assert.deepEqual(quick, sampled, `${archetype} (${x}, ${z}) → (${tx}, ${tz})`);
    }
    t.gentle = gentle;
  }
  assert.ok(fast > 1000, 'fast path should cover a good share of queries');
});

const weights = (name: string) => parseModel(JSON.parse(readFileSync(existsSync(`ai/weights/${name}.json`) ? `ai/weights/${name}.json` : `ai/weights/retired/${name}.json`, 'utf8')));
const mirror = (): Scenario => JSON.parse(readFileSync('ai/scenarios/mirror-army.json', 'utf8'));

test('the net rule trades kill against danger; band models keep danger first', () => {
  const v2 = weights('v2'), v3 = weights('v3');
  assert.equal(v3.rule, 'net');
  // Net: kill − λ·danger, so a big kill can outweigh a little danger.
  assert.ok(decisionScore(v3, 0.1, 0.6) > decisionScore(v3, 0, 0.3));
  // Bands: the safer band always wins, whatever the kill.
  assert.ok(decisionScore(v2, 0.1, 0.3) > decisionScore(v2, 0.2, 0.99));
  const file = JSON.parse(readFileSync('ai/weights/retired/v3.json', 'utf8')) as WeightFile;
  (file.decision as { dangerWeight?: number }).dangerWeight = 0;
  assert.throws(() => parseModel(file), /dangerWeight/);
});

test('v4 rotates a wounded soldier behind a fresh ally; older weights never see fallBack', () => {
  const rotate = (): Scenario => JSON.parse(readFileSync('ai/scenarios/rotate-wounded.json', 'utf8'));
  const c3 = new ModelController(weights('v3'));
  const v3 = new ScenarioRun(rotate(), {}, { model: c3 }).run();
  assert.equal(checks(v3)['wounded rifleman survives'], 'fail');
  assert.equal(c3.field?.options.fallBack, false, 'weights without kindFallBack get no fallBack candidates');
  const c4 = new ModelController(weights('v4'));
  const v4 = new ScenarioRun(rotate(), {}, { model: c4 }).run();
  assert.equal(checks(v4)['wounded rifleman survives'], 'pass');
  assert.ok(v4.soldiers.find(s => s.name === 'fresh')!.shots > 0, 'the fresh ally takes the fight');
  assert.ok(v4.soldiers.find(s => s.name === 'enemy')!.hp < 100, 'survival is not achieved by refusing combat');
  assert.equal(c4.field?.options.fallBack, true);
  // Survival must not cost the mirror: v4 still fights instead of stalling.
  assert.deepEqual(Object.values(checks(new ScenarioRun(mirror(), {}, { model: new ModelController(weights('v4')) }).run())), ['pass', 'pass']);
});
test('skills attach to any weights; a rocket-trained soldier saves its rocket, untrained soldiers play as before', () => {
  const skill = (): SkillFile => JSON.parse(readFileSync('ai/skills/rocket-crowd.json', 'utf8'));
  const v4File = (): WeightFile => JSON.parse(readFileSync('ai/weights/v4.json', 'utf8'));
  const withRocket = parseModel(withSkills(v4File(), [skill()]));
  assert.equal(withRocket.name, 'v4+rocket-crowd');
  assert.notEqual(withRocket.hash, weights('v4').hash);
  assert.equal(withRocket.skillWeapons, 1 << WEAPON_ID.rocket);
  assert.equal(weights('v4').skillWeapons, 0);
  assert.throws(() => withSkills(v4File(), [skill(), skill()]), /attached twice/);
  assert.throws(() => withSkills(v4File(), [{ ...skill(), weapon: 'spoon' as never }]), /unknown weapon/);
  const scenario = (name: string, trained: boolean): Scenario => {
    const s: Scenario = JSON.parse(readFileSync(`ai/scenarios/${name}.json`, 'utf8'));
    if (!trained) for (const u of s.soldiers) delete u.skills;
    return s;
  };
  const play = (name: string, model: ReturnType<typeof parseModel>, trained: boolean) => new ScenarioRun(scenario(name, trained), {}, { model: new ModelController(model) }).run();
  for (const name of ['rocket-crowd', 'rocket-friendly']) {
    // Trained: every check passes. Untrained: the rocket goes at the first soldier in reach, exactly as without the skill.
    assert.ok(Object.values(checks(play(name, withRocket, true))).every(s => s === 'pass'), `${name} trained`);
    const plain = play(name, weights('v4'), true), untrained = play(name, withRocket, false);
    assert.ok(Object.values(checks(plain)).includes('fail'), `${name} untrained fails a check`);
    assert.equal(untrained.digest, plain.digest, `${name}: an untrained soldier ignores the skill`);
  }
  // Sniper training: keep the distance instead of trading shots up close. Skills stack.
  const sniperSkill: SkillFile = JSON.parse(readFileSync('ai/skills/sniper-range.json', 'utf8'));
  const withSniper = parseModel(withSkills(v4File(), [sniperSkill]));
  assert.equal(withSniper.skillWeapons, 1 << WEAPON_ID.sniper);
  assert.equal(parseModel(withSkills(v4File(), [skill(), sniperSkill])).skillWeapons, (1 << WEAPON_ID.rocket) | (1 << WEAPON_ID.sniper));
  // Compare the skill across fixed seeds: individual sniper shots can now miss.
  let trainedSurvivors = 0, plainSurvivors = 0, trainedKills = 0, plainKills = 0;
  for (const seed of [31, 43, 7, 17, 23, 29, 37, 41]) {
    for (const trained of [false, true]) {
      const fixture = scenario('sniper-standoff', true); fixture.seed = seed;
      const card = new ScenarioRun(fixture, {}, { model: new ModelController(trained ? withSniper : weights('v4')) }).run();
      const survived = Number(checks(card)['sniper survives'] === 'pass');
      const kills = card.soldiers.filter(s => s.team === 1 && s.hp <= 0).length;
      if (trained) { trainedSurvivors += survived; trainedKills += kills; }
      else { plainSurvivors += survived; plainKills += kills; }
    }
  }
  assert.ok(trainedSurvivors > plainSurvivors, 'training improves survival across the fixed seeds');
  assert.ok(trainedKills >= plainKills, 'training preserves engagement');
  const plainSniper = play('sniper-standoff', weights('v4'), true);
  // Seed-specific victories are allowed; the matched-seed comparison above checks the skill advantage.
  assert.equal(play('sniper-standoff', withSniper, false).digest, plainSniper.digest, 'an untrained sniper ignores the skill');
});
test('a sniper rifle issued mid-battle makes a trained soldier open distance from the nearest enemy within two decisions (play tuning)', () => {
  const v4File = (): WeightFile => JSON.parse(readFileSync('ai/weights/v4.json', 'utf8'));
  const sniperSkill: SkillFile = JSON.parse(readFileSync('ai/skills/sniper-range.json', 'utf8'));
  const trained = parseModel(withSkills(v4File(), [sniperSkill]));
  const fixture = (): Scenario => JSON.parse(readFileSync('ai/scenarios/sniper-assign.json', 'utf8'));
  const upgradeTick = fixture().events!.find(e => e.type === 'upgrade')!.at;
  const run = new ScenarioRun(fixture(), {}, { model: new ModelController(trained) });
  const sniper = run.ids.get('sniper')!;
  // Each decision after the upgrade: did it move away from the nearest enemy, or pull the trigger with a ready weapon?
  const after: { tick: number; outward: boolean; fire: boolean }[] = [];
  run.listeners.push({ event() {}, decided(s, slot, intent) {
    if (s.id[slot] !== sniper || s.tick <= upgradeTick || after.length >= 4) return;
    let near = -1, best = Infinity;
    for (let j = 0; j < s.used; j++) if (s.hp[j] > 0 && s.team[j] !== s.team[slot]) { const d = Math.hypot(s.x[j] - s.x[slot], s.z[j] - s.z[slot]); if (d < best) { best = d; near = j; } }
    after.push({ tick: s.tick, fire: intent.fire && !intent.moveTo, outward: !!intent.moveTo && Math.hypot(s.x[near] - intent.moveTo.x, s.z[near] - intent.moveTo.z) > best + 0.5 });
  } });
  const card = run.run();
  const out = after.findIndex(d => d.outward);
  assert.ok(out >= 0 && out <= 1, `opens distance at the first or second decision with the rifle: ${JSON.stringify(after)}`);
  assert.ok(after.slice(0, out).every(d => d.fire), 'a decision before it may only take the ready shot');
  assert.equal(checks(card)['sniper survives'], 'pass');
  // Without the training bit the same soldier plays exactly as plain v4 (skills gate on trained).
  const untrained = (): Scenario => { const s = fixture(); for (const u of s.soldiers) delete u.skills; return s; };
  assert.equal(new ScenarioRun(untrained(), {}, { model: new ModelController(trained) }).run().digest,
    new ScenarioRun(untrained(), {}, { model: new ModelController(weights('v4')) }).run().digest);
});
