import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { acceptMission, beginCampaign, currentMission, abandonCampaign, playerMission, publicationIssue, setPlacement, unlockAbility } from '../src/campaign.ts';
import { CampaignStore, memoryCampaignStorage } from '../src/campaign-storage.ts';
import { parseLibrary } from '../src/content.ts';
import { defaultGameSettings, parseGameSettings } from '../src/game-settings.ts';
import { deployArmy, prepareMission, ArmyPreview } from '../src/mission.ts';
import { MissionAttempt, type AttemptRules } from '../src/mission-attempt.ts';
import { rebuildMissionReplay, type MissionReplayHeader } from '../src/mission-replay.ts';
import { ReplayRecorder } from '../src/replay.ts';
import { parseTuningDefaults } from '../src/tuning.ts';
import { UPGRADES } from '../src/upgrades.ts';

const json = (name: string) => readFileSync(`content/${name}.json`, 'utf8');
const content = { library: parseLibrary(json('library')), settings: parseGameSettings(json('game-settings')), tuning: parseTuningDefaults(json('tuning-defaults')) };
const vesper = content.library.campaigns.find(campaign => campaign.id === 'vesper-prime')!;

test('published campaigns have valid starting positions and their rewards can be used on another planet', () => {
  const published = content.library.campaigns.filter(campaign => campaign.published);
  assert.ok(published.length > 1);
  for (const campaign of published) {
    assert.equal(publicationIssue(content, campaign), '', campaign.name);
    for (const reward of campaign.rewards ?? []) assert.ok(published.some(other => other !== campaign
      && other.levels.some(id => playerMission(content.library.levels.find(level => level.id === id)!, other).upgrades.includes(reward))));
  }
});

test('retry keeps the checkpoint, acceptance reconciles writes, and campaign locks survive reload', async () => {
  const memory = memoryCampaignStorage();
  const store = await CampaignStore.open(memory, content);
  await store.commit(save => beginCampaign(save, content, vesper, 'first-run'));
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
  assert.ok(completed.save.completed.includes(vesper.id));
  assert.equal(completed.save.victories?.[vesper.id].levels.length, 2);
  assert.deepEqual(completed.save.equipment, ['sniper', 'rocket']);
  assert.deepEqual(completed.save.abilities, ['smoke']);
  assert.deepEqual(completed.save.army.soldiers.map(soldier => soldier.id), store.save.army.soldiers.map(soldier => soldier.id));
  assert.ok(completed.save.army.soldiers.every(soldier => soldier.level === Math.min(2, content.settings.ranks.length)));
  const zenovia = content.library.campaigns.find(campaign => campaign.planet === 'Zenovia IV')!;
  await completed.commit(save => beginCampaign(save, content, zenovia, 'second-run'));
  assert.equal(completed.save.army.soldiers.length, zenovia.army.count);
  assert.equal(completed.save.army.credits, 240 + zenovia.army.credits);
  assert.equal(completed.save.army.soldiers[vesper.army.count].id, vesper.army.count + 1);
  await completed.commit(abandonCampaign);
  const abandoned = await CampaignStore.open(memory, content);
  assert.ok(abandoned.save.abandoned.includes(zenovia.id));
  await assert.rejects(abandoned.commit(save => beginCampaign(save, content, zenovia, 'third-run')), /unavailable/);
});

test('version 2 playback rebuilds deployment, refunded casts, casualties and the final ledger', async () => {
  const store = await CampaignStore.open(memoryCampaignStorage(), content);
  await store.commit(save => beginCampaign(save, content, vesper, 'run'));
  const { level } = currentMission(store.save, content), army = store.save.army;
  const spawn = { counts: [46, 10], zones: [] }, settings = defaultGameSettings();
  const tuning = { ...content.tuning, reinforceDelay: 100 };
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
  assert.match(attempt.issue(UPGRADES[0], point, .6), /upgraded/);
  assert.match(attempt.issue(UPGRADES[7], point, .6), /inbound/);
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
  await store.commit(save => beginCampaign(save, content, vesper, 'run'));
  const { level } = currentMission(store.save, content), { army } = store.save;
  for (const finale of [false, true]) {
    const battle = deployArmy(prepareMission(level, content.tuning), army, { counts: [1, 0], zones: [] });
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
