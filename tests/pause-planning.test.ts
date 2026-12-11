import assert from 'node:assert/strict';
import test from 'node:test';
import { ABILITY } from '../src/abilities.ts';
import { CAMPAIGN_PRICES } from '../src/content.ts';
import { WEAPON_ID } from '../src/config.ts';
import { MissionAttempt } from '../src/mission-attempt.ts';
import type { MissionSoldier } from '../src/mission.ts';
import { ReplayPlayer, ReplayRecorder } from '../src/replay.ts';
import { BattleSimulation } from '../src/simulation.ts';
import { DEFAULT_TUNING } from '../src/tuning.ts';
import { UPGRADES, type AbilityUpgrade } from '../src/upgrades.ts';

// Pause planning (playtest plan B2): equipment bought while paused is final; abilities queued while paused reserve their
// cost and are cast once, in order, on resume. "Paused" here is simply: no sim.step() between the calls.
const point = (x: number, z: number) => ({ x, z, y: 0 });
const upgrade = (id: string) => UPGRADES.find(u => u.id === id)!;
const sniper = upgrade('sniper'), smoke = upgrade('smoke') as AbilityUpgrade, reinforce = upgrade('reinforce') as AbilityUpgrade;
const beam = upgrade('teleport') as AbilityUpgrade;

test('vehicles can be bought while paused and replayed without advancing the clock', () => {
  const live = battle(500), recorder = new ReplayRecorder({}, live.sim), tick = live.sim.tick;
  assert.equal(live.attempt.status(upgrade('truck')), '');
  assert.equal(live.attempt.issue(upgrade('truck'), point(0, 0), 'just-tap'), true);
  assert.equal(live.sim.tick, tick);
  assert.equal(live.attempt.available, 500 - CAMPAIGN_PRICES.truck);
  assert.ok(live.sim.vehicles.count + live.sim.vehicles.pendingCrews > 0);
  const playback = battle(500), player = new ReplayPlayer(recorder.finish(), playback.sim, () => {});
  player.feed();
  assert.equal(player.desyncTick, null);
  assert.equal(playback.attempt.available, live.attempt.available);
  assert.equal(playback.sim.vehicles.count, live.sim.vehicles.count);
});

function battle(credits: number, reserves = 0) {
  const sim = new BattleSimulation(0, 41, 120, { ...DEFAULT_TUNING, reinforceDelay: 0, teleportDelay: 0, speed: 0 });
  sim.setSkillTeams(1);
  const soldiers = new Map<number, MissionSoldier>();
  const record = (id: number) => ({ id, name: `Soldier ${id}`, level: 1, inventory: 1 });
  const reserve = { soldiers: Array.from({ length: reserves }, (_, n) => record(n + 100)), crews: [] };
  const data = { sim, soldiers, reserve, carried: [], trucks: new Map(), truckIds: { next: 1 } };
  const attempt = new MissionAttempt(data, { soldiers: [], crews: [], credits }, { finale: false, payout: 0, nextTruck: 1, unlocks: UPGRADES.map(u => u.id) });
  const spawn = (x: number, z: number, team: 0 | 1 = 0) => {
    const id = sim.spawn(team, x, z)!;
    if (team === 0) soldiers.set(id, record(id));
    return id;
  };
  const ally = spawn(0, 0), enemy = spawn(25, 25, 1);
  for (let i = 0; i < 5; i++) sim.step();
  return { sim, attempt, reserve, ally, enemy };
}

test('equipment bought while paused is charged and equipped at once, brings its skill and stays after resume', () => {
  const { sim, attempt, ally } = battle(CAMPAIGN_PRICES.sniper + 10);
  const recorder = new ReplayRecorder({}, sim), tick = sim.tick, slot = sim.byId.get(ally)!;
  attempt.issue(sniper, point(0, 0), 'just-tap');
  assert.equal(sim.tick, tick, 'buying does not advance the battle');
  assert.equal(attempt.available, 10);
  assert.ok(sim.inventory[slot] & (1 << WEAPON_ID.sniper));
  assert.ok(sim.skills[slot] & sim.inventory[slot] & (1 << WEAPON_ID.sniper), 'the sniper skill applies at once');
  assert.deepEqual(recorder.events.map(e => [e.at, e.kind]), [[tick, 'command'], [tick, 'flush']]);
  // Resume: nothing undoes the purchase (MissionAttempt has no equipment refund path).
  assert.deepEqual(attempt.commitPlans(), []);
  for (let i = 0; i < 30; i++) { sim.step(); attempt.settle(); }
  assert.ok(sim.inventory[slot] & (1 << WEAPON_ID.sniper));
  sim.result = 'plutonians';
  const { report } = attempt.finish();
  assert.equal(report!.charges, CAMPAIGN_PRICES.sniper);
  assert.equal(report!.refunds, 0);
  assert.equal(report!.closing, 10);
});

