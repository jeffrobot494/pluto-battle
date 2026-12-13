/**
 * Shared contracts for the Pluto → planet-capture loop (docs/Plutonian-Tactics-Implementation-Plan-12-13.md §3).
 * The controller owns allowed actions, the scenes own animation and picking, the save owns durable facts. Every module
 * that takes part (bridge map, cockpit, results, income) speaks in these types, so none of them reads another's state.
 */
import type { AcceptedLevel, MissionRef } from './campaign-progress.ts';
import type { Campaign } from './content.ts';
import type { JourneyContext } from './journey.ts';
import type { PricedUpgradeId } from './upgrades.ts';

/**
 * Player-facing presentation switches. Reversible at build time in every campaign frontend; there is no player
 * toggle. `simulate`: the Simulate launch action, its hints, retry prompts and shortcuts (the simulation controller,
 * result handling and tests stay). `hatchCampaign`: live campaign missions deploy from the dropship cockpit.
 */
export const LOOP_PRESENTATION: Readonly<{ simulate: boolean; hatchCampaign: boolean }> = Object.freeze({ simulate: false, hatchCampaign: import.meta.env?.VITE_PLAN_DEPLOYMENT !== '1' });

/** The ship's home system. `location` is this or a campaign id. */
export const PLUTO = 'pluto';
export type ShipLocation = typeof PLUTO | (string & {});

/** One captured planet's contribution, or the sum of several (whole units per hour). */
export interface PlanetRates { creditsPerHour: number; recruitsPerHour: number }
export const NO_RATES: PlanetRates = Object.freeze({ creditsPerHour: 0, recruitsPerHour: 0 });

/**
 * Shown on the bridge after a live win completes every mission of a planet for the first time. Display only: every
 * amount in it was already committed by the same save that recorded the win, so showing it again grants nothing.
 */
export interface CaptureReceipt {
  campaign: Campaign;
  journey: JourneyContext;
  /** Display name (`planet ?? name`). */
  planet: string;
  /** The won missions' summaries, in the order won. */
  accepted: AcceptedLevel[];
  /** The one-time capture grant already added to the balance. */
  creditReward: number;
  /** Equipment this capture unlocked for the first time; `owned` lists rewards the army already had. */
  unlocked: PricedUpgradeId[];
  owned: PricedUpgradeId[];
  /** Soldiers raised one rank by the capture's army-wide promotion. */
  promoted: number;
  /** This planet's contribution, as stored at capture, and the empire total including it. */
  rates: PlanetRates;
  totalRates: PlanetRates;
  incomePending: boolean;
  /** Balance and army size after the save that captured it. */
  balance: number;
  soldiers: number;
}

/** What one income settlement actually paid (D3). Zero grants are never shown. */
export interface IncomeGrant {
  credits: number;
  recruits: number;
  /** Whole hours paid, and completed hours consumed but not paid because of the catch-up cap. */
  hours: number;
  clippedHours: number;
  /** Recruits skipped because the army reached MAX_ARMY. */
  armyFull: boolean;
}

/** Where the player is on the bridge. Session state: every new session starts above Pluto. */
export interface BridgeState {
  location: ShipLocation;
  /** Set while a capture receipt waits to be dismissed. */
  receipt?: CaptureReceipt;
  /** The last income settlement that paid something, until dismissed or replaced. */
  income?: IncomeGrant;
}

/** Results actions the view may offer for the shown report (computed by the controller from committed progress). */
export interface ResultActions {
  /** The live result is saved; until then actions show as pending. */
  saved: boolean;
  /** Next Mission's target after a non-final win; undefined when none is ready (button hidden). */
  next?: MissionRef;
  /** Return to Ship is the primary action (final win, defeat, draw, retreat, or no next mission). */
  returnPrimary: boolean;
}
