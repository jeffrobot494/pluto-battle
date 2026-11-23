import assert from 'node:assert/strict';
import test from 'node:test';
import { sampleLibrary } from '../src/content.ts';
import { defaultGameSettings, parseGameSettings } from '../src/game-settings.ts';
import { createMission, openingArmy } from '../src/mission.ts';
import { DEFAULT_STAT_GROWTH, FALLEN_LEVEL, MAX_SOLDIER_LEVEL, promotedLevel, rankGrants, soldierStats, statBonus } from '../src/progression.ts';
import { coneAngle, estimatedHitFraction } from '../src/projectiles.ts';
import { random } from '../src/random.ts';
import { BattleSimulation } from '../src/simulation.ts';
import { BattleRoster, Roster } from '../src/soldiers.ts';

const close = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} ≈ ${expected}`);

test('each rank adds +10% aim, +10% speed and +20% health, starting with one step at rank 1', () => {
  assert.deepEqual(DEFAULT_STAT_GROWTH, { aim: 0.1, speed: 0.1, health: 0.2 });
  const recruit = soldierStats(1), veteran = soldierStats(5), top = soldierStats(MAX_SOLDIER_LEVEL);
  close(recruit.aim, 1.1); close(recruit.speed, 1.1); close(recruit.health, 1.2);
  close(veteran.aim, 1.5); close(veteran.speed, 1.5); close(veteran.health, 2);
  close(top.aim, 2); close(top.speed, 2); close(top.health, 3);
  assert.equal(statBonus(veteran.health), '+100%');
});

test('promotion stops at the cap and death resets to the starting level', () => {
  assert.equal(promotedLevel(1), 2);
  assert.equal(promotedLevel(MAX_SOLDIER_LEVEL), MAX_SOLDIER_LEVEL);
  assert.equal(promotedLevel(3, 3), 3);
  assert.equal(FALLEN_LEVEL, 1);
});

test('rank grants follow the settings: profile, lowered cap and custom growth', () => {
  const settings = defaultGameSettings();
  settings.ranks = settings.ranks.slice(0, 3);
  settings.ranks[2].profile = 'custom';
  const top = rankGrants(settings, 9);
  assert.equal(top.rank, 3, 'soldiers above a lowered cap count as the top rank');
  assert.equal(top.profile, 'custom');
  close(top.stats.health, 1.6);
  settings.statGrowth = { aim: 0, speed: 0.5, health: 0 };
  assert.deepEqual(rankGrants(settings, 2).stats, { aim: 1, speed: 2, health: 1 });
});

test('saved stat growth round-trips and damaged growth is rejected', () => {
  const settings = { ...defaultGameSettings(), statGrowth: { aim: 0.05, speed: 0.15, health: 0.3 } };
  assert.deepEqual(parseGameSettings(JSON.stringify(settings)).statGrowth, settings.statGrowth);
  assert.equal(parseGameSettings(JSON.stringify(defaultGameSettings())).statGrowth, undefined);
  for (const statGrowth of [{ aim: -1, speed: 0, health: 0 }, { aim: 0.1, speed: 0.1 }, 'fast'])
    assert.throws(() => parseGameSettings(JSON.stringify({ ...defaultGameSettings(), statGrowth })));
});

test('aim narrows the shot cone and raises the planning hit estimate; base aim changes nothing', () => {
  assert.equal(coneAngle(0, 0.3, 1), coneAngle(0, 0.3));
  close(coneAngle(0, 0.3, 2), coneAngle(0, 0.3) / 2);
  assert.ok(estimatedHitFraction(0, 40, 1, undefined, 1.5) > estimatedHitFraction(0, 40, 1));
});

test('stats set full health and walking speed, and new soldiers start at the base', () => {
  const sim = new BattleSimulation(2, 3);
  sim.setSoldierStats(0, { aim: 1.3, speed: 1.5, health: 2 });
  assert.equal(sim.hp[0], sim.tuning.health * 2);
  assert.equal(sim.maxHealth(0), sim.tuning.health * 2);
  assert.equal(sim.speedOf(0), sim.tuning.speed * 1.5);
  assert.equal(sim.aimScale[0], 1.3);
  assert.equal(sim.maxHealth(1), sim.tuning.health);
  sim.hp[0] = 0;
  sim.setSoldierStats(0, { aim: 9, speed: 9, health: 9 });
  assert.equal(sim.aimScale[0], 1.3, 'the dead are left alone');
});

test('a faster soldier covers more ground walking to the same point', () => {
  const walked = (speed: number) => {
    const sim = new BattleSimulation(1, 5);
    sim.weaponsEnabled = false;
    const slot = 0, x = sim.x[slot], z = sim.z[slot];
    sim.setSoldierStats(slot, { aim: 1, speed, health: 1 });
    for (let t = 0; t < 30; t++) sim.step();
    return Math.hypot(sim.x[slot] - x, sim.z[slot] - z);
  };
  const base = walked(1), fast = walked(1.5);
  assert.ok(base > 0.5, `the soldier advances (${base})`);
  assert.ok(fast > base * 1.3, `fast ${fast} vs base ${base}`);
});

test('missions give player soldiers their rank stats and leave enemies at the base', () => {
  const { levels: [level] } = sampleLibrary();
  const army = openingArmy({ ...level.testArmy, level: 4 }, level.seed);
  const { sim, soldiers } = createMission(level, army, level.spawn);
  for (let i = 0; i < sim.used; i++) {
    if (sim.team[i] === 0) {
      assert.ok(soldiers.has(sim.id[i]));
      close(sim.speedScale[i], 1.4); close(sim.aimScale[i], 1.4); close(sim.hp[i], sim.tuning.health * 1.8);
    } else {
      assert.equal(sim.speedScale[i], 1); assert.equal(sim.hp[i], sim.tuning.health);
    }
  }
});

test('the sandbox drafts by the battle seed and strengthens drafted soldiers only before the first tick', () => {
  const roster = new Roster(random(4));
  roster.reset(30);
  for (const record of roster.list()) roster.update(record.id, { level: 1 + record.id % 10 });
  const draft = () => {
    const sim = new BattleSimulation(6, 21), battle = new BattleRoster(roster, sim);
    return { sim, levels: Array.from({ length: sim.used }, (_, i) => sim.team[i] === 0 ? battle.soldier(sim.id[i])!.level : 0) };
  };
  const a = draft(), b = draft();
  assert.deepEqual(a.levels, b.levels, 'the same seed drafts the same soldiers');
  for (let i = 0; i < a.sim.used; i++) {
    if (a.sim.team[i] === 0) close(a.sim.healthScale[i], soldierStats(a.levels[i]).health);
    else assert.equal(a.sim.healthScale[i], 1);
  }
  const running = new BattleSimulation(6, 21);
  running.step();
  new BattleRoster(roster, running);
  assert.ok([...running.healthScale.slice(0, running.used)].every(scale => scale === 1), 'a mid-battle reset keeps the bodies as they are');
});
