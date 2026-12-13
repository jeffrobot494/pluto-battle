import assert from 'node:assert/strict';
import test from 'node:test';
import { WEAPON_ID } from '../src/config.ts';
import { CAMPAIGN_PRICES, sampleLibrary } from '../src/content.ts';
import { DEPLOY_CATEGORIES, hatchCategories } from '../src/deploy-categories.ts';
import { armStatus } from '../src/hatch-targeting.ts';
import { deployArmy, hatchSpawn, openingArmy, prepareMission, type MissionArmy } from '../src/mission.ts';
import { MissionAttempt } from '../src/mission-attempt.ts';
import type { UpgradeId } from '../src/upgrades.ts';

// ---- BattleInput pointer sequences (plan §5 C2): multi-touch owns the gesture; the last finger never taps ----

/** A minimal window and canvas for BattleInput: event targets, timers and a bounding box. */
function fakeDom() {
  const win = new EventTarget() as EventTarget & Record<string, unknown>;
  Object.assign(win, { setTimeout, clearTimeout });
  (globalThis as Record<string, unknown>).window = win;
  const canvas = new EventTarget() as EventTarget & { getBoundingClientRect(): DOMRect };
  canvas.getBoundingClientRect = () => ({ left: 0, top: 0, right: 400, bottom: 800, width: 400, height: 800, x: 0, y: 0, toJSON() {} }) as DOMRect;
  return { win, canvas };
}
type Pointer = { id: number; x: number; y: number; primary?: boolean };
function pointer(type: string, p: Pointer, target: EventTarget) {
  const event = new Event(type, { bubbles: true }) as Event & Record<string, unknown>;
  Object.assign(event, { pointerId: p.id, clientX: p.x, clientY: p.y, isPrimary: p.primary ?? false, button: 0, pointerType: 'touch' });
  target.dispatchEvent(event);
}

async function inputHarness() {
  const { win, canvas } = fakeDom();
  const { BattleInput } = await import('../src/battle-input.ts');
  const taps: [number, number][] = [];
  const input = new BattleInput(canvas as unknown as HTMLCanvasElement, {
    pick: () => ({ x: 0, y: 0, z: 0 }), tap: (x, y) => taps.push([x, y]), canHold: () => false,
    holdStart() {}, holdEnd() {}, hover() {}, hoverEnd() {}, lockPan() {},
  });
  const down = (p: Pointer) => pointer('pointerdown', p, canvas);
  const up = (p: Pointer) => pointer('pointerup', p, canvas);
  const move = (p: Pointer) => pointer('pointermove', p, canvas);
  const cancel = (p: Pointer) => pointer('pointercancel', p, canvas);
  return { win, canvas, input, taps, down, up, move, cancel };
}

test('a still one-finger press and release taps once; a drag does not', async () => {
  const { taps, down, up, move } = await inputHarness();
  down({ id: 1, x: 100, y: 100, primary: true }); up({ id: 1, x: 102, y: 101 });
  assert.deepEqual(taps, [[102, 101]]);
  down({ id: 2, x: 100, y: 100, primary: true }); move({ id: 2, x: 160, y: 140 }); up({ id: 2, x: 160, y: 140 });
  assert.equal(taps.length, 1, 'a one-finger drag pans, it does not tap');
});

test('a pinch never taps, whichever finger lifts first', async () => {
  for (const order of ['first', 'second'] as const) {
    const { taps, down, up } = await inputHarness();
    const a = { id: 1, x: 150, y: 400, primary: true }, b = { id: 2, x: 250, y: 400 };
    down(a); down(b);
    if (order === 'first') { up(a); up({ ...b, x: 251 }); } else { up(b); up({ ...a, x: 151 }); }
    assert.deepEqual(taps, [], `lifting the ${order} finger first`);
  }
});

