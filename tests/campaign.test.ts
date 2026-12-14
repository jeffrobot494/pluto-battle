import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { acceptDefeat, acceptMission, armoryPrice, decodeCampaign, initialCampaign, missionToPlay,
  battleUnlocks, publicationIssue, recruitPrice, recruitSoldiers, resetProfile, setPlacement, unlockAbility, NEW_PLAYER_SOLDIERS, type CampaignSave } from '../src/campaign.ts';
import { campaignStatus, isFinale, missionStatus, openCampaigns, playableMission, STARTER_CAMPAIGN_ID, type MissionRef } from '../src/campaign-progress.ts';
import { RECRUIT_PRICE } from '../src/armory.ts';
import { MAX_ARMY } from '../src/content.ts';
import { WEAPON_ID } from '../src/config.ts';
import { CampaignStore, memoryCampaignStorage } from '../src/campaign-storage.ts';
import { reportView, victoryView } from '../src/campaign-views.ts';
import { parseLibrary, sampleLibrary } from '../src/content.ts';
import { defaultGameSettings, parseGameSettings } from '../src/game-settings.ts';
import { deployArmy, prepareMission, ArmyPreview } from '../src/mission.ts';
import { MissionAttempt, type AttemptRules } from '../src/mission-attempt.ts';
import { rebuildMissionReplay, type MissionReplayHeader } from '../src/mission-replay.ts';
import { ReplayRecorder } from '../src/replay.ts';
import { parseTuningDefaults } from '../src/tuning.ts';
import { UPGRADES } from '../src/upgrades.ts';
import { fixtureLibrary } from '../src/catalog-fixtures.ts';

const json = (name: string) => readFileSync(`content/${name}.json`, 'utf8');
const content = {
  library: parseLibrary(readFileSync(new URL('./fixtures/campaign-library.json', import.meta.url), 'utf8')),
  settings: defaultGameSettings(),
};
const [primary, secondary] = content.library.campaigns;
const mission = (campaign: typeof primary, index: number): MissionRef => ({ campaignId: campaign.id, levelId: campaign.levels[index] });
const [first, second] = [mission(primary, 0), mission(primary, 1)], other = mission(secondary, 0);
const win = (save: CampaignSave, ref: MissionRef, credits = 50, fixture = content) => acceptMission(save, fixture, ref,
  { outcome: 'plutonians', defeated: 1, spent: 0, army: { ...structuredClone(save.army), credits: save.army.credits + credits } });
const levelOf = (ref: MissionRef) => playableMission(initialCampaign(), content.library, ref).level;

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

test('the Armory sells abilities at configured prices at any time, with no mission won', () => {
  const prices = { plasma: 101, smoke: 35, teleport: 0 };
  let save = initialCampaign();
  assert.equal(armoryPrice(save, 'smoke'), 100, 'older settings retain default prices');
  assert.equal(armoryPrice(save, 'plasma', prices), null);
  assert.throws(() => unlockAbility(save, 'plasma', prices), /cannot be purchased/);
  save = unlockAbility(save, 'smoke', prices);
  assert.equal(save.army.credits, 65);
  assert.equal(armoryPrice(save, 'smoke', prices), null, 'owned abilities cannot be bought again');
  assert.throws(() => unlockAbility(save, 'smoke', prices), /cannot be purchased/);
  assert.equal(armoryPrice(save, 'teleport', prices), 0);
  save = unlockAbility(save, 'teleport', prices);
  assert.equal(save.army.credits, 65);
  assert.deepEqual(save.abilities, ['smoke', 'teleport']);
});

