import assert from 'node:assert/strict';
import test from 'node:test';
import { CONFIG, WEAPON_ID } from '../src/config.ts';
import { CAMPAIGN_PRICES, sampleLibrary } from '../src/content.ts';
import { deployArmy, deploymentNodes, hatchSpawn, openingArmy, prepareMission, type MissionArmy } from '../src/mission.ts';
import { MissionAttempt, type AttemptRules } from '../src/mission-attempt.ts';
import { ReplayPlayer, ReplayRecorder } from '../src/replay.ts';
import { LANDING_REACH, landingSpot, streamTotal, targetIssue } from '../src/hatch-targeting.ts';
import { UPGRADES } from '../src/upgrades.ts';

const rules: AttemptRules = { finale: false, payout: 0, nextTruck: 1, unlocks: UPGRADES.map(upgrade => upgrade.id) };

function hatchBattle(count = 6, credits = 0, edit?: (army: MissionArmy) => void) {
  const { levels: [level] } = sampleLibrary();
  level.testArmy.count = count;
  const army = openingArmy(level.testArmy, level.seed);
  army.credits = credits;
  edit?.(army);
  const prepared = prepareMission(level);
  const ground = deploymentNodes(prepared, army.soldiers.length);
  const battle = deployArmy(prepared, structuredClone(army), hatchSpawn());
  const attempt = new MissionAttempt(battle, army, rules);
  // A landing X on the player's side of the field, well clear of the enemy.
  const target = { x: ground.x[0], y: 0, z: ground.z[0] };
  return { level, army, battle, attempt, ground, target, sim: battle.sim };
}

function run(sim: ReturnType<typeof hatchBattle>['sim'], attempt: MissionAttempt, seconds: number) {
  for (let n = Math.ceil(seconds / CONFIG.step); n > 0; n--) { sim.step(); attempt.settle(); }
}

const killEnemies = (sim: ReturnType<typeof hatchBattle>['sim']) => { for (let i = 0; i < sim.used; i++) if (sim.team[i] === 1 && sim.hp[i] > 0) sim.damage(sim.id[i], 1e6); };

test('a hatch battle starts with an empty field, lands one jumper, then a second into the same battle', () => {
  const { battle, attempt, sim, ground, target } = hatchBattle();
  assert.equal(sim.alive[0], 0);
  assert.equal(attempt.reserve.length, 6);
  assert.equal(sim.jumps.open, true, 'the ship has soldiers to send');
  const spot = landingSpot(sim, ground, target, [])!;
  const first = attempt.jump(WEAPON_ID.rifle, spot.x, spot.z, 1.2)!;
  assert.ok(first, 'the jump was accepted');
  assert.equal(attempt.reserve.length, 5, 'the jumper left the reserve at once');
  assert.deepEqual(attempt.airborne.map(s => s.id), [first.soldier.id]);
  assert.equal(sim.alive[0], 0, 'still in the air');
  run(sim, attempt, 1.3);
  assert.equal(sim.alive[0], 1);
  assert.equal(attempt.airborne.length, 0);
  assert.deepEqual([...battle.soldiers.values()].map(s => s.id), [first.soldier.id], 'the landed soldier is tracked by roster id');
  assert.equal(sim.result, 'running');
  const second = attempt.jump(WEAPON_ID.rifle, ...xz(landingSpot(sim, ground, target, [])!), 1.2)!;
  assert.notEqual(second.soldier.id, first.soldier.id);
  run(sim, attempt, 1.3);
  assert.equal(sim.alive[0], 2, 'the second soldier joined the same running battle');
  killEnemies(sim);
  run(sim, attempt, 1);
  assert.equal(sim.result, 'plutonians');
  const result = attempt.finish();
  assert.equal(result.report!.reserve, 4);
  assert.equal(result.army.soldiers.length, 6, 'two survivors and four in reserve come home');
  assert.deepEqual(result.report!.soldiers.filter(s => s.status === 'Survived').map(s => s.id).sort(), [first.soldier.id, second.soldier.id].sort());
});

const xz = (p: { x: number; z: number }) => [p.x, p.z] as const;

