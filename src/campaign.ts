import { ownedVehicles, withVehicles, validateOwnedVehicles } from './owned-vehicles.ts';
import { WEAPON_ID } from './config.ts';
import { ARMORY, armoryCost, recruitCost, type ArmoryPrices } from './armory.ts';
import { CAMPAIGN_PRICES, MAX_ARMY, MAX_CREDITS_PER_HOUR, MAX_RECRUITS_PER_HOUR, missionIssue, type Campaign, type Level, type Library } from './content.ts';
import { defaultGameSettings, rankCap, type GameSettings } from './game-settings.ts';
import { STARTING_SOLDIER_LEVEL, promotedLevel } from './progression.ts';
import { changeSquadRoster, reconcileSquads, validSquads, type SquadChange, type SquadRecord } from './squads.ts';
import { validEquipmentStock, type EquipmentStock } from './squad-management.ts';
import { reconcileSquadVehicles } from './squad-vehicles.ts';
import { ArmyPreview, deploymentAssignmentIssue, openingArmy, prepareMission, startPositions, type MissionArmy, type MissionResult } from './mission.ts';
import type { DeployPlan } from './mission-deploy.ts';
import type { TuningDefaults } from './tuning.ts';
import { isWon, playableMission, recordWin, sameMission, validProgress, type AcceptedLevel, type CampaignProgress, type MissionRef } from './campaign-progress.ts';
import { type AbilityUpgrade, type PricedUpgradeId, type UpgradeId } from './upgrades.ts';

export { ARMORY } from './armory.ts';
type AbilityId = AbilityUpgrade['id'];
export const NEW_PLAYER_CREDITS = 100;
/** Soldiers a new save starts with. Campaigns never add soldiers; the player recruits more in the Armory. */
export const NEW_PLAYER_SOLDIERS = 100;
/** Fixed so that every new save, including competing first opens of one store, starts with the same soldiers. */
const NEW_PLAYER_SEED = 0x5017d1e5;

export type { AcceptedLevel, MissionRef } from './campaign-progress.ts';
interface CompletedCampaign { levels: AcceptedLevel[]; promoted: number }
/** The deployment last drawn, and the mission it was drawn for. Opening a different mission starts a new plan. */
export interface SavedDeployment { mission: MissionRef; plan: DeployPlan }
/** Version 2 has no campaign run: missions are chosen freely from any campaign. Older saves are reset on load. */
export const SAVE_VERSION = 2;
export interface CampaignSave {
  version: typeof SAVE_VERSION; revision: number; operation: string; nextSoldier: number; nextTruck: number;
  army: MissionArmy; squads: SquadRecord[]; equipment: PricedUpgradeId[]; abilities: AbilityId[];
  equipmentStock?: EquipmentStock;
  /** Won missions per campaign id (see campaign-progress.ts). */
  progress: Record<string, CampaignProgress>;
  /** Campaigns whose every mission is won and whose reward has been paid. */
  completed: string[];
  deployment: SavedDeployment | null;
  victories?: Record<string, CompletedCampaign>;
  /** Bought credits already added to `army.credits` whose consume on the RUN server is not yet confirmed. */
  creditClaim?: CreditClaim;
  /**
   * Captured-planet income (src/income.ts), one record per completed campaign id. Optional and additive: older saves
   * have none, and their completed planets are initialized at the first trusted settlement without backpay.
   */
  incomeByCampaign?: Record<string, IncomeRecord>;
}
/**
 * A captured planet's income: the rates stored at capture (never repriced by later content edits) and the trusted time
 * (epoch ms) through which it has been settled. `throughMs: null` means the capture saved without trusted time; the
 * first trusted settlement starts it then, with no backpay.
 */
export interface IncomeRecord { throughMs: number | null; creditsPerHour: number; recruitsPerHour: number }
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
  version: SAVE_VERSION, revision: 0, operation: '', nextSoldier: NEW_PLAYER_SOLDIERS + 1, nextTruck: 1,
  army: { soldiers: freshRecruits(NEW_PLAYER_SOLDIERS, 1, NEW_PLAYER_SEED, settings), crews: [], trucks: [], credits: NEW_PLAYER_CREDITS },
  squads: [], equipment: [], abilities: [], progress: {}, completed: [], deployment: null, victories: {},
});
/**
 * `count` free level-one riflemen join unassigned, with ids from `nextSoldier` (the same recruits the Armory sells, but
 * nothing is charged). The caller keeps the army within MAX_ARMY.
 */
