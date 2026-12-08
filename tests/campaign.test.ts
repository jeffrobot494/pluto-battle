import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { acceptDefeat, acceptMission, armoryPrice, beginCampaign, chooseMission, currentMission, abandonCampaign, campaignStatus, decodeCampaign, initialCampaign,
  battleUnlocks, publicationIssue, wonLevels, recruitPrice, recruitSoldiers, resetProfile, setPlacement, unlockAbility, NEW_PLAYER_SOLDIERS } from '../src/campaign.ts';
import { RECRUIT_PRICE } from '../src/armory.ts';
import { MAX_ARMY } from '../src/content.ts';
import { WEAPON_ID } from '../src/config.ts';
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
  const unlocks = battleUnlocks(completed.save);
  assert.ok(completed.save.equipment.every(reward => unlocks.has(reward)));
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
  // The ledger below is sized for the campaign's own troop count, not the whole starting army.
  const { level } = currentMission(store.save, content);
  const army = { ...store.save.army, soldiers: store.save.army.soldiers.slice(0, primary.army.count) };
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

test('a retreat loses every soldier on the field and keeps the reserve, the credits left and kill rewards', async () => {
  const store = await CampaignStore.open(memoryCampaignStorage(), content);
  await store.commit(save => beginCampaign(save, content, primary, 'run'));
  const { level } = currentMission(store.save, content), { army } = store.save;
  const battle = deployArmy(prepareMission(level), army, { counts: [5, 0], zones: [] });
  const attempt = new MissionAttempt(battle, army, { finale: false, payout: 100, nextTruck: 1, unlocks: [] });
  const { sim } = battle, [fallen] = battle.soldiers.keys();
  sim.damage(fallen, 10000);
  sim.step(); attempt.settle();
  assert.equal(sim.result, 'running');
  const result = attempt.retreat();
  assert.equal(result.outcome, 'sectoids');
  assert.equal(result.army.soldiers.length, army.soldiers.length - 5, 'all five deployed soldiers are gone');
  const deployed = new Set([...battle.soldiers.values()].map(soldier => soldier.id));
  assert.ok(result.army.soldiers.every(soldier => !deployed.has(soldier.id)));
  assert.equal(result.army.credits, army.credits + result.report!.enemyCredits - result.spent);
  assert.equal(result.report!.field, 0);
  assert.equal(result.report!.casualties, 5);
  assert.equal(result.report!.payout, 0);
  assert.equal(result.report!.soldiers.filter(soldier => soldier.status === 'Left behind').length, 4);
  assert.equal(result.report!.soldiers.filter(soldier => soldier.status === 'Fallen').length, 1);
  assert.strictEqual(attempt.retreat(), result);
});

test('a live defeat keeps what came back, leaves the mission unwon and drops the fallen from its deployment', async () => {
  const store = await CampaignStore.open(memoryCampaignStorage(), content);
  await store.commit(save => beginCampaign(save, content, primary, 'run'));
  const save = structuredClone(store.save), run = save.run!;
  const [a, b, c] = save.army.soldiers.map(soldier => soldier.id);
  run.plan = { zone: 0, zones: [{ x: 1, z: 1, radius: 2, count: 2, soldierIds: [a, b] }, { x: 3, z: 3, radius: 2, count: 1, soldierIds: [c] },
    { x: 5, z: 5, radius: 2, count: 4 }] };
  const army = { ...structuredClone(save.army), soldiers: save.army.soldiers.filter(soldier => soldier.id !== b && soldier.id !== c), credits: 42 };
  const next = acceptDefeat(save, content, run.id, run.index, { outcome: 'sectoids', army, defeated: 3, spent: 88 });
  assert.equal(next.army.credits, 42);
  assert.equal(next.army.soldiers.length, save.army.soldiers.length - 2);
  assert.equal(next.run!.index, run.index);
  assert.deepEqual(next.run!.accepted, []);
  assert.deepEqual(next.run!.plan.zones, [{ x: 1, z: 1, radius: 2, count: 1, soldierIds: [a] }, { x: 5, z: 5, radius: 2, count: 4 }]);
  assert.throws(() => acceptDefeat(save, content, run.id, run.index, { outcome: 'plutonians', army, defeated: 3, spent: 0 }), /cannot be accepted/);
});

