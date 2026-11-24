import { ARMORY, armoryPrice, campaignLevels, campaignStatus, currentMission } from './campaign.ts';
import { armoryCost } from './armory.ts';
import { credits, facts, safe, upgradeName } from './campaign-views.ts';
import { ownedVehicles } from './owned-vehicles.ts';
import { walkerRankEligible } from './walker-crew.ts';
import { DEFAULT_TUNING } from './tuning.ts';
import { DEFAULT_PLANET, CAMPAIGN_PRICES, enemyCount } from './content.ts';
import type { FrontendController, FrontendState } from './frontend-controller.ts';

export interface FrontendView { render(state: FrontendState): void; dispose(): void }
const sitePositions = [{ x: 32, z: 48 }, { x: 63, z: 33 }, { x: 46, z: 72 }, { x: 72, z: 62 }];

/** Read-only menu data shared by the button and 3D presentations. */
export function campaignMenu(controller: FrontendController, { save }: FrontendState) {
  if (save.run) {
    const { run, campaign } = currentMission(save, controller.content);
    const color = (campaign.appearance ?? DEFAULT_PLANET).ground;
    return { title: campaign.planet ?? campaign.name, planet: color, entries: campaignLevels(controller.content, campaign).map((level, index) => {
      const status = index < run.index ? 'Completed' : index === run.index ? 'Ready' : 'Locked';
      const site = level.site ?? sitePositions[index] ?? { x: 23 + index * 23 % 55, z: 26 + index * 17 % 50 };
      return { id: level.id, label: level.name, status, color: index === run.index ? '#b1fff2' : color, x: site.x, y: site.z,
        details: facts([['Level', `${index + 1} / ${run.levelIds.length}`], ['Enemies', enemyCount(level)], ['Victory', credits(level.victoryPayout ?? 0)]]) };
    }) };
  }
  const campaigns = controller.campaigns;
  return { title: 'Choose a planet', planet: undefined, entries: campaigns.map((campaign, index) => ({
    id: campaign.id, label: campaign.planet ?? campaign.name, status: campaignStatus(save, campaign), color: (campaign.appearance ?? DEFAULT_PLANET).ground,
    x: campaigns.length === 1 ? 50 : 19 + index % 4 * (62 / (Math.min(4, campaigns.length) - 1)),
    y: 35 + Math.floor(index / 4) * 26 + (index % 2 ? 0 : 15),
    details: `${campaign.rewards?.length ? `<p>Equipment reward <strong>${campaign.rewards.map(id => safe(upgradeName(id))).join(', ')}</strong></p>` : ''}
      <p class="campaign-muted">${campaign.levels.length} missions · ${campaign.army.count} minimum troops</p>`,
  })) };
}
export function armoryMenu(controller: FrontendController, { save }: FrontendState) {
  const minimum = Math.min(controller.content.settings.ranks.length, controller.content.tuning?.walkerMinCrewRank ?? DEFAULT_TUNING.walkerMinCrewRank);
  const vehicles = ownedVehicles(save.army), reserved = new Set(vehicles.flatMap(v => v.crew));
  const eligible = save.army.soldiers.filter(s => walkerRankEligible(s.level, minimum) && !reserved.has(s.id));
  const options = eligible.map(s => `<option value="${s.id}">${safe(s.name)} · Rank ${s.level}</option>`).join('');
  const free = vehicles.filter(v => v.type === 'walker' && !v.crew.length);
  const walker = `<section class="campaign-block"><h2>Assault walkers</h2><p>Driver and gunner · minimum rank ${minimum} each</p>
    <label>Driver<select data-walker-driver>${options}</select></label><label>Gunner<select data-walker-gunner>${eligible.map((s, index) => `<option value="${s.id}" ${index === 1 ? 'selected' : ''}>${safe(s.name)} · Rank ${s.level}</option>`).join('')}</select></label>
    <label>Chassis<select data-walker-chassis><option value="">New · ${credits(CAMPAIGN_PRICES.walker)}</option>${free.map(v => `<option value="${v.id}">Walker #${v.id} · available</option>`).join('')}</select></label>
    <button data-assign-walker ${eligible.length < 2 ? 'disabled' : ''}>Assign pair</button>
    ${vehicles.filter(v => v.type === 'walker' && v.crew.length).map(v => `<p>Walker #${v.id}: ${v.crew.map(id => safe(save.army.soldiers.find(s => s.id === id)?.name ?? id)).join(' + ')} <button data-release-walker="${v.id}">Unassign</button></p>`).join('')}</section>`;
  return walker + `<div class="armory-list">${ARMORY.map(offer => {
    const price = armoryCost(controller.content.settings.armoryPrices, offer.id);
    return `<article class="campaign-block armory-offer"><div><h2>${safe(upgradeName(offer.id))}</h2><p class="campaign-muted">${safe(offer.description)}</p></div>
      ${save.abilities.includes(offer.id) ? '<span class="campaign-status">Unlocked</span>' : `<button type="button" data-unlock="${offer.id}" aria-label="Unlock ${safe(upgradeName(offer.id))} for ${credits(price)}" ${armoryPrice(save, offer.id, controller.content.settings.armoryPrices) !== null ? '' : 'disabled'}>${credits(price)}</button>`}</article>`;
  }).join('')}</div>${save.run?.index ? '' : '<p class="campaign-muted">Purchases open between missions.</p>'}`;
}
export function confirmAbandon(dialog: HTMLDialogElement, controller: FrontendController) {
  const { campaign } = currentMission(controller.state.save, controller.content);
  dialog.innerHTML = `<h2>Abandon ${safe(campaign.planet ?? campaign.name)}?</h2><p>This ends the current run. You can start again from the first mission.</p>
    <button type="button" data-keep autofocus>Keep campaign</button><button type="button" class="danger" data-confirm>Abandon campaign</button>`;
  dialog.querySelector<HTMLButtonElement>('[data-keep]')!.onclick = () => dialog.close();
  dialog.querySelector<HTMLButtonElement>('[data-confirm]')!.onclick = () => { dialog.close(); void controller.abandon(); };
  dialog.showModal();
}
