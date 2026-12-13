import type { acceptMission } from './campaign.ts';
import type { MissionResult } from './mission.ts';
import { DEFAULT_PLANET, DIFFICULTY_NAMES, MAX_DIFFICULTY, validPreviewImage, type Campaign } from './content.ts';
import { UPGRADES } from './upgrades.ts';
import type { ResultActions } from './pluto-loop.ts';

const entities: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const safe = (value: unknown) => String(value).replace(/[&<>"']/g, char => entities[char]);
export const credits = (value: number) => `${value.toLocaleString()} cr`;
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
