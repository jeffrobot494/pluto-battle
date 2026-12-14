/** Captured-planet income (plan §7 D1–D3): rates, save records, settlement, capture and failure rules. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { acceptMission, decodeCampaign, initialCampaign, resetProfile, type CampaignContent, type CampaignSave } from '../src/campaign.ts';
import { CampaignStore, memoryCampaignStorage, type CampaignStorage } from '../src/campaign-storage.ts';
import { DEFAULT_CREDITS_PER_HOUR, DEFAULT_RECRUITS_PER_HOUR, MAX_ARMY, MAX_CREDITS_PER_HOUR, MAX_RECRUITS_PER_HOUR, makeCampaign, parseLibrary, type Library } from '../src/content.ts';
import { FrontendController, type FrontendSessions, type MissionSession } from '../src/frontend-controller.ts';
import { defaultGameSettings } from '../src/game-settings.ts';
import { HOUR_MS, INCOME_CATCH_UP_HOURS, campaignRates, empireRates, incomeOverview, ownedRates, settleIncome, startIncome, type IncomeClock } from '../src/income.ts';
import type { MissionResult } from '../src/mission.ts';

const base = parseLibrary(readFileSync(new URL('./fixtures/campaign-library.json', import.meta.url), 'utf8'));
/** A (Test Planet A, two sites) pays 10 cr + 1; B (Test Planet B, one site) pays 20 cr + 2 and a 25 cr capture grant. */
function library(): Library {
  const copy = structuredClone(base);
  Object.assign(copy.campaigns[0], { creditsPerHour: 10, recruitsPerHour: 1 });
  Object.assign(copy.campaigns[1], { creditsPerHour: 20, recruitsPerHour: 2, creditReward: 25 });
  return copy;
}
const content: CampaignContent = { library: library(), settings: defaultGameSettings() };
const [A, B] = content.library.campaigns.map(campaign => campaign.id);
const at = (hours: number, minutes = 0, seconds = 0) => Date.UTC(2026, 11, 13, hours, minutes, seconds);
/** A save that has captured `id`s (as a capture save would leave it) with income started at the given times. */
function captured(...starts: [string, number | undefined][]): CampaignSave {
  let save: CampaignSave = { ...initialCampaign(content.settings), revision: 1 };
  for (const [id, now] of starts) save = startIncome({ ...save, completed: [...save.completed, id] }, content, id, now);
  return save;
}
const ids = (save: CampaignSave) => save.army.soldiers.map(soldier => soldier.id);
const unique = (save: CampaignSave) => new Set(ids(save)).size === save.army.soldiers.length && ids(save).every(id => id < save.nextSoldier);

test('Income forecasts the first boundary and combines only planets due together', () => {
  const overview = (save: CampaignSave) => incomeOverview(save, content.library);
  assert.equal(overview(initialCampaign(content.settings)).next, undefined);
  const early = at(12, 10), late = at(12, 40);
  const staggered = overview(captured([A, early], [B, late]));
  assert.deepEqual(staggered.rates, { creditsPerHour: 30, recruitsPerHour: 3 });
  assert.equal(staggered.next?.at, early + HOUR_MS);
  assert.deepEqual(staggered.next?.planets, [staggered.sources[0].name]);
  assert.equal(staggered.next?.credits, 10);
  assert.equal(staggered.next?.recruits, 1);
  const tied = overview(captured([A, early], [B, early]));
  assert.equal(tied.next?.credits, 30);
  assert.equal(tied.next?.recruits, 3);
  assert.equal(tied.next?.planets.length, 2);
  const pending = overview({ ...captured([A, undefined]), completed: [A, B] });
  assert.equal(pending.next, undefined);
  assert.deepEqual(pending.rates, staggered.rates, 'pending and legacy sources display rates before the first sync');
  assert.ok(pending.sources.every(source => source.throughMs === null));
});

