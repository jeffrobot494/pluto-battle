import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { acceptMission, armoryPrice, beginCampaign, currentMission, abandonCampaign, campaignStatus, initialCampaign, playerMission, publicationIssue, setPlacement, unlockAbility } from '../src/campaign.ts';
import { CampaignStore, memoryCampaignStorage } from '../src/campaign-storage.ts';
import { parseLibrary, sampleLibrary } from '../src/content.ts';
import { defaultGameSettings, parseGameSettings } from '../src/game-settings.ts';
import { deployArmy, prepareMission, ArmyPreview } from '../src/mission.ts';
import { MissionAttempt, type AttemptRules } from '../src/mission-attempt.ts';
import { rebuildMissionReplay, type MissionReplayHeader } from '../src/mission-replay.ts';
import { ReplayRecorder } from '../src/replay.ts';
import { parseTuningDefaults } from '../src/tuning.ts';
import { UPGRADES } from '../src/upgrades.ts';

const json = (name: string) => readFileSync(`content/${name}.json`, 'utf8');
const content = {
  library: parseLibrary(readFileSync(new URL('./fixtures/campaign-library.json', import.meta.url), 'utf8')),
  settings: defaultGameSettings(),
};
const [primary, secondary] = content.library.campaigns;

test('each published campaign in the game library is valid', () => {
  const shipped = {
    library: parseLibrary(json('library')),
    settings: parseGameSettings(json('game-settings')),
    tuning: parseTuningDefaults(json('tuning-defaults')),
  };
  for (const campaign of shipped.library.campaigns.filter(campaign => campaign.published)) {
    assert.equal(publicationIssue(shipped, campaign), '', campaign.name);
  }
});

test('Armory unlocks use configured prices for affordability, deductions, and campaign spending', () => {
  const prices = { plasma: 101, smoke: 35, teleport: 0 };
  let save = beginCampaign(initialCampaign(), content, primary, 'armory-run');
  assert.equal(armoryPrice(save, 'teleport', prices), null, 'free unlocks still require a mission intermission');
  assert.throws(() => unlockAbility(save, 'teleport', prices), /cannot be purchased/);
  save = acceptMission(save, content, 'armory-run', 0, {
    outcome: 'plutonians', army: structuredClone(save.army), defeated: 0, spent: 0,
  }).next;
  assert.equal(armoryPrice(save, 'smoke'), 100, 'older settings retain default prices');
  assert.equal(armoryPrice(save, 'plasma', prices), null);
  assert.throws(() => unlockAbility(save, 'plasma', prices), /cannot be purchased/);
  save = unlockAbility(save, 'smoke', prices);
  assert.equal(save.army.credits, 65);
  assert.equal(save.run!.armorySpent, 35);
  assert.equal(armoryPrice(save, 'smoke', prices), null, 'owned abilities cannot be bought again');
  assert.throws(() => unlockAbility(save, 'smoke', prices), /cannot be purchased/);
  assert.equal(armoryPrice(save, 'teleport', prices), 0);
  save = unlockAbility(save, 'teleport', prices);
  assert.equal(save.army.credits, 65);
  assert.equal(save.run!.armorySpent, 35);
  assert.deepEqual(save.abilities, ['smoke', 'teleport']);
});

