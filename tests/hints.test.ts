import test from 'node:test';
import assert from 'node:assert/strict';
import { HINTS, HINTS_SEEN_KEY, HintManager, tapDismissal, type Hint, type HintOverlay } from '../src/hints.ts';
import { readSetting, writeSetting } from '../src/settings-store.ts';

const anchorOf = (id: string) => (HINTS.find(h => h.id === id) as Extract<Hint, { placement: 'anchored' }>).target;
/** A new player: every anchored target is showing except the sniper tile, which stays hidden until it is unlocked. */
const newPlayerTargets = () => new Set<string>(HINTS.flatMap(h => h.placement === 'anchored' && h.id !== 'deploy_sniper_unlocked' ? [h.target] : []));

function setup(list: readonly Hint[] = HINTS, targets = newPlayerTargets()) {
  writeSetting(HINTS_SEEN_KEY, '[]');
  const timers: (() => void)[] = [];
  const manager = new HintManager(list, run => { timers.push(run); return timers.length as unknown as ReturnType<typeof setTimeout>; }, () => {});
  let dismiss: (() => void) | undefined;
  const overlay: HintOverlay = {
    show(_hint, d) { dismiss = d; }, hide() { dismiss = undefined; }, targetVisible: selector => targets.has(selector),
  };
  manager.attach(overlay);
  return { manager, tap: () => dismiss?.(), timers, targets };
}

test('the deploy hint shows on the first deploy screen of any mission, stays up until a soldier is placed, and is seen everywhere once shown', () => {
  const { manager } = setup();
  manager.screenShown('Deploy');
  assert.equal(manager.current?.id, 'deploy_first_visit');
  assert.deepEqual([...manager.seen()], ['deploy_first_visit'], 'seen as soon as it appears');
  manager.notify('soldier_deployed');
  assert.equal(manager.current, undefined);
  manager.screenHidden('Deploy'); manager.screenShown('Deploy');
  assert.equal(manager.current, undefined);
});

test('the sniper hint waits for the first deploy screen with the sniper tile unlocked, then points at it until it is tapped', () => {
  const { manager, tap, targets } = setup();
  manager.screenShown('Deploy');
  manager.notify('soldier_deployed');
  assert.equal(manager.current, undefined, 'no hint while the sniper is locked');
  manager.screenHidden('Deploy');
  targets.add(anchorOf('deploy_sniper_unlocked'));
  manager.screenShown('Deploy');
  assert.equal(manager.current?.id, 'deploy_sniper_unlocked');
  assert.equal(manager.current?.text, 'Equip your soldiers with snipers before battle');
  assert.deepEqual(tapDismissal(manager.current!), { selector: anchorOf('deploy_sniper_unlocked') }, 'only the sniper tile dismisses it');
  manager.notify('soldier_deployed');
  assert.equal(manager.current?.id, 'deploy_sniper_unlocked', 'placing troops does not dismiss it');
  manager.screenHidden('Deploy'); manager.screenShown('Deploy');
  assert.equal(manager.current?.id, 'deploy_sniper_unlocked', 'leaving without equipping shows it again');
  tap();
  assert.equal(manager.current, undefined);
  manager.screenHidden('Deploy'); manager.screenShown('Deploy');
  assert.equal(manager.current, undefined, 'seen once dismissed');
});

test('a mission hint shows on that mission\'s deploy screen only, before the general deploy hint', () => {
  const { manager, tap } = setup();
  const cliffs = HINTS.find(h => h.id === 'cliffs_of_zenobia_rockets')!.level!;
  writeSetting(HINTS_SEEN_KEY, JSON.stringify(['deploy_first_visit']));
  manager.screenShown('Deploy', {}, 'some-other-level');
  assert.equal(manager.current, undefined);
  manager.screenHidden('Deploy');
  writeSetting(HINTS_SEEN_KEY, '[]');
  manager.screenShown('Deploy', {}, cliffs);
  assert.equal(manager.current?.id, 'cliffs_of_zenobia_rockets');
  tap();
  assert.equal(manager.current?.id, 'deploy_first_visit');
  manager.notify('soldier_deployed');
  manager.screenHidden('Deploy'); manager.screenShown('Deploy', {}, cliffs);
  assert.equal(manager.current, undefined, 'seen once dismissed');
});

test('leaving a mission mid-hint still counts the deploy hint as seen: no other mission shows it', () => {
  const { manager } = setup();
  manager.screenShown('Deploy'); manager.screenHidden('Deploy');
  assert.equal(manager.current, undefined);
  manager.screenShown('Deploy');
  assert.equal(manager.current, undefined);
});

