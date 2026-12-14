/** Foundation contracts for the Pluto → planet-capture loop (plan §3): Next Mission, Return to Ship, capture, Promote All, travel. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { battleHonors, promoteHonorees } from '../src/battle-honors.ts';
import { CampaignStore, memoryCampaignStorage } from '../src/campaign-storage.ts';
import { STARTER_CAMPAIGN_ID, nextReadyMission, type ProgressSave } from '../src/campaign-progress.ts';
import { CATALOG_FIXTURES, fixtureLibrary } from '../src/catalog-fixtures.ts';
import { parseLibrary, type Library } from '../src/content.ts';
import { FrontendController, type FrontendSessions, type MissionSession } from '../src/frontend-controller.ts';
import { defaultGameSettings } from '../src/game-settings.ts';
import type { MissionResult } from '../src/mission.ts';
import { PLUTO } from '../src/pluto-loop.ts';

const base = parseLibrary(readFileSync(new URL('./fixtures/campaign-library.json', import.meta.url), 'utf8'));
/** Test Planet A with three sites (its two levels plus Planet B's): order a, b, c. */
function threeSites(): Library {
  const library = structuredClone(base);
  library.campaigns[0].levels = [...library.campaigns[0].levels, library.campaigns[1].levels[0]];
  return library;
}
const won = (campaignId: string, ...ids: string[]): ProgressSave => ({ completed: [], progress: { [campaignId]: { won: ids.map(id => ({ id, defeated: 0, casualties: 0, earned: 0, spent: 0 })) } } });

test('Next Mission scans forward from the won site in authored order, wraps once and skips won sites', () => {
  const library = threeSites(), [a, b, c] = library.campaigns[0].levels, id = library.campaigns[0].id;
  assert.deepEqual(nextReadyMission(won(id, b), library, { campaignId: id, levelId: b }), { campaignId: id, levelId: c });
  assert.deepEqual(nextReadyMission(won(id, c), library, { campaignId: id, levelId: c }), { campaignId: id, levelId: a }, 'wraps');
  assert.deepEqual(nextReadyMission(won(id, b, c), library, { campaignId: id, levelId: c }), { campaignId: id, levelId: a }, 'skips won');
  assert.equal(nextReadyMission(won(id, a, b, c), library, { campaignId: id, levelId: c }), undefined);
  assert.equal(nextReadyMission(won(id, b), library, { campaignId: 'missing', levelId: b }), undefined, 'never another planet');
  // A level reused by two campaigns resolves per campaign.
  const other = library.campaigns[1].id;
  assert.equal(nextReadyMission(won(other, c), library, { campaignId: other, levelId: c }), undefined);
});

test('Promote All promotes every outstanding honoree once, recognizes capped ones, and refuses a stale batch', () => {
  const soldiers = [1, 2, 3].map(id => ({ id, name: 'Vek', level: id === 3 ? 10 : 1, inventory: 1 }));
  const result: MissionResult = { outcome: 'plutonians', defeated: 3, spent: 0, army: { soldiers, crews: [], credits: 0 },
    report: { soldiers: soldiers.map(s => ({ id: s.id, name: s.name, status: 'Survived' as const, kills: 2 })) } as MissionResult['report'] };
  const honors = battleHonors(result);
  const batch = promoteHonorees(soldiers, [...honors, honors[0]], 10);
  assert.deepEqual(batch.promoted, [1, 2]);
  assert.deepEqual(batch.recognized, [1, 2, 3]);
  assert.deepEqual(batch.soldiers.map(s => s.level), [2, 2, 10]);
  assert.throws(() => promoteHonorees(batch.soldiers, honors, 10), /army changed/, 'repeat against the promoted army is stale');
});

test('test catalog fixtures add sites to the starter without touching the source library', () => {
  const library = parseLibrary(readFileSync(new URL('../content/library.json', import.meta.url), 'utf8'));
  const before = JSON.stringify(library);
  for (const name of CATALOG_FIXTURES) {
    const starter = fixtureLibrary(library, name).campaigns.find(c => c.id === STARTER_CAMPAIGN_ID)!;
    assert.equal(new Set(starter.levels).size, starter.levels.length);
    assert.ok(starter.levels.length >= (name === 'epsilon-three-site' ? 3 : 2));
    if (name === 'campaign-expansion') {
      const first = library.levels.find(level => level.id === starter.levels[0]);
      assert.equal(first?.emptyVehicles?.[0]?.kind, 'zenobian-tank');
      assert.equal(first?.weaponRacks?.[0]?.kind, 'sniper');
    }
  }
  assert.equal(JSON.stringify(library), before);
});

async function loop(library: Library) {
  const content = { library, settings: defaultGameSettings() };
  const missions: MissionSession[] = [];
  let closes = 0, ids = 0;
  const store = await CampaignStore.open(memoryCampaignStorage(), content);
  const sessions: FrontendSessions = { async mission(options) { missions.push(options); }, async simulator() {}, close() { closes++; } };
  const controller = new FrontendController(content, store, sessions, { view() {}, event() {}, checkpoint() {}, describePlayer() {} }, () => `loop-${++ids}`);
  controller.start();
  return { controller, store, missions, get closes() { return closes; } };
}
const settled = () => new Promise(resolve => setTimeout(resolve, 0));
const win = (f: Awaited<ReturnType<typeof loop>>): MissionResult => ({ outcome: 'plutonians', army: structuredClone(f.store.save.army), defeated: 1, spent: 0 });