export function addRecruits(save: CampaignSave, count: number, settings: GameSettings): CampaignSave {
  if (!Number.isSafeInteger(count) || count < 0 || save.army.soldiers.length + count > MAX_ARMY) throw new Error('These soldiers cannot join now.');
  if (!count) return save;
  const recruits = freshRecruits(count, save.nextSoldier, NEW_PLAYER_SEED ^ save.nextSoldier, settings);
  return { ...save, nextSoldier: save.nextSoldier + count, army: { ...save.army, soldiers: [...save.army.soldiers, ...recruits] } };
}
export const newDeployPlan = (): DeployPlan => ({ zone: 0, zones: [] });

export function campaignLevels(content: CampaignContent, campaign: Campaign) {
  return campaign.levels.map(id => content.library.levels.find(level => level.id === id)!);
}

export function publicationIssue(content: CampaignContent, campaign: Campaign) {
  if (!campaign.levels.length) return 'Add at least one level before publishing.';
  const levels = campaignLevels(content, campaign);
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

/** A mission the player may start now, with its saved deployment plan (a new plan unless it was the last one drawn). */
export function missionToPlay(save: CampaignSave, content: CampaignContent, mission: MissionRef) {
  const found = playableMission(save, content.library, mission);
  if (missionIssue(found.level)) throw new Error('This mission is invalid.');
  const plan = save.deployment && sameMission(save.deployment.mission, mission) ? save.deployment.plan : newDeployPlan();
  return { ...found, mission: { campaignId: found.campaign.id, levelId: found.level.id }, plan };
}

export function setPlacement(save: CampaignSave, mission: MissionRef, plan: DeployPlan): CampaignSave {
  if (isWon(save, mission)) throw new Error('This mission checkpoint has changed.');
  const issue = deploymentAssignmentIssue(plan.zones, save.army.soldiers); if (issue) throw new Error(issue);
  return { ...save, deployment: { mission: { ...mission }, plan: structuredClone(plan) } };
}

/**
 * Settings → Reset profile: back to a new player's save (starting troops and credits; no wins, unlocks, vehicles,
 * captured-planet income or bought credits). An open credit claim is kept so its server entitlement is still consumed, not granted again.
 */
export function resetProfile(save: Pick<CampaignSave, 'creditClaim'>, settings?: GameSettings): CampaignSave {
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
  return !save.abilities.includes(id) && save.army.credits >= price ? price : null;
}

export function unlockAbility(save: CampaignSave, id: AbilityId, prices?: ArmoryPrices): CampaignSave {
  const price = armoryPrice(save, id, prices);
  if (price === null) throw new Error('This ability cannot be purchased now.');
  return { ...save, army: { ...save.army, credits: save.army.credits - price }, abilities: [...save.abilities, id] };
}

/** The total price of `count` recruits, or null when they cannot be bought now. */
export function recruitPrice(save: CampaignSave, count: number, settings?: GameSettings) {
  const price = count * recruitCost(settings);
  return Number.isSafeInteger(count) && count > 0 && save.army.soldiers.length + count <= MAX_ARMY
    && save.army.credits >= price ? price : null;
}

/** Buys `count` level-one riflemen. They join unassigned. */
export function recruitSoldiers(save: CampaignSave, count: number, settings: GameSettings): CampaignSave {
  const price = recruitPrice(save, count, settings);
  if (price === null) throw new Error('These soldiers cannot be recruited now.');
  const joined = addRecruits(save, count, settings);
  return { ...joined, army: { ...joined.army, credits: save.army.credits - price } };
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

/** Every piece of equipment (jumpjets, trucks and walkers included) stays locked until its own campaign reward unlocks it. */
export function battleUnlocks(save: CampaignSave) {
  return new Set<UpgradeId>([...save.equipment, ...save.abilities]);
}

export function playerMission(level: Level, campaign: Campaign): Level {
  // A level's own look wins; the campaign's colours only fill in for levels with no colours and no biome.
  return { ...level, appearance: level.appearance ?? (level.biome ? undefined : campaign.appearance) };
}

/** The army, squads and vehicles a finished live battle brings back. */
function returningArmy(save: CampaignSave, result: MissionResult, next: CampaignSave, won: boolean) {
  next.army = structuredClone(result.army);
  next.squads = reconcileSquads(save.squads, next.army.soldiers);
  // Survivors keep their vehicle; vehicles bought in battle, or left without crew, come back as idle stock.
  next.army = reconcileSquadVehicles(next.army, next.squads, true);
  if (won && result.stockRecovery) {
    const stock = { ...save.equipmentStock };
    for (const [kind, count] of Object.entries(result.stockRecovery)) {
      const key = kind as keyof typeof stock;
      stock[key] = (stock[key] ?? 0) + count;
    }
    next.equipmentStock = stock;
  }
  // Simulations initialize carried soldiers and hulls at full health. Only identity and remaining equipment carry over.
  next.nextTruck = Math.max(next.nextTruck, result.nextTruck ?? 1, ...(ownedVehicles(next.army).map(truck => truck.id + 1)));
}

/** A won live mission: it is recorded as won, and when it was the campaign's last unwon mission, the campaign's rewards are paid. */
export function acceptMission(save: CampaignSave, content: CampaignContent, mission: MissionRef, result: MissionResult) {
  if (isWon(save, mission) || result.outcome !== 'plutonians') throw new Error('This result cannot be accepted.');
  const { campaign, level, finale } = playableMission(save, content.library, mission);
  const next = structuredClone(save);
  returningArmy(save, result, next, true);
  const summary: AcceptedLevel = { id: level.id, defeated: result.defeated,
    casualties: result.report?.casualties ?? save.army.soldiers.length - result.army.soldiers.length,
    earned: result.army.credits - save.army.credits + result.spent, spent: result.spent };
  next.progress = recordWin(save.progress, campaign.id, summary);
  next.deployment = next.deployment && !sameMission(next.deployment.mission, mission)
    ? { ...next.deployment, plan: survivingPlan(next.deployment.plan, next.army.soldiers) } : null;
  if (!finale) return { next, victory: undefined };
  const accepted = next.progress[campaign.id].won;
  let promoted = 0;
  const creditReward = campaign.creditReward ?? 0;
  next.completed.push(campaign.id);
  next.army.credits += creditReward;
  // Rewards the army did not own before this victory (another campaign may have awarded the same item): the victory card
  // celebrates only these, and lists the rest as already owned.
  const unlocked = (campaign.rewards ?? []).filter(id => !save.equipment.includes(id));
  next.equipment = [...new Set([...next.equipment, ...(campaign.rewards ?? [])])];
  for (const soldier of next.army.soldiers) {
    const level = promotedLevel(soldier.level, rankCap(content.settings));
    if (level > soldier.level) { soldier.level = level; promoted++; }
  }
  next.victories = { ...next.victories, [campaign.id]: { levels: accepted, promoted } };
  return { next, victory: { campaign, accepted, promoted, creditReward, unlocked } };
}

/**
 * A lost Live mission (or a retreat from one): the army is what came back, so the fallen, lost vehicles and spent credits
 * stay gone and kill rewards are kept. The mission stays unwon; its deployment keeps only soldiers who are still alive.
 */
export function acceptDefeat(save: CampaignSave, content: CampaignContent, mission: MissionRef, result: MissionResult): CampaignSave {
  if (result.outcome === 'plutonians') throw new Error('This result cannot be accepted.');
  playableMission(save, content.library, mission);
  const next = structuredClone(save);
  returningArmy(save, result, next, false);
  if (next.deployment) next.deployment.plan = survivingPlan(next.deployment.plan, next.army.soldiers);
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
  // Saves from before free mission choice (version 1) start over, keeping only an open credit claim so its server
  // entitlement is consumed rather than granted again. The revision carries on so the store's history stays ordered.
  if (value && (value.version as number) === 1 && Number.isInteger(value.revision)) {
    return { ...resetProfile(value, settings), revision: value.revision };
  }
  if (!value || value.version !== SAVE_VERSION) throw new Error('This campaign save uses an unsupported version.');
  const { deployment } = value;
  if (!Number.isInteger(value.revision) || value.revision < 1 || typeof value.operation !== 'string'
    || !Array.isArray(value.army?.soldiers) || value.army.trucks !== undefined && !Array.isArray(value.army.trucks) || !Number.isSafeInteger(value.army?.credits)
    || value.army.crews !== undefined && (!Array.isArray(value.army.crews) || value.army.crews.some(crew => !Array.isArray(crew))) || value.army.credits < 0
    || !Number.isSafeInteger(value.nextSoldier) || !Number.isSafeInteger(value.nextTruck)
    || value.nextSoldier < 1 || value.nextTruck < 1
    || value.army.soldiers.some(soldier => !soldier || !Number.isSafeInteger(soldier.id) || soldier.id < 1 || soldier.id >= value.nextSoldier
      || typeof soldier.name !== 'string' || !Number.isInteger(soldier.level) || !Number.isInteger(soldier.inventory)
      || soldier.lifetimeKills !== undefined && (!Number.isSafeInteger(soldier.lifetimeKills) || soldier.lifetimeKills < 0))
    || value.army.trucks?.some(truck => !truck || !Number.isSafeInteger(truck.id) || truck.id < 1 || truck.id >= value.nextTruck || !Array.isArray(truck.crew))
    || !validateOwnedVehicles(value.army, value.nextTruck)
    || !Array.isArray(value.equipment) || value.equipment.some(id => !Object.hasOwn(CAMPAIGN_PRICES, id))
    || !Array.isArray(value.abilities) || value.abilities.some(id => !ARMORY.some(offer => offer.id === id))
    || !Array.isArray(value.completed) || !validProgress(value.progress)
    || deployment !== null && (!deployment || typeof deployment.mission?.campaignId !== 'string' || typeof deployment.mission.levelId !== 'string'
      || !Array.isArray(deployment.plan?.zones) || !Number.isInteger(deployment.plan.zone)
      || deployment.plan.counts !== undefined && (!Array.isArray(deployment.plan.counts)
        || deployment.plan.counts.some(count => !Number.isInteger(count) || count < 0)))
    || value.creditClaim !== undefined && (typeof value.creditClaim?.referenceId !== 'string'
      || !Number.isSafeInteger(value.creditClaim.amount) || value.creditClaim.amount <= 0)) {
    throw new Error('This campaign save could not be read.');
  }
  const squads = value.squads ?? [];
  if (deployment && deploymentAssignmentIssue(deployment.plan.zones, value.army.soldiers)) throw new Error('This campaign deployment roster could not be read.');
  if (!validSquads(squads, value.army.soldiers)) throw new Error('This campaign squad roster could not be read.');
  if (value.equipmentStock !== undefined && !validEquipmentStock(value.equipmentStock)) throw new Error('This campaign equipment stock could not be read.');
  if (value.incomeByCampaign !== undefined && !validIncome(value.incomeByCampaign, value.completed)) throw new Error('This campaign income could not be read.');
  const typed = withVehicles(value.army, ownedVehicles(value.army));
  if (!validateOwnedVehicles(typed, value.nextTruck)) throw new Error('This campaign save has invalid vehicle assignments.');
  // Crews outside any squad return their chassis to stock.
  return { ...value, army: reconcileSquadVehicles(typed, squads), squads };
}
/**
 * Income records: a plain object keyed by distinct completed campaign ids (an object cannot hold one id twice), each
 * with safe whole-number rates and a safe non-negative time or null. Deterministic: no clock is read.
 */
function validIncome(value: unknown, completed: readonly string[]): value is Record<string, IncomeRecord> {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype) return false;
  const rate = (n: unknown, max: number) => Number.isSafeInteger(n) && (n as number) >= 0 && (n as number) <= max;
  return Object.entries(value).every(([id, record]) => id.length > 0 && completed.includes(id)
    && !!record && typeof record === 'object' && !Array.isArray(record)
    && (record.throughMs === null || Number.isSafeInteger(record.throughMs) && record.throughMs >= 0)
    && rate(record.creditsPerHour, MAX_CREDITS_PER_HOUR) && rate(record.recruitsPerHour, MAX_RECRUITS_PER_HOUR));
}