test('deployments persist, acceptance reconciles writes, and completed campaigns stay locked after reload', async () => {
  const memory = memoryCampaignStorage();
  const store = await CampaignStore.open(memory, content);
  const duplicate = await CampaignStore.open(memory, content);
  const placement = { zone: 0, zones: [], counts: [40, 10] };
  await store.commit(save => setPlacement(save, first, placement));
  const reopened = (await CampaignStore.open(memory, content)).save;
  assert.deepEqual(missionToPlay(reopened, content, first).plan, placement);
  assert.deepEqual(missionToPlay(reopened, content, second).plan, { zone: 0, zones: [] }, 'another mission starts a new plan');
  const mockResult = { outcome: 'plutonians' as const, army: { ...structuredClone(store.save.army), credits: 230 }, defeated: 16, spent: 54 };
  const accept = (save: CampaignSave) => acceptMission(save, content, first, mockResult).next;
  assert.equal(store.save.army.credits, 100);
  await store.commit(accept);
  assert.equal(store.save.deployment, null, 'a won mission forgets its plan');
  await assert.rejects(duplicate.commit(accept), /changed elsewhere/);
  await assert.rejects(store.commit(accept), /cannot be accepted/);
  await store.commit(save => unlockAbility(save, 'smoke'));
  assert.equal(store.save.army.credits, 130);

  const ambiguous = await CampaignStore.open({ read: memory.read, async swap(expected, raw) {
    await memory.swap(expected, raw);
    throw new Error('Lost acknowledgement');
  } }, content);
  await ambiguous.commit(save => acceptMission(save, content, second, { ...mockResult, army: { ...save.army, credits: 240 } }).next);
  const completed = await CampaignStore.open(memory, content);
  assert.ok(completed.save.completed.includes(primary.id));
  assert.equal(campaignStatus(completed.save, content.library, primary), 'Completed');
  assert.equal(completed.save.victories?.[primary.id].levels.length, 2);
  assert.deepEqual(completed.save.equipment, ['sniper', 'rocket']);
  assert.deepEqual(completed.save.abilities, ['smoke']);
  assert.deepEqual(completed.save.army.soldiers.map(soldier => soldier.id), store.save.army.soldiers.map(soldier => soldier.id));
  assert.ok(completed.save.army.soldiers.every(soldier => soldier.level === Math.min(2, content.settings.ranks.length)));
  for (const ref of [first, second]) assert.throws(() => missionToPlay(completed.save, content, ref), /unavailable/);
  assert.equal(missionToPlay(completed.save, content, other).level.id, secondary.levels[0]);
  const unlocks = battleUnlocks(completed.save);
  assert.ok(completed.save.equipment.every(reward => unlocks.has(reward)));
});

test('new saves get 100 credits once despite competing first writes', async () => {
  const memory = memoryCampaignStorage();
  const [a, b] = await Promise.all([CampaignStore.open(memory, content), CampaignStore.open(memory, content)]);
  assert.equal(a.save.army.credits, 100);
  assert.equal(b.save.army.credits, 100);
  const writes = await Promise.allSettled([
    a.commit(save => setPlacement(save, first, { zone: 0, zones: [] })),
    b.commit(save => setPlacement(save, other, { zone: 0, zones: [] })),
  ]);
  assert.equal(writes.filter(result => result.status === 'fulfilled').length, 1);
  assert.equal((await CampaignStore.open(memory, content)).save.army.credits, 100);
});

test('saves from before free mission choice are reset, keeping only an open credit claim', async () => {
  const played = { ...initialCampaign(), version: 1, revision: 7, operation: 'old', completed: [primary.id], abandoned: [],
    army: { ...initialCampaign().army, credits: 9000 }, abilities: ['smoke'], creditClaim: { referenceId: 'order-1', amount: 50 },
    run: { id: 'old-run', campaignId: secondary.id, revision: 'stale', levelIds: secondary.levels, index: 0, plan: { zone: 0, zones: [] }, accepted: [], armorySpent: 0 } };
  const memory = memoryCampaignStorage();
  assert.ok((await memory.swap(null, JSON.stringify(played))).swapped);
  const store = await CampaignStore.open(memory, content);
  assert.deepEqual(store.save, { ...initialCampaign(), revision: 7, creditClaim: { referenceId: 'order-1', amount: 50 } });
  await store.commit(save => setPlacement(save, first, { zone: 0, zones: [] }));
  const saved = JSON.parse((await memory.read())!);
  assert.equal(saved.version, 2);
  assert.equal(saved.revision, 8);
  assert.equal('run' in saved, false);
  assert.throws(() => decodeCampaign(JSON.stringify({ ...saved, version: 3 })), /unsupported version/);
});

