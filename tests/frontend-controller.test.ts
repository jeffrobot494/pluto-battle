import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { CampaignStore, memoryCampaignStorage, type CampaignStorage } from '../src/campaign-storage.ts';
import { changeSquads, setPlacement } from '../src/campaign.ts';
import { parseLibrary } from '../src/content.ts';
import { FrontendController, type FrontendSessions, type MissionSession } from '../src/frontend-controller.ts';
import { defaultGameSettings } from '../src/game-settings.ts';
import type { MissionResult } from '../src/mission.ts';

const content = {
  library: parseLibrary(readFileSync(new URL('./fixtures/campaign-library.json', import.meta.url), 'utf8')),
  settings: defaultGameSettings(),
};
test('squad view uses the campaign army and returns without changing campaign data', async () => {
  let back: (() => void) | undefined;
  const f = await fixture({ async squads(army, leave) {
    assert.equal(army.soldiers, f.store.save.army.soldiers);
    assert.equal(army.squads, f.store.save.squads);
    back = leave;
  } });
  const before = JSON.stringify(f.store.save);
  await f.controller.navigate('squads');
  assert.equal(f.controller.state.screen, 'squads');
  assert.equal(JSON.stringify(f.store.save), before);
  back!();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(f.controller.state.screen, 'home');
});
async function fixture(overrides: Partial<FrontendSessions> = {}, storage: CampaignStorage = memoryCampaignStorage()) {
  const missions: MissionSession[] = [], events: string[] = [];
  let closes = 0, simulatorBack: (() => void) | undefined, simulatorUnlocks: ReadonlySet<string> | undefined, ids = 0;
  const store = await CampaignStore.open(storage, content);
  const sessions: FrontendSessions = {
    async mission(options) { missions.push(options); },
    async simulator(unlocks, back) { simulatorBack = back; simulatorUnlocks = unlocks; },
    close() { closes++; }, ...overrides,
  };
  const controller = new FrontendController(content, store, sessions, {
    view(name) { events.push(name); }, event(name) { events.push(name); }, checkpoint(name) { events.push(name); },
  }, () => `frontend-${++ids}`);
  controller.start();
  return { controller, store, missions, events, get closes() { return closes; },
    get simulatorBack() { return simulatorBack!; }, get simulatorUnlocks() { return simulatorUnlocks!; } };
}
async function begin(f: Awaited<ReturnType<typeof fixture>>) {
  await f.controller.navigate('campaign');
  await f.controller.selectCampaign(content.library.campaigns[0].id);
}
test('reopening squads reflects the latest campaign membership, ranks and inventories', async () => {
  let received: Parameters<NonNullable<FrontendSessions['squads']>>[0] | undefined;
  const f = await fixture({ async squads(army) { received = army; } });
  await begin(f);
  await f.store.commit(save => changeSquads(save, { type: 'create', id: 'real', name: 'Real squad', leader: save.army.soldiers[0].id }));
  await f.controller.navigate('squads');
  assert.equal(received!.soldiers, f.store.save.army.soldiers);
  assert.equal(received!.squads, f.store.save.squads);
  assert.equal(received!.squads[0].name, 'Real squad');
  await f.controller.navigate('campaign');
  await f.store.commit(save => ({ ...changeSquads(save, { type: 'add', id: 'real', soldiers: [save.army.soldiers[1].id] }),
    army: { ...save.army, soldiers: save.army.soldiers.map((s, i) => i ? s : { ...s, level: 4, inventory: 0 }) } }));
  await f.controller.navigate('squads');
  assert.equal(received!.squads[0].members.length, 2);
  assert.equal(received!.soldiers[0].level, 4);
  assert.equal(received!.soldiers[0].inventory, 0);
});
function victory(f: Awaited<ReturnType<typeof fixture>>): MissionResult {
  return { outcome: 'plutonians', army: structuredClone(f.store.save.army), defeated: 1, spent: 0 };
}

test('navigation runs without a DOM, returns to the originating menu, and preserves the campaign', async () => {
  const f = await fixture();
  assert.equal(f.controller.state.screen, 'home');
  await begin(f);
  const checkpoint = structuredClone(f.store.save);
  await f.controller.navigate('armory');
  await f.controller.navigate('simulator');
  assert.equal(f.controller.state.screen, 'simulator');
  assert.deepEqual([...f.simulatorUnlocks], ['jumpjets']);
  f.simulatorBack();
  await Promise.resolve();
  assert.equal(f.controller.state.screen, 'armory');
  await f.controller.navigate('home');
  await f.controller.navigate('campaign');
  assert.deepEqual(f.store.save, checkpoint);
  assert.ok(f.closes >= 5);
  assert.deepEqual(f.events.slice(0, 7), ['start_screen', 'start_screen_viewed', 'start_action', 'campaign_clicked',
    'planet_select', 'campaign_screen_viewed', 'planet_selected']);
});

