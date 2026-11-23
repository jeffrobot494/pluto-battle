import assert from 'node:assert/strict';
import test from 'node:test';
import { sampleLibrary } from '../src/content.ts';
import { defaultGameSettings, parseGameSettings } from '../src/game-settings.ts';
import { createMission, openingArmy } from '../src/mission.ts';
import { DEFAULT_STAT_GROWTH, FALLEN_LEVEL, MAX_SOLDIER_LEVEL, STAT_KEYS, promotedLevel, randomSpecialty, rankGrants, soldierStats, specialtyOf, statBonus } from '../src/progression.ts';
import { coneAngle, estimatedHitFraction } from '../src/projectiles.ts';
import { random } from '../src/random.ts';
import { BattleSimulation } from '../src/simulation.ts';
import { BattleRoster, Roster } from '../src/soldiers.ts';

const close = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} ≈ ${expected}`);

test('a specialty gets +10% at recruitment and each rank-up; everyone gains +10% health per rank-up', () => {
  assert.deepEqual(DEFAULT_STAT_GROWTH, { aim: 0.1, speed: 0.1, health: 0.1, rankHealth: 0.1 });
  assert.deepEqual(soldierStats(1, 'aim'), { aim: 1.1, speed: 1, health: 1 });
  const marksman = soldierStats(5, 'aim'), runner = soldierStats(5, 'speed'), tank = soldierStats(5, 'health');
  close(marksman.aim, 1.5); assert.equal(marksman.speed, 1); close(marksman.health, 1.4);
  close(runner.speed, 1.5); assert.equal(runner.aim, 1); close(runner.health, 1.4);
  close(tank.health, 1.9); assert.equal(tank.aim, 1); assert.equal(tank.speed, 1);
  // Per rank-up a health specialist gains +20%, everyone else +10%.
  close(soldierStats(6, 'health').health - tank.health, 0.2); close(soldierStats(6, 'aim').health - marksman.health, 0.1);
  close(soldierStats(MAX_SOLDIER_LEVEL, 'speed').speed, 2);
  assert.equal(statBonus(marksman.health), '+40%');
});

test('specialties are spread evenly, and soldiers saved without one keep a fixed one', () => {
  const rng = random(3), counts = { aim: 0, speed: 0, health: 0 };
  for (let n = 0; n < 3000; n++) counts[randomSpecialty(rng)]++;
  for (const key of STAT_KEYS) assert.ok(counts[key] > 900 && counts[key] < 1100, `${key} ${counts[key]}`);
  assert.equal(specialtyOf({ id: 4, specialty: 'speed' }), 'speed');
  assert.equal(specialtyOf({ id: 17 }), specialtyOf({ id: 17 }));
  assert.equal(new Set(Array.from({ length: 30 }, (_, id) => specialtyOf({ id }))).size, 3);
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
  const top = rankGrants(settings, 9, 'health');
  assert.equal(top.rank, 3, 'soldiers above a lowered cap count as the top rank');
  assert.equal(top.profile, 'custom');
  close(top.stats.health, 1.5);
  settings.statGrowth = { aim: 0, speed: 0.5, health: 0, rankHealth: 0.25 };
  assert.deepEqual(rankGrants(settings, 2, 'speed').stats, { aim: 1, speed: 2, health: 1.25 });
});

test('saved stat growth round-trips and damaged growth is rejected', () => {
  const settings = { ...defaultGameSettings(), statGrowth: { aim: 0.05, speed: 0.15, health: 0.3, rankHealth: 0.2 } };
  assert.deepEqual(parseGameSettings(JSON.stringify(settings)).statGrowth, settings.statGrowth);
  const older = { ...defaultGameSettings(), statGrowth: { aim: 0.05, speed: 0.15, health: 0.3 } };
  assert.equal(parseGameSettings(JSON.stringify(older)).statGrowth!.rankHealth, DEFAULT_STAT_GROWTH.rankHealth);
  assert.equal(parseGameSettings(JSON.stringify(defaultGameSettings())).statGrowth, undefined);
  for (const statGrowth of [{ aim: -1, speed: 0, health: 0 }, { aim: 0.1, speed: 0.1 }, { aim: 0, speed: 0, health: 0, rankHealth: 5 }, 'fast'])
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

test('missions give player soldiers their rank and specialty stats and leave enemies at the base', () => {
  const { levels: [level] } = sampleLibrary();
  const army = openingArmy({ ...level.testArmy, level: 4 }, level.seed);
  assert.equal(new Set(army.soldiers.map(soldier => soldier.specialty)).size, 3, 'recruits come with every specialty');
  assert.deepEqual(army.soldiers.map(s => s.specialty), openingArmy({ ...level.testArmy, level: 4 }, level.seed).soldiers.map(s => s.specialty));
  const { sim, soldiers } = createMission(level, army, level.spawn);
  for (let i = 0; i < sim.used; i++) {
    if (sim.team[i] === 0) {
      const record = soldiers.get(sim.id[i])!, stats = soldierStats(4, record.specialty!);
      close(sim.aimScale[i], stats.aim); close(sim.speedScale[i], stats.speed); close(sim.hp[i], sim.tuning.health * stats.health);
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
    return { sim, battle, levels: Array.from({ length: sim.used }, (_, i) => sim.team[i] === 0 ? battle.soldier(sim.id[i])!.level : 0) };
  };
  const battleRecord = (d: ReturnType<typeof draft>, i: number) => d.battle.soldier(d.sim.id[i])!;
  const a = draft(), b = draft();
  assert.deepEqual(a.levels, b.levels, 'the same seed drafts the same soldiers');
  for (let i = 0; i < a.sim.used; i++) {
    if (a.sim.team[i] === 0) close(a.sim.healthScale[i], soldierStats(a.levels[i], specialtyOf(battleRecord(a, i))).health);
    else assert.equal(a.sim.healthScale[i], 1);
  }
  const running = new BattleSimulation(6, 21);
  running.step();
  new BattleRoster(roster, running);
  assert.ok([...running.healthScale.slice(0, running.used)].every(scale => scale === 1), 'a mid-battle reset keeps the bodies as they are');
});

test('sandbox soldiers keep their specialty through saves, and old saves without one still load', () => {
  const roster = new Roster(random(9));
  roster.reset(40);
  assert.equal(new Set(roster.list().map(r => r.specialty)).size, 3);
  const copy = new Roster();
  assert.ok(copy.restore(roster.serialize()));
  assert.deepEqual(copy.list(), roster.list());
  assert.ok(roster.update(1, { specialty: 'health' }) && roster.get(1)!.specialty === 'health');
  assert.equal(roster.update(1, { specialty: 'luck' as never }), false);
  const old = new Roster();
  assert.ok(old.restore(JSON.stringify({ nextId: 3, soldiers: [[1, 'Ax', 2], [2, 'Bo', 1]] })));
  assert.deepEqual(old.list().map(r => r.specialty), [specialtyOf({ id: 1 }), specialtyOf({ id: 2 })]);
  assert.equal(old.restore(JSON.stringify({ nextId: 2, soldiers: [[1, 'Ax', 2, 'luck']] })), false);
});