test('a live defeat keeps what came back, leaves the mission unwon and drops the fallen from its deployment', () => {
  const save = initialCampaign();
  const [a, b, c] = save.army.soldiers.map(soldier => soldier.id);
  save.deployment = { mission: first, plan: { zone: 0, zones: [{ x: 1, z: 1, radius: 2, count: 2, soldierIds: [a, b] }, { x: 3, z: 3, radius: 2, count: 1, soldierIds: [c] },
    { x: 5, z: 5, radius: 2, count: 4 }] } };
  const army = { ...structuredClone(save.army), soldiers: save.army.soldiers.filter(soldier => soldier.id !== b && soldier.id !== c), credits: 42 };
  const next = acceptDefeat(save, content, first, { outcome: 'sectoids', army, defeated: 3, spent: 88 });
  assert.equal(next.army.credits, 42);
  assert.equal(next.army.soldiers.length, save.army.soldiers.length - 2);
  assert.equal(missionStatus(next, first), 'Ready');
  assert.deepEqual(next.progress, {});
  assert.deepEqual(next.deployment!.plan.zones, [{ x: 1, z: 1, radius: 2, count: 1, soldierIds: [a] }, { x: 5, z: 5, radius: 2, count: 4 }]);
  assert.throws(() => acceptDefeat(save, content, first, { outcome: 'plutonians', army, defeated: 3, spent: 0 }), /cannot be accepted/);
});

test('recruits cost credits and get fresh ids', () => {
  const save = initialCampaign();
  assert.equal(recruitPrice(save, 10, content.settings), 10 * RECRUIT_PRICE);
  for (const count of [0, -1, 1.5, 11]) assert.equal(recruitPrice(save, count, content.settings), null, String(count));
  const bought = recruitSoldiers(save, 3, content.settings);
  assert.equal(bought.army.credits, save.army.credits - 3 * RECRUIT_PRICE);
  assert.deepEqual(bought.army.soldiers.slice(-3).map(soldier => soldier.id), [101, 102, 103]);
  assert.equal(bought.nextSoldier, 104);
  const cheap = { ...content.settings, recruitPrice: 0 };
  assert.equal(recruitPrice(save, MAX_ARMY - save.army.soldiers.length, cheap), 0);
  assert.equal(recruitPrice(save, MAX_ARMY - save.army.soldiers.length + 1, cheap), null);
  assert.equal(parseGameSettings(JSON.stringify({ ...defaultGameSettings(), recruitPrice: 4 })).recruitPrice, 4);
  assert.throws(() => parseGameSettings(JSON.stringify({ ...defaultGameSettings(), recruitPrice: -1 })), /recruit price/);
});

test('missions from different campaigns can be mixed in any order; each campaign completes on its own last mission', async () => {
  const store = await CampaignStore.open(memoryCampaignStorage(), content);
  await store.commit(save => recruitSoldiers(save, 5, content.settings));
  assert.equal(campaignStatus(store.save, content.library, primary), 'Available');
  assert.equal(isFinale(store.save, primary, second.levelId), false);
  await store.commit(save => win(save, second).next);
  assert.equal(campaignStatus(store.save, content.library, primary), 'In progress');
  assert.equal(missionStatus(store.save, second), 'Completed');
  assert.throws(() => missionToPlay(store.save, content, second), /unavailable/, 'a won mission cannot be played again');
  // A mission from another campaign, between the two of the first.
  const elsewhere = win(store.save, other);
  assert.ok(elsewhere.victory, 'a one-mission campaign is won by its only mission');
  await store.commit(() => elsewhere.next);
  await store.commit(save => unlockAbility(save, 'smoke'));
  assert.equal(isFinale(store.save, primary, first.levelId), true);
  const last = win(store.save, first);
  assert.equal(last.victory!.campaign.id, primary.id);
  assert.deepEqual(last.victory!.accepted.map(level => level.id), [second.levelId, first.levelId]);
  await store.commit(() => last.next);
  assert.deepEqual(store.save.completed, [secondary.id, primary.id]);
  assert.deepEqual(store.save.abilities, ['smoke']);
  assert.ok(store.save.equipment.includes('sniper'));
  assert.ok(store.save.army.soldiers.some(soldier => soldier.id > NEW_PLAYER_SOLDIERS));
  assert.deepEqual(decodeCampaign(JSON.stringify(store.save)), store.save, 'progress survives a reload');
  const bad = { ...store.save, progress: { [primary.id]: { won: [{ id: 3 }] } } };
  assert.throws(() => decodeCampaign(JSON.stringify(bad)), /could not be read/);
});