test('an ability queued while paused reserves its cost, one order per ability, and cancelling releases it', () => {
  const { sim, attempt } = battle(1000);
  const recorder = new ReplayRecorder({}, sim), cost = attempt.quote(smoke, 3);
  const order = attempt.plan(smoke, point(0, 5), 3)!;
  assert.ok(order);
  assert.equal(attempt.reserved, cost);
  assert.equal(attempt.available, 1000 - cost);
  assert.equal(attempt.status(smoke), 'Queued');
  assert.equal(attempt.plan(smoke, point(5, 5), 2), undefined, 'one pending order per ability');
  assert.equal(attempt.plan(sniper, point(0, 0), 'just-tap'), undefined, 'only abilities are queued');
  assert.equal(attempt.cancelPlan(order), true);
  assert.equal(attempt.cancelPlan(order), false);
  assert.equal(attempt.available, 1000);
  assert.equal(attempt.status(smoke), '');
  assert.ok(attempt.plan(smoke, point(5, 5), 2), 'requeue after cancelling');
  assert.equal(attempt.plans.length, 1);
  assert.equal(recorder.events.length, 0, 'queued orders are not battle inputs');
  assert.ok(sim.abilities.readyTime(1, ABILITY.smoke) <= sim.time, 'nothing was cast');
});

test('resume casts queued orders once, in order, with delay and cooldown from the resume time', () => {
  const { sim, attempt } = battle(2000, 4);
  attempt.plan(reinforce, point(-5, 0), 3);
  attempt.plan(smoke, point(0, 5), 3);
  const reserved = attempt.reserved, time = sim.time;
  const cast = attempt.commitPlans();
  assert.deepEqual(cast.map(o => o.upgrade.id), ['reinforce', 'smoke']);
  assert.equal(attempt.reserved, 0);
  assert.equal(attempt.available, 2000 - reserved);
  assert.deepEqual([...sim.abilities.kind.slice(0, 2)], [ABILITY.reinforce, ABILITY.smoke]);
  assert.equal(sim.abilities.startAt[0], time);
  assert.equal(sim.abilities.startAt[1], time);
  assert.match(attempt.status(smoke), /^\d+s$/, 'cooling down from the resume time');
  // Pausing and resuming again casts nothing twice.
  assert.deepEqual(attempt.commitPlans(), []);
  assert.equal(attempt.available, 2000 - reserved);
});

test('a queued order refused at resume releases its reservation without a charge', () => {
  const { attempt, reserve } = battle(1000, 2);
  assert.ok(attempt.plan(reinforce, point(-5, 0), 3));
  reserve.soldiers.length = 0;
  assert.deepEqual(attempt.commitPlans(), []);
  assert.equal(attempt.reserved, 0);
  assert.equal(attempt.available, 1000);
});

test('paused equipment and queued abilities cannot overspend each other', () => {
  const cost = battle(0).attempt.quote(beam, 2), price = CAMPAIGN_PRICES.sniper;
  {
    const { sim, attempt, ally } = battle(cost + price - 1);
    assert.ok(attempt.plan(beam, point(0, 0), 2));
    attempt.issue(sniper, point(0, 0), 'just-tap');
    assert.equal(sim.inventory[sim.byId.get(ally)!] & (1 << WEAPON_ID.sniper), 0, 'the reservation is not spendable');
    assert.equal(attempt.available, price - 1);
  }
  {
    const { attempt } = battle(cost + price - 1);
    attempt.issue(sniper, point(0, 0), 'just-tap');
    assert.equal(attempt.status(beam, 2), 'Need credits');
    assert.equal(attempt.plan(beam, point(0, 0), 2), undefined);
  }
});

test('the mission ending with orders still queued settles their reservations', () => {
  for (const end of ['finish', 'retreat'] as const) {
    const { sim, attempt } = battle(1000);
    attempt.plan(smoke, point(0, 5), 3);
    if (end === 'finish') sim.result = 'plutonians';
    const result = attempt[end]();
    assert.equal(attempt.plans.length, 0);
    assert.equal(result.army.credits, 1000);
    assert.equal(result.report!.charges, 0);
    assert.deepEqual(attempt.commitPlans(), []);
  }
});

test('a replay reproduces a battle with paused purchases and queued casts', () => {
  const live = battle(2000, 3), recorder = new ReplayRecorder({}, live.sim);
  for (let i = 0; i < 20; i++) { live.sim.step(); live.attempt.settle(); }
  // Pause: buy, queue, cancel, requeue; then resume.
  live.attempt.issue(sniper, point(0, 0), 'just-tap');
  const first = live.attempt.plan(smoke, point(0, 5), 3)!;
  live.attempt.plan(reinforce, point(-4, 0), 3);
  live.attempt.cancelPlan(first);
  live.attempt.plan(smoke, point(2, 5), 2);
  assert.deepEqual(live.attempt.commitPlans().map(o => o.upgrade.id), ['reinforce', 'smoke']);
  for (let i = 0; i < 200; i++) { live.sim.step(); live.attempt.settle(); }
  const playback = battle(2000, 3), player = new ReplayPlayer(recorder.finish(), playback.sim, () => {});
  while (playback.sim.tick < live.sim.tick) { playback.sim.step(); playback.attempt.settle(); }
  assert.equal(player.desyncTick, null);
  assert.deepEqual(playback.sim.inventory, live.sim.inventory);
  assert.deepEqual(playback.sim.abilities.startAt, live.sim.abilities.startAt);
  assert.deepEqual(playback.sim.x, live.sim.x);
  live.sim.result = playback.sim.result = 'plutonians';
  assert.deepEqual(playback.attempt.finish(), live.attempt.finish());
});
