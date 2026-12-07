import { ownedVehicles, withVehicles, validateOwnedVehicles } from './owned-vehicles.ts';
import { WEAPON_ID } from './config.ts';
import { ARMORY, armoryCost, recruitCost, type ArmoryPrices } from './armory.ts';
import { CAMPAIGN_PRICES, MAX_ARMY, missionIssue, type Campaign, type Level, type Library } from './content.ts';
import { defaultGameSettings, rankCap, type GameSettings } from './game-settings.ts';
import { STARTING_SOLDIER_LEVEL, promotedLevel } from './progression.ts';
import { changeSquadRoster, reconcileSquads, validSquads, type SquadChange, type SquadRecord } from './squads.ts';
import { validEquipmentStock, type EquipmentStock } from './squad-management.ts';
import { reconcileSquadVehicles } from './squad-vehicles.ts';
import { ArmyPreview, deploymentAssignmentIssue, openingArmy, prepareMission, startPositions, type MissionArmy, type MissionResult } from './mission.ts';
import type { DeployPlan } from './mission-deploy.ts';
import type { TuningDefaults } from './tuning.ts';
import { UPGRADES, type AbilityUpgrade, type PricedUpgradeId, type UpgradeId } from './upgrades.ts';

export { ARMORY } from './armory.ts';
type AbilityId = AbilityUpgrade['id'];
export const NEW_PLAYER_CREDITS = 100;
/** Soldiers a new save starts with. Campaigns never add soldiers; the player recruits more in the Armory. */
export const NEW_PLAYER_SOLDIERS = 100;
/** Fixed so that every new save, including competing first opens of one store, starts with the same soldiers. */
const NEW_PLAYER_SEED = 0x5017d1e5;

export interface AcceptedLevel {
  id: string; defeated: number; casualties: number; earned: number; spent: number;
  /** The level's position in the campaign. Saves from before missions could be played in any order omit it: their levels were won in order. */
  index?: number;
}
export interface CampaignRun {
  /** `index` is the mission the player has chosen to play next; missions can be played in any order. */
  id: string; campaignId: string; revision: string; levelIds: string[]; index: number;
  plan: DeployPlan; accepted: AcceptedLevel[]; armorySpent: number;
}
interface CompletedCampaign { levels: AcceptedLevel[]; armorySpent: number; promoted: number }
export interface CampaignSave {
  version: 1; revision: number; operation: string; nextSoldier: number; nextTruck: number;
  army: MissionArmy; squads: SquadRecord[]; equipment: PricedUpgradeId[]; abilities: AbilityId[];
  equipmentStock?: EquipmentStock;
  completed: string[]; run: CampaignRun | null;
  /** Kept empty for compatibility with older version 1 readers. */
  abandoned: string[];
  victories?: Record<string, CompletedCampaign>;
  /** Bought credits already added to `army.credits` whose consume on the RUN server is not yet confirmed. */
  creditClaim?: CreditClaim;
}
/** `amount` purchased credits, consumed on the server under `referenceId` (see FrontendController.claimCredits). */
export interface CreditClaim { referenceId: string; amount: number }
export interface CampaignContent {
  library: Library; settings: GameSettings; tuning?: TuningDefaults;
}
/** Fresh level-one riflemen with ids from `firstId`. `seed` picks their names. */
function freshRecruits(count: number, firstId: number, seed: number, settings: GameSettings) {
  const army = openingArmy({ count, level: STARTING_SOLDIER_LEVEL, credits: 0, trucks: 0,
    equipment: { rifle: 100, sniper: 0, shotgun: 0, rocket: 0 } }, seed, settings);
  return army.soldiers.map((soldier, index) => ({ ...soldier, id: firstId + index, inventory: 1 << WEAPON_ID.rifle }));
}
export const initialCampaign = (settings: GameSettings = defaultGameSettings()): CampaignSave => ({
  version: 1, revision: 0, operation: '', nextSoldier: NEW_PLAYER_SOLDIERS + 1, nextTruck: 1,
  army: { soldiers: freshRecruits(NEW_PLAYER_SOLDIERS, 1, NEW_PLAYER_SEED, settings), crews: [], trucks: [], credits: NEW_PLAYER_CREDITS },
  squads: [], equipment: [], abilities: [], completed: [], abandoned: [], run: null, victories: {},
});
export const newDeployPlan = (): DeployPlan => ({ zone: 0, zones: [] });