test('winning a campaign pays its credit reward once, on its last unwon mission', () => {
  const rewarded = { ...primary, creditReward: 250 };
  const fixture = { ...content, library: { ...content.library, campaigns: [rewarded, secondary] } };
  const opening = win(initialCampaign(), first, 50, fixture);
  assert.equal(opening.victory, undefined);
  const before = opening.next.army.credits;
  const last = win(opening.next, second, 50, fixture);
  assert.equal(last.next.army.credits, before + 50 + 250);
  assert.equal(last.victory!.creditReward, 250);
  // A3: campaign victory carries its own minimize control, which is not an action: only Return navigates.
  const victory = victoryView(last.victory!, 10, last.next.army.credits);
  assert.match(victory, /<section class="campaign-page victory-page"><button type="button" class="result-minimize" data-minimize aria-label="Minimize campaign victory"/);
  assert.equal(victory.match(/<button/g)!.length, 2);
  assert.ok(parseLibrary(JSON.stringify({ ...fixture.library })).campaigns[0].creditReward === 250);
  assert.throws(() => parseLibrary(JSON.stringify({ ...fixture.library, campaigns: [{ ...rewarded, creditReward: -1 }] })), /could not be read/);
});

test('campaign victory tells newly unlocked equipment from rewards already owned, and marks only the equipment award (A4)', () => {
  const rewarded = { ...primary, rewards: ['sniper', 'rocket'], creditReward: 100 };
  const fixture = { ...content, library: { ...content.library, campaigns: [rewarded, secondary] } };
  const owning = { ...initialCampaign(), equipment: ['rocket'] };
  const last = win(win(owning, first, 50, fixture).next, second, 50, fixture);
  assert.deepEqual(last.victory!.unlocked, ['sniper']);
  assert.deepEqual(last.next.equipment, ['rocket', 'sniper']);
  const view = victoryView(last.victory!, 10, last.next.army.credits);
  assert.match(view, /<section class="campaign-block campaign-award campaign-unlock" data-new-equipment="1"><h2>Equipment unlocked<\/h2>/);
  assert.equal(view.match(/campaign-unlock/g)!.length, 1, 'the credit award is not a sheen target');
  assert.match(view, /<span class="campaign-owned"><strong[^>]*>.*Rocket.*<\/strong><small>already owned<\/small><\/span>/);
  const allOwned = win(win({ ...initialCampaign(), equipment: ['sniper', 'rocket'] }, first, 50, fixture).next, second, 50, fixture);
  assert.deepEqual(allOwned.victory!.unlocked, []);
  assert.match(victoryView(allOwned.victory!, 10, 0), /data-new-equipment="0"><h2>Equipment reward<\/h2>/);
});

test('reset profile returns a played save to a new player, keeping only an open credit claim', async () => {
  const memory = memoryCampaignStorage();
  const store = await CampaignStore.open(memory, content);
  await store.commit(save => win(save, first).next);
  await store.commit(save => ({ ...save, completed: [primary.id], abilities: ['smoke'], army: { ...save.army, credits: 9000 },
    creditClaim: { referenceId: 'order-1', amount: 5000 } }));
  const revision = store.save.revision;
  await store.commit(save => resetProfile(save, content.settings));
  const fresh = initialCampaign(content.settings), reopened = (await CampaignStore.open(memory, content)).save;
  assert.equal(reopened.revision, revision + 1);
  assert.deepEqual([reopened.completed, reopened.abilities, reopened.equipment, reopened.progress], [[], [], [], {}]);
  assert.equal(reopened.army.credits, fresh.army.credits);
  assert.equal(reopened.army.soldiers.length, NEW_PLAYER_SOLDIERS);
  assert.deepEqual(reopened.army.soldiers, fresh.army.soldiers);
  assert.deepEqual(reopened.creditClaim, { referenceId: 'order-1', amount: 5000 });
  assert.equal(resetProfile(fresh).creditClaim, undefined);
});

test('version 2 playback rebuilds deployment, refunded casts, casualties and the final ledger', async () => {
  const store = await CampaignStore.open(memoryCampaignStorage(), content);
  // The ledger below is sized for the campaign's own troop count, not the whole starting army.
  const level = levelOf(first);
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
  const level = levelOf(first), { army } = store.save;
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
  const level = levelOf(first), { army } = store.save;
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
  assert.equal(result.report!.deaths, 1, 'only the soldier killed in battle is a death');
  assert.equal(result.report!.leftBehind, 4, 'soldiers abandoned on retreat are disclosed separately');
  assert.equal(result.report!.payout, 0);
  assert.equal(result.report!.soldiers.filter(soldier => soldier.status === 'Left behind').length, 4);
  assert.equal(result.report!.soldiers.filter(soldier => soldier.status === 'Fallen').length, 1);
  assert.strictEqual(attempt.retreat(), result);
});