test('the worked example: whole hours per world, partial hours kept, nothing twice, a nearly full army', () => {
  const save = captured([A, at(12, 10)], [B, at(13, 40)]);
  const first = settleIncome(save, content, at(14, 15))!;
  assert.deepEqual(first.grant, { credits: 20, recruits: 2, hours: 2, clippedHours: 0, armyFull: false });
  assert.equal(first.next.army.credits, save.army.credits + 20);
  assert.equal(first.next.army.soldiers.length, save.army.soldiers.length + 2);
  assert.equal(first.next.nextSoldier, save.nextSoldier + 2);
  assert.ok(unique(first.next));
  const joined = first.next.army.soldiers.slice(-2);
  assert.deepEqual(joined.map(s => s.id), [save.nextSoldier, save.nextSoldier + 1]);
  assert.ok(joined.every(s => s.level === 1 && !first.next.squads.some(squad => squad.soldierIds?.includes(s.id))), 'starting rank, unassigned');
  assert.equal(first.next.incomeByCampaign![A].throughMs, at(14, 10), "A keeps its five-minute remainder");
  assert.equal(first.next.incomeByCampaign![B].throughMs, at(13, 40), 'B owes nothing yet');
  const second = settleIncome(first.next, content, at(14, 40))!;
  assert.deepEqual(second.grant, { credits: 20, recruits: 2, hours: 1, clippedHours: 0, armyFull: false }, 'only B pays');
  assert.equal(settleIncome(second.next, content, at(14, 40)), undefined, 'reopening at once pays nothing');
  // With 499 soldiers only one recruit fits; every credit still pays.
  const crowded = { ...save, army: { ...save.army, soldiers: [...save.army.soldiers,
    ...Array.from({ length: MAX_ARMY - 1 - save.army.soldiers.length }, (_, i) => ({ ...save.army.soldiers[0], id: save.nextSoldier + i }))] },
  nextSoldier: save.nextSoldier + MAX_ARMY - 1 - save.army.soldiers.length };
  const full = settleIncome(crowded, content, at(14, 15))!;
  assert.deepEqual(full.grant, { credits: 20, recruits: 1, hours: 2, clippedHours: 0, armyFull: true });
  assert.equal(full.next.army.soldiers.length, MAX_ARMY);
  assert.ok(unique(full.next));
  const later = settleIncome(full.next, content, at(15, 10))!;
  assert.deepEqual(later.grant, { credits: 30, recruits: 0, hours: 1, clippedHours: 0, armyFull: true }, 'no hidden backlog of recruits');
});

test('59:59 pays nothing, 60:00 pays one hour, and rolling partial hours lose no time', () => {
  const save = captured([A, at(12)]);
  assert.equal(settleIncome(save, content, at(12, 59, 59)), undefined);
  assert.equal(settleIncome(save, content, at(13))!.grant.credits, 10);
  let next = save, paid = 0;
  for (const [h, m] of [[13, 30], [14, 10], [14, 50], [15, 0], [15, 29]]) {
    const due = settleIncome(next, content, at(h, m));
    if (due) { next = due.next; paid += due.grant.credits; }
  }
  assert.equal(paid, 30, 'three whole hours across five uneven checks');
  assert.equal(next.incomeByCampaign![A].throughMs, at(15));
});

test('a multi-day absence pays at most the catch-up cap; clipped hours are consumed and never collected later', () => {
  const save = captured([A, at(12)]);
  const away = settleIncome(save, content, at(12) + 72 * HOUR_MS + 30 * 60_000)!;
  assert.deepEqual(away.grant, { credits: 10 * INCOME_CATCH_UP_HOURS, recruits: INCOME_CATCH_UP_HOURS, hours: 24, clippedHours: 48, armyFull: false });
  assert.equal(away.next.incomeByCampaign![A].throughMs, at(12) + 72 * HOUR_MS);
  assert.equal(settleIncome(away.next, content, at(12) + 72 * HOUR_MS + 40 * 60_000), undefined, 'reopening cannot collect the clipped hours');
  assert.equal(settleIncome(away.next, content, at(12) + 73 * HOUR_MS)!.grant.credits, 10);
  assert.equal(settleIncome(save, content, at(12) + 72 * HOUR_MS, { capHours: 72 })!.grant.credits, 720, 'the cap is configurable');
});

