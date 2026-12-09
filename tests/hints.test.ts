import test from 'node:test';
import assert from 'node:assert/strict';
import { HINTS, HINTS_SEEN_KEY, HintManager, type Hint, type HintOverlay } from '../src/hints.ts';
import { readSetting, writeSetting } from '../src/settings-store.ts';

function setup(list: readonly Hint[] = HINTS, targets = new Set<string>(HINTS.flatMap(h => h.placement === 'anchored' ? [h.target] : []))) {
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

test('the squads hint needs the first campaign beaten and a visible Back, and is dismissed by tapping it', () => {
  const { manager, tap, targets } = setup();
  manager.screenShown('Campaign', { firstCampaignBeaten: false });
  assert.equal(manager.current, undefined);
  manager.screenHidden('Campaign');
  const back = (HINTS.find(h => h.id === 'campaign_after_first_win') as Extract<Hint, { placement: 'anchored' }>).target;
  targets.delete(back);
  manager.screenShown('Campaign', { firstCampaignBeaten: true });
  assert.equal(manager.current, undefined, 'skipped while Back is missing');
  manager.screenHidden('Campaign'); targets.add(back);
  manager.screenShown('Campaign', { firstCampaignBeaten: true });
  assert.equal(manager.current?.id, 'campaign_after_first_win');
  manager.notify('soldier_deployed');
  assert.equal(manager.current?.id, 'campaign_after_first_win', 'other events leave it up');
  tap();
  assert.equal(manager.current, undefined);
  assert.deepEqual(JSON.parse(readSetting(HINTS_SEEN_KEY)!), ['campaign_after_first_win']);
});

test('the reset-profile hint shows on the main menu only with few troops, and is dismissed by tapping Settings', () => {
  const { manager, tap } = setup();
  manager.screenShown('MainMenu', { fewTroops: false });
  assert.equal(manager.current, undefined);
  manager.screenHidden('MainMenu');
  manager.screenShown('MainMenu', { fewTroops: true });
  assert.equal(manager.current?.id, 'main_menu_few_troops');
  tap();
  assert.equal(manager.current, undefined);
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
