import type { acceptMission } from './campaign.ts';
import type { MissionResult } from './mission.ts';
import { UPGRADES } from './upgrades.ts';

const entities: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const safe = (value: unknown) => String(value).replace(/[&<>"']/g, char => entities[char]);
export const credits = (value: number) => `${value.toLocaleString()} cr`;
export const upgradeName = (id: string) => UPGRADES.find(item => item.id === id)?.name ?? id;
export const facts = (values: [string, string | number][]) => `<dl class="campaign-facts">${values.map(([label, value]) => `<div><dt>${label}</dt><dd>${value}</dd></div>`).join('')}</dl>`;
const ledger = (rows: [string, string | number][]) => `<dl class="campaign-ledger">${rows.map(([label, value]) => `<div><dt>${label}</dt><dd>${value}</dd></div>`).join('')}</dl>`;

export function reportView(result: MissionResult, heading: string, finale: boolean) {
  const won = result.outcome === 'plutonians', report = result.report!;
  return `<section class="campaign-page report-page ${won ? 'won' : 'lost'}">
    <header class="campaign-heading"><div><p>${safe(heading)}</p><h1>${won ? 'Victory' : 'Defeat'}</h1></div><button data-report-action="menu">Menu</button></header>
    ${facts([['Living', report.living], ['Casualties', report.casualties], ['Enemies defeated', result.defeated]])}
    <p class="campaign-muted">${report.field} on the field · ${report.evacuated} evacuated · ${report.reserve} in reserve</p>
    <section class="campaign-block"><h2>Credits</h2>${ledger([
      ['Starting balance', credits(report.opening)], ['Enemy kills', `+${credits(report.enemyCredits)}`], ['Level victory', `+${credits(report.payout)}`],
      ['Charges', `−${credits(report.charges)}`], ...(report.refunds ? [['Refunds', `+${credits(report.refunds)}`] as [string, string]] : []), ['Remaining', credits(report.closing)],
    ])}</section>
    <section class="campaign-block"><h2>Equipment</h2><table><thead><tr><th>Item</th><th>Bought</th><th>Kept</th><th>Spent</th><th>Lost</th></tr></thead><tbody>
      ${report.gear.filter(item => item.bought || item.retained || item.consumed || item.lost).map(item => `<tr><th scope="row">${item.item}</th><td>${item.bought}</td><td>${item.retained}</td><td>${item.consumed}</td><td>${item.lost}</td></tr>`).join('')}
    </tbody></table></section>
    <details class="campaign-block"><summary>Soldier report</summary>
      <p class="campaign-muted">Enemy deaths from abilities ${report.abilityKills} · Self-inflicted ${report.selfInflicted} · Unattributed ${report.unattributed}</p>
      <table><thead><tr><th>Soldier</th><th>Status</th><th>Kills</th></tr></thead><tbody>${report.soldiers.map(soldier => `<tr><th scope="row">${safe(soldier.name)}</th><td>${soldier.status}</td><td>${soldier.kills}</td></tr>`).join('')}</tbody></table>
    </details><p class="campaign-error" data-report-error role="alert" hidden></p>
    <div class="campaign-actions"><button data-report-action="retry"${won ? '' : ' class="primary"'}>Retry level</button>
      ${won ? `<button class="primary" data-report-action="continue">${finale ? 'Accept victory' : 'Continue'}</button>` : ''}</div></section>`;
}

export function victoryView(victory: NonNullable<ReturnType<typeof acceptMission>['victory']>, living: number, balance: number) {
  const { campaign, accepted, armorySpent, promoted } = victory;
  const earned = accepted.reduce((total, level) => total + level.earned, 0), casualties = accepted.reduce((total, level) => total + level.casualties, 0);
  const spent = accepted.reduce((total, level) => total + level.spent, armorySpent);
  return `<section class="campaign-page victory-page"><header class="campaign-heading"><div><p>${safe(campaign.planet ?? campaign.name)}</p><h1>Campaign victory</h1></div></header>
    ${campaign.rewards?.length ? `<section class="campaign-block campaign-award"><h2>Equipment unlocked</h2><strong>${campaign.rewards.map(upgradeName).join(', ')}</strong><p class="campaign-muted">Available to buy in future battles.</p></section>` : ''}
    ${facts([['Levels won', accepted.length], ['Survivors', living], ['Casualties', casualties]])}
    <section class="campaign-block"><h2>Army carried forward</h2>${ledger([
      ['Soldiers promoted', promoted], ['Campaign earnings', credits(earned)], ['Campaign spending', credits(spent)], ['Credits carried forward', credits(balance)],
    ])}</section><button class="primary" data-return>Return to ship</button></section>`;
}