test('no trusted time at capture leaves the start pending; the first trusted time starts it without backpay', () => {
  const save = captured([A, undefined]);
  assert.equal(save.incomeByCampaign![A].throughMs, null);
  assert.deepEqual(ownedRates(save, A), { creditsPerHour: 10, recruitsPerHour: 1 });
  const started = settleIncome(save, content, at(20))!;
  assert.deepEqual(started.grant, { credits: 0, recruits: 0, hours: 0, clippedHours: 0, armyFull: false });
  assert.equal(started.next.army.credits, save.army.credits);
  assert.equal(started.next.incomeByCampaign![A].throughMs, at(20));
  assert.equal(settleIncome(started.next, content, at(21))!.grant.credits, 10);
});

test('a clock that goes backwards never moves a record back and pays nothing', () => {
  const save = settleIncome(captured([A, at(12)]), content, at(14, 30))!.next;
  assert.equal(settleIncome(save, content, at(13)), undefined);
  assert.equal(settleIncome(save, content, at(14, 59))!, undefined);
  assert.equal(settleIncome(save, content, at(15))!.next.incomeByCampaign![A].throughMs, at(15));
});

test('rates are stored at capture: later content edits never reprice an owned planet', () => {
  const save = captured([A, at(12)]);
  const edited = { ...content, library: structuredClone(content.library) };
  Object.assign(edited.library.campaigns[0], { creditsPerHour: 500, recruitsPerHour: 50 });
  assert.deepEqual(campaignRates(edited.library.campaigns[0]), { creditsPerHour: 500, recruitsPerHour: 50 });
  assert.deepEqual(ownedRates(save, A), { creditsPerHour: 10, recruitsPerHour: 1 });
  assert.equal(settleIncome(save, edited, at(14))!.grant.credits, 20);
  assert.equal(startIncome(save, edited, A, at(13)), save, 'a planet that has a record keeps it');
});

test('a renamed or removed world keeps its record and contribution', () => {
  const save = captured([A, at(12)], [B, at(12)]);
  const removed = { ...content, library: { ...content.library, campaigns: [{ ...content.library.campaigns[1], name: 'Renamed', planet: 'Elsewhere' }] } };
  assert.deepEqual(empireRates(save, removed.library), { creditsPerHour: 30, recruitsPerHour: 3 });
  assert.equal(settleIncome(save, removed, at(13))!.grant.credits, 30);
  // An older save that completed a world which no longer exists starts it at the default rates.
  const old = { ...initialCampaign(), revision: 1, completed: ['gone'] };
  assert.deepEqual(ownedRates(settleIncome(old, removed, at(12))!.next, 'gone'), { creditsPerHour: DEFAULT_CREDITS_PER_HOUR, recruitsPerHour: DEFAULT_RECRUITS_PER_HOUR });
});

test('an older save with completed planets starts their income at the first trusted settlement: no backpay, no second capture grant', () => {
  const won = acceptMission(initialCampaign(), content, { campaignId: B, levelId: content.library.campaigns[1].levels[0] },
    { outcome: 'plutonians', defeated: 1, spent: 0, army: structuredClone(initialCampaign().army) }).next;
  const old = { ...won, revision: 4 };
  delete old.incomeByCampaign;
  const decoded = decodeCampaign(JSON.stringify(old));
  assert.deepEqual(decoded, old, 'the version 2 save without income reads unchanged');
  const first = settleIncome(decoded, content, at(9))!;
  assert.deepEqual(first.grant, { credits: 0, recruits: 0, hours: 0, clippedHours: 0, armyFull: false });
  assert.deepEqual({ ...first.next, incomeByCampaign: undefined }, { ...decoded, incomeByCampaign: undefined }, 'every other field is preserved');
  assert.deepEqual(first.next.incomeByCampaign, { [B]: { throughMs: at(9), creditsPerHour: 20, recruitsPerHour: 2 } });
  assert.deepEqual(first.next.completed, [B]);
  assert.equal(settleIncome(first.next, content, at(10))!.grant.credits, 20);
});

