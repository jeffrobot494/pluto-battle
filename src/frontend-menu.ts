import { ARMORY, armoryPrice, campaignLevels, campaignStatus, currentMission, recruitPrice, wonLevels } from './campaign.ts';
import { RECRUIT_BATCHES, armoryCost, recruitCost } from './armory.ts';
import { campaignPreview, credits, facts, safe, upgradeName } from './campaign-views.ts';
import type { FrontendPresenter, FrontendState } from './frontend-controller.ts';
import { ownedVehicles } from './owned-vehicles.ts';
import { walkerRankEligible } from './walker-crew.ts';
import { DEFAULT_TUNING } from './tuning.ts';
import { UPGRADES } from './upgrades.ts';
import { DEFAULT_PLANET, CAMPAIGN_PRICES, MAX_DIFFICULTY, enemyCount, type Campaign } from './content.ts';
import { CREDIT_PACKS } from './credit-shop.ts';
import { levelMapImage } from './level-map-images.ts';

/** A campaign's equipment reward: the upgrade's rail icon in its colour, then its name. */
const rewardBadge = (id: string) => {
  const upgrade = UPGRADES.find(item => item.id === id);
  return `<strong style="--upgrade:${upgrade?.color ?? 'currentColor'}">${upgrade ? `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">${upgrade.icon}</svg>` : ''}${safe(upgradeName(id))}</strong>`;
};

/** A mission's description (plain, no label) above its facts; with a saved map, the map on the left and these stacked beside it. */
const missionOverview = (level: { id: string; name: string; description?: string }, facts: string) => {
  const map = levelMapImage(level);
  const details = `<div class="mission-brief">${level.description ? `<p class="mission-description">${safe(level.description)}</p>` : ''}${facts}</div>`;
  return map ? `<div class="mission-overview">${map}${details}</div>` : details;
};

export interface FrontendView { render(state: FrontendState): void; dispose(): void }
const sitePositions = [{ x: 32, z: 48 }, { x: 63, z: 33 }, { x: 46, z: 72 }, { x: 72, z: 62 }];