test('casualties and survivors are reported for hatch jumpers', () => {
  const { attempt, sim, ground, target } = hatchBattle(4);
  const a = attempt.jump(WEAPON_ID.rifle, ...xz(landingSpot(sim, ground, target, [])!), 1.1)!;
  const b = attempt.jump(WEAPON_ID.rifle, ...xz(landingSpot(sim, ground, target, [{ x: 1e9, z: 1e9 }])!), 1.1);
  assert.ok(b);
  run(sim, attempt, 1.2);
  const fallen = [...attempt['battle'].soldiers].find(([, s]) => s.id === a.soldier.id)![0];
  sim.damage(fallen, 1e6);
  killEnemies(sim);
  run(sim, attempt, 1);
  const result = attempt.finish();
  assert.equal(result.report!.deaths, 1);
  assert.equal(result.army.soldiers.length, 3);
  assert.ok(!result.army.soldiers.some(s => s.id === a.soldier.id));
});

test('victory waits for jumpers in the air, and an empty field is not a defeat while the ship can send more', () => {
  const { attempt, sim, ground, target } = hatchBattle(3);
  const spot = landingSpot(sim, ground, target, [])!;
  attempt.jump(WEAPON_ID.rifle, spot.x, spot.z, 2);
  killEnemies(sim);
  run(sim, attempt, 0.5);
  assert.equal(sim.result, 'running', 'someone is still in the air');
  run(sim, attempt, 1.7);
  assert.equal(sim.result, 'plutonians');
  assert.equal(sim.alive[0], 1, 'the jumper landed and counts toward the win');

  const lost = hatchBattle(2);
  const jumper = lost.attempt.jump(WEAPON_ID.rifle, ...xz(landingSpot(lost.sim, lost.ground, lost.target, [])!), 1.1)!;
  run(lost.sim, lost.attempt, 1.2);
  lost.sim.damage([...lost.battle.soldiers].find(([, s]) => s.id === jumper.soldier.id)![0], 1e6);
  run(lost.sim, lost.attempt, 1);
  assert.equal(lost.sim.alive[0], 0);
  assert.equal(lost.sim.result, 'running', 'one soldier is still aboard, so the attempt stays open');
  const last = lost.attempt.jump(WEAPON_ID.rifle, ...xz(landingSpot(lost.sim, lost.ground, lost.target, [])!), 1.1)!;
  assert.equal(lost.sim.jumps.open, false, 'nobody is left to send');
  run(lost.sim, lost.attempt, 1.2);
  lost.sim.damage([...lost.battle.soldiers].find(([, s]) => s.id === last.soldier.id)![0], 1e6);
  run(lost.sim, lost.attempt, 1);
  assert.equal(lost.sim.result, 'sectoids', 'no one alive, airborne or deployable: defeat');
});

test('weapon purchases: buy two rocket launchers exactly, never a third, and survivors keep them', () => {
  const price = CAMPAIGN_PRICES.rocket;
  const { attempt, sim, ground, target, army } = hatchBattle(5, price * 2);
  assert.equal(army.soldiers.filter(s => s.inventory & (1 << WEAPON_ID.rocket)).length, 0, 'no rocketeers aboard');
  const promised: { x: number; z: number }[] = [];
  const send = () => {
    const spot = landingSpot(sim, ground, target, promised);
    const jump = spot && attempt.jump(WEAPON_ID.rocket, spot.x, spot.z, 1.2);
    if (jump) promised.push(spot);
    return jump;
  };
  const one = send()!, two = send()!;
  assert.equal(one.price, price);
  assert.equal(two.price, price);
  assert.notEqual(one.soldier.id, two.soldier.id, 'each jump commits a different soldier');
  assert.equal(attempt.available, 0);
  const candidate = attempt.hatchCandidate(WEAPON_ID.rocket);
  assert.ok('reason' in candidate && /Need 45 cr/.test(candidate.reason), 'the next rocket cannot be afforded');
  const reserveBefore = attempt.reserve.length;
  assert.equal(send(), undefined, 'the stream stops before charging for a third');
  assert.equal(attempt.reserve.length, reserveBefore, 'a failed jump spends nothing and keeps the soldier aboard');
  run(sim, attempt, 1.3);
  killEnemies(sim);
  run(sim, attempt, 1);
  const result = attempt.finish();
  const keepers = result.army.soldiers.filter(s => s.inventory & (1 << WEAPON_ID.rocket)).map(s => s.id).sort();
  assert.deepEqual(keepers, [one.soldier.id, two.soldier.id].sort(), 'surviving troops keep their purchased launchers');
  assert.equal(result.report!.gear.find(row => row.item === 'Rocket launcher')!.bought, 2);
  assert.equal(result.army.credits, result.defeated, 'only the kill rewards are left');
});