test('unsafe arithmetic is refused without changing the save', () => {
  const save = captured([A, at(12)]);
  const rich = { ...save, army: { ...save.army, credits: Number.MAX_SAFE_INTEGER - 5 } };
  const before = JSON.stringify(rich);
  assert.throws(() => settleIncome(rich, content, at(13)), /safely/);
  assert.equal(JSON.stringify(rich), before);
  assert.throws(() => settleIncome(save, content, Number.NaN), /safely/);
  assert.throws(() => settleIncome(save, content, 2 ** 60), /safely/);
  assert.throws(() => startIncome(save, content, A === B ? 'x' : B, at(12)), /captured/, 'only a completed planet earns');
});

test('the save records income additively: validated, deterministic, readable by the previous reader, cleared by reset', () => {
  const save = { ...captured([A, at(12)], [B, undefined]), revision: 3, creditClaim: { referenceId: 'order-1', amount: 50 } };
  const decoded = decodeCampaign(JSON.stringify(save));
  assert.deepEqual(decoded.incomeByCampaign, save.incomeByCampaign);
  assert.deepEqual(decodeCampaign(JSON.stringify(decoded)), decoded, 'decoding is stable and deterministic: no clock involved');
  // The previous reader ignored the field and kept everything else (fields are optional); stripping it decodes the rest unchanged.
  const { incomeByCampaign: _income, ...older } = decoded;
  assert.deepEqual(decodeCampaign(JSON.stringify(older)), older);
  const bad = (income: unknown) => assert.throws(() => decodeCampaign(JSON.stringify({ ...save, incomeByCampaign: income })), /income could not be read/);
  bad({ 'never-won': { throughMs: 0, creditsPerHour: 1, recruitsPerHour: 1 } });
  bad({ [A]: { throughMs: -1, creditsPerHour: 1, recruitsPerHour: 1 } });
  bad({ [A]: { throughMs: 1.5, creditsPerHour: 1, recruitsPerHour: 1 } });
  bad({ [A]: { throughMs: 0, creditsPerHour: MAX_CREDITS_PER_HOUR + 1, recruitsPerHour: 1 } });
  bad({ [A]: { throughMs: 0, creditsPerHour: 1, recruitsPerHour: MAX_RECRUITS_PER_HOUR + 1 } });
  bad({ [A]: { throughMs: 0, creditsPerHour: 1 } });
  bad({ [A]: null });
  bad([]);
  const reset = resetProfile(save, content.settings);
  assert.equal(reset.incomeByCampaign, undefined);
  assert.deepEqual(reset.completed, []);
  assert.deepEqual(reset.creditClaim, save.creditClaim);
});

test('authored rates: optional validated integers with positive defaults through one resolver', () => {
  const lib = library();
  assert.deepEqual(campaignRates(base.campaigns[0]), { creditsPerHour: DEFAULT_CREDITS_PER_HOUR, recruitsPerHour: DEFAULT_RECRUITS_PER_HOUR });
  assert.ok(DEFAULT_CREDITS_PER_HOUR > 0 && DEFAULT_RECRUITS_PER_HOUR > 0);
  assert.deepEqual(parseLibrary(JSON.stringify(lib)), lib, 'round-trips');
  for (const [field, value] of [['creditsPerHour', -1], ['creditsPerHour', 1.5], ['creditsPerHour', MAX_CREDITS_PER_HOUR + 1],
    ['recruitsPerHour', MAX_RECRUITS_PER_HOUR + 1], ['recruitsPerHour', '1']] as const) {
    const broken = structuredClone(lib); (broken.campaigns[0] as unknown as Record<string, unknown>)[field] = value;
    assert.throws(() => parseLibrary(JSON.stringify(broken)), /could not be read/, `${field} ${value}`);
  }
  const fresh = makeCampaign();
  assert.deepEqual(campaignRates(fresh), { creditsPerHour: fresh.creditsPerHour, recruitsPerHour: fresh.recruitsPerHour });
  assert.ok(fresh.creditsPerHour! > 0 && fresh.recruitsPerHour! > 0, 'a new editor campaign stores positive rates');
  const shipped = parseLibrary(readFileSync(new URL('../content/library.json', import.meta.url), 'utf8'));
  for (const campaign of shipped.campaigns) {
    assert.ok(campaign.creditsPerHour! > 0 && campaign.recruitsPerHour! >= 0, campaign.name);
  }
});