test('starting a campaign never adds soldiers, and an empty army cannot start one', () => {
  const big = { ...structuredClone(primary), army: { ...primary.army, count: 300 } };
  const fixture = { ...content, library: { ...content.library, campaigns: [big, secondary] } };
  const save = recruitSoldiers(initialCampaign(), 1, content.settings);
  const started = beginCampaign(save, fixture, big, 'run');
  assert.deepEqual(started.army, save.army);
  assert.equal(started.nextSoldier, save.nextSoldier);
  const empty = { ...initialCampaign(), army: { ...initialCampaign().army, soldiers: [] } };
  assert.throws(() => beginCampaign(empty, content, primary, 'run'), /Recruit soldiers/);
});

test('recruits cost credits, get fresh ids, and count toward a running campaign', () => {
  const save = initialCampaign();
  assert.equal(recruitPrice(save, 10, content.settings), 10 * RECRUIT_PRICE);
  for (const count of [0, -1, 1.5, 11]) assert.equal(recruitPrice(save, count, content.settings), null, String(count));
  const bought = recruitSoldiers(save, 3, content.settings);
  assert.equal(bought.army.credits, save.army.credits - 3 * RECRUIT_PRICE);
  assert.deepEqual(bought.army.soldiers.slice(-3).map(soldier => soldier.id), [101, 102, 103]);
  assert.equal(bought.nextSoldier, 104);
  assert.equal(bought.run, null);
  const running = beginCampaign(save, content, primary, 'run');
  assert.equal(recruitSoldiers(running, 2, content.settings).run!.armorySpent, 2 * RECRUIT_PRICE);
  const cheap = { ...content.settings, recruitPrice: 0 };
  assert.equal(recruitPrice(save, MAX_ARMY - save.army.soldiers.length, cheap), 0);
  assert.equal(recruitPrice(save, MAX_ARMY - save.army.soldiers.length + 1, cheap), null);
  assert.equal(parseGameSettings(JSON.stringify({ ...defaultGameSettings(), recruitPrice: 4 })).recruitPrice, 4);
  assert.throws(() => parseGameSettings(JSON.stringify({ ...defaultGameSettings(), recruitPrice: -1 })), /recruit price/);
});

test('survivors, recruits, equipment, abilities and credits carry into the next campaign', async () => {
  const store = await CampaignStore.open(memoryCampaignStorage(), content);
  await store.commit(save => recruitSoldiers(save, 5, content.settings));
  await store.commit(save => beginCampaign(save, content, primary, 'first'));
  for (let index = 0; index < primary.levels.length; index++) {
    await store.commit(save => acceptMission(save, content, 'first', index, { outcome: 'plutonians', defeated: 1, spent: 0,
      army: { ...save.army, soldiers: save.army.soldiers.slice(1), credits: save.army.credits + 200 } }).next);
    if (index === 0) await store.commit(save => unlockAbility(save, 'smoke'));
  }
  assert.equal(store.save.run, null);
  const carried = structuredClone(store.save);
  assert.equal(carried.army.soldiers.length, 103);
  await store.commit(save => beginCampaign(save, content, secondary, 'second'));
  assert.deepEqual(store.save.army, carried.army);
  assert.deepEqual(store.save.equipment, carried.equipment);
  assert.deepEqual(store.save.abilities, ['smoke']);
  assert.ok(carried.equipment.includes('sniper'));
  assert.ok(carried.army.soldiers.some(soldier => soldier.id > NEW_PLAYER_SOLDIERS));
});