export function campaignLevels(content: CampaignContent, campaign: Campaign) {
  return campaign.levels.map(id => content.library.levels.find(level => level.id === id)!);
}

export function publicationIssue(content: CampaignContent, campaign: Campaign) {
  if (!campaign.levels.length) return 'Add at least one level before publishing.';
  const levels = campaignLevels(content, campaign);
  if (!campaign.rewards?.length) return 'Choose at least one equipment reward before publishing.';
  for (const level of levels) {
    if (!level) return 'This campaign references a missing mission.';
    if (level.enemyProfile && !content.settings.profiles.some(profile => profile.id === level.enemyProfile)) return `${level.name} references a missing enemy AI profile.`;
    try {
      const prepared = prepareMission(level, content.tuning);
      const army = openingArmy({ ...campaign.army, count: 1 }, level.seed, content.settings);
      const preview = new ArmyPreview(prepared, army), starts = startPositions(level);
      if (level.spawnMode === 'free' && !preview.freeNodes.nodes.length) {
        return `${level.name} has no legal ground for player-drawn deployment.`;
      }
      if (starts.some((_, index) => !preview.show({ counts: starts.map((_, i) => Number(i === index)), zones: [] }))) {
        return `${level.name} has a starting position with no legal deployment ground.`;
      }
    } catch (reason) { return `${level.name} · ${reason instanceof Error ? reason.message : String(reason)}`; }
  }
  return '';
}
export function campaignRevision(content: CampaignContent, campaign: Campaign) {
  const source = JSON.stringify([campaign, campaignLevels(content, campaign), content.settings, content.tuning]);
  let hash = 2166136261;
  for (let i = 0; i < source.length; i++) hash = Math.imul(hash ^ source.charCodeAt(i), 16777619);
  return (hash >>> 0).toString(16);
}
export function campaignStatus(save: CampaignSave, campaign: Campaign) {
  if (save.completed.includes(campaign.id)) return 'Completed';
  if (save.run?.campaignId === campaign.id) return 'In progress';
  return campaign.levels.length && campaign.published !== false ? 'Available' : 'Unavailable';
}

export function beginCampaign(save: CampaignSave, content: CampaignContent, campaign: Campaign, id: string): CampaignSave {
  if (save.run || campaignStatus(save, campaign) !== 'Available') throw new Error('This campaign is unavailable.');
  const levels = campaignLevels(content, campaign);
  if (levels.some(level => !level || missionIssue(level))) throw new Error('This campaign contains an invalid mission.');
  if (!save.army.soldiers.length) throw new Error('Recruit soldiers in the Armory before starting a campaign.');
  const next = structuredClone(save);
  next.run = { id, campaignId: campaign.id, revision: campaignRevision(content, campaign),
    levelIds: [...campaign.levels], index: 0, plan: newDeployPlan(), accepted: [], armorySpent: 0 };
  return next;
}

/** Positions of the run's levels that have been won. */
export function wonLevels(run: CampaignRun) {
  return new Set(run.accepted.map((level, order) => level.index ?? order));
}

export function currentMission(save: CampaignSave, content: CampaignContent) {
  const run = save.run;
  if (!run) throw new Error('There is no active campaign.');
  const campaign = content.library.campaigns.find(item => item.id === run.campaignId);
  const level = content.library.levels.find(item => item.id === run.levelIds[run.index]);
  if (!campaign || !level || campaignRevision(content, campaign) !== run.revision) {
    throw new Error('This saved campaign was made with a different content revision. Restore that version to resume it.');
  }
  // The finale is whichever mission is won last, not the campaign's last level.
  return { run, campaign, level, finale: run.accepted.length === run.levelIds.length - 1 };
}

