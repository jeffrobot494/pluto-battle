/**
 * Captured-planet income (plan §7 D2/D3). Pure: no wall-clock reads; the caller passes a trusted time.
 *
 * FOUNDATION STUB — Package D replaces the bodies (rates resolver, save field, settlement) without changing these
 * signatures; the controller already calls them at its safe checkpoints.
 */
import type { CampaignContent, CampaignSave } from './campaign.ts';
import type { Campaign, Library } from './content.ts';
import { NO_RATES, type IncomeGrant, type PlanetRates } from './pluto-loop.ts';

/** A trusted clock: epoch milliseconds, or undefined when no trusted time is available now (never the device clock in a host). */
export interface IncomeClock { now(): Promise<number | undefined> }

/** The one resolver for a campaign's authored rates (preview, map, receipt and settlement all use it). */
export function campaignRates(_campaign: Campaign): PlanetRates { return NO_RATES; }

/** The rates stored for a captured planet (what it pays), or undefined if it has no income record. */
export function ownedRates(_save: CampaignSave, _campaignId: string): PlanetRates | undefined { return undefined; }

/** The empire's total hourly contribution from every captured planet's stored rates. */
export function empireRates(_save: CampaignSave, _library: Library): PlanetRates { return NO_RATES; }

/**
 * Pays whole completed hours owed at `nowMs`. Returns undefined when nothing changes (no write). Throws on unsafe
 * arithmetic. Also initializes pending capture timestamps (no backpay) on the first trusted time.
 */
export function settleIncome(_save: CampaignSave, _content: CampaignContent, _nowMs: number): { next: CampaignSave; grant: IncomeGrant } | undefined {
  return undefined;
}

/** In the same save as a planet's capture: start its income record at `nowMs` (undefined: pending until a trusted sync). */
export function startIncome(save: CampaignSave, _content: CampaignContent, _campaignId: string, _nowMs: number | undefined): CampaignSave {
  return save;
}