test('the campaign editor shows resolved rates, marking defaults that are not stored yet', async () => {
  const { campaignEditor } = await import('../editor/views.ts');
  const fields = (campaign: Library['campaigns'][number]) => campaignEditor({ ...base, campaigns: [campaign] }, content.settings, campaign, undefined, false)
    .match(/Captured planet income[\s\S]*?<\/fieldset>/)![0];
  const legacy = fields(base.campaigns[0]);
  assert.match(legacy, new RegExp(`data-field="campaign-credits-per-hour" value="${DEFAULT_CREDITS_PER_HOUR}"`));
  assert.match(legacy, new RegExp(`data-field="campaign-recruits-per-hour" value="${DEFAULT_RECRUITS_PER_HOUR}"`));
  assert.match(legacy, /Showing defaults/);
  const stored = fields(content.library.campaigns[1]);
  assert.match(stored, /data-field="campaign-credits-per-hour" value="20"/);
  assert.doesNotMatch(stored, /Showing defaults/);
});

// ---- Controller level: the real save path with an injected clock and in-memory storage. ----

function fakeClock(start: number | undefined): IncomeClock & { at: number | undefined } {
  const clock = { at: start, async now() { return clock.at; } };
  return clock;
}
const settled = () => new Promise(resolve => setTimeout(resolve, 0));
async function frontend(clock: IncomeClock, storage: CampaignStorage = memoryCampaignStorage()) {
  const missions: MissionSession[] = [];
  const store = await CampaignStore.open(storage, content);
  const sessions: FrontendSessions = { async mission(options) { missions.push(options); }, async simulator() {}, close() {} };
  let n = 0;
  const controller = new FrontendController(content, store, sessions, { view() {}, event() {}, checkpoint() {}, describePlayer() {} }, () => `id-${++n}`, undefined, { clock });
  return { controller, store, missions };
}
type Frontend = Awaited<ReturnType<typeof frontend>>;
const winNow = (f: Frontend): MissionResult => ({ outcome: 'plutonians', army: structuredClone(f.store.save.army), defeated: 1, spent: 0 });
async function fight(f: Frontend, campaignId: string, levelId: string) {
  await f.controller.travel(campaignId);
  await f.controller.openMission('live', { campaignId, levelId });
  assert.equal(f.controller.state.error, undefined);
  return f.missions.at(-1)!;
}
/**
 * Storage over `memory` whose next swaps misbehave as scripted: rejected before writing, written with the response
 * lost, or written with the response lost and the connection down for the read that follows.
 */
function flaky(memory: CampaignStorage, script: ('reject' | 'lose' | 'lose-offline')[]): CampaignStorage {
  let offline = false;
  return {
    async read() { if (offline) { offline = false; throw new Error('offline'); } return memory.read(); },
    async swap(expected, value) {
      const step = script.shift();
      if (step === 'reject') throw new Error('Rejected before write');
      const result = await memory.swap(expected, value);
      if (step === 'lose-offline') offline = true;
      if (step) throw new Error('Lost acknowledgement');
      return result;
    },
  };
}

