/**
 * Pure view model for live mission results (plan §6 E1/E2) and the bridge capture receipt (§7 D1). No DOM, no controller:
 * the results presenter (result-card.ts) and tests read the finished report through these helpers, so the numbers the
 * compact bar, the detailed report and the receipt show are computed in one place.
 */
import type { BattleHonor } from './battle-honors.ts';
import type { MissionResult } from './mission.ts';
import type { CaptureReceipt, ResultActions } from './pluto-loop.ts';

/** The two compact layouts under review: A top strip, B two-line tab. */
export const RESULTS_LAYOUTS = ['strip', 'tab'] as const;
export type ResultsLayout = typeof RESULTS_LAYOUTS[number];
/** The tab keeps the honor label visible even on 320px phones. */
export const DEFAULT_RESULTS_LAYOUT: ResultsLayout = 'tab';

/** `?results=strip|tab` picks a layout for review in dev and browser-test builds; release builds always get the default. */
export function resultsLayout(search: string, reviewable: boolean): ResultsLayout {
  if (!reviewable) return DEFAULT_RESULTS_LAYOUT;
  const asked = new URLSearchParams(search).get('results');
  return RESULTS_LAYOUTS.find(layout => layout === asked) ?? DEFAULT_RESULTS_LAYOUT;
}

/** Credits for a cramped bar: exact below 100,000, then "123k" / "1.2M" (the detailed report always shows the exact sum). */
export function compactCredits(value: number) {
  const sign = value < 0 ? '−' : '', size = Math.abs(value);
  if (size < 100_000) return `${sign}${size.toLocaleString('en-US')} cr`;
  if (size < 1_000_000) return `${sign}${Math.floor(size / 1000)}k cr`;
  const millions = size / 1_000_000;
  return `${sign}${(millions < 10 ? Math.floor(millions * 10) / 10 : Math.floor(millions)).toLocaleString('en-US')}M cr`;
}

/**
 * Remembers each honoree's rank while their honor is still outstanding, so a later promoted honor can tell an actual rank
 * gain (rank above that) from recognition at the cap (no gain). Call with every publication; returns the same map.
 * A campaign-wide promotion saved before the award moves the baseline with it, so it is never counted as a Battle Honor.
 */
export function trackHonorBaseline(baseline: Map<number, number>, honors: readonly BattleHonor[]) {
  for (const honor of honors) if (!honor.promoted) baseline.set(honor.soldier.id, honor.soldier.level);
  return baseline;
}

export interface HonorTally {
  /** Everyone recognized (tied for the most kills). */
  total: number;
  /** People whose rank an award actually raised. */
  promoted: number[];
  /** Awards still waiting that would raise a rank, sorted by soldier id. */
  outstanding: BattleHonor[];
  /** Honorees at the rank cap: recognized, nothing to promote. */
  capped: number;
}

export function honorTally(honors: readonly BattleHonor[], cap: number, baseline: ReadonlyMap<number, number>): HonorTally {
  const promoted: number[] = [], outstanding: BattleHonor[] = [];
  let capped = 0;
  for (const honor of honors) {
    const { id, level } = honor.soldier;
    if (honor.promoted) { if (level > (baseline.get(id) ?? level)) promoted.push(id); else capped++; }
    else if (level < cap) outstanding.push(honor);
    else capped++;
  }
  return { total: honors.length, promoted: promoted.sort((a, b) => a - b), outstanding: outstanding.sort((a, b) => a.soldier.id - b.soldier.id), capped };
}

export type SaveStatus = 'saving' | 'saved' | 'failed';
export type ResultAction = 'next' | 'return';

export interface ResultsSummary {
  outcome: 'victory' | 'defeat' | 'draw';
  title: 'Victory' | 'Defeat' | 'Draw';
  /** Soldiers killed during the mission (`report.deaths`); left behind on a retreat and total casualties are separate. */
  deaths: number; leftBehind: number; casualties: number;
  /** The balance to show: the saved army balance once saved (it includes a capture grant), the report's closing balance before. */
  balance: number;
  balancePending: boolean;
  /** Reconciliation: the battle's closing balance, the one-time capture grant, and anything else the save added. */
  closing: number; captureBonus: number; otherChange: number;
  save: SaveStatus;
  /** Honors exist only after a live win. */
  honors?: HonorTally;
  /** Primary first; `next` is shown (pending) while a non-final win is still saving. */
  actions: ResultAction[];
  /** Navigation buttons wait for the save; they are disabled while any action runs. */
  nextReady: boolean;
}