test('mission results lead with kills, actual Plutonian deaths and the signed credit change', async () => {
  const store = await CampaignStore.open(memoryCampaignStorage(), content);
  const level = levelOf(first), { army } = store.save;
  const battle = deployArmy(prepareMission(level), army, { counts: [3, 0], zones: [] });
  const attempt = new MissionAttempt(battle, army, { finale: false, payout: 100, nextTruck: 1, unlocks: [] });
  const { sim } = battle, [beamed, fallen] = battle.soldiers.keys();
  sim.tuning.speed = 0;
  const slot = sim.byId.get(beamed)!;
  for (const other of battle.soldiers.keys()) if (other !== beamed) sim.x[sim.byId.get(other)!] += 5;
  sim.queue({ type: 'ability', ability: 'teleport', teams: 1, x: sim.x[slot], z: sim.z[slot], radius: 0.4 }); sim.flushCommands();
  for (let tick = 0; tick < 600 && !sim.abilities.evacuated.length; tick++) sim.step();
  assert.equal(sim.abilities.evacuated.length, 1);
  sim.damage(fallen, 10000);
  for (let i = 0; i < sim.used; i++) if (sim.team[i] === 1) sim.damage(sim.id[i], 10000);
  for (let tick = 0; tick < 600 && sim.result === 'running'; tick++) { sim.step(); attempt.settle(); }
  const result = attempt.finish(), report = result.report!;
  assert.equal(result.outcome, 'plutonians');
  assert.equal(report.deaths, 1, 'evacuees and the reserve are not deaths');
  assert.equal(report.leftBehind, 0);
  assert.equal(report.evacuated, 1);
  assert.ok(result.defeated > 0);
  // The value's text, with the credit symbol (an SVG after the number) written as " cr".
  const stat = (html: string, name: string) => html.match(new RegExp(`data-stat="${name}"[^>]*><dt>[^<]*</dt><dd>(.*?)</dd>`))?.[1].replace(/<svg class="credit-symbol".*?<\/svg>/g, ' cr').replace(/<[^>]+>/g, '');
  const view = (closing: number) => reportView({ ...result, report: { ...report, closing } }, 'Level 1', false, 'live');
  const html = view(report.opening + 120);
  assert.ok(html.indexOf('report-stats') < html.indexOf('report-section'), 'the stats come before both expanders');
  // A3: the card's first child is its labeled minimize button, which is not one of the report actions.
  assert.match(html, /^<section class="campaign-page report-page report-live won"><button type="button" class="result-minimize" data-minimize aria-label="Minimize results" title="Minimize results">/);
  assert.equal(html.match(/data-minimize[^>]*data-report-action|data-report-action[^>]*data-minimize/), null);
  assert.equal(stat(html, 'kills'), result.defeated.toLocaleString());
  assert.equal(stat(html, 'deaths'), '1');
  assert.equal(stat(html, 'credits'), '+120 cr');
  assert.equal(stat(view(report.opening - 40), 'credits'), '−40 cr');
  assert.equal(stat(view(report.opening), 'credits'), '0 cr');
  assert.match(view(report.opening - 40), /data-change="loss"/);
  assert.match(view(report.opening), /data-change="even"/);
  assert.equal(stat(reportView(result, 'Level 1', false, 'simulate'), 'credits'), (d => `${d > 0 ? '+' : d < 0 ? '−' : ''}${Math.abs(d).toLocaleString()} cr`)(report.closing - report.opening));
});

test('until the starter campaign is won, every other campaign is locked', () => {
  const starter = { ...primary, id: STARTER_CAMPAIGN_ID };
  const library = { ...content.library, campaigns: [starter, secondary] };
  const save = initialCampaign();
  assert.equal(campaignStatus(save, library, starter), 'Available');
  assert.equal(campaignStatus(save, library, secondary), 'Locked');
  assert.deepEqual(openCampaigns(save, library).map(c => c.id), [STARTER_CAMPAIGN_ID]);
  assert.throws(() => playableMission(save, library, { campaignId: secondary.id, levelId: secondary.levels[0] }), /unavailable/);
  const won = { ...save, completed: [STARTER_CAMPAIGN_ID] };
  assert.equal(campaignStatus(won, library, secondary), 'Available');
  assert.equal(playableMission(won, library, { campaignId: secondary.id, levelId: secondary.levels[0] }).campaign.id, secondary.id);
  // Without a playable starter (unpublished or deleted), nothing is locked.
  const unpublished = { ...library, campaigns: [{ ...starter, published: false }, secondary] };
  assert.equal(campaignStatus(save, unpublished, secondary), 'Available');
});