test('missions can be played in any order; the last one won is the finale', async () => {
  const store = await CampaignStore.open(memoryCampaignStorage(), content);
  await store.commit(save => beginCampaign(save, content, primary, 'any'));
  const win = (index: number) => store.commit(save => acceptMission(save, content, 'any', index, { outcome: 'plutonians', defeated: 1, spent: 0,
    army: { ...save.army, credits: save.army.credits + 50 } }).next);
  // Choosing the second level first resets its deployment plan and points the run at it.
  await store.commit(save => chooseMission(save, 'any', 1));
  assert.equal(store.save.run!.index, 1);
  assert.equal(currentMission(store.save, content).level.id, primary.levels[1]);
  assert.equal(currentMission(store.save, content).finale, false);
  assert.throws(() => acceptMission(store.save, content, 'any', 0, { outcome: 'plutonians', defeated: 0, spent: 0, army: store.save.army }), /cannot be accepted/);
  await win(1);
  // The run moves to the one mission left, which is now the finale; a won mission cannot be chosen again.
  assert.deepEqual([...wonLevels(store.save.run!)], [1]);
  assert.equal(store.save.run!.index, 0);
  assert.equal(currentMission(store.save, content).finale, true);
  assert.throws(() => chooseMission(store.save, 'any', 1), /unavailable/);
  assert.throws(() => chooseMission(store.save, 'any', 2), /unavailable/);
  assert.notEqual(armoryPrice(store.save, 'smoke'), null, 'The Armory opens after any first win.');
  // An out-of-order run survives a reload.
  assert.deepEqual(decodeCampaign(JSON.stringify(store.save)).run, store.save.run);
  const bad = structuredClone(store.save); bad.run!.index = 1;
  assert.throws(() => decodeCampaign(JSON.stringify(bad)), /could not be read/);
  await win(0);
  assert.equal(store.save.run, null);
  assert.deepEqual(store.save.completed, [primary.id]);
  assert.deepEqual(store.save.victories![primary.id].levels.map(level => level.index), [1, 0]);
});

test('winning a campaign pays its credit reward once, on the finale', () => {
  const rewarded = { ...primary, creditReward: 250 };
  const fixture = { ...content, library: { ...content.library, campaigns: [rewarded, secondary] } };
  const win = (save: ReturnType<typeof initialCampaign>, index: number) => acceptMission(save, fixture, 'reward', index,
    { outcome: 'plutonians', defeated: 1, spent: 0, army: { ...save.army, credits: save.army.credits + 50 } });
  const first = win(beginCampaign(initialCampaign(), fixture, rewarded, 'reward'), 0);
  assert.equal(first.victory, undefined);
  const before = first.next.army.credits;
  const last = win(first.next, 1);
  assert.equal(last.next.army.credits, before + 50 + 250);
  assert.equal(last.victory!.creditReward, 250);
  assert.ok(parseLibrary(JSON.stringify({ ...fixture.library })).campaigns[0].creditReward === 250);
  assert.throws(() => parseLibrary(JSON.stringify({ ...fixture.library, campaigns: [{ ...rewarded, creditReward: -1 }] })), /could not be read/);
});

test('runs saved before any-order play still read: their won levels are the first ones', () => {
  const save = acceptMission(beginCampaign(initialCampaign(), content, primary, 'old'), content, 'old', 0,
    { outcome: 'plutonians', defeated: 1, spent: 0, army: initialCampaign().army }).next;
  for (const level of save.run!.accepted) delete level.index;
  const decoded = decodeCampaign(JSON.stringify({ ...save, revision: 1 }));
  assert.deepEqual([...wonLevels(decoded.run!)], [0]);
  assert.equal(decoded.run!.index, 1);
});

test('reset profile returns a played save to a new player, keeping only an open credit claim', async () => {
  const { fixture, campaign } = legacyCreditFixture();
  const memory = memoryCampaignStorage();
  const store = await CampaignStore.open(memory, fixture);
  await store.commit(save => beginCampaign(save, fixture, campaign, 'played-run'));
  await store.commit(save => ({ ...save, completed: [campaign.id], abilities: ['smoke'], army: { ...save.army, credits: 9000 },
    creditClaim: { referenceId: 'order-1', amount: 5000 } }));
  const revision = store.save.revision;
  await store.commit(save => resetProfile(save, fixture.settings));
  const fresh = initialCampaign(fixture.settings), reopened = (await CampaignStore.open(memory, fixture)).save;
  assert.equal(reopened.revision, revision + 1);
  assert.equal(reopened.run, null);
  assert.deepEqual([reopened.completed, reopened.abilities, reopened.equipment], [[], [], []]);
  assert.equal(reopened.army.credits, fresh.army.credits);
  assert.equal(reopened.army.soldiers.length, NEW_PLAYER_SOLDIERS);
  assert.deepEqual(reopened.army.soldiers, fresh.army.soldiers);
  assert.deepEqual(reopened.creditClaim, { referenceId: 'order-1', amount: 5000 });
  assert.equal(resetProfile(fresh).creditClaim, undefined);
});