export interface SummaryInput {
  result: MissionResult;
  actions: ResultActions;
  /** The army's balance in the presented save (read only once `actions.saved`). */
  savedCredits: number;
  /** `campaign.creditReward` when this result completes the planet (finale win), else 0. */
  captureReward: number;
  error?: string;
  cap: number;
  honors: readonly BattleHonor[];
  baseline: ReadonlyMap<number, number>;
}

export function resultsSummary(input: SummaryInput): ResultsSummary {
  const { result, actions } = input, report = result.report!;
  const outcome = result.outcome === 'plutonians' ? 'victory' : result.outcome === 'draw' ? 'draw' : 'defeat';
  const saved = actions.saved;
  const captureBonus = saved && outcome === 'victory' ? input.captureReward : 0;
  const balance = saved ? input.savedCredits : report.closing;
  const save: SaveStatus = saved ? 'saved' : input.error ? 'failed' : 'saving';
  // Before the save lands a non-final win still offers Next Mission (pending), so the buttons do not jump once it does.
  const next = saved ? !!actions.next : !actions.returnPrimary;
  return {
    outcome, title: outcome === 'victory' ? 'Victory' : outcome === 'draw' ? 'Draw' : 'Defeat',
    deaths: report.deaths, leftBehind: report.leftBehind, casualties: report.casualties,
    balance, balancePending: !saved, closing: report.closing, captureBonus, otherChange: saved ? balance - report.closing - captureBonus : 0,
    save, honors: outcome === 'victory' && input.honors.length ? honorTally(input.honors, input.cap, input.baseline) : undefined,
    actions: next ? ['next', 'return'] : ['return'], nextReady: saved && !!actions.next,
  };
}

/**
 * The results action area's buttons, decided in one place. While any award waits, ONLY Promote shows (Promote All when
 * several wait); Next Mission / Return to Ship appear only once nothing is left to promote. The two never show together.
 */
export type ResultButtons =
  | { kind: 'promote'; target: 'all' | number; count: number; name: string }
  | { kind: 'navigate'; actions: ResultAction[] };

export function resultButtons(summary: Pick<ResultsSummary, 'honors' | 'actions'>): ResultButtons {
  const outstanding = summary.honors?.outstanding ?? [];
  if (outstanding.length > 1) return { kind: 'promote', target: 'all', count: outstanding.length, name: '' };
  if (outstanding.length === 1) return { kind: 'promote', target: outstanding[0].soldier.id, count: 1, name: outstanding[0].soldier.name };
  return { kind: 'navigate', actions: summary.actions };
}

/** The strip's / tab's honor phrase: "0/14 promoted", "14 ready", "All promoted"; undefined without honors. */
export function honorPhrase(tally: HonorTally | undefined, style: 'progress' | 'ready') {
  if (!tally) return undefined;
  const promotable = tally.promoted.length + tally.outstanding.length;
  if (!promotable) return tally.total ? `${tally.total} honored` : undefined;
  if (style === 'ready') return tally.outstanding.length ? `${tally.outstanding.length} ready` : `${tally.promoted.length} promoted`;
  return `${tally.promoted.length}/${promotable} promoted`;
}

/**
 * The capture receipt's promotion counts: soldiers raised by the campaign-wide promotion, ranks granted by Battle Honors
 * in the capturing battle, and the people promoted overall (counted once even if both applied). The army-wide promotion
 * raises every soldier below the cap and is saved before any award, so an honoree whose award raised a rank was below the
 * cap then and was raised by it too; with `armyIds` (when the receipt carries them) the union is exact.
 */
export function capturePromotions(receipt: Pick<CaptureReceipt, 'promoted'> & { promotedIds?: readonly number[] }, honorIds: readonly number[]) {
  const army = receipt.promotedIds ? new Set(receipt.promotedIds) : undefined;
  const people = army ? new Set([...army, ...honorIds]).size : Math.max(receipt.promoted, honorIds.length);
  return { army: receipt.promoted, honors: honorIds.length, people };
}

/** The receipt's totals across the planet's won missions. */
export function captureTotals(receipt: Pick<CaptureReceipt, 'accepted'>) {
  return receipt.accepted.reduce((sum, level) => ({ won: sum.won + 1, casualties: sum.casualties + level.casualties, spent: sum.spent + level.spent,
    earned: sum.earned + level.earned, defeated: sum.defeated + level.defeated }), { won: 0, casualties: 0, spent: 0, earned: 0, defeated: 0 });
}