// ---- Capture of a two-site starter (plan §7 D1), on the shipped library with the isolated two-site test catalog. ----
const shippedContent = () => ({ library: parseLibrary(json('library')), settings: defaultGameSettings() });
const winLive = (save: CampaignSave, fixture: ReturnType<typeof shippedContent>, ref: MissionRef) => acceptMission(save, fixture, ref,
  { outcome: 'plutonians', defeated: 1, spent: 0, army: { ...structuredClone(save.army), credits: save.army.credits + 7 } });

test('a two-site Epsilon IV captures only on its second distinct win, in either order, exactly once', () => {
  const shipped = shippedContent(), fixture = { ...shipped, library: fixtureLibrary(shipped.library, 'epsilon-two-site') };
  const starter = fixture.library.campaigns.find(campaign => campaign.id === STARTER_CAMPAIGN_ID)!;
  assert.equal(starter.levels.length, 2, 'test catalog: two sites');
  for (const order of [[0, 1], [1, 0]]) {
    const [firstSite, secondSite] = order.map(index => ({ campaignId: starter.id, levelId: starter.levels[index] }));
    const opening = winLive(initialCampaign(), fixture, firstSite);
    assert.equal(opening.victory, undefined, 'no capture on the first site');
    assert.deepEqual([opening.next.completed, opening.next.equipment], [[], []], 'no sniper');
    assert.equal(opening.next.army.credits, initialCampaign().army.credits + 7, 'only the mission outcome');
    assert.equal(opening.next.incomeByCampaign, undefined, 'no income');
    assert.deepEqual(openCampaigns(opening.next, fixture.library).map(campaign => campaign.id), [STARTER_CAMPAIGN_ID], 'other worlds stay locked');
    const capture = winLive(opening.next, fixture, secondSite);
    assert.equal(capture.victory!.creditReward, 30);
    assert.deepEqual(capture.victory!.unlocked, ['sniper']);
    assert.deepEqual(capture.next.completed, [STARTER_CAMPAIGN_ID]);
    assert.equal(capture.next.army.credits, opening.next.army.credits + 7 + 30);
    assert.equal(openCampaigns(capture.next, fixture.library).length, fixture.library.campaigns.filter(c => c.published !== false && c.levels.length).length);
    assert.throws(() => winLive(capture.next, fixture, secondSite), /cannot be accepted/, 'a repeat completion grants nothing');
    assert.throws(() => winLive(capture.next, fixture, firstSite), /cannot be accepted/);
  }
});

test('a save that captured the one-site Epsilon IV keeps its capture when a second site is added later', () => {
  // The one-site version as published at the planning snapshot (whatever the shipped catalog holds now).
  const shipped = shippedContent(), starter = shipped.library.campaigns.find(campaign => campaign.id === STARTER_CAMPAIGN_ID)!;
  starter.levels = starter.levels.slice(0, 1);
  const captured = winLive(initialCampaign(), shipped, { campaignId: starter.id, levelId: starter.levels[0] });
  assert.ok(captured.victory);
  const save = captured.next, grown = { ...shipped, library: fixtureLibrary(shipped.library, 'epsilon-two-site') };
  const added = { campaignId: starter.id, levelId: grown.library.campaigns.find(c => c.id === starter.id)!.levels[1] };
  const reread = decodeCampaign(JSON.stringify({ ...save, revision: 1 }));
  assert.equal(campaignStatus(reread, grown.library, grown.library.campaigns.find(c => c.id === starter.id)!), 'Completed', 'stays captured');
  assert.equal(openCampaigns(reread, grown.library).length, openCampaigns(save, shipped.library).length, 'nothing re-locks');
  assert.equal(isFinale(reread, grown.library.campaigns.find(c => c.id === starter.id)!, added.levelId), false, 'no second finale');
  // The new site is an ordinary ready mission on a captured planet: playable, its own payout only, no capture again.
  assert.equal(missionStatus(reread, added), 'Ready');
  assert.equal(playableMission(reread, grown.library, added).finale, false);
  const extra = winLive(reread, grown, added);
  assert.equal(extra.victory, undefined);
  assert.equal(extra.next.army.credits, reread.army.credits + 7);
  assert.deepEqual(extra.next.completed, [STARTER_CAMPAIGN_ID]);
  assert.deepEqual(extra.next.equipment, reread.equipment);
});
