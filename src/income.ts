/**
 * Captured-planet income (plan §7 D2/D3). Pure: no wall-clock reads; the caller passes a trusted time.
 *
 * A planet captured by a live win starts an income record in the same save (startIncome): the rates in force then,
 * and the trusted time it was captured (or null when none was available). Settlement (settleIncome) pays each world's
 * whole completed hours since its record's time, advances that time by exactly those hours (a partial hour carries
 * over), and caps one absence at INCOME_CATCH_UP_HOURS: hours beyond the cap are consumed, reported and never paid.
 * Recruits join free with fresh ids up to MAX_ARMY; any beyond it are skipped (no backlog) while credits still pay.
 */
import { addRecruits, type CampaignContent, type CampaignSave, type IncomeRecord } from './campaign.ts';
import { DEFAULT_CREDITS_PER_HOUR, DEFAULT_RECRUITS_PER_HOUR, MAX_ARMY, type Campaign, type Library } from './content.ts';
import type { IncomeGrant, PlanetRates } from './pluto-loop.ts';

/** A trusted clock: epoch milliseconds, or undefined when no trusted time is available now (never the device clock in a host). */
export interface IncomeClock { now(): Promise<number | undefined> }

export const HOUR_MS = 3_600_000;
/** Most hours one settlement pays per world (a tuning proposal; see docs/pluto-loop-balance.md). */
export const INCOME_CATCH_UP_HOURS = 24;

/** The one resolver for a campaign's authored rates (preview, map, receipt and settlement all use it). */
export function campaignRates(campaign: Pick<Campaign, 'creditsPerHour' | 'recruitsPerHour'> | undefined): PlanetRates {
  return { creditsPerHour: campaign?.creditsPerHour ?? DEFAULT_CREDITS_PER_HOUR, recruitsPerHour: campaign?.recruitsPerHour ?? DEFAULT_RECRUITS_PER_HOUR };
}

/** The rates stored for a captured planet (what it pays), or undefined if it has no income record. */
export function ownedRates(save: Pick<CampaignSave, 'incomeByCampaign'>, campaignId: string): PlanetRates | undefined {
  const record = save.incomeByCampaign && Object.hasOwn(save.incomeByCampaign, campaignId) ? save.incomeByCampaign[campaignId] : undefined;
  return record && { creditsPerHour: record.creditsPerHour, recruitsPerHour: record.recruitsPerHour };
}

/**
 * The empire's total hourly contribution from every captured planet's stored rates. A planet later renamed, hidden or
 * removed from the library keeps contributing what it earned (the library is not consulted).
 */
export function empireRates(save: Pick<CampaignSave, 'incomeByCampaign'>, _library?: Library): PlanetRates {
  let creditsPerHour = 0, recruitsPerHour = 0;
  for (const record of Object.values(save.incomeByCampaign ?? {})) {
    creditsPerHour += record.creditsPerHour; recruitsPerHour += record.recruitsPerHour;
  }
  return { creditsPerHour, recruitsPerHour };
}

/** The workstation's forecast uses the first hourly boundary shared by the earliest source(s). */
export function incomeOverview(save: Pick<CampaignSave, 'army' | 'completed' | 'incomeByCampaign'>, library: Library) {
  const records = { ...save.incomeByCampaign };
  // Legacy captures will start with these same rates at their first trusted settlement.
  for (const id of save.completed) {
    if (!Object.hasOwn(records, id)) records[id] = { throughMs: null, ...campaignRates(library.campaigns.find(campaign => campaign.id === id)) };
  }
  const sources = Object.entries(records).map(([id, record]) => {
    const campaign = library.campaigns.find(item => item.id === id);
    return { ...record, name: campaign?.planet ?? campaign?.name ?? `Uncharted planet (${id})` };
  });
  let next: { at: number; credits: number; recruits: number; planets: string[] } | undefined;
  for (const source of sources) {
    if (source.throughMs === null || (!source.creditsPerHour && !source.recruitsPerHour)) continue;
    const at = source.throughMs + HOUR_MS;
    if (!Number.isSafeInteger(at)) continue;
    if (!next || at < next.at) next = { at, credits: 0, recruits: 0, planets: [] };
    if (at !== next.at) continue;
    next.credits += source.creditsPerHour;
    next.recruits += source.recruitsPerHour;
    next.planets.push(source.name);
  }
  const room = Math.max(0, MAX_ARMY - save.army.soldiers.length);
  return { sources, rates: empireRates({ incomeByCampaign: records }),
    next: next && { ...next, recruits: Math.min(room, next.recruits), armyLimited: next.recruits > room } };
}