test('the last finger of a gesture stays out of taps even when it lingers, re-grips or a new finger lands', async () => {
  const { taps, down, up } = await inputHarness();
  const a = { id: 1, x: 150, y: 400, primary: true }, b = { id: 2, x: 250, y: 400 };
  down(a); down(b); up(b);
  // A third finger while A is still down: still the same gesture.
  down({ id: 3, x: 200, y: 300 }); up({ id: 3, x: 200, y: 300 });
  up(a);
  assert.deepEqual(taps, [], 'no tap while the multi-touch gesture lasts');
  // All lifted: the next deliberate tap counts.
  down({ id: 4, x: 120, y: 120, primary: true }); up({ id: 4, x: 120, y: 120 });
  assert.deepEqual(taps, [[120, 120]]);
});

test('a cancelled gesture and a reset with a finger down do not tap', async () => {
  const { taps, down, up, cancel, input } = await inputHarness();
  const a = { id: 1, x: 150, y: 400, primary: true }, b = { id: 2, x: 250, y: 400 };
  down(a); down(b); cancel(a); cancel(b);
  down({ id: 3, x: 10, y: 10, primary: true }); input.reset(); up({ id: 3, x: 10, y: 10 });
  assert.deepEqual(taps, [], 'cancel and reset (blur, menu, pause, resize) drop the press');
  assert.equal(input.multiTouch, false, 'everything lifted: taps work again');
  down({ id: 4, x: 50, y: 50, primary: true }); up({ id: 4, x: 50, y: 50 });
  assert.equal(taps.length, 1);
});

test('a finger lifted over another element is forgotten, and a lost pointer cannot block taps forever', async () => {
  const { taps, down, up, win } = await inputHarness();
  down({ id: 1, x: 150, y: 400, primary: true }); down({ id: 2, x: 250, y: 400 });
  // Both lift over a button: the window sees them.
  pointer('pointerup', { id: 1, x: 0, y: 0 }, win); pointer('pointerup', { id: 2, x: 0, y: 0 }, win);
  down({ id: 3, x: 60, y: 60, primary: true }); up({ id: 3, x: 60, y: 60 });
  assert.deepEqual(taps, [[60, 60]]);
  // A pointer whose up never arrived: the next primary press starts clean.
  down({ id: 4, x: 70, y: 70, primary: true });
  down({ id: 5, x: 80, y: 80, primary: true }); up({ id: 5, x: 80, y: 80 });
  assert.deepEqual(taps, [[60, 60], [80, 80]]);
});

// ---- Arms (plan §5 C4): keyed by type, agree with canJump ----

const unlockedOf = (ids: UpgradeId[]) => (id: UpgradeId) => ids.includes(id);
function hatchAttempt(credits: number, unlocks: UpgradeId[], edit?: (army: MissionArmy) => void) {
  const { levels: [level] } = sampleLibrary();
  level.testArmy.count = 6;
  const army = openingArmy(level.testArmy, level.seed);
  army.credits = credits;
  edit?.(army);
  const battle = deployArmy(prepareMission(level), structuredClone(army), hatchSpawn());
  const attempt = new MissionAttempt(battle, army, { finale: false, payout: 0, nextTruck: 1, unlocks });
  return { army, attempt };
}

test('arms by unlock: rifle alone, then sniper, then rocket, independent of list order', () => {
  const plain = [{ inventory: 1 << WEAPON_ID.rifle }];
  assert.deepEqual(hatchCategories(unlockedOf([]), plain).map(c => c.id), ['rifle']);
  assert.deepEqual(hatchCategories(unlockedOf(['sniper']), plain).map(c => c.id), ['rifle', 'sniper']);
  assert.deepEqual(hatchCategories(unlockedOf(['sniper', 'rocket']), plain).map(c => c.id), ['rifle', 'sniper', 'rocket']);
  assert.deepEqual(hatchCategories(unlockedOf(['rocket']), plain, [...DEPLOY_CATEGORIES].reverse()).map(c => c.id), ['rocket', 'rifle'], 'keyed by type, not position');
  // A soldier who already carries a rocket launcher keeps it reachable before its unlock (no unlock granted).
  assert.deepEqual(hatchCategories(unlockedOf([]), [{ inventory: (1 << WEAPON_ID.rifle) | (1 << WEAPON_ID.rocket) }]).map(c => c.id), ['rifle', 'rocket']);
});