test('retry keeps the checkpoint, acceptance reconciles writes, and completed campaigns stay locked after reload', async () => {
  const memory = memoryCampaignStorage();
  const store = await CampaignStore.open(memory, content);
  await store.commit(save => beginCampaign(save, content, primary, 'first-run'));
  const duplicate = await CampaignStore.open(memory, content);
  const first = currentMission(store.save, content);
  const placement = { zone: 0, zones: [], counts: [40, 10] };
  await store.commit(save => setPlacement(save, first.run.id, first.run.index, placement));
  assert.deepEqual((await CampaignStore.open(memory, content)).save.run?.plan, placement);
  const mockResult = { outcome: 'plutonians' as const, army: { ...structuredClone(store.save.army), credits: 230 }, defeated: 16, spent: 54 };
  const accept = (save: typeof store.save) => acceptMission(save, content, 'first-run', 0, mockResult).next;
  assert.equal(store.save.army.credits, 100);
  await store.commit(accept);
  await assert.rejects(duplicate.commit(accept), /changed elsewhere/);
  await assert.rejects(store.commit(accept), /cannot be accepted/);
  await store.commit(save => unlockAbility(save, 'smoke'));
  assert.equal(store.save.army.credits, 130);

  const ambiguous = await CampaignStore.open({ read: memory.read, async swap(expected, raw) {
    await memory.swap(expected, raw);
    throw new Error('Lost acknowledgement');
  } }, content);
  await ambiguous.commit(save => acceptMission(save, content, 'first-run', 1, { ...mockResult, army: { ...save.army, credits: 240 } }).next);
  const completed = await CampaignStore.open(memory, content);
  assert.equal(completed.save.run, null);
  assert.ok(completed.save.completed.includes(primary.id));
  assert.equal(completed.save.victories?.[primary.id].levels.length, 2);
  assert.deepEqual(completed.save.equipment, ['sniper', 'rocket']);
  assert.deepEqual(completed.save.abilities, ['smoke']);
  assert.deepEqual(completed.save.army.soldiers.map(soldier => soldier.id), store.save.army.soldiers.map(soldier => soldier.id));
  assert.ok(completed.save.army.soldiers.every(soldier => soldier.level === Math.min(2, content.settings.ranks.length)));
  await assert.rejects(completed.commit(save => beginCampaign(save, content, primary, 'replay-completed')), /unavailable/);
  await completed.commit(save => beginCampaign(save, content, secondary, 'second-run'));
  assert.equal(completed.save.army.soldiers.length, secondary.army.count);
  assert.equal(completed.save.army.credits, 240);
  assert.equal(completed.save.army.soldiers[primary.army.count].id, primary.army.count + 1);
  const { level } = currentMission(completed.save, content);
  const upgrades = playerMission(level, secondary).upgrades;
  assert.ok(completed.save.equipment.every(reward => upgrades.includes(reward)));
});

function legacyCreditFixture() {
  const library = sampleLibrary(), [campaign] = library.campaigns;
  campaign.published = true;
  campaign.army.credits = 75;
  return { fixture: { library, settings: defaultGameSettings() }, campaign };
}

test('new saves get 100 credits once despite competing first starts and repeated abandonment', async () => {
  const { fixture, campaign } = legacyCreditFixture();
  const memory = memoryCampaignStorage();
  const [first, second] = await Promise.all([CampaignStore.open(memory, fixture), CampaignStore.open(memory, fixture)]);
  assert.equal(first.save.army.credits, 100);
  assert.equal(second.save.army.credits, 100);
  const starts = await Promise.allSettled([
    first.commit(save => beginCampaign(save, fixture, campaign, 'first-run')),
    second.commit(save => beginCampaign(save, fixture, campaign, 'second-run')),
  ]);
  assert.equal(starts.filter(result => result.status === 'fulfilled').length, 1);
  assert.equal(starts.filter(result => result.status === 'rejected').length, 1);

  const reopened = await CampaignStore.open(memory, fixture);
  assert.equal(currentMission(reopened.save, fixture).level.id, campaign.levels[0]);
  for (const id of ['third-run', 'fourth-run']) {
    assert.equal(reopened.save.army.credits, 100);
    await reopened.commit(abandonCampaign);
    assert.equal(reopened.save.army.credits, 100);
    await reopened.commit(save => beginCampaign(save, fixture, campaign, id));
  }
  assert.equal((await CampaignStore.open(memory, fixture)).save.army.credits, 100);
});

test('a returning player with no credits can restart from mission one without another gift', async () => {
  const { fixture, campaign } = legacyCreditFixture();
  const memory = memoryCampaignStorage();
  const store = await CampaignStore.open(memory, fixture);
  await store.commit(save => beginCampaign(save, fixture, campaign, 'first-run'));
  await store.commit(save => acceptMission(save, fixture, 'first-run', 0, {
    outcome: 'plutonians', army: { ...save.army, credits: 0 }, defeated: 1, spent: 104,
  }).next);
  await store.commit(save => setPlacement(save, 'first-run', 1, { zone: 0, zones: [], counts: [20, 10] }));

  const resumed = await CampaignStore.open(memory, fixture);
  assert.equal(currentMission(resumed.save, fixture).level.id, campaign.levels[1]);
  assert.equal(resumed.save.army.credits, 0);
  const carried = structuredClone(resumed.save.army);
  await resumed.commit(abandonCampaign);
  assert.equal(resumed.save.run, null);
  assert.deepEqual(resumed.save.army, carried);
  assert.equal(campaignStatus(resumed.save, campaign), 'Available');

  const legacy = { ...resumed.save, abandoned: [campaign.id] };
  assert.ok((await memory.swap(await memory.read(), JSON.stringify(legacy))).swapped);
  const loaded = await CampaignStore.open(memory, fixture);
  assert.equal(campaignStatus(loaded.save, campaign), 'Available');
  await loaded.commit(save => beginCampaign(save, fixture, campaign, 'second-run'));
  const { level, run } = currentMission(loaded.save, fixture);
  assert.equal(level.id, campaign.levels[0]);
  assert.equal(run.id, 'second-run');
  assert.deepEqual(run.accepted, []);
  assert.deepEqual(run.plan, { zone: 0, zones: [] });
  assert.deepEqual(loaded.save.army, carried);
  assert.deepEqual(JSON.parse((await memory.read())!).abandoned, []);
});