/** Choose which unwon mission of the active run to play next. */
export function chooseMission(save: CampaignSave, runId: string, index: number): CampaignSave {
  const run = save.run;
  if (run?.id !== runId || !Number.isInteger(index) || index < 0 || index >= run.levelIds.length || wonLevels(run).has(index)) {
    throw new Error('This mission is unavailable.');
  }
  if (index === run.index) return save;
  return { ...save, run: { ...run, index, plan: newDeployPlan() } };
}

export function setPlacement(save: CampaignSave, runId: string, index: number, plan: DeployPlan): CampaignSave {
  if (save.run?.id !== runId || save.run.index !== index) throw new Error('This mission checkpoint has changed.');
  const issue = deploymentAssignmentIssue(plan.zones, save.army.soldiers); if (issue) throw new Error(issue);
  return { ...save, run: { ...save.run, plan: structuredClone(plan) } };
}

export function abandonCampaign(save: CampaignSave): CampaignSave {
  if (!save.run) throw new Error('There is no active campaign.');
  return { ...save, run: null };
}

/**
 * Settings → Reset profile: back to a new player's save (starting troops and credits; no wins, unlocks, vehicles or
 * bought credits). An open credit claim is kept so its server entitlement is still consumed, not granted again.
 */
export function resetProfile(save: CampaignSave, settings?: GameSettings): CampaignSave {
  const fresh = initialCampaign(settings);
  return save.creditClaim ? { ...fresh, creditClaim: save.creditClaim } : fresh;
}

export function changeSquads(save: CampaignSave, change: SquadChange): CampaignSave {
  const squads = changeSquadRoster({ soldiers: save.army.soldiers, squads: save.squads }, change);
  // A crew member leaving the squad, or the squad being deleted, returns that vehicle to stock.
  return { ...save, squads, army: reconcileSquadVehicles(save.army, squads) };
}

/** The purchasable price, including free unlocks, or null when unavailable. */
export function armoryPrice(save: CampaignSave, id: AbilityId, prices?: ArmoryPrices) {
  const price = armoryCost(prices, id);
  return save.run?.accepted.length && !save.abilities.includes(id) && save.army.credits >= price ? price : null;
}

export function unlockAbility(save: CampaignSave, id: AbilityId, prices?: ArmoryPrices): CampaignSave {
  const price = armoryPrice(save, id, prices);
  if (price === null) throw new Error('This ability cannot be purchased now.');
  return { ...save, army: { ...save.army, credits: save.army.credits - price },
    run: { ...save.run!, armorySpent: save.run!.armorySpent + price }, abilities: [...save.abilities, id] };
}

/** The total price of `count` recruits, or null when they cannot be bought now. */
export function recruitPrice(save: CampaignSave, count: number, settings?: GameSettings) {
  const price = count * recruitCost(settings);
  return Number.isSafeInteger(count) && count > 0 && save.army.soldiers.length + count <= MAX_ARMY
    && save.army.credits >= price ? price : null;
}

/** Buys `count` level-one riflemen. They join unassigned; spending during a run counts toward its Armory total. */
export function recruitSoldiers(save: CampaignSave, count: number, settings: GameSettings): CampaignSave {
  const price = recruitPrice(save, count, settings);
  if (price === null) throw new Error('These soldiers cannot be recruited now.');
  const recruits = freshRecruits(count, save.nextSoldier, NEW_PLAYER_SEED ^ save.nextSoldier, settings);
  return { ...save, nextSoldier: save.nextSoldier + count,
    army: { ...save.army, soldiers: [...save.army.soldiers, ...recruits], credits: save.army.credits - price },
    run: save.run && { ...save.run, armorySpent: save.run.armorySpent + price } };
}

/** Adds purchased credits and records the claim, in one save, before the server entitlement is consumed. */
export function grantPurchasedCredits(save: CampaignSave, claim: CreditClaim): CampaignSave {
  if (save.creditClaim) throw new Error('A credit purchase is still being confirmed.');
  if (!Number.isSafeInteger(claim.amount) || claim.amount <= 0) throw new Error('Purchased credits must be a positive amount.');
  return { ...save, army: { ...save.army, credits: save.army.credits + claim.amount }, creditClaim: claim };
}
/** The server consume for `referenceId` landed: forget the claim. */
export function settleCreditClaim(save: CampaignSave, referenceId: string): CampaignSave {
  if (save.creditClaim?.referenceId !== referenceId) return save;
  const { creditClaim: _settled, ...rest } = save;
  return rest;
}