test('a live capture pays its grant once and starts income in the same save; settlement pays only at safe checkpoints', async () => {
  const clock = fakeClock(at(12)), f = await frontend(clock), [site] = content.library.campaigns[1].levels;
  const session = await fight(f, B, site);
  const credits = f.store.save.army.credits, revision = f.store.save.revision;
  session.finish(winNow(f)); await settled(); await settled();
  assert.equal(f.store.save.revision, revision + 1, 'one save: win, capture grant and income start');
  assert.deepEqual(f.store.save.completed, [B]);
  assert.equal(f.store.save.army.credits, credits + 25);
  assert.deepEqual(f.store.save.incomeByCampaign, { [B]: { throughMs: at(12), creditsPerHour: 20, recruitsPerHour: 2 } });
  clock.at = at(15); // the results screen is open: no settlement while it is
  await f.controller.checkIncome();
  assert.equal(f.store.save.revision, revision + 1);
  await f.controller.returnToShip(); await settled(); await settled();
  const receipt = f.controller.state.bridge.receipt!;
  assert.deepEqual([receipt.creditReward, receipt.rates, receipt.totalRates], [25, { creditsPerHour: 20, recruitsPerHour: 2 }, { creditsPerHour: 20, recruitsPerHour: 2 }]);
  assert.deepEqual(f.controller.state.bridge.income, { credits: 60, recruits: 6, hours: 3, clippedHours: 0, armyFull: false }, 'bridge return settles');
  assert.equal(f.store.save.army.credits, credits + 25 + 60, 'the capture grant was paid once');
  assert.equal(f.store.save.revision, revision + 2);
  await f.controller.checkIncome();
  assert.equal(f.store.save.revision, revision + 2, 'nothing due: no write');
  assert.ok(unique(f.store.save));
});

test('a capture without trusted time keeps the win and reward; income starts at the next trusted sync', async () => {
  const clock = fakeClock(undefined), f = await frontend(clock), [site] = content.library.campaigns[1].levels;
  const session = await fight(f, B, site), credits = f.store.save.army.credits;
  session.finish(winNow(f)); await settled(); await settled();
  assert.deepEqual(f.store.save.completed, [B]);
  assert.equal(f.store.save.army.credits, credits + 25);
  assert.equal(f.store.save.incomeByCampaign![B].throughMs, null);
  await f.controller.returnToShip(); await settled();
  assert.equal(f.controller.state.bridge.receipt?.incomePending, true);
  clock.at = at(18);
  await f.controller.checkIncome();
  assert.equal(f.store.save.incomeByCampaign![B].throughMs, at(18));
  assert.equal(f.store.save.army.credits, credits + 25, 'no backpay');
  assert.equal(f.controller.state.bridge.income, undefined, 'a start with nothing paid shows no notice');
  clock.at = at(19, 1);
  await f.controller.checkIncome();
  assert.equal(f.store.save.army.credits, credits + 25 + 20);
});

test('a mission spanning an income boundary keeps its live outcome; the hour is paid after it closes', async () => {
  const clock = fakeClock(at(12)), memory = memoryCampaignStorage();
  { // B captured at 12:00 in an earlier visit
    const store = await CampaignStore.open(memory, content);
    await store.commit(save => startIncome({ ...save, completed: [B] }, content, B, at(12)));
  }
  clock.at = at(12, 50);
  const f = await frontend(clock, memory), [a1] = content.library.campaigns[0].levels;
  const session = await fight(f, A, a1);
  const revision = f.store.save.revision, credits = f.store.save.army.credits;
  clock.at = at(13, 20);
  await f.controller.checkIncome();
  assert.equal(f.store.save.revision, revision, 'never during an attempt');
  session.finish(winNow(f)); await settled(); await settled();
  assert.equal(f.store.save.revision, revision + 1, 'the live result saved against its own revision');
  assert.equal(f.store.save.progress[A].won.length, 1);
  assert.equal(f.store.save.army.credits, credits, 'the result carries no income');
  await f.controller.returnToShip(); await settled(); await settled();
  assert.equal(f.store.save.army.credits, credits + 20, 'the boundary hour is paid back on the bridge');
  assert.equal(f.store.save.incomeByCampaign![B].throughMs, at(13));
});