test('closing the screen mid-hint hides a dismiss-seen hint without marking it seen', () => {
  const list: Hint[] = [{ id: 'a', screen: 'MainMenu', placement: 'centered', text: 'A', dismissOn: 'tapAnywhere' }];
  const { manager } = setup(list);
  manager.screenShown('MainMenu'); manager.screenHidden('MainMenu');
  assert.deepEqual([...manager.seen()], []);
  manager.screenShown('MainMenu');
  assert.equal(manager.current?.id, 'a');
});

test('the reset-profile hint shows on the main menu only with few troops and a visible Settings, and is dismissed by tapping it', () => {
  const { manager, tap, targets } = setup();
  manager.screenShown('MainMenu', { fewTroops: false });
  assert.equal(manager.current, undefined);
  manager.screenHidden('MainMenu');
  const settings = (HINTS.find(h => h.id === 'main_menu_few_troops') as Extract<Hint, { placement: 'anchored' }>).target;
  targets.delete(settings);
  manager.screenShown('MainMenu', { fewTroops: true });
  assert.equal(manager.current, undefined, 'skipped while Settings is missing');
  manager.screenHidden('MainMenu'); targets.add(settings);
  manager.screenShown('MainMenu', { fewTroops: true });
  assert.equal(manager.current?.id, 'main_menu_few_troops');
  tap();
  assert.equal(manager.current, undefined);
  assert.ok(JSON.parse(readSetting(HINTS_SEEN_KEY)!).includes('main_menu_few_troops'));
  manager.screenHidden('MainMenu'); manager.screenShown('MainMenu', { fewTroops: true });
  assert.equal(manager.current, undefined, 'seen once dismissed');
});

test('mission select points at Simulate, then at Live once the first hint is tapped through', () => {
  const { manager, tap } = setup();
  manager.screenShown('MissionSelect');
  assert.equal(manager.current?.id, 'mission_select_simulate');
  assert.equal(manager.current?.text, 'Simulate this battle with no consequences.\nRetry it as often as you like.');
  tap();
  assert.equal(manager.current?.id, 'mission_select_live');
  assert.equal(manager.current?.text, 'Fight this battle for real.\nTroops lost in a live battle stay dead.');
  tap();
  assert.equal(manager.current, undefined);
  manager.screenHidden('MissionSelect'); manager.screenShown('MissionSelect');
  assert.equal(manager.current, undefined);
});

test('hints wait for blockers, chain on the same screen, and reset for testing', () => {
  const list: Hint[] = [
    { id: 'a', screen: 'MainMenu', placement: 'centered', text: 'A', dismissOn: 'tapAnywhere' },
    { id: 'b', screen: 'MainMenu', placement: 'centered', text: 'B', dismissOn: 'tapAnywhere' },
  ];
  const { manager, tap, timers } = setup(list);
  let fading = true;
  manager.addBlocker(() => fading);
  manager.screenShown('MainMenu');
  assert.equal(manager.current, undefined);
  fading = false; timers.shift()!();
  assert.equal(manager.current?.id, 'a');
  tap();
  assert.equal(manager.current?.id, 'b');
  tap();
  assert.equal(manager.current, undefined);
  manager.reset();
  assert.equal(manager.current?.id, 'a');
});

test('dismissal conditions: any tap, a specific button, the target, or a completed action', () => {
  const list: Hint[] = [
    { id: 'any', screen: 'MainMenu', placement: 'centered', text: 'A', dismissOn: 'tapAnywhere' },
    { id: 'button', screen: 'MainMenu', placement: 'centered', text: 'B', dismissOn: { tap: '[data-go="settings"]' } },
    { id: 'target', screen: 'MainMenu', placement: 'anchored', target: '#t', arrowSide: 'up', text: 'C', dismissOn: 'tapTarget' },
    { id: 'action', screen: 'MainMenu', placement: 'centered', text: 'D', dismissOn: 'soldier_deployed' },
  ];
  assert.deepEqual(list.map(tapDismissal), ['anywhere', { selector: '[data-go="settings"]' }, { selector: '#t' }, undefined]);
  const { manager, tap } = setup(list, new Set(['#t']));
  manager.screenShown('MainMenu');
  tap(); tap(); tap();
  assert.equal(manager.current?.id, 'action');
  manager.notify('soldier_deployed');
  assert.equal(manager.current, undefined);
  assert.deepEqual([...manager.seen()].sort(), ['action', 'any', 'button', 'target']);
});