const safe = (value: number) => {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error('Income could not be calculated safely.');
  return value;
};

/**
 * Pays whole completed hours owed at `nowMs`. Returns undefined when nothing changes (no write). Throws on unsafe
 * arithmetic, without changing anything. Also starts pending records and completed planets that have no record yet
 * (older saves) at `nowMs`, with no backpay and no second capture grant.
 *
 * `grant.hours` / `grant.clippedHours` are the most hours paid / clipped for any one world in this settlement.
 */
export function settleIncome(save: CampaignSave, content: CampaignContent, nowMs: number,
  options: { capHours?: number } = {}): { next: CampaignSave; grant: IncomeGrant } | undefined {
  const now = safe(nowMs), cap = safe(options.capHours ?? INCOME_CATCH_UP_HOURS);
  const records: Record<string, IncomeRecord> = { ...save.incomeByCampaign };
  let changed = false, credits = 0, recruits = 0, hours = 0, clippedHours = 0;
  for (const id of save.completed) {
    if (Object.hasOwn(records, id)) continue;
    records[id] = { throughMs: now, ...campaignRates(content.library.campaigns.find(campaign => campaign.id === id)) };
    changed = true;
  }
  for (const [id, record] of Object.entries(records)) {
    if (record.throughMs === null) { records[id] = { ...record, throughMs: now }; changed = true; continue; }
    const whole = Math.floor(Math.max(0, now - record.throughMs) / HOUR_MS);
    if (!whole) continue;
    const paid = Math.min(whole, cap);
    credits = safe(credits + safe(paid * record.creditsPerHour));
    recruits = safe(recruits + safe(paid * record.recruitsPerHour));
    hours = Math.max(hours, paid); clippedHours = Math.max(clippedHours, whole - paid);
    records[id] = { ...record, throughMs: safe(record.throughMs + whole * HOUR_MS) };
    changed = true;
  }
  if (!changed) return undefined;
  const room = Math.max(0, MAX_ARMY - save.army.soldiers.length), joining = Math.min(recruits, room);
  const balance = safe(save.army.credits + credits);
  safe(save.nextSoldier + joining);
  const joined = addRecruits(save, joining, content.settings);
  const next: CampaignSave = { ...joined, army: { ...joined.army, credits: balance }, incomeByCampaign: records };
  return { next, grant: { credits, recruits: joining, hours, clippedHours, armyFull: joining < recruits } };
}

/**
 * In the same save as a planet's capture: start its income record at `nowMs` with the campaign's current rates
 * (undefined: pending until a trusted sync). A planet that already has a record keeps it unchanged.
 */
export function startIncome(save: CampaignSave, content: CampaignContent, campaignId: string, nowMs: number | undefined): CampaignSave {
  if (!save.completed.includes(campaignId)) throw new Error('Only a captured planet earns income.');
  if (save.incomeByCampaign && Object.hasOwn(save.incomeByCampaign, campaignId)) return save;
  const throughMs = nowMs === undefined ? null : safe(nowMs);
  const rates = campaignRates(content.library.campaigns.find(campaign => campaign.id === campaignId));
  return { ...save, incomeByCampaign: { ...save.incomeByCampaign, [campaignId]: { throughMs, ...rates } } };
}