/** Read-only menu data shared by the button and 3D presentations. */
export function campaignMenu(controller: FrontendPresenter, { save }: FrontendState) {
  if (save.run) {
    const { run, campaign } = currentMission(save, controller.content);
    const color = (campaign.appearance ?? DEFAULT_PLANET).ground, won = wonLevels(run);
    // Missions can be played in any order: every unwon mission is Ready.
    return { title: campaign.planet ?? campaign.name, planet: color, entries: campaignLevels(controller.content, campaign).map((level, index) => {
      const status = won.has(index) ? 'Completed' : 'Ready';
      const site = level.site ?? sitePositions[index] ?? { x: 23 + index * 23 % 55, z: 26 + index * 17 % 50 };
      return { id: level.id, index, label: level.name, status, color: index === run.index ? '#b1fff2' : color, x: site.x, y: site.z,
        details: missionOverview(level, facts([['Enemies', enemyCount(level)], ['Victory', credits(level.victoryPayout ?? 0)]])) };
    }) };
  }
  // Easiest first; unrated campaigns go last. Ties keep the editor's library order (sort is stable).
  const rank = (campaign: Campaign) => campaign.preview?.difficulty ?? MAX_DIFFICULTY + 1;
  const campaigns = [...controller.campaigns].sort((a, b) => rank(a) - rank(b));
  return { title: 'Choose a planet', planet: undefined, entries: campaigns.map((campaign, index) => ({
    id: campaign.id, index, label: campaign.planet ?? campaign.name, status: campaignStatus(save, campaign), color: (campaign.appearance ?? DEFAULT_PLANET).ground,
    x: campaigns.length === 1 ? 50 : 19 + index % 4 * (62 / (Math.min(4, campaigns.length) - 1)),
    y: 35 + Math.floor(index / 4) * 26 + (index % 2 ? 0 : 15),
    details: `${campaignPreview(campaign)}${campaign.rewards?.length ? `<p class="campaign-reward"><span>Equipment reward</span>${campaign.rewards.map(rewardBadge).join('')}</p>` : ''}
      <p class="campaign-muted">${campaign.levels.length} missions</p>`,
  })) };
}
/** The Assault Walkers section is hidden for now; flip this to bring it back (its code and data are kept). */
const SHOW_WALKER_ARMORY = false;
export function armoryMenu(controller: FrontendPresenter, { save }: FrontendState) {
  const settings = controller.content.settings, each = recruitCost(settings), soldiers = save.army.soldiers.length;
  const recruitment = `<article class="campaign-block armory-offer armory-recruit"><div><h2>Recruitment</h2>
    <p class="campaign-muted"><strong class="armory-count" data-soldier-count>${soldiers}</strong> soldier${soldiers === 1 ? '' : 's'} · ${credits(each)} per recruit</p></div>
    <div class="armory-batches">${RECRUIT_BATCHES.map(count => `<button type="button" data-recruit="${count}" aria-label="Recruit ${count} soldier${count === 1 ? '' : 's'} for ${credits(count * each)}" ${recruitPrice(save, count, settings) !== null ? '' : 'disabled'}>+${count} · ${credits(count * each)}</button>`).join('')}</div></article>`;
  const shop = controller.canBuyCredits;
  const creditShop = `<article class="campaign-block armory-offer armory-credits"><div><h2>Credits</h2>
    <p class="campaign-muted">${shop ? 'Add credits to your war chest.' : 'Credit packs can be bought in the RUN app.'}</p></div>
    <div class="armory-batches">${CREDIT_PACKS.map(pack => `<button type="button" data-buy-credits="${pack.itemId}" aria-label="Buy ${credits(pack.credits)} for ${pack.price}" ${shop ? '' : 'disabled'}>${credits(pack.credits)} · ${pack.price}</button>`).join('')}</div></article>`;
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
  return (SHOW_WALKER_ARMORY ? walker : '') + `<div class="armory-list">${creditShop}${recruitment}${ARMORY.map(offer => {
    const price = armoryCost(controller.content.settings.armoryPrices, offer.id);
    return `<article class="campaign-block armory-offer"><div><h2>${safe(upgradeName(offer.id))}</h2><p class="campaign-muted">${safe(offer.description)}</p></div>
      ${save.abilities.includes(offer.id) ? '<span class="campaign-status">Unlocked</span>' : `<button type="button" data-unlock="${offer.id}" aria-label="Unlock ${safe(upgradeName(offer.id))} for ${credits(price)}" ${armoryPrice(save, offer.id, controller.content.settings.armoryPrices) !== null ? '' : 'disabled'}>${credits(price)}</button>`}</article>`;
  }).join('')}</div>${save.run?.accepted.length ? '' : '<p class="campaign-muted">Abilities can be bought between missions.</p>'}`;
}
export function confirmAbandon(dialog: HTMLDialogElement, controller: FrontendPresenter) {
  const { campaign } = currentMission(controller.state.save, controller.content);
  dialog.setAttribute('aria-label', 'Abandon campaign');
  dialog.innerHTML = `<h2>Abandon ${safe(campaign.planet ?? campaign.name)}?</h2><p>This ends the current run. You can start again from the first mission.</p>
    <button type="button" data-keep autofocus>Keep campaign</button><button type="button" class="danger" data-confirm>Abandon campaign</button>`;
  dialog.querySelector<HTMLButtonElement>('[data-keep]')!.onclick = () => dialog.close();
  dialog.querySelector<HTMLButtonElement>('[data-confirm]')!.onclick = () => { dialog.close(); void controller.abandon(); };
  dialog.showModal();
}

/** Settings → Reset profile confirmation; it warns that purchased credits are lost too. */
export function confirmResetProfile(dialog: HTMLDialogElement, controller: FrontendPresenter, done?: () => void) {
  dialog.setAttribute('aria-label', 'Reset profile');
  dialog.innerHTML = `<h2>Reset profile?</h2><p>This erases everything: campaigns beaten, unlocks, soldiers, vehicles and all credits, <strong>including credits bought with real money</strong>. Purchased credits are not refunded or restored.</p>
    <p>You start again with the starting troops and credits. This cannot be undone.</p>
    <button type="button" data-keep autofocus>Keep profile</button><button type="button" class="danger" data-confirm>Erase everything</button>`;
  dialog.querySelector<HTMLButtonElement>('[data-keep]')!.onclick = () => dialog.close();
  dialog.querySelector<HTMLButtonElement>('[data-confirm]')!.onclick = () => { dialog.close(); void controller.resetProfile().then(() => { if (!controller.state.error) done?.(); }); };
  dialog.showModal();
}
