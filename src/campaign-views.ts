import type { acceptMission } from './campaign.ts';
import type { MissionResult } from './mission.ts';
import { DEFAULT_PLANET, DIFFICULTY_NAMES, MAX_DIFFICULTY, validPreviewImage, type Campaign } from './content.ts';
import { UPGRADES } from './upgrades.ts';
import { creditSymbolSvg } from './ui-icons.ts';
import type { CaptureReceipt, PlanetRates, ResultActions } from './pluto-loop.ts';
import { capturePromotions, captureTotals, compactCredits, honorPhrase, resultButtons, type HonorTally, type ResultAction, type ResultsLayout, type ResultsSummary } from './result-summary.ts';

const entities: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const safe = (value: unknown) => String(value).replace(/[&<>"']/g, char => entities[char]);
export const credits = (value: number) => `${value.toLocaleString()} cr`;
/** An amount with the credit symbol after it, as HTML ("1,250₵"); `large` for the credit pack buttons. Keep `credits` for plain text such as aria-labels. */
export const creditAmount = (value: number, large = false) =>
  `<span class="credit-amount">${value.toLocaleString()}${creditSymbolSvg(large ? 'credit-symbol credit-symbol-large' : 'credit-symbol')}</span>`;
export const upgradeName = (id: string) => UPGRADES.find(item => item.id === id)?.name ?? id;
/** A campaign's equipment reward: the upgrade's rail icon in its colour, then its name (campaign selection and victory). */
export const rewardBadge = (id: string) => {
  const upgrade = UPGRADES.find(item => item.id === id);
  return `<strong style="--upgrade:${upgrade?.color ?? 'currentColor'}">${upgrade ? `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">${upgrade.icon}</svg>` : ''}${safe(upgradeName(id))}</strong>`;
};
export const facts = (values: [string, string | number][]) => `<dl class="campaign-facts">${values.map(([label, value]) => `<div><dt>${label}</dt><dd>${value}</dd></div>`).join('')}</dl>`;
/** A file under public/ as the running game (or editor) serves it. */
export const publicUrl = (file: string) => `${(import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? './'}${file}`;
export const difficultyLabel = (difficulty: number) => `${difficulty} / ${MAX_DIFFICULTY} · ${DIFFICULTY_NAMES[difficulty - 1]}`;
/**
 * The campaign map's planet preview: image, difficulty and one-line description from the level editor. Missing image:
 * a planet disc in the campaign's ground colour. Missing difficulty: a greyed "Unrated". Missing description: omitted.
 */
export function campaignPreview(campaign: Campaign) {
  const { image, description, difficulty } = campaign.preview ?? {};
  const label = safe(campaign.planet ?? campaign.name);
  const art = image && validPreviewImage(image)
    ? `<img src="${safe(publicUrl(image))}" alt="${label}" loading="lazy" decoding="async">`
    : `<span class="campaign-preview-placeholder" role="img" aria-label="${label}, no preview image" style="--planet:${safe((campaign.appearance ?? DEFAULT_PLANET).ground)}"></span>`;
  const pips = Array.from({ length: MAX_DIFFICULTY }, (_, i) => `<i${difficulty && i < difficulty ? ' class="on"' : ''}></i>`).join('');
  return `<figure class="campaign-preview">${art}<figcaption>
    <p class="campaign-difficulty${difficulty ? '' : ' unrated'}" aria-label="Difficulty ${difficulty ? difficultyLabel(difficulty) : 'unrated'}"><span>Difficulty</span>
      <span class="campaign-pips" aria-hidden="true">${pips}</span><span>${difficulty ? safe(DIFFICULTY_NAMES[difficulty - 1]) : 'Unrated'}</span></p>
    ${campaign.creditReward ? `<p class="campaign-credit-reward"><span>Credit reward</span><strong>${credits(campaign.creditReward)}</strong></p>` : ''}
    ${description?.trim() ? `<p class="campaign-description">${safe(description.trim())}</p>` : ''}</figcaption></figure>`;
}
/** A signed credit amount: "+120 cr", "−40 cr" (a true minus sign) or "0 cr". */
export const signedCredits = (value: number) => `${value > 0 ? '+' : value < 0 ? '−' : ''}${credits(Math.abs(value))}`;
const ledger = (rows: [string, string | number][]) => `<dl class="campaign-ledger">${rows.map(([label, value]) => `<div><dt>${label}</dt><dd>${value}</dd></div>`).join('')}</dl>`;

/**
 * The three headline numbers shown above the collapsed Credits and Soldiers sections: enemies killed (every enemy death,
 * as the kill-reward ledger counts them), Plutonian soldiers killed during the mission (not those left behind on a
 * retreat, nor evacuees or the reserve) and the signed change in credits from the mission's opening to closing balance.
 */
function reportStats(result: MissionResult) {
  const report = result.report!, delta = report.closing - report.opening;
  const change = delta > 0 ? 'gain' : delta < 0 ? 'loss' : 'even';
  return `<dl class="report-stats">
      <div data-stat="kills"><dt>Kills</dt><dd>${result.defeated.toLocaleString()}</dd></div>
      <div data-stat="deaths"${report.deaths ? ' data-loss' : ''}><dt>Plutonian deaths</dt><dd>${report.deaths.toLocaleString()}</dd></div>
      <div data-stat="credits" data-change="${change}"><dt>Credit change</dt><dd>${signedCredits(delta)}</dd></div>
    </dl>`;
}

/**
 * Enemy deaths no equipment row claims, so the Kills column plus these add up to the headline Kills: command abilities,
 * blasts of vehicles our side destroyed, enemies killed by their own side and deaths with no recorded cause.
 */
function otherKills(result: MissionResult) {
  const report = result.report!;
  const rows: [string, number][] = [['Abilities', report.abilityKills], ['Wreck blasts', report.wreckKills ?? 0], ['Self-inflicted', report.selfInflicted], ['Unattributed', report.unattributed]];
  return `<p class="campaign-muted report-other-kills">Other enemy deaths: ${rows.map(([label, count]) => `${label} <span data-other-kills="${label}">${count}</span>`).join(' · ')} · Total kills ${result.defeated.toLocaleString()}</p>`;
}

/** The end screens' minimize control (result-card.ts wires it): hides the card to show the battlefield behind it. It is the
 *  card's first child so it can stay in reach (sticky) while a long report scrolls. */
const minimizeButton = (label: string) => `<button type="button" class="result-minimize" data-minimize aria-label="${label}" title="${label}"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 10.5h10" /></svg></button>`;

/** Simulated results offer Retry, Back to missions and Fight live; live results only Continue, because they are already final. */
export function reportView(result: MissionResult, heading: string, finale: boolean, mode: 'simulate' | 'live', actions?: ResultActions) {
  const won = result.outcome === 'plutonians', report = result.report!, live = mode === 'live';
  return `<section class="campaign-page report-page ${live ? 'report-live' : ''} ${won ? 'won' : 'lost'}">${minimizeButton('Minimize results')}
    <header class="campaign-heading"><div><p>${safe(heading)}</p><h1>${won ? 'Victory' : 'Defeat'}</h1>
      ${live ? '' : '<p class="report-mode" data-report-mode="simulate">Simulated · nothing from this battle is kept, so retry as often as you like</p>'}</div></header>
    ${reportStats(result)}
    <details class="report-section">
      <summary>Credits <span>${credits(report.closing)} remaining</span></summary>
      <div class="report-details">${ledger([
        ['Starting balance', credits(report.opening)], ['Enemy kills', `+${credits(report.enemyCredits)}`], ['Level victory', `+${credits(report.payout)}`],
        ['Charges', `−${credits(report.charges)}`], ...(report.refunds ? [['Refunds', `+${credits(report.refunds)}`] as [string, string]] : []), ['Remaining', credits(report.closing)],
      ])}</div>
    </details>
    <details class="report-section">
      <summary>Soldiers <span>${report.living.toLocaleString()} remaining</span></summary>
      <div class="report-details">
        ${facts([['Deaths', report.deaths], ['Left behind', report.leftBehind], ['Casualties', report.casualties], ['Enemies killed', result.defeated]])}
        <p class="campaign-muted">${report.field} on the field · ${report.evacuated} evacuated · ${report.reserve} in reserve</p>
        <h2>Equipment</h2>
        <table class="report-gear"><thead><tr><th>Item</th><th>Bought</th><th>Kept</th><th>Spent</th><th>Lost</th><th>Kills</th></tr></thead><tbody>
          ${report.gear.filter(item => item.bought || item.retained || item.consumed || item.lost || item.kills).map(item => `<tr><th scope="row">${item.item}</th><td>${item.bought}</td><td>${item.retained}</td><td>${item.consumed}</td><td>${item.lost}</td><td data-kills>${item.kills ?? '—'}</td></tr>`).join('')}
        </tbody></table>
        ${otherKills(result)}
        <details class="report-roster"><summary>Soldier report</summary>
          <table><thead><tr><th>Soldier</th><th>Status</th><th>Kills</th></tr></thead><tbody>${report.soldiers.map(soldier => `<tr><th scope="row">${safe(soldier.name)}</th><td>${soldier.status}</td><td>${soldier.kills}</td></tr>`).join('')}</tbody></table>
        </details>
      </div>
    </details>
    <p class="campaign-error" data-report-error role="alert" hidden></p>
    <div class="campaign-actions">${live
      ? (actions?.next ? `<button class="primary" data-report-action="next">Next Mission</button><button class="secondary" data-report-action="continue">Return to Ship</button>`
        : `<button class="primary" data-report-action="continue">${actions ? 'Return to Ship' : won && finale ? 'Accept victory' : 'Continue'}</button>`)
      : `<button data-report-action="retry">Retry</button><button data-report-action="missions">Back to missions</button>
        <button class="primary" data-report-action="live">Fight live</button>`}</div></section>`;
}

export function victoryView(victory: NonNullable<ReturnType<typeof acceptMission>['victory']>, living: number, balance: number, returnLabel = 'Return to Ship') {
  const { campaign, accepted, promoted, creditReward, unlocked } = victory;
  // A4: newly unlocked equipment gets the one-time sheen (frontend.ts); rewards the army already owned are marked as such.
  const fresh = new Set<string>(unlocked);
  const rewardItem = (id: string) => fresh.has(id) ? rewardBadge(id) : `<span class="campaign-owned">${rewardBadge(id)}<small>already owned</small></span>`;
  const earned = accepted.reduce((total, level) => total + level.earned, 0), casualties = accepted.reduce((total, level) => total + level.casualties, 0);
  const spent = accepted.reduce((total, level) => total + level.spent, 0);
  return `<section class="campaign-page victory-page">${minimizeButton('Minimize campaign victory')}<header class="campaign-heading"><div><p>${safe(campaign.planet ?? campaign.name)}</p><h1>Campaign victory</h1></div></header>
    ${campaign.rewards?.length ? `<section class="campaign-block campaign-award campaign-unlock" data-new-equipment="${fresh.size}"><h2>${fresh.size ? 'Equipment unlocked' : 'Equipment reward'}</h2><p class="campaign-reward">${campaign.rewards.map(rewardItem).join('')}</p><p class="campaign-muted">${fresh.size ? 'Available to buy in future battles.' : 'Already in your armory.'}</p></section>` : ''}
    ${creditReward ? `<section class="campaign-block campaign-award"><h2>Credits awarded</h2><strong>+${credits(creditReward)}</strong><p class="campaign-muted">Added to your balance for conquering this planet.</p></section>` : ''}
    ${facts([['Levels won', accepted.length], ['Survivors', living], ['Casualties', casualties]])}
    <section class="campaign-block"><h2>Army carried forward</h2>${ledger([
      ['Soldiers promoted', promoted], ['Campaign earnings', credits(earned)], ...(creditReward ? [['Completion reward', `+${credits(creditReward)}`] as [string, string]] : []), ['Battle spending', credits(spent)], ['Credits carried forward', credits(balance)],
    ])}</section><button class="primary" data-return>${safe(returnLabel)}</button></section>`;
}

/* ---- Live results (plan §6 E1/E2): a compact summary, a slim action area and the detailed report on demand. ---- */

const chevron = (direction: 'down' | 'up') => `<svg class="results-chevron" viewBox="0 0 16 16" aria-hidden="true"><path d="${direction === 'down' ? 'M3.5 6l4.5 4.5L12.5 6' : 'M3.5 10l4.5-4.5 4.5 4.5'}" /></svg>`;
const starGlyph = '<span class="results-star" aria-hidden="true">★</span>';
const deathGlyph = '<span class="results-glyph" aria-hidden="true">✝</span>';

/** "Saving…", "Not saved" or nothing; the balance it qualifies is pending until the save confirms it. */
function saveNote(summary: ResultsSummary) {
  return summary.save === 'saving' ? '<small class="results-pending" data-save-note>saving…</small>'
    : summary.save === 'failed' ? '<small class="results-failed" data-save-note>not saved</small>' : '';
}

/**
 * The compact summary that every live result opens with: one tappable control that expands the detailed report.
 * `strip` (A): one line, "Victory · 2 dead · 236 cr · 0/14 promoted ⌄". `tab` (B): "Victory ⌄" (the chevron alone expands) above
 * "2 dead · 236 cr · 14 ready". Text and glyphs carry the meaning alongside colour.
 */
export function compactResultsView(summary: ResultsSummary, layout: ResultsLayout) {
  const honors = honorPhrase(summary.honors, layout === 'strip' ? 'progress' : 'ready');
  const deaths = `<span class="results-deaths" data-summary="deaths"${summary.deaths ? ' data-loss' : ''}>${deathGlyph}${summary.deaths.toLocaleString()} dead</span>`;
  const balance = `<span class="results-balance" data-summary="balance" title="${safe(credits(summary.balance))}">${safe(compactCredits(summary.balance))}${saveNote(summary)}</span>`;
  const honorPart = honors ? `<span class="results-honors" data-summary="honors">${starGlyph}${honors.replace(/ (promoted|ready|honored)$/, '<span class="results-word"> $1</span>')}</span>` : '';
  const label = [summary.title, `${summary.deaths} dead`, `${credits(summary.balance)}${summary.balancePending ? ' (saving)' : ''}`, honors].filter(Boolean).join(', ');
  const title = `<strong class="results-title" data-outcome="${summary.outcome}">${summary.title}</strong>`;
  return layout === 'strip'
    ? `<button type="button" class="results-compact results-strip" data-expand aria-expanded="false" aria-label="${safe(label)}. Show report">${title}${deaths}${balance}${honorPart}${chevron('down')}</button>`
    : `<button type="button" class="results-compact results-tab" data-expand aria-expanded="false" aria-label="${safe(label)}. View report">
        <span class="results-line">${title}${chevron('down')}</span>
        <span class="results-line results-figures">${deaths}<span class="results-sep" aria-hidden="true">·</span>${balance}${honorPart ? `<span class="results-sep" aria-hidden="true">·</span>${honorPart}` : ''}</span></button>`;
}

/** A failed save or award: one concise line and Retry (the presenter remembers which action to repeat). */
export function resultErrorView(error: string | undefined, retry: boolean) {
  return error ? `<p class="results-error" role="alert"><span aria-hidden="true">⚠</span> <span data-error-text>${safe(error)}</span>${retry ? ' <button type="button" class="results-retry" data-results-retry>Retry</button>' : ''}</p>` : '';
}

export type PendingPrompt = { destination: ResultAction; outstanding: number };

/**
 * The slim action area, always visible. While awards wait it shows only Promote All (N) (one waiting award: Promote, by
 * name); once none wait, Next Mission (large, filled, first) with a smaller outlined Return to Ship after a non-final win,
 * otherwise one primary Return to Ship. See resultButtons: promotion and navigation are never offered together.
 */
export function resultActionsView(summary: ResultsSummary, busy: boolean, prompt?: PendingPrompt) {
  const outstanding = summary.honors?.outstanding ?? [];
  const disabled = busy || summary.save !== 'saved' ? ' disabled' : '';
  if (prompt) {
    const where = prompt.destination === 'next' ? 'Next Mission' : 'Return to Ship';
    const many = prompt.outstanding > 1;
    return `<div class="results-prompt" role="group" aria-labelledby="results-prompt-text">
      <p id="results-prompt-text">${starGlyph}${many ? `${prompt.outstanding} soldiers have` : `${safe(outstanding[0]?.soldier.name ?? 'One soldier')} has`} not been promoted yet.</p>
      <button type="button" class="primary results-promote-continue" data-prompt="promote"${disabled}>${many ? 'Promote All' : 'Promote'} &amp; ${where === 'Next Mission' ? 'Continue' : 'Return'}</button>
      <div class="results-prompt-more"><button type="button" class="secondary" data-prompt="review"${disabled}>Review one by one</button>
      <button type="button" class="secondary" data-prompt="cancel"${disabled}>Cancel</button></div></div>`;
  }
  // resultButtons decides: Promote alone while awards wait, navigation only once none do. Never both.
  const buttons = resultButtons(summary);
  if (buttons.kind === 'promote') {
    return `<div class="results-promote-row"><button type="button" class="results-promote" data-results-promote="${buttons.target}"${disabled}>${starGlyph}${buttons.target === 'all'
      ? `Promote All (${buttons.count})` : `Promote ${safe(buttons.name)}`}</button></div>`;
  }
  const nav = buttons.actions.map((action, i) => `<button type="button" class="${i === 0 ? 'primary' : 'secondary'}" data-result-action="${action}"${action === 'next' && !summary.nextReady ? ' disabled' : disabled}>${action === 'next' ? 'Next Mission' : 'Return to Ship'}</button>`).join('');
  return `<div class="results-nav" data-count="${buttons.actions.length}">${nav}</div>`;
}

/** The detailed report's credit ledger: the battle's own sums, then the saved balance reconciled against them. */
export function resultLedgerView(result: MissionResult, summary: ResultsSummary) {
  const report = result.report!;
  return ledger([
    ['Starting balance', credits(report.opening)], ['Enemy kills', `+${credits(report.enemyCredits)}`], ['Level victory', `+${credits(report.payout)}`],
    ['Charges', `−${credits(report.charges)}`], ...(report.refunds ? [['Refunds', `+${credits(report.refunds)}`] as [string, string]] : []),
    ...(summary.captureBonus || summary.otherChange ? [['After the battle', credits(report.closing)] as [string, string]] : []),
    ...(summary.captureBonus ? [['Planet capture bonus (one time)', `+${credits(summary.captureBonus)}`] as [string, string]] : []),
    ...(summary.otherChange ? [['Other saved changes', signedCredits(summary.otherChange)] as [string, string]] : []),
    [summary.balancePending ? `Balance <small class="results-pending">${summary.save === 'failed' ? 'not saved' : 'saving…'}</small>` : 'Saved balance', credits(summary.balance)],
  ]);
}

/** Battle Honors in the detailed report: people actually promoted, awards still waiting, honorees already at the cap. */
export const honorCountView = (tally: HonorTally) => `${starGlyph}<span>${tally.promoted.length} promoted</span> · <span>${tally.outstanding.length} waiting</span>${tally.capped ? ` · <span>${tally.capped} at max rank</span>` : ''}`;

/**
 * The detailed live report (expanded on demand; it scrolls and collapses again). Battle Honors mount into
 * [data-honors-slot] only while this is open. Actions stay in the separate action area.
 */
export function liveReportView(result: MissionResult, heading: string, summary: ResultsSummary) {
  const report = result.report!;
  const tally = summary.honors;
  return `<section class="campaign-page report-page report-live results-report ${summary.outcome === 'victory' ? 'won' : 'lost'}" id="results-report" aria-label="Mission report">
    <header class="campaign-heading"><div><p>${safe(heading)}</p><h1>${summary.title}</h1></div>
      <button type="button" class="results-collapse" data-collapse aria-label="Collapse report" title="Collapse report">${chevron('up')}</button></header>
    ${tally ? `<p class="results-honor-count" data-honor-count>${honorCountView(tally)}</p><div data-honors-slot></div>` : ''}
    ${reportStats(result)}
    <details class="report-section" open>
      <summary>Credits <span data-ledger-total>${credits(summary.balance)}</span></summary>
      <div class="report-details" data-ledger>${resultLedgerView(result, summary)}</div>
    </details>
    <details class="report-section">
      <summary>Soldiers <span>${report.living.toLocaleString()} remaining</span></summary>
      <div class="report-details">
        ${facts([['Deaths', report.deaths], ['Left behind', report.leftBehind], ['Casualties', report.casualties], ['Enemies killed', result.defeated]])}
        <p class="campaign-muted">${report.field} on the field · ${report.evacuated} evacuated · ${report.reserve} in reserve</p>
        <h2>Equipment</h2>
        <table class="report-gear"><thead><tr><th>Item</th><th>Bought</th><th>Kept</th><th>Spent</th><th>Lost</th><th>Kills</th></tr></thead><tbody>
          ${report.gear.filter(item => item.bought || item.retained || item.consumed || item.lost || item.kills).map(item => `<tr><th scope="row">${item.item}</th><td>${item.bought}</td><td>${item.retained}</td><td>${item.consumed}</td><td>${item.lost}</td><td data-kills>${item.kills ?? '—'}</td></tr>`).join('')}
        </tbody></table>
        ${otherKills(result)}
        <details class="report-roster"><summary>Soldier report</summary>
          <table><thead><tr><th>Soldier</th><th>Status</th><th>Kills</th></tr></thead><tbody>${report.soldiers.map(soldier => `<tr><th scope="row">${safe(soldier.name)}</th><td>${soldier.status}</td><td>${soldier.kills}</td></tr>`).join('')}</tbody></table>
        </details>
      </div>
    </details></section>`;
}

const perHour = (rates: PlanetRates) => `<span class="receipt-rate"><strong>+${credits(rates.creditsPerHour)}</strong>/hour</span><span class="receipt-rate"><strong>+${rates.recruitsPerHour.toLocaleString()}</strong> ${rates.recruitsPerHour === 1 ? 'Plutonian' : 'Plutonians'}/hour</span>`;

/**
 * The bridge capture receipt (§7 D1): Planet captured, its name, the immediate credit grant, new equipment and this
 * planet's hourly contribution, the empire's total underneath; the rest in details. Display only: everything shown was
 * granted by the save that recorded the win, so showing it again grants nothing.
 */
export function captureReceiptView(receipt: CaptureReceipt, promotions: ReturnType<typeof capturePromotions>) {
  const totals = captureTotals(receipt);
  return `<section class="campaign-page capture-receipt" aria-labelledby="capture-title">
    <header class="campaign-heading receipt-heading"><div><p class="receipt-kicker"><span aria-hidden="true">⚑</span> Planet captured</p><h1 id="capture-title">${safe(receipt.planet)}</h1></div></header>
    <div class="receipt-lead">
      ${receipt.creditReward ? `<div class="receipt-grant" data-receipt="grant"><span>Capture bonus</span><strong>+${credits(receipt.creditReward)}</strong></div>` : ''}
      ${receipt.unlocked.length ? `<div class="receipt-unlock equipment-sheen" data-receipt="unlocked" data-new-equipment="${receipt.unlocked.length}"><span>New equipment</span><p class="campaign-reward">${receipt.unlocked.map(rewardBadge).join('')}</p></div>` : ''}
      <div class="receipt-rates" data-receipt="rates"><span>${safe(receipt.planet)} now gives</span><p>${perHour(receipt.rates)}</p></div>
      ${receipt.incomePending ? '<p class="campaign-muted">Income starts when trusted time is available.</p>' : ''}
      <div class="receipt-empire" data-receipt="empire"><span>Empire total</span><p>${perHour(receipt.totalRates)}</p></div>
    </div>
    <details class="report-section receipt-details">
      <summary>Details</summary>
      <div class="report-details">
        ${receipt.owned.length ? `<p class="campaign-muted">Already owned: ${receipt.owned.map(id => `<span class="campaign-owned">${rewardBadge(id)}</span>`).join(' ')}</p>` : ''}
        ${ledger([
          ['Missions won', totals.won.toLocaleString()], ['Survivors', receipt.soldiers.toLocaleString()], ['Casualties', totals.casualties.toLocaleString()],
          ['Battle earnings', credits(totals.earned)], ['Battle spending', credits(totals.spent)],
          ['Campaign promotion', `${promotions.army.toLocaleString()} soldiers +1 rank`],
          ...(promotions.honors ? [['Battle Honors', `${promotions.honors.toLocaleString()} promoted`] as [string, string]] : []),
          ['People promoted', promotions.people.toLocaleString()],
          ['Remaining balance', credits(receipt.balance)],
        ])}
      </div>
    </details>
    <button type="button" class="primary receipt-continue" data-return>View the map</button></section>`;
}
