import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { battleUnlocks, decodeCampaign, initialCampaign, type CampaignSave } from '../src/campaign.ts';
import { campaignStatus, missionStatus } from '../src/campaign-progress.ts';
import { ARMORY } from '../src/armory.ts';
import { CAMPAIGN_PRICES, MAX_ARMY, parseLibrary } from '../src/content.ts';
import { defaultGameSettings, rankCap } from '../src/game-settings.ts';
import { completeCampaigns, everything, findCampaigns, freeRecruits, reopenCampaigns, setCredits, setRanks, DEV_CREDITS, DEV_STOCK } from '../src/dev/cheats.ts';

const settings = defaultGameSettings();
const content = { library: parseLibrary(readFileSync(new URL('./fixtures/campaign-library.json', import.meta.url), 'utf8')), settings };
const [primary] = content.library.campaigns;
/** A cheat's result must still load as a save. */
const roundTrip = (save: CampaignSave) => decodeCampaign(JSON.stringify({ ...save, revision: save.revision + 1 }), settings);

test('everything gives credits, every unlock, full stock and top rank, and still decodes', () => {
  const save = roundTrip(everything(initialCampaign(settings), settings));
  assert.equal(save.army.credits, DEV_CREDITS);
  for (const id of [...Object.keys(CAMPAIGN_PRICES), ...ARMORY.map(offer => offer.id)]) assert.ok(battleUnlocks(save).has(id as never), id);
  assert.ok(Object.values(save.equipmentStock ?? {}).every(count => count === DEV_STOCK));
  assert.ok(save.army.soldiers.every(soldier => soldier.level === rankCap(settings)));
  assert.equal(campaignStatus(save, content.library, primary), 'Available');
});

test('credits refuse negatives; recruits stop at the army cap and cost nothing', () => {
  assert.throws(() => setCredits(initialCampaign(settings), -1));
  const start = initialCampaign(settings);
  const full = roundTrip(freeRecruits(start, Number.MAX_SAFE_INTEGER, settings));
  assert.equal(full.army.soldiers.length, MAX_ARMY);
  assert.equal(full.army.credits, start.army.credits);
  assert.throws(() => freeRecruits(full, 1, settings), /cap/);
});

test('ranks clamp to the settings', () => {
  const save = setRanks(initialCampaign(settings), settings, 99);
  assert.ok(save.army.soldiers.every(soldier => soldier.level === rankCap(settings)));
});

test('complete and reopen a campaign, winning and then clearing its missions', () => {
  const done = roundTrip(completeCampaigns(initialCampaign(settings), content, [primary.id]));
  assert.equal(campaignStatus(done, content.library, primary), 'Completed');
  for (const levelId of primary.levels) assert.equal(missionStatus(done, { campaignId: primary.id, levelId }), 'Completed');
  for (const reward of primary.rewards ?? []) assert.ok(done.equipment.includes(reward));
  const open = roundTrip(reopenCampaigns(done, [primary.id]));
  assert.equal(campaignStatus(open, content.library, primary), 'Available');
  assert.deepEqual(open.progress, {});
});

test('campaigns are found by id or name prefix', () => {
  assert.deepEqual(findCampaigns(content, primary.id).map(c => c.id), [primary.id]);
  assert.ok(findCampaigns(content, 'all').length >= 1);
  const word = primary.name.split(/\s+/)[0];
  assert.ok(findCampaigns(content, primary.name.toUpperCase()).some(c => c.id === primary.id));
  assert.ok(content.library.campaigns.filter(c => c.name.toLowerCase().startsWith(word.toLowerCase())).length > 1
    || findCampaigns(content, word).some(c => c.id === primary.id));
  assert.throws(() => findCampaigns(content, 'no-such-campaign-zz'));
});
