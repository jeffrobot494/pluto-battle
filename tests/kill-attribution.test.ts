import assert from 'node:assert/strict';
import test from 'node:test';
import { reportView } from '../src/campaign-views.ts';
import { CONFIG, WEAPON_ID } from '../src/config.ts';
import { KILL_CAUSE } from '../src/kill-cause.ts';
import type { deployArmy, MissionSoldier } from '../src/mission.ts';
import { MissionAttempt } from '../src/mission-attempt.ts';
import { BattleSimulation } from '../src/simulation.ts';

/** Standing soldiers that hold fire until the test lets one shoot; Plutonians become mission soldiers. */
function fixture(spots: [team: 0 | 1, x: number, z: number, weapon: number][]) {
  const sim = new BattleSimulation(0, 74319);
  sim.tuning.speed = 0;
  const soldiers = new Map<number, MissionSoldier>();
  const slots = spots.map(([team, x, z, weapon]) => {
    const id = sim.spawn(team, x, z, weapon)!, i = sim.byId.get(id)!;
    sim.nextFire[i] = sim.nextSearch[i] = 1e9;
    if (team === 0) soldiers.set(id, { id, name: `Soldier ${id}`, level: 1, xp: 0, inventory: sim.inventory[i] } as MissionSoldier);
    return i;
  });
  const army = { soldiers: [...soldiers.values()], crews: [], credits: 0 };
  const battle = { sim, soldiers, reserve: { soldiers: [], crews: [] }, carried: [], trucks: new Map(), truckIds: { next: 1 } } as unknown as ReturnType<typeof deployArmy>;
  const attempt = new MissionAttempt(battle, army, { finale: false, payout: 0, nextTruck: 1, unlocks: [] });
  return { sim, slots, attempt };
}
/** One shot from i at j, then the shooter holds fire again. */
function shoot(sim: BattleSimulation, i: number, j: number) {
  sim.target[i] = sim.id[j]; sim.visible[i] = 1; sim.nextFire[i] = 0;
  sim.step();
  sim.nextFire[i] = 1e9;
}
function settle(sim: BattleSimulation, attempt: MissionAttempt, ticks = 240) {
  for (let n = 0; n < ticks && (sim.projectiles.count || sim.rockets.count); n++) { sim.step(); attempt.settle(); }
  assert.equal(sim.projectiles.count + sim.rockets.count, 0);
}

test('kills by weapon: rifle, sniper, shotgun, rocket and ability kills give the expected rows and reconcile with the total', () => {
  const { sim, slots, attempt } = fixture([
    [0, -20, 0, WEAPON_ID.rifle], [1, -20, 6, WEAPON_ID.rifle],
    [0, -10, 0, WEAPON_ID.sniper], [1, -10, 9, WEAPON_ID.rifle],
    [0, 0, 0, WEAPON_ID.shotgun], [1, 0, 2.5, WEAPON_ID.rifle],
    [0, 10, 0, WEAPON_ID.rocket], [1, 10, 8, WEAPON_ID.rifle], [1, 10.5, 8.3, WEAPON_ID.rifle],
    [1, 20, 10, WEAPON_ID.rifle], [1, -20, 25, WEAPON_ID.rifle],
  ]);
  const [rifle, rifleTarget, sniper, sniperTarget, shotgun, shotgunTarget, rocketeer, rocketTarget, splashed, plasmaTarget, last] = slots;
  for (const j of [rifleTarget, sniperTarget, shotgunTarget, rocketTarget, splashed, plasmaTarget]) sim.hp[j] = 1;

  // Each shooter changes gun after launching; the kill stays with the gun that fired.
  shoot(sim, rifle, rifleTarget); assert.equal(sim.projectiles.count, 1);
  sim.weapon[rifle] = WEAPON_ID.rocket;
  shoot(sim, sniper, sniperTarget);
  sim.weapon[sniper] = WEAPON_ID.shotgun;
  // Five pellets, one target with 1 hp: one death.
  shoot(sim, shotgun, shotgunTarget);
  sim.weapon[shotgun] = WEAPON_ID.rifle;
  // The launcher is consumed at launch and the shooter dies before impact; the blast kills two and is still the rocket's.
  sim.inventory[rocketeer] = 1 << WEAPON_ID.rocket; sim.weapon[rocketeer] = WEAPON_ID.rocket;
  shoot(sim, rocketeer, rocketTarget);
  assert.equal(sim.rockets.count, 1); assert.equal(sim.inventory[rocketeer] & 1 << WEAPON_ID.rocket, 0);
  sim.damage(sim.id[rocketeer], 1e9);
  settle(sim, attempt);

  sim.queue({ type: 'ability', ability: 'plasma', teams: 1, x: sim.x[plasmaTarget], z: sim.z[plasmaTarget], radius: 1 }); sim.flushCommands();
  const zone = sim.abilities.slotOf(sim.abilities.lastCast);
  sim.abilities.impactX[zone] = sim.x[plasmaTarget]; sim.abilities.impactZ[zone] = sim.z[plasmaTarget];
  for (let n = Math.ceil((sim.tuning.plasmaDelay + 0.2) / CONFIG.step); n > 0; n--) { sim.step(); attempt.settle(); }
  assert.equal(sim.hp[plasmaTarget], 0);

  const causes = new Map(sim.casualties.filter(death => death.team === 1).map(death => [death.id, death.weapon]));
  assert.deepEqual([rifleTarget, sniperTarget, shotgunTarget, rocketTarget, splashed, plasmaTarget].map(j => causes.get(sim.id[j])),
    [WEAPON_ID.rifle, WEAPON_ID.sniper, WEAPON_ID.shotgun, WEAPON_ID.rocket, WEAPON_ID.rocket, KILL_CAUSE.ability]);

  // The last enemy dies without a recorded cause, which ends the battle.
  sim.damage(sim.id[last], 1e9);
  for (let n = 0; n < 60 && sim.result === 'running'; n++) { sim.step(); attempt.settle(); }
  const result = attempt.finish(), report = result.report!;
  assert.equal(result.outcome, 'plutonians');
  assert.equal(result.defeated, 7);
  const kills = Object.fromEntries(report.gear.map(row => [row.item, row.kills]));
  assert.deepEqual(kills, { 'Laser rifle': 1, 'Sniper rifle': 1, Shotgun: 1, 'Rocket launcher': 2, Jumpjets: null, 'Armored truck': 0, 'Assault walker': 0 });
  assert.deepEqual([report.abilityKills, report.wreckKills, report.selfInflicted, report.unattributed], [1, 0, 0, 1]);
  const equipment = report.gear.reduce((sum, row) => sum + (row.kills ?? 0), 0);
  assert.equal(equipment + report.abilityKills + report.wreckKills + report.selfInflicted + report.unattributed, result.defeated);
  assert.equal(report.deaths, 1, 'the rocketeer is a friendly death, not an enemy kill');
  for (const soldier of result.army.soldiers) assert.equal(soldier.lifetimeKills, report.soldiers.find(s => s.id === soldier.id)!.kills);
  assert.equal(attempt.finish(), result, 're-reading a result cannot accumulate kills again');

  const html = reportView(result, 'Level 1', false, 'simulate');
  assert.match(html, /<th>Lost<\/th><th>Kills<\/th>/);
  const row = (item: string) => html.match(new RegExp(`<th scope="row">${item}</th>(?:<td[^>]*>[^<]*</td>){4}<td data-kills>([^<]*)</td>`))?.[1];
  assert.equal(row('Laser rifle'), '1');
  assert.equal(row('Sniper rifle'), '1', 'a weapon row with kills shows even though nothing was bought');
  assert.equal(row('Rocket launcher'), '2');
  assert.equal(row('Armored truck'), undefined, 'rows with nothing to report stay hidden');
  assert.match(html, /Abilities <span data-other-kills="Abilities">1<\/span>.*Unattributed <span data-other-kills="Unattributed">1<\/span> · Total kills 7/);
});