test('version 2 playback rebuilds deployment, refunded casts, casualties and the final ledger', async () => {
  const store = await CampaignStore.open(memoryCampaignStorage(), content);
  await store.commit(save => beginCampaign(save, content, primary, 'run'));
  const { level } = currentMission(store.save, content), army = store.save.army;
  const spawn = { counts: [46, 10], zones: [] }, settings = defaultGameSettings();
  const tuning = { reinforceDelay: 100 };
  const rules: AttemptRules = { finale: false, payout: 120, nextTruck: 1, unlocks: ['sniper', 'reinforce'] };
  const header: MissionReplayHeader = { version: 2, kind: 'mission', rules, level, army, spawn, tuning, settings, models: [],
    recordedAt: '2026-11-14T00:00:00.000Z', screen: { width: 412, height: 915 } };
  const preview = new ArmyPreview(prepareMission(level, tuning), army);
  assert.equal(preview.show(spawn), 56);
  const live = deployArmy(prepareMission(level, tuning), army, spawn);
  assert.deepEqual([...preview.records.values()].map(soldier => soldier.id), [...live.soldiers.values()].map(soldier => soldier.id));
  const attempt = new MissionAttempt(live, army, rules), recorder = new ReplayRecorder(header, live.sim);
  const { sim } = live, slot = sim.byId.get([...live.soldiers.keys()][0])!;
  const point = { x: sim.x[slot], y: sim.y[slot], z: sim.z[slot] };
  attempt.issue(UPGRADES[0], point, .6);
  assert.ok(sim.totalUpgrades > 0);
  attempt.issue(UPGRADES[7], point, .6);
  assert.equal(sim.abilities.totalCasts, 1);
  assert.equal(live.reserve.soldiers.length, 7);
  for (let tick = 0; tick < 2400 && sim.result === 'running'; tick++) { sim.step(); attempt.settle(); }
  const result = attempt.finish();
  assert.equal(result.outcome, 'plutonians');
  assert.ok(result.report!.refunds > 0);
  assert.equal(result.report!.reserve, 8);
  assert.equal(result.report!.opening + result.report!.enemyCredits + result.report!.payout - result.report!.charges + result.report!.refunds, result.report!.closing);
  assert.equal(result.report!.soldiers.reduce((sum, soldier) => sum + soldier.kills, 0), result.defeated);
  assert.strictEqual(attempt.finish(), result);
  const replay = rebuildMissionReplay(JSON.parse(JSON.stringify(recorder.finish())));
  while (replay.sim.tick < replay.player.endTick) { replay.sim.step(); replay.attempt!.settle(); }
  assert.equal(replay.player.desyncTick, null);
  assert.deepEqual(replay.attempt!.finish(), result);
});

test('mutual wipe yields a finale win and preserves the troops held in reserve', async () => {
  const store = await CampaignStore.open(memoryCampaignStorage(), content);
  await store.commit(save => beginCampaign(save, content, primary, 'run'));
  const { level } = currentMission(store.save, content), { army } = store.save;
  for (const finale of [false, true]) {
    const battle = deployArmy(prepareMission(level), army, { counts: [1, 0], zones: [] });
    const attempt = new MissionAttempt(battle, army, { finale, payout: 100, nextTruck: 1, unlocks: [] });
    const { sim } = battle;
    for (const id of sim.byId.keys()) sim.damage(id, 10000);
    sim.step();
    assert.equal(sim.mutualWipe, true);
    const result = attempt.finish();
    assert.equal(result.outcome, finale ? 'plutonians' : 'sectoids');
    assert.equal(result.report!.payout, finale ? 100 : 0);
    assert.equal(result.report!.field, 0);
    assert.equal(result.report!.reserve, army.soldiers.length - 1);
  }
});
