/**
 * Developer cheats: pure edits to a campaign save, used by the dev console (src/dev/dev-console.ts).
 * Nothing in the game imports this module, so it is left out of release builds along with the console.
 * Every result must still pass decodeCampaign (tests/dev-cheats.test.ts checks this).
 */
import { recruitCost } from '../armory.ts';
import { ARMORY, recruitSoldiers, type CampaignContent, type CampaignSave } from '../campaign.ts';
import { CAMPAIGN_PRICES, MAX_ARMY } from '../content.ts';
import { rankCap, type GameSettings } from '../game-settings.ts';
import { SQUAD_ITEMS } from '../squad-management.ts';
import type { PricedUpgradeId } from '../upgrades.ts';

export const DEV_CREDITS = 1_000_000;
export const DEV_STOCK = 500;

function wholeNumber(value: number, what: string) {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error(`${what} must be a whole number of 0 or more.`);
  return value;
}

export function setCredits(save: CampaignSave, credits: number): CampaignSave {
  return { ...save, army: { ...save.army, credits: wholeNumber(credits, 'Credits') } };
}

/** Every squad item, vehicle and Armory ability, as if each campaign reward and purchase had been made. */
export function unlockEverything(save: CampaignSave): CampaignSave {
  return { ...save,
    equipment: Object.keys(CAMPAIGN_PRICES) as PricedUpgradeId[],
    abilities: ARMORY.map(offer => offer.id) };
}

/** Puts `count` of every squad item (weapons, jumpjets) into stock, ready to hand out in the squad hangar. */
export function fillStock(save: CampaignSave, count: number): CampaignSave {
  wholeNumber(count, 'Stock');
  return { ...save, equipmentStock: { ...save.equipmentStock, ...Object.fromEntries(SQUAD_ITEMS.map(item => [item.id, count])) } };
}

/** Free level-one recruits, up to the army cap. */
export function freeRecruits(save: CampaignSave, count: number, settings: GameSettings): CampaignSave {
  wholeNumber(count, 'Recruits');
  const room = MAX_ARMY - save.army.soldiers.length;
  if (room <= 0) throw new Error(`The army is already at its cap of ${MAX_ARMY}.`);
  const added = Math.min(count, room);
  if (!added) return save;
  // Recruit through the real path (ids, names, inventory), paying with credits that are then taken back.
  const funded = setCredits(save, save.army.credits + added * recruitCost(settings));
  const next = recruitSoldiers(funded, added, settings);
  return { ...next, army: { ...next.army, credits: save.army.credits } };
}

/** Sets every soldier to `level` (1-based rank), clamped to the ranks the game settings define. */
export function setRanks(save: CampaignSave, settings: GameSettings, level: number): CampaignSave {
  const rank = Math.max(1, Math.min(rankCap(settings), Math.round(level)));
  return { ...save, army: { ...save.army, soldiers: save.army.soldiers.map(soldier => ({ ...soldier, level: rank })) } };
}

/** Published campaigns matching `which`: 'all', or a name, planet or id (case-insensitive, spaces optional, prefix allowed). */
export function findCampaigns(content: CampaignContent, which: string) {
  const all = content.library.campaigns.filter(campaign => campaign.levels.length && campaign.published !== false);
  if (which.toLowerCase() === 'all') return all;
  const squash = (text = '') => text.toLowerCase().replace(/\s+/g, '');
  const key = squash(which), keys = (c: typeof all[number]) => [c.id, c.name, c.planet].map(squash);
  const exact = all.filter(c => keys(c).includes(key));
  if (exact.length) return exact;
  const prefix = all.filter(c => keys(c).some(text => text && text.startsWith(key)));
  if (prefix.length === 1) return prefix;
  throw new Error(prefix.length ? `"${which}" matches ${prefix.map(c => c.name).join(', ')}.` : `No published campaign called "${which}". Try "campaigns".`);
}

/** Marks campaigns won: every mission of theirs counts as won and their rewards unlock. */
export function completeCampaigns(save: CampaignSave, content: CampaignContent, ids: readonly string[]): CampaignSave {
  const campaigns = content.library.campaigns.filter(campaign => ids.includes(campaign.id));
  const victories = { ...save.victories }, progress = { ...save.progress };
  for (const campaign of campaigns) {
    victories[campaign.id] ??= { levels: [], promoted: 0 };
    const won = progress[campaign.id]?.won ?? [];
    progress[campaign.id] = { won: [...won, ...campaign.levels.filter(id => !won.some(level => level.id === id))
      .map(id => ({ id, defeated: 0, casualties: 0, earned: 0, spent: 0 }))] };
  }
  return { ...save,
    completed: [...new Set([...save.completed, ...campaigns.map(campaign => campaign.id)])],
    equipment: [...new Set([...save.equipment, ...campaigns.flatMap(campaign => campaign.rewards ?? [])])],
    progress, victories };
}

/** Makes completed campaigns playable again from no missions won. Unlocks they granted are kept. */
export function reopenCampaigns(save: CampaignSave, ids: readonly string[]): CampaignSave {
  const victories = { ...save.victories }, progress = { ...save.progress };
  for (const id of ids) { delete victories[id]; delete progress[id]; }
  return { ...save, completed: save.completed.filter(id => !ids.includes(id)), victories, progress };
}

/** "Unlock everything": unlimited credits, every unlock, full stock, top rank. Campaigns stay playable. */
export function everything(save: CampaignSave, settings: GameSettings): CampaignSave {
  const rich = setCredits(save, Math.max(save.army.credits, DEV_CREDITS));
  return setRanks(fillStock(unlockEverything(rich), DEV_STOCK), settings, rankCap(settings));
}
