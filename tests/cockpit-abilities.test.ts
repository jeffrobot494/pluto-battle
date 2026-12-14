import assert from 'node:assert/strict';
import test from 'node:test';
import { CONFIG } from '../src/config.ts';
import { sampleLibrary } from '../src/content.ts';
import { castRadius, abilityCost, PLASMA } from '../src/abilities.ts';
import {
  AbilitySelection, COCKPIT_ABILITY_IDS, KEY_MIN_TAP, abilityKeyState, cockpitAbility, keyAt, keyLook, keyTapBoxes, type KeySpot,
} from '../src/cockpit-abilities.ts';
import { deployArmy, hatchSpawn, landingNodes, openingArmy, prepareMission } from '../src/mission.ts';
import { MissionAttempt, type AttemptRules } from '../src/mission-attempt.ts';
import { UPGRADES, type UpgradeId } from '../src/upgrades.ts';

const ALL = UPGRADES.map(upgrade => upgrade.id);

function cockpitBattle(credits: number, unlocks: readonly UpgradeId[] = ALL) {
  const { levels: [level] } = sampleLibrary();
  level.testArmy.count = 6;
  const army = openingArmy(level.testArmy, level.seed);
  army.credits = credits;
  const prepared = prepareMission(level);
  const ground = landingNodes(prepared);
  const battle = deployArmy(prepared, structuredClone(army), hatchSpawn());
  const rules: AttemptRules = { finale: false, payout: 0, nextTruck: 1, unlocks: [...unlocks] };
  const attempt = new MissionAttempt(battle, army, rules, { smokeRadius: 3 });
  const point = { x: ground.x[0], y: 0, z: ground.z[0] };
  return { attempt, sim: battle.sim, point };
}
const run = (sim: ReturnType<typeof cockpitBattle>['sim'], attempt: MissionAttempt, seconds: number) => {
  for (let n = Math.ceil(seconds / CONFIG.step); n > 0; n--) { sim.step(); attempt.settle(); }
};

// ---- Hit testing ----

test('key hit areas: a tap inside a key picks it, small keys grow to the minimum tap size, overlaps go to the nearest', () => {
  const spots: KeySpot[] = [
    { id: 'plasma', x: 100, y: 500, width: 30, height: 24 },
    { id: 'smoke', x: 140, y: 500, width: 30, height: 24 },
    { id: 'teleport', x: 300, y: 500, width: 80, height: 60 },
  ];
  assert.equal(keyAt(spots, 100, 500), 'plasma');
  // Within the grown area (KEY_MIN_TAP square) but outside the drawn 30 x 24 box.
  assert.equal(keyAt(spots, 100 - KEY_MIN_TAP / 2 + 2, 500 + KEY_MIN_TAP / 2 - 2), 'plasma');
  // Plasma's and smoke's grown areas overlap at x = 120: the nearer centre wins either side of the middle.
  assert.equal(keyAt(spots, 118, 500), 'plasma');
  assert.equal(keyAt(spots, 122, 500), 'smoke');
  assert.equal(keyAt(spots, 338, 528), 'teleport', 'a big key keeps its drawn size');
  assert.equal(keyAt(spots, 220, 500), undefined);
  assert.equal(keyAt(spots, 100, 400), undefined);
});

test('tap areas side by side stop at the midpoint between keys; lone keys grow to the minimum', () => {
  const boxes = keyTapBoxes([
    { id: 'plasma', x: 256, y: 744, width: 34, height: 30 },
    { id: 'smoke', x: 298, y: 744, width: 34, height: 30 },
    { id: 'teleport', x: 340, y: 744, width: 34, height: 30 },
  ]);
  for (const box of boxes) { assert.equal(box.width, 42); assert.equal(box.height, KEY_MIN_TAP); }
  for (let i = 1; i < boxes.length; i++) assert.ok(boxes[i - 1].x + boxes[i - 1].width / 2 <= boxes[i].x - boxes[i].width / 2 + 1e-9, 'no overlap');
  const [lone] = keyTapBoxes([{ id: 'smoke', x: 100, y: 100, width: 20, height: 20 }]);
  assert.equal(lone.width, KEY_MIN_TAP);
});

// ---- Key state ----