test('two clients racing: the loser reloads and recomputes, never reapplying a stale delta', async () => {
  const memory = memoryCampaignStorage();
  { const store = await CampaignStore.open(memory, content); await store.commit(save => startIncome({ ...save, completed: [A] }, content, A, at(12))); }
  const clock = fakeClock(at(14, 30)), one = await frontend(clock, memory), two = await frontend(clock, memory);
  const credits = one.store.save.army.credits;
  await one.controller.checkIncome();
  assert.equal(one.store.save.army.credits, credits + 20);
  await two.controller.checkIncome();
  assert.equal(two.controller.state.error, undefined, 'a background income conflict reloads quietly');
  assert.equal(two.store.save.army.credits, credits + 20, 'the loser adopted the winner’s save');
  await two.controller.checkIncome();
  const final = (await CampaignStore.open(memory, content)).save;
  assert.equal(final.army.credits, credits + 20, 'paid once');
  assert.equal(final.army.soldiers.length, one.store.save.army.soldiers.length);
  assert.ok(unique(final));
});

test('a save rejected before writing changes nothing; the next checkpoint pays once', async () => {
  const memory = memoryCampaignStorage();
  { const store = await CampaignStore.open(memory, content); await store.commit(save => startIncome({ ...save, completed: [A] }, content, A, at(12))); }
  const clock = fakeClock(at(14, 30)), f = await frontend(clock, flaky(memory, ['reject']));
  const credits = f.store.save.army.credits;
  await f.controller.checkIncome();
  assert.equal(f.controller.state.error, undefined, 'a rejected background settlement shows no error');
  assert.equal((await CampaignStore.open(memory, content)).save.army.credits, credits);
  assert.equal(f.controller.state.bridge.income, undefined, 'nothing announced');
  await f.controller.checkIncome();
  assert.equal((await CampaignStore.open(memory, content)).save.army.credits, credits + 20);
});

test('a response lost after the write is reconciled: the grant lands once', async () => {
  for (const step of ['lose', 'lose-offline'] as const) {
    const memory = memoryCampaignStorage();
    { const store = await CampaignStore.open(memory, content); await store.commit(save => startIncome({ ...save, completed: [A] }, content, A, at(12))); }
    const clock = fakeClock(at(14, 30)), f = await frontend(clock, flaky(memory, [step])), credits = f.store.save.army.credits;
    await f.controller.checkIncome();
    clock.at = at(14, 45); // reconciliation keeps the pending operation despite a newer clock sample
    await f.controller.checkIncome(); await f.controller.checkIncome();
    const final = (await CampaignStore.open(memory, content)).save;
    assert.equal(final.army.credits, credits + 20, `paid once (${step})`);
    assert.equal(f.controller.state.bridge.income?.credits, 20, `the confirmed grant is announced (${step})`);
    assert.equal(final.army.soldiers.length, f.store.save.army.soldiers.length);
    assert.ok(unique(final));
  }
});

test('a duplicate completion cannot capture twice; reset clears income with progress', async () => {
  const clock = fakeClock(at(12)), f = await frontend(clock), [site] = content.library.campaigns[1].levels;
  const session = await fight(f, B, site), result = winNow(f), credits = f.store.save.army.credits;
  session.finish(result); await settled(); await settled();
  session.finish(result); await settled();
  assert.throws(() => acceptMission(f.store.save, content, { campaignId: B, levelId: site }, result), /cannot be accepted/);
  await assert.rejects(f.store.commit(save => acceptMission(save, content, { campaignId: B, levelId: site }, result).next), /cannot be accepted/);
  assert.deepEqual(f.store.save.completed, [B]);
  assert.equal(f.store.save.army.credits, credits + 25);
  await f.controller.returnToShip(); await settled();
  await f.controller.resetProfile();
  assert.equal(f.store.save.incomeByCampaign, undefined);
  assert.deepEqual(f.store.save.completed, []);
  assert.deepEqual(f.controller.state.bridge, { location: 'pluto' });
  clock.at = at(20);
  await f.controller.checkIncome();
  assert.equal(f.store.save.army.credits, initialCampaign().army.credits, 'no income after reset');
});