test('first win of a two-site planet leads with Next Mission and captures nothing; the second captures once', async () => {
  const f = await loop(base), planet = base.campaigns[0], [first, second] = planet.levels;
  assert.equal(f.controller.state.bridge.location, PLUTO, 'every session starts above Pluto');
  await f.controller.travel(planet.id);
  assert.equal(f.controller.state.bridge.location, planet.id);
  assert.deepEqual(f.controller.state.navigation.current.route, { id: 'planet', planetId: planet.id });
  await f.controller.open({ id: 'mission-details', planetId: planet.id, missionId: second });
  await f.controller.openMission('live', { campaignId: planet.id, levelId: second });
  const credits = f.store.save.army.credits;
  f.missions.at(-1)!.finish(win(f)); await settled();
  const actions = f.controller.state.report!.actions;
  assert.deepEqual(actions, { saved: true, next: { campaignId: planet.id, levelId: first }, returnPrimary: false });
  assert.equal(f.store.save.completed.length, 0, 'no capture after the first site');
  assert.deepEqual(f.store.save.equipment, [], 'no unlock after the first site');
  assert.equal(f.store.save.army.credits, credits);
  const opened = f.missions.length;
  await f.controller.nextMission();
  assert.equal(f.controller.state.error, undefined);
  assert.equal(f.missions.length, opened + 1, 'Next Mission launches the next deployment straight away');
  assert.equal(f.missions.at(-1)!.mode, 'live');
  assert.equal(f.controller.state.screen, 'mission');
  assert.deepEqual(f.controller.state.navigation.current.route, { id: 'deploy', planetId: planet.id, missionId: first }, 'skips mission select');
  assert.equal(f.controller.state.bridge.location, planet.id);
  f.missions.at(-1)!.leave(); await settled();
  assert.deepEqual(f.controller.state.navigation.current.route, { id: 'mission-details', planetId: planet.id, missionId: first }, 'leaving that deployment lands on its site preview');
  assert.equal(await f.controller.back(), 'back');
  assert.deepEqual(f.controller.state.navigation.current.route, { id: 'planet', planetId: planet.id }, 'Back closes the preview to the globe');
  await f.controller.open({ id: 'mission-details', planetId: planet.id, missionId: first });
  await f.controller.openMission('live', { campaignId: planet.id, levelId: first });
  f.missions.at(-1)!.finish(win(f)); await settled();
  assert.deepEqual(f.controller.state.report!.actions, { saved: true, next: undefined, returnPrimary: true });
  await f.controller.nextMission();
  assert.match(f.controller.state.error!, /captured/);
  const revision = f.store.save.revision;
  await f.controller.returnToShip();
  assert.equal(f.store.save.revision, revision, 'Return to Ship does not save the capture twice');
  assert.deepEqual(f.controller.state.navigation.current.route, { id: 'planet', planetId: planet.id });
  const receipt = f.controller.state.bridge.receipt!;
  assert.equal(receipt.campaign.id, planet.id);
  assert.deepEqual(receipt.unlocked, ['sniper', 'rocket']);
  assert.equal(receipt.balance, f.store.save.army.credits);
  await f.controller.viewMap();
  assert.deepEqual(f.controller.state.navigation.current.route, { id: 'home' }, 'View the map zooms out to the system map');
  assert.equal(f.controller.state.screen, 'home');
  assert.equal(await f.controller.back(), 'root', 'the system map is the root; Back cannot return to the receipt');
  assert.equal(f.controller.state.bridge.receipt, undefined);
  assert.equal(f.store.save.revision, revision, 'reading the receipt grants nothing');
  assert.equal(f.controller.state.bridge.location, planet.id, 'the ship waits above the captured planet');
});

test('travel refuses locked planets and Back from a globe returns to the system map without flying home', async () => {
  const library = structuredClone(base);
  library.campaigns[1].id = STARTER_CAMPAIGN_ID; // Planet B gates Planet A
  const f = await loop(library);
  await f.controller.travel(base.campaigns[0].id);
  assert.match(f.controller.state.error!, /locked/);
  assert.equal(f.controller.state.bridge.location, PLUTO);
  await f.controller.travel(STARTER_CAMPAIGN_ID);
  assert.equal(await f.controller.back(), 'back');
  assert.deepEqual(f.controller.state.navigation.current.route, { id: 'home' });
  assert.equal(f.controller.state.bridge.location, STARTER_CAMPAIGN_ID, 'the occupied planet keeps the ship');
  await f.controller.travel(PLUTO);
  assert.equal(f.controller.state.bridge.location, PLUTO);
});

test('Promote All is one save with one operation; repeating it or a single promote afterwards grants nothing', async () => {
  const f = await loop(base), planet = base.campaigns[0];
  await f.controller.travel(planet.id);
  await f.controller.openMission('live', { campaignId: planet.id, levelId: planet.levels[0] });
  const result = win(f);
  result.report = { soldiers: result.army.soldiers.slice(0, 14).map(s => ({ id: s.id, name: s.name, status: 'Survived' as const, kills: 2 })) } as MissionResult['report'];
  f.missions.at(-1)!.finish(result); await settled();
  assert.equal(f.controller.state.report!.honors.length, 14);
  const revision = f.store.save.revision, levels = f.store.save.army.soldiers.slice(0, 14).map(s => s.level);
  await Promise.all([f.controller.promoteAll(), f.controller.promoteAll()]);
  assert.equal(f.store.save.revision, revision + 1, 'one award write for a 14-way tie');
  assert.deepEqual(f.store.save.army.soldiers.slice(0, 14).map(s => s.level), levels.map(level => level + 1));
  await f.controller.promoteAll(); await f.controller.promoteSoldier(result.army.soldiers[0].id);
  assert.equal(f.store.save.revision, revision + 1);
  assert.ok(f.controller.state.report!.honors.every(h => h.promoted));
});