test('soldiers who already carry the weapon go first, for free', () => {
  const { attempt, sim, ground, target, army } = hatchBattle(4, 1000, army => { army.soldiers[2].inventory |= 1 << WEAPON_ID.sniper; });
  const sniper = army.soldiers[2].id;
  const spot = landingSpot(sim, ground, target, [])!;
  const jump = attempt.jump(WEAPON_ID.sniper, spot.x, spot.z, 1.2)!;
  assert.equal(jump.soldier.id, sniper);
  assert.equal(jump.price, 0);
  assert.equal(attempt.available, 1000);
  const next = attempt.hatchCandidate(WEAPON_ID.sniper);
  assert.ok('soldier' in next && next.price === CAMPAIGN_PRICES.sniper, 'after them, the next sniper is bought');
});

test('retreating with soldiers in the air loses them: a jump cannot be undone', () => {
  const { attempt, sim, ground, target } = hatchBattle(3);
  const jump = attempt.jump(WEAPON_ID.rifle, ...xz(landingSpot(sim, ground, target, [])!), 2)!;
  run(sim, attempt, 0.3);
  const result = attempt.retreat();
  assert.equal(result.report!.leftBehind, 1);
  assert.ok(!result.army.soldiers.some(s => s.id === jump.soldier.id));
  assert.equal(result.army.soldiers.length, 2, 'the two still aboard come home');
});

test('the reserve is shared with the drop pod ability', () => {
  const { attempt, sim, ground, target } = hatchBattle(3, 10000);
  attempt.jump(WEAPON_ID.rifle, ...xz(landingSpot(sim, ground, target, [])!), 1.1);
  run(sim, attempt, 1.2);
  const pod = UPGRADES.find(u => u.id === 'reinforce')!;
  assert.ok(attempt.issue(pod, target, 3));
  assert.equal(attempt.reserve.length, 0, 'the pod took the two still aboard');
  assert.ok('reason' in attempt.hatchCandidate(WEAPON_ID.rifle));
});

test('hatch jumps are recorded and replay to the same landings', () => {
  const live = hatchBattle(4, 100);
  const header = { level: live.level };
  const recorder = new ReplayRecorder(header, live.sim);
  const promised: { x: number; z: number }[] = [];
  for (const weapon of [WEAPON_ID.rifle, WEAPON_ID.rocket]) {
    const spot = landingSpot(live.sim, live.ground, live.target, promised)!;
    promised.push(spot);
    assert.ok(live.attempt.jump(weapon, spot.x, spot.z, 1.3));
  }
  run(live.sim, live.attempt, 3);
  const replay = recorder.finish();
  assert.ok(replay.events.some(e => e.kind === 'command' && e.command.type === 'jump'));
  const again = hatchBattle(4, 100);
  const player = new ReplayPlayer(replay, again.sim, () => {});
  while (again.sim.tick < replay.endTick) { player.feed(); again.sim.step(); again.attempt.settle(); }
  assert.deepEqual([...again.sim.x.slice(0, again.sim.used)], [...live.sim.x.slice(0, live.sim.used)]);
  assert.equal(again.attempt.available, live.attempt.available, 'the replayed attempt charged the same purchase');
});

test('landing spots spread around the X and run out; blocked targets are refused', () => {
  const { sim, ground, target } = hatchBattle(2);
  const promised: { x: number; z: number }[] = [];
  for (let spot; (spot = landingSpot(sim, ground, target, promised));) promised.push(spot);
  assert.ok(promised.length > 10, `room for a crowd (${promised.length})`);
  assert.ok(promised.every(p => Math.hypot(p.x - target.x, p.z - target.z) <= LANDING_REACH + 1e-9));
  assert.ok(promised.every((p, i) => promised.every((q, j) => i === j || Math.hypot(p.x - q.x, p.z - q.z) >= 0.9)), 'spread out, not stacked');
  assert.equal(targetIssue(ground, target), '');
  assert.match(targetIssue(ground, null), /open ground/);
  assert.match(targetIssue(ground, { x: 1e5, y: 0, z: 1e5 }), /No landing/);
});

test('the buzzer stream: one at once, then 5 by 1 s, 20 by 2 s, 50 by 3 s', () => {
  assert.equal(streamTotal(0), 1);
  assert.equal(streamTotal(0.1), 1);
  assert.equal(streamTotal(1), 5);
  assert.equal(streamTotal(2), 20);
  assert.equal(streamTotal(3), 50);
  assert.ok(streamTotal(4) > 50);
  for (let t = 0; t < 4; t += 0.05) assert.ok(streamTotal(t + 0.05) >= streamTotal(t));
});