/** Jumpjets, like every other piece of equipment, stay locked until a campaign reward unlocks them. */
export function battleUnlocks(save: CampaignSave) {
  return new Set<UpgradeId>([...save.equipment, ...(save.equipment.includes('truck') ? ['walker' as const] : []), ...save.abilities]);
}

export function playerMission(level: Level, campaign: Campaign): Level {
  // A level's own look wins; the campaign's colours only fill in for levels with no colours and no biome.
  return { ...level, appearance: level.appearance ?? (level.biome ? undefined : campaign.appearance), upgrades: UPGRADES.map(item => item.id) };
}

export function acceptMission(save: CampaignSave, content: CampaignContent, runId: string, index: number, result: MissionResult) {
  const { run, campaign, level, finale } = currentMission(save, content);
  if (run.id !== runId || run.index !== index || result.outcome !== 'plutonians') throw new Error('This result cannot be accepted.');
  const next = structuredClone(save);
  next.army = structuredClone(result.army);
  next.squads = reconcileSquads(save.squads, next.army.soldiers);
  // Survivors keep their vehicle; vehicles bought in battle, or left without crew, come back as idle stock.
  next.army = reconcileSquadVehicles(next.army, next.squads, true);
  // Simulations initialize carried soldiers and hulls at full health. Only identity and remaining equipment carry over.
  next.nextTruck = Math.max(next.nextTruck, result.nextTruck ?? 1, ...(ownedVehicles(next.army).map(truck => truck.id + 1)));
  const summary: AcceptedLevel = { id: level.id, index, defeated: result.defeated,
    casualties: result.report?.casualties ?? save.army.soldiers.length - result.army.soldiers.length,
    earned: result.army.credits - save.army.credits + result.spent, spent: result.spent };
  const accepted = [...run.accepted, summary];
  let promoted = 0;
  if (finale) {
    next.completed.push(campaign.id);
    next.equipment = [...new Set([...next.equipment, ...(campaign.rewards ?? [])])];
    for (const soldier of next.army.soldiers) {
      const level = promotedLevel(soldier.level, rankCap(content.settings));
      if (level > soldier.level) { soldier.level = level; promoted++; }
    }
    next.victories = { ...next.victories, [campaign.id]: { levels: accepted, armorySpent: run.armorySpent, promoted } };
    next.run = null;
  } else {
    // Point at the first mission still to win; the player can choose any other.
    const won = wonLevels({ ...run, accepted });
    next.run = { ...run, index: run.levelIds.findIndex((_, i) => !won.has(i)), plan: newDeployPlan(), accepted };
  }
  return { next, victory: finale ? { campaign, accepted, armorySpent: run.armorySpent, promoted } : undefined };
}

/**
 * A lost Live mission (or a retreat from one): the army is what came back, so the fallen, lost vehicles and spent credits
 * stay gone and kill rewards are kept. The mission stays unwon; its deployment keeps only soldiers who are still alive.
 */
export function acceptDefeat(save: CampaignSave, content: CampaignContent, runId: string, index: number, result: MissionResult): CampaignSave {
  const { run } = currentMission(save, content);
  if (run.id !== runId || run.index !== index || result.outcome === 'plutonians') throw new Error('This result cannot be accepted.');
  const next = structuredClone(save);
  next.army = structuredClone(result.army);
  next.squads = reconcileSquads(save.squads, next.army.soldiers);
  next.nextTruck = Math.max(next.nextTruck, result.nextTruck ?? 1, ...(ownedVehicles(next.army).map(truck => truck.id + 1)));
  next.run = { ...run, plan: survivingPlan(run.plan, next.army.soldiers) };
  return next;
}
/** `plan` without soldiers who are no longer in the army; a group left empty is removed. */
function survivingPlan(plan: DeployPlan, soldiers: readonly { id: number }[]): DeployPlan {
  const living = new Set(soldiers.map(soldier => soldier.id)), next = structuredClone(plan);
  next.zones = next.zones.flatMap(zone => {
    if (!zone.soldierIds) return [zone];
    const soldierIds = zone.soldierIds.filter(id => living.has(id));
    return soldierIds.length ? [{ ...zone, soldierIds, count: soldierIds.length }] : [];
  });
  return next;
}