test('deployment saves and retry retain the checkpoint; acceptance happens once and unlocks carry to the simulator', async () => {
  const f = await fixture();
  await begin(f);
  await f.controller.openMission();
  const first = f.missions[0], run = f.store.save.run!;
  const plan = { zone: 0, zones: [{ x: 50, z: 75, radius: 4, count: 5 }] };
  Object.assign(first.plan!, plan);
  await first.savePlan!(plan);
  const checkpoint = structuredClone(f.store.save);
  first.finish(victory(f));
  assert.equal(f.controller.state.screen, 'results');
  await f.controller.retryMission();
  assert.deepEqual(f.store.save, checkpoint);
  assert.deepEqual(f.missions[1].plan, plan);
  assert.notEqual(f.missions[1].plan, first.plan);
  first.finish(victory(f));
  assert.equal(f.controller.state.screen, 'mission', 'a disposed battle cannot publish results');
  f.missions[1].finish(victory(f));
  await Promise.all([f.controller.acceptResult(), f.controller.acceptResult()]);
  assert.equal(f.store.save.run!.id, run.id);
  assert.equal(f.store.save.run!.index, 1);
  assert.equal(f.store.save.run!.accepted.length, 1);
  assert.equal(f.controller.state.screen, 'armory');
  await f.controller.unlock('smoke');
  assert.deepEqual(f.store.save.abilities, ['smoke']);
  assert.equal(f.store.save.army.credits, checkpoint.army.credits - 100);
  await f.controller.navigate('simulator');
  assert.ok(f.simulatorUnlocks.has('smoke'));
  await f.controller.navigate('campaign');
  await f.controller.openMission();
  f.missions[2].finish(victory(f));
  await f.controller.acceptResult();
  assert.equal(f.controller.state.screen, 'victory');
  assert.equal(f.store.save.run, null);
  assert.ok(f.store.save.completed.includes(content.library.campaigns[0].id));
  await f.controller.navigate('campaign');
  assert.equal(f.controller.state.screen, 'campaign');
});

test('launch failures return to a usable menu and duplicate actions cannot mount two sessions', async () => {
  let release!: () => void, calls = 0;
  const barrier = new Promise<void>(resolve => { release = resolve; });
  const f = await fixture({ async mission() { calls++; await barrier; throw new Error('Mission failed to load'); } });
  await begin(f);
  const launch = f.controller.openMission();
  assert.equal(f.controller.state.busy, true);
  await f.controller.openMission();
  await f.controller.navigate('simulator');
  assert.equal(calls, 1);
  release(); await launch;
  assert.equal(f.controller.state.screen, 'campaign');
  assert.equal(f.controller.state.busy, false);
  assert.equal(f.controller.state.error, 'Mission failed to load');
  await f.controller.navigate('armory');
  assert.equal(f.controller.state.error, undefined);
});

test('stale result acceptance and stale deployment writes leave the newer checkpoint intact', async () => {
  const f = await fixture();
  await begin(f);
  await f.controller.openMission();
  const session = f.missions[0], run = f.store.save.run!;
  session.finish(victory(f));
  await f.store.commit(save => setPlacement(save, run.id, run.index, { zone: 0, zones: [] }));
  const checkpoint = structuredClone(f.store.save);
  await f.controller.acceptResult();
  assert.equal(f.controller.state.screen, 'results');
  assert.match(f.controller.state.error!, /checkpoint changed/);
  assert.deepEqual(f.store.save, checkpoint);
  await assert.rejects(session.savePlan!({ zone: 0, zones: [] }), /checkpoint changed/);
});

test('retrying acceptance reconciles a lost save acknowledgement without charging or advancing twice', async () => {
  const memory = memoryCampaignStorage();
  let loseAcknowledgement = false, failRead = false;
  const f = await fixture({}, {
    async read() {
      if (failRead) { failRead = false; throw new Error('Storage unavailable'); }
      return memory.read();
    },
    async swap(expected, raw) {
      const result = await memory.swap(expected, raw);
      if (loseAcknowledgement) {
        loseAcknowledgement = false; failRead = true;
        throw new Error('Lost acknowledgement');
      }
      return result;
    },
  });
  await begin(f);
  await f.controller.openMission();
  f.missions[0].finish(victory(f));
  const revision = f.store.save.revision;
  loseAcknowledgement = true;
  await f.controller.acceptResult();
  assert.equal(f.controller.state.screen, 'results');
  assert.match(f.controller.state.error!, /Lost acknowledgement/);
  await f.controller.acceptResult();
  assert.equal(f.controller.state.screen, 'armory');
  assert.equal(f.store.save.revision, revision + 1);
  assert.equal(f.store.save.run!.index, 1);
  assert.equal(f.store.save.run!.accepted.length, 1);
});

test('failed purchases keep credits; abandoning preserves the army; disposal suppresses old callbacks', async () => {
  const f = await fixture();
  await begin(f);
  const opening = structuredClone(f.store.save.army);
  await f.controller.navigate('armory');
  await f.controller.unlock('smoke');
  assert.match(f.controller.state.error!, /cannot be purchased/);
  assert.deepEqual(f.store.save.army, opening);
  await f.controller.navigate('campaign');
  await f.controller.abandon();
  assert.equal(f.store.save.run, null);
  assert.deepEqual(f.store.save.army, opening);
  await begin(f);
  await f.controller.openMission();
  let notifications = 0;
  f.controller.subscribe(() => { notifications++; });
  f.controller.dispose();
  const before = notifications;
  f.missions[0].finish(victory(f));
  await f.controller.navigate('armory');
  assert.equal(notifications, before);
});

test('the Armory recruits soldiers with or without a campaign and refuses elsewhere', async () => {
  const f = await fixture();
  await f.controller.navigate('campaign');
  await f.controller.recruit(1);
  assert.match(f.controller.state.error!, /Open the Armory/);
  assert.equal(f.store.save.army.soldiers.length, 100);
  await f.controller.navigate('armory');
  await f.controller.recruit(10);
  assert.equal(f.controller.state.error, undefined);
  assert.equal(f.store.save.army.soldiers.length, 110);
  assert.equal(f.store.save.army.credits, 0);
  await f.controller.recruit(1);
  assert.match(f.controller.state.error!, /cannot be recruited/);
  assert.equal(f.store.save.army.soldiers.length, 110);
  await begin(f);
  assert.equal(f.store.save.army.soldiers.length, 110);
});
