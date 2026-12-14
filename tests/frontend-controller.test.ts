import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { CampaignStore, memoryCampaignStorage, type CampaignStorage } from '../src/campaign-storage.ts';
import { changeSquads, setPlacement } from '../src/campaign.ts';
import { missionStatus, type MissionRef } from '../src/campaign-progress.ts';
import { parseLibrary } from '../src/content.ts';
import { FrontendController, type FrontendSessions, type MissionSession } from '../src/frontend-controller.ts';
import { defaultGameSettings } from '../src/game-settings.ts';
import type { MissionResult } from '../src/mission.ts';

const content = {
  library: parseLibrary(readFileSync(new URL('./fixtures/campaign-library.json', import.meta.url), 'utf8')),
  settings: defaultGameSettings(),
};
const [campaign] = content.library.campaigns;
const ref = (index = 0): MissionRef => ({ campaignId: campaign.id, levelId: campaign.levels[index] });
test('squad view uses the campaign army and returns without changing campaign data', async () => {
  let back: (() => void) | undefined;
  const f = await fixture({ async squads(army, leave) {
    assert.deepEqual(army.soldiers, f.store.save.army.soldiers);
    assert.deepEqual(army.squads, f.store.save.squads);
    assert.notEqual(army.soldiers, f.store.save.army.soldiers);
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
  const telemetry: { name: string; payload: Record<string, string | number | boolean> }[] = [];
  let closes = 0, simulatorBack: (() => void) | undefined, simulatorUnlocks: ReadonlySet<string> | undefined, ids = 0;
  const store = await CampaignStore.open(storage, content);
  const sessions: FrontendSessions = {
    async mission(options) { missions.push(options); },
    async simulator(unlocks, back) { simulatorBack = back; simulatorUnlocks = unlocks; },
    close() { closes++; }, ...overrides,
  };
  const controller = new FrontendController(content, store, sessions, {
    view(name) { events.push(name); }, event(name, payload = {}) { events.push(name); telemetry.push({ name, payload }); },
    checkpoint(name, payload = {}) { events.push(name); telemetry.push({ name, payload }); }, describePlayer() {},
  }, () => `frontend-${++ids}`);
  controller.start();
  return { controller, store, missions, events, telemetry, get closes() { return closes; },
    get simulatorBack() { return simulatorBack!; }, get simulatorUnlocks() { return simulatorUnlocks!; } };
}
async function begin(f: Awaited<ReturnType<typeof fixture>>) {
  await f.controller.navigate('campaign');
  await f.controller.open({ id: 'planet', planetId: campaign.id });
}
test('reopening squads reflects the latest campaign membership, ranks and inventories', async () => {
  let received: Parameters<NonNullable<FrontendSessions['squads']>>[0] | undefined;
  const f = await fixture({ async squads(army) { received = army; } });
  await begin(f);
  await f.store.commit(save => changeSquads(save, { type: 'create', id: 'real', name: 'Real squad', leader: save.army.soldiers[0].id }));
  await f.controller.navigate('squads');
  assert.deepEqual(received!.soldiers, f.store.save.army.soldiers);
  assert.deepEqual(received!.squads, f.store.save.squads);
  assert.equal(received!.squads[0].name, 'Real squad');
  await f.controller.navigate('campaign');
  await f.store.commit(save => ({ ...changeSquads(save, { type: 'add', id: 'real', soldiers: [save.army.soldiers[1].id] }),
    army: { ...save.army, soldiers: save.army.soldiers.map((s, i) => i ? s : { ...s, level: 4, inventory: 0 }) } }));
  await f.controller.navigate('squads');
  assert.equal(received!.squads[0].members.length, 2);
  assert.equal(received!.soldiers[0].level, 4);
  assert.equal(received!.soldiers[0].inventory, 0);
});
/** Lets the save a live battle's end starts finish. */
const settled = () => new Promise(resolve => setTimeout(resolve, 0));
test('live honors persist individual promotions once; simulations and retries cannot grant them', async () => {
  const f = await fixture(); await begin(f);
  const result = () => {
    const r = victory(f);
    r.army.soldiers[0].lifetimeKills = 8;
    r.report = { soldiers: r.army.soldiers.map((s, i) => ({ id: s.id, name: s.name, status: 'Survived' as const, kills: i < 2 ? 3 : 0 })) } as MissionResult['report'];
    return r;
  };
  await f.controller.openMission('simulate', ref());
  const before = structuredClone(f.store.save);
  f.missions.at(-1)!.finish(result());
  assert.deepEqual(f.controller.state.report!.honors, []);
  await f.controller.promoteSoldier(1);
  assert.match(f.controller.state.error!, /no promotion/);
  await f.controller.retryMission(); assert.deepEqual(f.store.save, before);
  f.missions.at(-1)!.finish(result()); await f.controller.playLive();
  f.missions.at(-1)!.finish(result()); await settled();
  assert.equal(f.controller.state.report!.honors.length, 2);
  const openingLevel = f.store.save.army.soldiers[0].level;
  await f.controller.promoteSoldier(1);
  assert.equal(f.store.save.army.soldiers[0].level, openingLevel + 1);
  assert.equal(f.store.save.army.soldiers[0].lifetimeKills, 8);
  const revision = f.store.save.revision;
  await f.controller.promoteSoldier(1); assert.equal(f.store.save.revision, revision);
  await f.controller.promoteSoldier(2);
  assert.equal(f.store.save.army.soldiers[1].level, openingLevel + 1);
  await f.controller.acceptResult();
  const reopened = await CampaignStore.open({ async read() { return JSON.stringify(f.store.save); }, async swap() { throw new Error('read only'); } }, content);
  assert.equal(reopened.save.army.soldiers[0].level, openingLevel + 1);
  assert.equal(reopened.save.army.soldiers[0].lifetimeKills, 8);
});
function victory(f: Awaited<ReturnType<typeof fixture>>): MissionResult {
  return { outcome: 'plutonians', army: structuredClone(f.store.save.army), defeated: 1, spent: 0 };
}

test('campaign completion keeps its separate promotion bonus before individual honors, capped at the configured rank', async () => {
  const f = await fixture(); await begin(f);
  await f.controller.openMission('live', ref()); f.missions.at(-1)!.finish(victory(f)); await settled(); await f.controller.acceptResult();
  await f.controller.navigate('campaign');
  await f.controller.openMission('live', ref(1));
  const result = victory(f);
  result.report = { soldiers: result.army.soldiers.map((s, i) => ({ id: s.id, name: s.name, status: 'Survived' as const, kills: i === 0 ? 1 : 0 })) } as MissionResult['report'];
  f.missions.at(-1)!.finish(result); await settled();
  assert.equal(f.store.save.army.soldiers[0].level, 2, 'campaign bonus is already permanent');
  assert.equal(f.controller.state.report!.honors[0].soldier.level, 2, 'card shows current rank after the campaign bonus');
  await f.controller.promoteSoldier(1);
  assert.equal(f.store.save.army.soldiers[0].level, 3, 'honors add one rank independently');
  assert.equal(f.store.save.army.soldiers[1].level, 2);
  await f.controller.acceptResult(); assert.equal(f.controller.state.navigation.current.route.id, 'planet');
  assert.equal(f.controller.state.bridge.receipt?.campaign.id, campaign.id, 'the capture receipt waits on the bridge');
});

test('retrying a promotion after a lost storage acknowledgement reconciles the same award', async () => {
  const memory = memoryCampaignStorage(); let lose = false, failRead = false;
  const f = await fixture({}, {
    async read() { if (failRead) { failRead = false; throw new Error('Offline'); } return memory.read(); },
    async swap(expected, value) { const response = await memory.swap(expected, value); if (lose) { lose = false; failRead = true; throw new Error('Lost acknowledgement'); } return response; },
  });
  await begin(f); await f.controller.openMission('live', ref());
  const result = victory(f); result.army.soldiers[0].lifetimeKills = 4;
  result.report = { soldiers: [{ id: 1, name: result.army.soldiers[0].name, status: 'Survived', kills: 4 }] } as MissionResult['report'];
  f.missions.at(-1)!.finish(result); await settled();
  lose = true; await f.controller.promoteSoldier(1);
  assert.match(f.controller.state.error!, /Lost acknowledgement/);
  assert.equal(f.controller.state.report!.honors[0].promoted, false);
  await f.controller.promoteSoldier(1);
  assert.equal(f.controller.state.error, undefined);
  assert.equal(f.store.save.army.soldiers[0].level, 2);
  assert.equal(f.store.save.army.soldiers[0].lifetimeKills, 4);
  assert.equal(f.controller.state.report!.honors[0].promoted, true);
  const revision = f.store.save.revision;
  await f.controller.promoteSoldier(1); assert.equal(f.store.save.revision, revision);
});
test('a fourteen-way batch survives a lost response and rapid repeat with one save and one celebration', async () => {
  const memory = memoryCampaignStorage();
  let lose = false, failRead = false;
  const f = await fixture({}, {
    async read() { if (failRead) { failRead = false; throw new Error('Offline'); } return memory.read(); },
    async swap(expected, value) {
      const response = await memory.swap(expected, value);
      if (lose) { lose = false; failRead = true; throw new Error('Lost batch acknowledgement'); }
      return response;
    },
  });
  await begin(f); await f.controller.openMission('live', ref());
  const result = victory(f);
  result.report = { soldiers: result.army.soldiers.slice(0, 14).map(({ id, name }) => ({ id, name, status: 'Survived', kills: 3 })) } as MissionResult['report'];
  f.missions.at(-1)!.finish(result); await settled();
  const revision = f.store.save.revision;
  lose = true;
  await f.controller.promoteAll();
  assert.match(f.controller.state.error!, /Lost batch/);
  assert.equal(f.controller.state.report!.honors.filter(h => h.promoted).length, 0);
  await Promise.all([f.controller.promoteAll(), f.controller.promoteAll()]);
  await f.controller.promoteAll();
  assert.equal(f.store.save.revision, revision + 1);
  assert.equal(f.controller.state.report!.honors.filter(h => h.promoted && h.soldier.level === 2).length, 14);
  assert.deepEqual(f.telemetry.filter(e => e.name === 'honors_promoted').map(e => e.payload.count), [14]);
});
test('squad commands commit to the campaign and closed or stale screens cannot edit it', async () => {
  let management: Parameters<NonNullable<FrontendSessions['squads']>>[2] | undefined;
  const f = await fixture({ async squads(_army, _back, actions) { management = actions; } });
  await begin(f); await f.controller.navigate('squads');
  const first = management!;
  await first.change({ type: 'create', id: 'managed', name: 'Managed', leader: 1 });
  const locked = await first.change({ type: 'add', id: 'managed', soldiers: [2, 3] });
  assert.equal(locked.army.squads[0].members.length, 3);
  assert.deepEqual(locked.unlocked, []);
  await assert.rejects(first.change({ type: 'give-equipment', id: 'managed', item: 'sniper', soldiers: [1] }), /locked/);
  await f.controller.navigate('campaign');
  await f.store.commit(save => ({ ...save, equipment: [...save.equipment, 'sniper'] }));
  await f.controller.navigate('squads');
  const snapshot = management!.read();
  assert.deepEqual(snapshot.unlocked, ['sniper']);
  const equipped = await management!.change({ type: 'give-equipment', id: 'managed', item: 'sniper', soldiers: [1] });
  assert.equal(equipped.credits, snapshot.credits - 10);
  assert.deepEqual(management!.equipmentPreview('managed', [], 'sniper').owners, [1]);
  await f.controller.navigate('campaign');
  await assert.rejects(first.change({ type: 'delete', id: 'managed' }), /closed/);
  await f.controller.navigate('squads');
  await assert.rejects(first.change({ type: 'delete', id: 'managed' }), /closed/);
  await management!.change({ type: 'rename', id: 'managed', name: 'Updated' });
  assert.equal(f.store.save.squads[0].name, 'Updated');
  await f.store.commit(save => ({ ...save, army: { ...save.army, credits: save.army.credits + 1 } }));
  await assert.rejects(management!.change({ type: 'delete', id: 'managed' }), /army changed/);
  assert.equal(f.store.save.squads.length, 1);
});

test('navigation runs without a DOM, returns to the originating menu, and preserves the campaign', async () => {
  const f = await fixture();
  assert.equal(f.controller.state.screen, 'home');
  await begin(f);
  const checkpoint = structuredClone(f.store.save);
  await f.controller.navigate('armory');
  await f.controller.navigate('simulator');
  assert.equal(f.controller.state.screen, 'simulator');
  assert.deepEqual([...f.simulatorUnlocks], [], 'a new campaign starts with jumpjets locked');
  f.simulatorBack();
  await Promise.resolve();
  assert.equal(f.controller.state.screen, 'armory');
  await f.controller.navigate('home');
  await f.controller.navigate('campaign');
  assert.deepEqual(f.store.save, checkpoint);
  assert.ok(f.closes >= 5);
  assert.deepEqual(f.events.slice(0, 6), ['home', 'start_action', 'campaign_clicked', 'planet_select', 'mission_select', 'planet_selected']);
});

test('Campaign always opens the planet list; Back from a planet returns to it without another planet step', async () => {
  const f = await fixture();
  await begin(f);
  assert.equal(f.controller.state.navigation.current.route.id, 'planet');
  await assert.rejects(f.controller.open({ id: 'planet', planetId: 'missing' }).then(() => { throw new Error(f.controller.state.error); }), /unavailable/);
  assert.equal(await f.controller.back(), 'back');
  assert.deepEqual(f.controller.state.navigation.current.route, { id: 'campaign' });
  assert.equal(f.events.filter(name => name === 'planet_selected').length, 1);
  await f.controller.navigate('home');
  await f.controller.navigate('campaign');
  assert.deepEqual(f.controller.state.navigation.current.route, { id: 'campaign' });
});

test('placement, Deploy intent, battle start and outcomes carry mode and attempt identity separately', async () => {
  const f = await fixture();
  await begin(f);
  await f.controller.openMission('simulate', ref());
  assert.ok(!f.events.includes('soldiers_placed'));
  f.missions[0].onSoldiersPlaced!(4); f.missions[0].onDeployClicked!();
  assert.ok(!f.events.includes('mission_started'));
  f.missions[0].onStarted!();
  assert.ok(f.events.includes('mission_started'));
  assert.equal(f.telemetry.find(e => e.name === 'mission_started')!.payload.mode, 'simulate');
  f.missions[0].leave();
  await settled();
  await f.controller.openMission('live', ref());
  f.missions[1].onStarted!();
  assert.equal(f.events.at(-1), 'mission_started');
  const starts = f.telemetry.filter(e => e.name === 'mission_started');
  assert.equal(starts[1].payload.mode, 'live');
  assert.notEqual(starts[0].payload.attempt_id, starts[1].payload.attempt_id);
  assert.equal(starts[0].payload.campaign_id, content.library.campaigns[0].id);
  assert.equal(starts[0].payload.first_attempt_in_open, true);
  assert.equal(starts[1].payload.first_attempt_in_open, true, 'attempt ordinal is split by mode');
  f.missions[1].finish({ ...victory(f), outcome: 'sectoids' });
  assert.equal(f.telemetry.at(-1)!.name, 'mission_finished');
  assert.equal(f.telemetry.at(-1)!.payload.outcome, 'sectoids');
  assert.ok(!f.events.includes('campaign_results_viewed'), 'outcome alone cannot prove a mounted campaign results screen');
});

test('simulations keep nothing and return to the same mission; live acceptance happens once and unlocks carry to the simulator', async () => {
  const f = await fixture();
  await begin(f);
  await f.controller.openMission('simulate', ref());
  const first = f.missions[0];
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
  assert.equal(f.controller.state.report?.mode, 'simulate');
  await f.controller.acceptResult();
  assert.match(f.controller.state.error!, /no result to accept/);
  await f.controller.returnToMissions();
  assert.equal(f.controller.state.screen, 'campaign');
  assert.deepEqual(f.controller.state.navigation.current.route,
    { id: 'mission-details', planetId: campaign.id, missionId: campaign.levels[0] }, 'the simulated mission is still chosen');
  assert.deepEqual(f.store.save, checkpoint, 'a simulated victory changes nothing');
  await f.controller.openMission('live', ref());
  assert.equal(f.missions[2].mode, 'live');
  assert.deepEqual(f.missions[2].plan, plan, 'Simulate and Live share the deployment');
  f.missions[2].finish(victory(f));
  await settled();
  assert.equal(missionStatus(f.store.save, ref()), 'Completed', 'a live result is saved when the battle ends, before Continue');
  assert.equal(f.controller.state.screen, 'results');
  await f.controller.retryMission();
  assert.match(f.controller.state.error!, /no simulation to retry/);
  await Promise.all([f.controller.acceptResult(), f.controller.acceptResult()]);
  assert.equal(f.store.save.progress[campaign.id].won.length, 1);
  assert.deepEqual(f.controller.state.navigation.current.route, { id: 'planet', planetId: campaign.id }, 'Return to Ship goes back to the same globe');
  await f.controller.navigate('armory');
  await f.controller.unlock('smoke');
  assert.deepEqual(f.store.save.abilities, ['smoke']);
  assert.equal(f.store.save.army.credits, checkpoint.army.credits - 100);
  await f.controller.navigate('simulator');
  assert.ok(f.simulatorUnlocks.has('smoke'));
  await f.controller.back();
  assert.equal(f.controller.state.screen, 'armory');
  await f.controller.continueCampaign();
  assert.deepEqual(f.controller.state.navigation.current.route, { id: 'planet', planetId: campaign.id }, 'Continue returns to the planet last played');
  await f.controller.openMission('live', ref(1));
  f.missions[3].finish(victory(f));
  await settled();
  const closes = f.closes;
  await f.controller.acceptResult();
  assert.deepEqual(f.controller.state.navigation.current.route, { id: 'planet', planetId: campaign.id }, 'a capture returns to the completed globe');
  assert.ok(f.closes > closes, 'Returning to the ship closes the settled battle.');
  assert.ok(f.store.save.completed.includes(campaign.id));
  assert.equal(f.controller.state.bridge.location, campaign.id);
  f.controller.dismissReceipt();
  assert.equal(await f.controller.back(), 'back', 'Back returns to the system map');
  assert.equal(await f.controller.back(), 'root', 'Back cannot re-enter a settled battle');
});

test('a live defeat is permanent and returns to the same globe; a simulated defeat changes nothing', async () => {
  const f = await fixture();
  await begin(f);
  const before = structuredClone(f.store.save);
  const defeat = (): MissionResult => ({ outcome: 'sectoids', army: { ...structuredClone(before.army), soldiers: before.army.soldiers.slice(10), credits: 7 }, defeated: 2, spent: 50 });
  await f.controller.openMission('simulate', ref());
  f.missions[0].finish(defeat());
  await f.controller.returnToMissions();
  assert.deepEqual(f.store.save, before);
  await f.controller.openMission('live', ref());
  f.missions[1].finish(defeat());
  assert.equal(f.controller.state.report?.mode, 'live');
  await settled();
  assert.equal(f.store.save.army.credits, 7, 'a live defeat is saved when the battle ends, before Continue');
  assert.equal(f.controller.state.screen, 'results');
  assert.equal(f.controller.state.report?.actions.next, undefined, 'no Next Mission after a defeat');
  assert.equal(f.controller.state.report?.actions.returnPrimary, true);
  await f.controller.nextMission();
  assert.match(f.controller.state.error!, /no next mission/);
  await f.controller.returnToShip();
  assert.deepEqual(f.controller.state.navigation.current.route, { id: 'planet', planetId: campaign.id });
  assert.equal(f.store.save.army.soldiers.length, before.army.soldiers.length - 10);
  assert.equal(f.store.save.army.credits, 7);
  assert.equal(missionStatus(f.store.save, ref()), 'Ready');
  assert.deepEqual(f.store.save.progress, {});
});

test('retreating from a live battle saves its losses and returns to the globe; simulations ignore retreats', async () => {
  const f = await fixture();
  await begin(f);
  const before = structuredClone(f.store.save);
  const retreat = (): MissionResult => ({ outcome: 'sectoids', army: { ...structuredClone(before.army), soldiers: before.army.soldiers.slice(20) }, defeated: 0, spent: 0 });
  await f.controller.openMission('simulate', ref());
  f.missions[0].onStarted!();
  f.missions[0].retreat!(retreat());
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(f.controller.state.screen, 'mission');
  assert.deepEqual(f.store.save, before);
  f.missions[0].leave();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(f.controller.state.screen, 'campaign');
  await f.controller.openMission('live', ref());
  f.missions[1].onStarted!();
  f.missions[1].retreat!(retreat());
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(f.controller.state.navigation.current.route, { id: 'planet', planetId: campaign.id });
  assert.equal(f.store.save.army.soldiers.length, before.army.soldiers.length - 20);
  assert.deepEqual(f.store.save.progress, {});
});

test('launch failures return to a usable menu and duplicate actions cannot mount two sessions', async () => {
  let release!: () => void, calls = 0;
  const barrier = new Promise<void>(resolve => { release = resolve; });
  const f = await fixture({ async mission() { calls++; await barrier; throw new Error('Mission failed to load'); } });
  await begin(f);
  const launch = f.controller.openMission('live', ref());
  assert.equal(f.controller.state.busy, true);
  await f.controller.openMission('live', ref());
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
  await f.controller.openMission('live', ref());
  const session = f.missions[0];
  await f.store.commit(save => setPlacement(save, ref(), { zone: 0, zones: [] }));
  const checkpoint = structuredClone(f.store.save);
  session.finish(victory(f));
  await settled();
  assert.match(f.controller.state.error!, /checkpoint changed/);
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
  await f.controller.openMission('live', ref());
  const revision = f.store.save.revision;
  loseAcknowledgement = true;
  f.missions[0].finish(victory(f));
  await settled();
  assert.equal(f.controller.state.screen, 'results');
  assert.match(f.controller.state.error!, /Lost acknowledgement/);
  await f.controller.acceptResult();
  assert.equal(f.controller.state.screen, 'campaign');
  assert.equal(f.store.save.revision, revision + 1);
  assert.equal(missionStatus(f.store.save, ref()), 'Completed');
  assert.equal(f.store.save.progress[campaign.id].won.length, 1);
});

test('failed purchases keep credits; disposal suppresses old callbacks', async () => {
  const f = await fixture();
  await begin(f);
  await f.store.commit(save => ({ ...save, army: { ...save.army, credits: 99 } }));
  const opening = structuredClone(f.store.save.army);
  await f.controller.navigate('armory');
  await f.controller.unlock('smoke');
  assert.match(f.controller.state.error!, /cannot be purchased/);
  assert.deepEqual(f.store.save.army, opening);
  await f.controller.navigate('campaign');
  await begin(f);
  await f.controller.openMission('live', ref());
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

/** Memory storage whose saves take `delay` ms; `fail(n)` makes the n-th save (counted from 1) throw without writing. */
function slowStorage(delay = 5) {
  const inner = memoryCampaignStorage();
  let swaps = 0, failAt = 0;
  const storage: CampaignStorage = {
    read: () => inner.read(),
    async swap(expected, value) {
      await new Promise(resolve => setTimeout(resolve, delay));
      if (++swaps === failAt) throw new Error('Save failed.');
      return inner.swap(expected, value);
    },
  };
  return { storage, fail(n: number) { failAt = swaps + n; } };
}
async function armoryWith(credits: number, storage: CampaignStorage) {
  const f = await fixture({}, storage);
  await f.store.commit(save => ({ ...save, army: { ...save.army, credits } }));
  await f.controller.navigate('armory');
  return f;
}
const price = (count: number) => count * (content.settings.recruitPrice ?? 10);

test('rapid +10 recruit taps all land against a slow save, without busying the menu', async () => {
  const slow = slowStorage();
  const f = await armoryWith(price(100) + 7, slow.storage);
  const soldiers = f.store.save.army.soldiers.length;
  const taps = Array.from({ length: 10 }, () => f.controller.recruit(10));
  assert.equal(f.controller.state.busy, false, 'queued recruitment leaves other controls enabled');
  assert.deepEqual(await Promise.all(taps), Array(10).fill(true));
  assert.equal(f.store.save.army.soldiers.length, soldiers + 100);
  assert.equal(new Set(f.store.save.army.soldiers.map(soldier => soldier.id)).size, soldiers + 100, 'no duplicate recruits');
  assert.equal(f.store.save.army.credits, 7);
  assert.equal(f.controller.state.error, undefined);
  assert.equal(JSON.parse((await slow.storage.read())!).army.credits, 7);
});

test('near-zero credits accept only the affordable recruit batches and refuse the rest at once', async () => {
  const f = await armoryWith(price(25), slowStorage().storage);
  const soldiers = f.store.save.army.soldiers.length;
  const first = f.controller.recruit(10), second = f.controller.recruit(10);
  let refused: boolean | undefined;
  void f.controller.recruit(10).then(result => { refused = result; });
  await Promise.resolve();
  assert.equal(refused, false, 'the unaffordable tap is refused before the queued saves finish');
  assert.match(f.controller.state.error!, /cannot be recruited/);
  const single = f.controller.recruit(1);
  assert.deepEqual(await Promise.all([first, second, single]), [true, true, true]);
  assert.equal(f.store.save.army.soldiers.length, soldiers + 21);
  assert.equal(f.store.save.army.credits, price(4));
});

test('a failed recruit save drops the queued taps behind it and leaves roster and balance consistent', async () => {
  const slow = slowStorage();
  const f = await armoryWith(price(100), slow.storage);
  const soldiers = f.store.save.army.soldiers.length;
  slow.fail(2);
  const results = await Promise.all([f.controller.recruit(10), f.controller.recruit(10), f.controller.recruit(10)]);
  assert.deepEqual(results, [true, false, false]);
  assert.equal(f.controller.state.error, 'Save failed.');
  const stored = JSON.parse((await slow.storage.read())!);
  assert.equal(f.store.save.army.soldiers.length, soldiers + 10);
  assert.equal(f.store.save.army.credits, price(90));
  assert.equal(stored.army.soldiers.length, soldiers + 10);
  assert.equal(stored.army.credits, price(90));
  assert.equal(await f.controller.recruit(10), true, 'recruiting works again after the failure');
  assert.equal(f.store.save.army.credits, price(80));
  assert.equal(f.controller.state.error, undefined);
});

test('leaving the Armory mid-queue saves the accepted recruits first and refuses later taps', async () => {
  const f = await armoryWith(price(100), slowStorage().storage);
  const soldiers = f.store.save.army.soldiers.length;
  const taps = [f.controller.recruit(10), f.controller.recruit(10), f.controller.recruit(10)];
  const leaving = f.controller.navigate('campaign');
  assert.equal(await f.controller.recruit(10), false, 'taps while navigating are dropped');
  await leaving;
  assert.deepEqual(await Promise.all(taps), [true, true, true]);
  assert.equal(f.controller.state.screen, 'campaign');
  assert.equal(f.store.save.army.soldiers.length, soldiers + 30);
  assert.equal(f.store.save.army.credits, price(70));
  assert.equal(await f.controller.recruit(10), false);
  assert.match(f.controller.state.error!, /Open the Armory/);
});

test('typed routes return from nested scenes to exact mission context and view position', async () => {
  let squadBack: (() => void) | undefined;
  const f = await fixture({ async squads(_army, back) { squadBack = back; } });
  await begin(f);
  const route = { id: 'mission-details' as const, planetId: campaign.id, missionId: campaign.levels[0] };
  await f.controller.open(route);
  f.controller.remember({ scrollTop: 321, selectedId: 'soldier-5' });
  const before = f.controller.state.navigation.current;
  await f.controller.open({ id: 'squads', selectedId: 'squad-1' });
  const oldBack = squadBack!;
  await f.controller.open({ id: 'simulator' });
  oldBack();
  await Promise.resolve();
  assert.equal(f.controller.state.screen, 'simulator', 'closed squad callbacks cannot navigate');
  await f.controller.back();
  assert.equal(f.controller.state.screen, 'squads');
  oldBack();
  await Promise.resolve();
  assert.equal(f.controller.state.screen, 'squads', 'reopened scenes do not revive old callbacks');
  await f.controller.back();
  assert.deepEqual(f.controller.state.navigation.current, before);
  assert.equal(f.controller.state.navigation.current.route.missionId, route.missionId);
});

test('Back dismisses nested modals first, preserves root, and ignores unregistered modal callbacks', async () => {
  const f = await fixture();
  assert.equal(await f.controller.back(), 'root');
  await f.controller.navigate('armory');
  const closed: string[] = [];
  const remove = f.controller.registerModal(() => closed.push('removed'));
  remove();
  f.controller.registerModal(() => closed.push('outer'));
  f.controller.registerModal(() => closed.push('inner'));
  assert.equal(await f.controller.back(), 'modal');
  assert.equal(await f.controller.back(), 'modal');
  assert.deepEqual(closed, ['inner', 'outer']);
  assert.equal(f.controller.state.screen, 'armory');
  assert.equal(await f.controller.back(), 'back');
  assert.equal(f.controller.state.screen, 'home');
  assert.equal(await f.controller.back(), 'root');
});

test('protected mission Back delegates to session menu and results require explicit actions', async () => {
  let delegated = 0;
  const f = await fixture({ requestBack() { delegated++; } });
  await begin(f);
  await f.controller.openMission('simulate', ref());
  const first = f.missions[0];
  assert.equal(f.controller.state.navigation.current.route.id, 'deploy');
  first.onStarted!();
  assert.equal(f.controller.state.navigation.current.route.id, 'battle');
  assert.equal(await f.controller.back(), 'session');
  assert.equal(delegated, 1);
  await f.controller.navigate('home');
  assert.equal(f.controller.state.screen, 'mission');
  first.finish(victory(f));
  assert.equal(f.controller.state.navigation.current.route.id, 'results');
  assert.equal(await f.controller.back(), 'blocked');
  await f.controller.navigate('armory');
  assert.equal(f.controller.state.screen, 'results');
  first.leave();
  await Promise.resolve();
  assert.equal(f.controller.state.screen, 'results');
  await f.controller.retryMission();
  const generation = f.controller.state.navigation.generation;
  first.onStarted!(); first.leave();
  assert.equal(f.controller.state.navigation.generation, generation);
  f.missions[1].leave();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(f.controller.state.navigation.current.route.id, 'planet');
});

test('invalid mission routes and presenter writes cannot change the committed army', async () => {
  const f = await fixture();
  await begin(f);
  const before = JSON.stringify(f.store.save);
  await f.controller.open({ id: 'mission-details', planetId: 'wrong', missionId: 'wrong' });
  assert.match(f.controller.state.error!, /unavailable/);
  assert.equal(f.controller.state.navigation.current.route.id, 'planet');
  const snapshot = f.controller.state.save;
  assert.notEqual(snapshot, f.store.save);
  assert.throws(() => { snapshot.army.soldiers[0].inventory = 0; }, TypeError);
  assert.equal(JSON.stringify(f.store.save), before);
  f.controller.start();
  assert.equal(f.controller.state.screen, 'campaign', 'repeated startup must not reset navigation');
});

test('leaving deployment waits for pending checkpoint writes and closed callbacks cannot write', async () => {
  const memory = memoryCampaignStorage();
  let release: (() => void) | undefined;
  const f = await fixture({}, {
    read: () => memory.read(),
    async swap(expected, value) {
      if (release) await new Promise<void>(resolve => { release = resolve; });
      return memory.swap(expected, value);
    },
  });
  await begin(f); await f.controller.openMission('live', ref());
  const mission = f.missions[0];
  release = () => {};
  const plan = { zone: 0, zones: [{ x: 30, z: 40, radius: 2, count: 5 }] };
  const write = mission.savePlan!(plan);
  mission.leave();
  await Promise.resolve();
  assert.equal(f.controller.state.screen, 'mission');
  release!(); release = undefined;
  await write;
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(f.controller.state.screen, 'campaign');
  assert.deepEqual(f.store.save.deployment!.plan, plan);
  await assert.rejects(mission.savePlan!(plan), /checkpoint changed/);
});

test('simulator returns to its actual caller, and disposal closes once and invalidates callbacks', async () => {
  const f = await fixture();
  await f.controller.navigate('simulator');
  const back = f.simulatorBack;
  await f.controller.back();
  assert.equal(f.controller.state.screen, 'home');
  await f.controller.navigate('armory');
  back(); await Promise.resolve();
  assert.equal(f.controller.state.screen, 'armory');
  f.controller.dispose();
  const closes = f.closes;
  f.controller.dispose();
  assert.equal(f.closes, closes);
  let notifications = 0;
  f.controller.subscribe(() => { notifications++; });
  assert.equal(notifications, 0);
  assert.equal(await f.controller.back(), 'blocked');
});

test('native modals close before the battle session handles Back', async () => {
  let open = true, delegated = 0;
  const f = await fixture({
    closeModal() { if (!open) return false; open = false; return true; },
    requestBack() { delegated++; },
  });
  await begin(f); await f.controller.openMission('live', ref());
  assert.equal(await f.controller.back(), 'modal');
  assert.equal(delegated, 0);
  assert.equal(await f.controller.back(), 'session');
  assert.equal(delegated, 1);
});

test('a failed pending deployment write keeps its caller mounted instead of silently exiting', async () => {
  const memory = memoryCampaignStorage();
  let rejectWrite: ((reason: Error) => void) | undefined, fail = false;
  const f = await fixture({}, {
    read: () => memory.read(),
    async swap(expected, value) {
      if (fail) await new Promise<void>((_resolve, reject) => { rejectWrite = reject; });
      return memory.swap(expected, value);
    },
  });
  await begin(f); await f.controller.openMission('live', ref());
  const before = JSON.stringify(f.store.save), mission = f.missions[0];
  fail = true;
  const write = mission.savePlan!({ zone: 0, zones: [{ x: 10, z: 20, radius: 2, count: 5 }] });
  const rejected = assert.rejects(write, /save failed/);
  mission.leave(); await Promise.resolve();
  rejectWrite!(new Error('save failed'));
  await rejected;
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(f.controller.state.screen, 'mission');
  assert.match(f.controller.state.error!, /save failed/);
  assert.equal(JSON.stringify(f.store.save), before);
});

test('squad mount/read/change snapshots cannot mutate committed records or cached presenter state', async () => {
  let management: Parameters<NonNullable<FrontendSessions['squads']>>[2] | undefined;
  let mounted: Parameters<NonNullable<FrontendSessions['squads']>>[0] | undefined;
  const f = await fixture({ async squads(army, _back, actions) { mounted = army; management = actions; } });
  await f.controller.navigate('squads');
  const before = JSON.stringify(f.store.save), revision = f.store.save.revision;
  assert.throws(() => { mounted!.soldiers[0].name = 'Mutated'; }, TypeError);
  assert.throws(() => { management!.read().army.soldiers.pop(); }, TypeError);
  const changed = await management!.change({ type: 'create', id: 'immutable', name: 'Immutable', leader: 1 });
  assert.throws(() => { changed.army.squads[0].members.push(2); }, TypeError);
  assert.deepEqual(f.store.save.squads[0].members, [1]);
  assert.equal(f.store.save.revision, revision + 1);
  assert.equal(JSON.parse(before).army.soldiers[0].name, f.store.save.army.soldiers[0].name);
  assert.deepEqual(management!.read().army.soldiers, f.controller.state.save.army.soldiers);
});

test('squad session can consume Back without leaving its caller stack', async () => {
  let consume = true;
  const f = await fixture({ async squads() {}, requestBack() { return consume; } });
  await f.controller.navigate('armory'); await f.controller.navigate('squads');
  const generation = f.controller.state.navigation.generation;
  assert.equal(await f.controller.back(), 'session');
  assert.equal(f.controller.state.navigation.generation, generation);
  consume = false;
  assert.equal(await f.controller.back(), 'back');
  assert.equal(f.controller.state.screen, 'armory');
});

test('squad context survives nested return and reopening, explicit focus wins on fresh opens', async () => {
  let context: Parameters<NonNullable<FrontendSessions['squads']>>[3] | undefined;
  const f = await fixture({ async squads(_army, _back, _actions, view) { context = view; } });
  await f.controller.open({ id: 'squads', selectedId: 'requested' });
  assert.equal(context!.initial!.focusedId, 'requested');
  const old = context!;
  const view = { focusedId: 'changed', page: 'item' as const, viewMode: 'army' as const,
    selectedSoldiers: [1, 2], itemId: 'sniper' as const, catalogPage: 1 };
  context!.remember(view);
  view.selectedSoldiers.push(3);
  await f.controller.navigate('simulator');
  old.remember({ ...view, focusedId: 'stale' });
  await f.controller.back();
  assert.equal(context!.initial!.focusedId, 'changed', 'restored caller beats original route focus');
  assert.deepEqual(context!.initial!.selectedSoldiers, [1, 2]);
  await f.controller.back();
  await f.controller.navigate('squads');
  assert.equal(context!.initial!.focusedId, 'changed');
  await f.controller.back();
  await f.controller.open({ id: 'squads', selectedId: 'explicit' });
  assert.equal(context!.initial!.focusedId, 'explicit');
});