test('non-weapon gear shows a dash, not a kill count', () => {
  const { sim, slots: [carrier], attempt } = fixture([[0, 0, 0, WEAPON_ID.rifle], [1, 0, 20, WEAPON_ID.rifle]]);
  sim.inventory[carrier] |= 1 << 6;
  for (let i = 0; i < sim.used; i++) if (sim.team[i] === 1) sim.damage(sim.id[i], 1e9);
  for (let n = 0; n < 60 && sim.result === 'running'; n++) { sim.step(); attempt.settle(); }
  const html = reportView(attempt.finish(), 'Level 1', false, 'live');
  assert.match(html, /<th scope="row">Jumpjets<\/th>(?:<td>\d+<\/td>){4}<td data-kills>—<\/td>/);
});

test('vehicle guns, ram, stomp and wreck blasts land on the truck, walker and wreck lines', () => {
  const { sim, slots: [driver, ...enemies], attempt } = fixture([[0, 0, 0, WEAPON_ID.rifle],
    [1, -10, 20, WEAPON_ID.rifle], [1, -5, 20, WEAPON_ID.rifle], [1, 0, 20, WEAPON_ID.rifle], [1, 5, 20, WEAPON_ID.rifle], [1, 10, 20, WEAPON_ID.rifle]]);
  const causes = [KILL_CAUSE.truckTurret, KILL_CAUSE.ram, KILL_CAUSE.walkerCannon, KILL_CAUSE.stomp, KILL_CAUSE.wreck];
  enemies.forEach((j, n) => sim.queueDamage(j, 1e9, sim.id[driver], causes[n]));
  // Queued damage normally resolves inside step(); resolve it here so each death keeps the cause queued with it.
  (sim as unknown as { applyPendingDamage(): void }).applyPendingDamage();
  for (let n = 0; n < 60 && sim.result === 'running'; n++) { sim.step(); attempt.settle(); }
  const result = attempt.finish(), report = result.report!;
  assert.equal(result.defeated, 5);
  const kills = Object.fromEntries(report.gear.map(row => [row.item, row.kills]));
  assert.equal(kills['Armored truck'], 2);
  assert.equal(kills['Assault walker'], 2);
  assert.equal(report.wreckKills, 1);
  assert.deepEqual([report.abilityKills, report.selfInflicted, report.unattributed], [0, 0, 0]);
  assert.equal(report.soldiers.find(soldier => soldier.id === sim.id[driver])?.kills, 5);
  assert.equal(result.army.soldiers[0].lifetimeKills, 5);
  const html = reportView(result, 'Level 1', false, 'live');
  assert.match(html, /<th scope="row">Armored truck<\/th>(?:<td>\d+<\/td>){4}<td data-kills>2<\/td>/);
  assert.match(html, /Wreck blasts <span data-other-kills="Wreck blasts">1<\/span>/);
});