test('key states: available when unlocked and affordable, dark when locked or unaffordable, with the quick-tap price', () => {
  const { attempt } = cockpitBattle(5000, ALL.filter(id => id !== 'teleport'));
  const plasma = abilityKeyState(attempt, cockpitAbility('plasma'));
  assert.equal(plasma.ok, true);
  assert.equal(plasma.price, abilityCost(attempt.sim.tuning, 'plasma', castRadius('plasma', 0)), 'plasma costs its fixed circle');
  assert.equal(castRadius('plasma', 0), PLASMA.targetRadius);
  const smoke = abilityKeyState(attempt, cockpitAbility('smoke'));
  assert.equal(smoke.price, abilityCost(attempt.sim.tuning, 'smoke', 3), 'smoke costs the player\'s just-tap radius');
  const beam = abilityKeyState(attempt, cockpitAbility('teleport'));
  assert.equal(beam.ok, false); assert.equal(beam.locked, true);
  assert.match(beam.reason, /not unlocked/);
  assert.equal(keyLook(beam, null), 'unavailable');
  assert.equal(keyLook(plasma, null), 'available');
  assert.equal(keyLook(plasma, 'plasma'), 'selected');

  const poor = cockpitBattle(0).attempt;
  for (const id of COCKPIT_ABILITY_IDS) {
    const state = abilityKeyState(poor, cockpitAbility(id));
    if (state.price > 0) { assert.equal(state.ok, false, id); assert.match(state.reason, /Not enough credits/); }
  }
});

// ---- Selection and casting ----

test('select, deselect, and a locked key never selects', () => {
  const { attempt } = cockpitBattle(5000, ALL.filter(id => id !== 'teleport'));
  const selection = new AbilitySelection();
  const state = (id: 'plasma' | 'smoke' | 'teleport') => abilityKeyState(attempt, cockpitAbility(id));
  assert.deepEqual(selection.press(state('smoke')), { kind: 'select', id: 'smoke' });
  assert.equal(selection.selected, 'smoke');
  assert.deepEqual(selection.press(state('plasma')), { kind: 'select', id: 'plasma' }, 'another key switches the selection');
  assert.deepEqual(selection.press(state('plasma')), { kind: 'deselect', id: 'plasma' }, 'the same key again deselects');
  assert.equal(selection.selected, null);
  const denied = selection.press(state('teleport'));
  assert.equal(denied.kind, 'denied');
  assert.equal(selection.selected, null);
});

test('a cast goes through the attempt: charged, cooldown started, deselected; the key then shows its cooldown refilling', () => {
  const { attempt, sim, point } = cockpitBattle(5000);
  const selection = new AbilitySelection(), smoke = cockpitAbility('smoke');
  sim.tuning.smokeCooldown = 2;
  selection.press(abilityKeyState(attempt, smoke));
  const before = attempt.available, price = abilityKeyState(attempt, smoke).price;
  const action = selection.cast(point, abilityKeyState(attempt, smoke), (upgrade, at) => attempt.issue(upgrade, at, 'just-tap'));
  assert.deepEqual(action, { kind: 'cast', id: 'smoke', price });
  assert.equal(selection.selected, null, 'back to soldier targeting');
  assert.equal(attempt.available, before - price);
  run(sim, attempt, 0.5);
  const cooling = abilityKeyState(attempt, smoke);
  assert.equal(cooling.ok, false);
  assert.match(cooling.reason, /recharging/);
  assert.ok(cooling.charge > 0 && cooling.charge < 1, `charge ${cooling.charge}`);
  assert.equal(selection.press(cooling).kind, 'denied', 'a cooling key cannot be selected');
  run(sim, attempt, 1.6);
  assert.equal(abilityKeyState(attempt, smoke).ok, true);
});

test('a refused cast keeps the selection; a tap off the ground says so; nothing is charged', () => {
  const { attempt, point } = cockpitBattle(5000);
  const selection = new AbilitySelection(), plasma = cockpitAbility('plasma');
  selection.press(abilityKeyState(attempt, plasma));
  const before = attempt.available;
  const offGround = selection.cast(null, abilityKeyState(attempt, plasma), () => assert.fail('no cast without ground'));
  assert.equal(offGround?.kind, 'denied');
  const offMap = selection.cast({ x: 1e6, y: 0, z: 1e6 }, abilityKeyState(attempt, plasma), (upgrade, at) => attempt.issue(upgrade, at, 'just-tap'));
  assert.equal(offMap?.kind, 'denied');
  assert.equal(selection.selected, 'plasma', 'still aiming');
  assert.equal(attempt.available, before);
  assert.equal(selection.cast(point, abilityKeyState(attempt, plasma), (upgrade, at) => attempt.issue(upgrade, at, 'just-tap'))?.kind, 'cast');
  assert.equal(selection.cast(point, abilityKeyState(attempt, plasma), () => true), undefined, 'nothing selected: no cast');
});