test('canJump agrees with the visible arms; arm labels show counts, prices and why not', () => {
  // Sniper unlocked but unaffordable, no carriers: rifles can still go.
  const poor = hatchAttempt(10, ['sniper']);
  const arms = hatchCategories(unlockedOf(['sniper']), poor.army.soldiers);
  poor.attempt.hatchWeapons = arms.map(c => c.weapon);
  const rifle = armStatus(poor.attempt, arms[0], arms), sniper = armStatus(poor.attempt, arms[1], arms);
  assert.equal(rifle.ok, true); assert.match(rifle.text, /6 aboard/);
  assert.equal(sniper.ok, false); assert.match(sniper.text, new RegExp(`Need ${CAMPAIGN_PRICES.sniper} cr`));
  assert.equal(poor.attempt.canJump(), true);
  // Affordable: the label shows the price of the next one.
  const rich = hatchAttempt(1000, ['sniper']);
  assert.match(armStatus(rich.attempt, arms[1], arms).text, new RegExp(`Next ${CAMPAIGN_PRICES.sniper} cr`));
  // Nobody aboard: every arm says so and canJump is false.
  const empty = hatchAttempt(1000, ['sniper'], army => { army.soldiers = []; });
  empty.attempt.hatchWeapons = arms.map(c => c.weapon);
  assert.ok(arms.every(arm => !armStatus(empty.attempt, arm, arms).ok));
  assert.equal(empty.attempt.canJump(), false);
  // A locked type is not an arm, and canJump with the visible arms ignores it: a rocket price never makes it true.
  const locked = hatchAttempt(1000, [], army => { for (const s of army.soldiers) s.inventory = 1 << WEAPON_ID.rocket; });
  const lockedArms = hatchCategories(unlockedOf([]), locked.army.soldiers);
  locked.attempt.hatchWeapons = lockedArms.map(c => c.weapon);
  assert.deepEqual(lockedArms.map(c => c.id), ['rifle', 'rocket'], 'pre-equipped rocket carriers keep their arm');
  assert.equal(locked.attempt.canJump(), true);
});

// ---- First-launch guidance (plan §5 C3) ----

test('cockpit hints: mark the X, then Launch, then each new arm; unfinished steps come back next mission', async () => {
  const { HINTS, HINTS_SEEN_KEY, HintManager } = await import('../src/hints.ts');
  const { writeSetting } = await import('../src/settings-store.ts');
  writeSetting(HINTS_SEEN_KEY, '[]');
  const manager = new HintManager(HINTS, run => setTimeout(run, 0), timer => clearTimeout(timer));
  manager.attach({ show() {}, hide() {}, targetVisible: () => true });
  manager.screenShown('Cockpit', { cockpitSniper: true }, 'level');
  assert.equal(manager.current?.id, 'cockpit_mark_target');
  manager.notify('cockpit_launched');
  assert.equal(manager.current?.id, 'cockpit_mark_target', 'only setting the X dismisses it');
  // Leaving before setting the X: it is offered again next time.
  manager.screenHidden('Cockpit');
  manager.screenShown('Cockpit', { cockpitSniper: true }, 'level');
  assert.equal(manager.current?.id, 'cockpit_mark_target');
  manager.screenShown('Cockpit', { cockpitSniper: true, cockpitTarget: true }, 'level');
  manager.notify('cockpit_target_set');
  assert.equal(manager.current?.id, 'cockpit_launch');
  manager.notify('cockpit_launched');
  assert.equal(manager.current?.id, 'cockpit_sniper_arm');
  manager.notify('cockpit_rocket_selected');
  assert.equal(manager.current?.id, 'cockpit_sniper_arm', 'another arm does not dismiss it');
  manager.notify('cockpit_sniper_selected');
  assert.equal(manager.current, undefined);
  // A later mission with a rocket arm: only its hint.
  manager.screenHidden('Cockpit');
  manager.screenShown('Cockpit', { cockpitSniper: true, cockpitRocket: true }, 'level');
  assert.equal(manager.current?.id, 'cockpit_rocket_arm');
});
