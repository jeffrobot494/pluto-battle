import type { Campaign, Level, Library } from './content.ts';

/**
 * Which missions the player has won, and what follows from that. Missions are picked freely from any campaign: the save
 * holds no "current campaign" or "current mission". This module is the only reader of `progress`; menus, the controller
 * and the save rules ask it instead of inspecting the save.
 */

/** One mission of one campaign. A level may appear in several campaigns, so both ids are needed. */
export interface MissionRef { campaignId: string; levelId: string }
/** A won mission's summary, kept for the campaign victory screen. */
export interface AcceptedLevel { id: string; defeated: number; casualties: number; earned: number; spent: number }
export interface CampaignProgress { won: AcceptedLevel[] }
/** The parts of a save this module reads. */
export interface ProgressSave { progress: Readonly<Record<string, CampaignProgress>>; completed: readonly string[] }

export type MissionStatus = 'Ready' | 'Completed';
export type CampaignStatus = 'Completed' | 'In progress' | 'Available' | 'Unavailable';

export const sameMission = (a: MissionRef, b: MissionRef) => a.campaignId === b.campaignId && a.levelId === b.levelId;

/** Campaigns the player can open: published, with at least one level. */
export function playableCampaigns(library: Library) {
  return library.campaigns.filter(campaign => campaign.levels.length && campaign.published !== false);
}

export function wonMissions(save: ProgressSave, campaignId: string): readonly AcceptedLevel[] {
  return save.progress[campaignId]?.won ?? [];
}
export function isWon(save: ProgressSave, mission: MissionRef) {
  return wonMissions(save, mission.campaignId).some(level => level.id === mission.levelId);
}
export function missionStatus(save: ProgressSave, mission: MissionRef): MissionStatus {
  return isWon(save, mission) ? 'Completed' : 'Ready';
}
export function campaignStatus(save: ProgressSave, campaign: Campaign): CampaignStatus {
  if (save.completed.includes(campaign.id)) return 'Completed';
  if (!campaign.levels.length || campaign.published === false) return 'Unavailable';
  return wonMissions(save, campaign.id).length ? 'In progress' : 'Available';
}
/** Winning `levelId` would win the campaign: every other level is won and its reward has not been paid. */
export function isFinale(save: ProgressSave, campaign: Campaign, levelId: string) {
  return !save.completed.includes(campaign.id)
    && campaign.levels.every(id => id === levelId || isWon(save, { campaignId: campaign.id, levelId: id }));
}

/** A mission the player may start: its campaign is playable, the level is in it, and it is not yet won. */
export function playableMission(save: ProgressSave, library: Library, mission: MissionRef) {
  const campaign = playableCampaigns(library).find(item => item.id === mission.campaignId);
  const index = campaign?.levels.indexOf(mission.levelId) ?? -1;
  const level = library.levels.find(item => item.id === mission.levelId);
  if (!campaign || index < 0 || !level || isWon(save, mission)) throw new Error('This mission is unavailable.');
  return { campaign, level: level as Level, index, finale: isFinale(save, campaign, level.id) };
}

/** `progress` with `summary` recorded as won in `campaignId`. */
export function recordWin(progress: ProgressSave['progress'], campaignId: string, summary: AcceptedLevel): Record<string, CampaignProgress> {
  return { ...progress, [campaignId]: { won: [...(progress[campaignId]?.won ?? []), summary] } };
}

export function validProgress(value: unknown): value is Record<string, CampaignProgress> {
  return !!value && typeof value === 'object' && !Array.isArray(value) && Object.values(value).every(entry =>
    Array.isArray(entry?.won) && entry.won.every((level: AcceptedLevel) => typeof level?.id === 'string'
      && [level.defeated, level.casualties, level.earned, level.spent].every(Number.isFinite)));
}