export function decodeCampaign(raw: string | null, settings?: GameSettings): CampaignSave {
  if (raw === null) return initialCampaign(settings);
  const value = JSON.parse(raw) as CampaignSave | null;
  if (!value || value.version !== 1) throw new Error('This campaign save uses an unsupported version.');
  const { run } = value;
  if (!Number.isInteger(value.revision) || value.revision < 1 || typeof value.operation !== 'string'
    || !Array.isArray(value.army?.soldiers) || !Array.isArray(value.army?.trucks) || !Number.isSafeInteger(value.army?.credits)
    || !Array.isArray(value.army.crews) || value.army.credits < 0
    || !Number.isSafeInteger(value.nextSoldier) || !Number.isSafeInteger(value.nextTruck)
    || value.nextSoldier < 1 || value.nextTruck < 1
    || value.army.soldiers.some(soldier => !soldier || !Number.isSafeInteger(soldier.id) || soldier.id < 1 || soldier.id >= value.nextSoldier
      || typeof soldier.name !== 'string' || !Number.isInteger(soldier.level) || !Number.isInteger(soldier.inventory))
    || value.army.trucks.some(truck => !truck || !Number.isSafeInteger(truck.id) || truck.id < 1 || truck.id >= value.nextTruck || !Array.isArray(truck.crew))
    || !validateOwnedVehicles(value.army, value.nextTruck)
    || !Array.isArray(value.equipment) || value.equipment.some(id => !Object.hasOwn(CAMPAIGN_PRICES, id))
    || !Array.isArray(value.abilities) || value.abilities.some(id => !ARMORY.some(offer => offer.id === id))
    || !Array.isArray(value.completed) || !Array.isArray(value.abandoned)
    || run !== null && (!run || typeof run.id !== 'string' || typeof run.campaignId !== 'string' || typeof run.revision !== 'string'
      || !Array.isArray(run.levelIds) || !Number.isInteger(run.index) || run.index < 0 || run.index >= run.levelIds.length
      || !Array.isArray(run.accepted) || run.accepted.length >= run.levelIds.length
      || run.accepted.some(level => level.index !== undefined && (!Number.isInteger(level.index) || level.index < 0 || level.index >= run.levelIds.length))
      || wonLevels(run).size !== run.accepted.length || wonLevels(run).has(run.index) || !Array.isArray(run.plan?.zones)
      || !Number.isInteger(run.plan.zone) || run.plan.counts !== undefined && (!Array.isArray(run.plan.counts)
        || run.plan.counts.some(count => !Number.isInteger(count) || count < 0)))
    || value.creditClaim !== undefined && (typeof value.creditClaim?.referenceId !== 'string'
      || !Number.isSafeInteger(value.creditClaim.amount) || value.creditClaim.amount <= 0)) {
    throw new Error('This campaign save could not be read.');
  }
  // Version 1 saves from before player squads have no squad field.
  const squads = value.squads === undefined ? [] : value.squads;
  if (run && deploymentAssignmentIssue(run.plan.zones, value.army.soldiers)) throw new Error('This campaign deployment roster could not be read.');
  if (!validSquads(squads, value.army.soldiers)) throw new Error('This campaign squad roster could not be read.');
  if (value.equipmentStock !== undefined && !validEquipmentStock(value.equipmentStock)) throw new Error('This campaign equipment stock could not be read.');
  const typed = withVehicles(value.army, ownedVehicles(value.army));
  if (!validateOwnedVehicles(typed, value.nextTruck)) throw new Error('This campaign save has invalid vehicle assignments.');
  // Crews from before squad vehicles, or outside any squad, return their chassis to stock.
  return { ...value, army: reconcileSquadVehicles(typed, squads), squads, abandoned: [] };
}
