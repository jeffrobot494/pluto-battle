import { ARMORY, armoryPrice, campaignLevels, recruitPrice } from './campaign.ts';
import { campaignStatus, missionStatus, type CampaignStatus, type MissionStatus } from './campaign-progress.ts';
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
import { CREDITS_ICON, SOLDIER_ICON, iconSvg } from './ui-icons.ts';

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

/** One planet or mission site: its label, status, map position and details markup. */
interface MenuEntry<Status> { id: string; index: number; label: string; status: Status; color: string; x: number; y: number; details: string }
/**
 * What the Campaign screen shows, chosen by the route: every planet, or one planet's missions. Renderers draw this and
 * never read campaign progress from the save themselves.
 */
export type CampaignMenu =
  | { kind: 'planets'; title: string; planet: undefined; entries: MenuEntry<CampaignStatus>[] }
  | { kind: 'missions'; campaignId: string; title: string; planet: string; entries: MenuEntry<MissionStatus>[] };

/** The planet the current route is inside, if it is one the player can open. */
export function routePlanet(controller: FrontendPresenter, { navigation }: FrontendState) {
  const route = navigation.current.route;
  return 'planetId' in route ? controller.campaigns.find(campaign => campaign.id === route.planetId) : undefined;
}

/** Read-only menu data shared by the button and 3D presentations. */
export function campaignMenu(controller: FrontendPresenter, state: FrontendState): CampaignMenu {
  const { save } = state, campaign = routePlanet(controller, state);
  if (campaign) {
    const color = (campaign.appearance ?? DEFAULT_PLANET).ground;
    // Missions can be played in any order: every unwon mission is Ready.
    return { kind: 'missions', campaignId: campaign.id, title: campaign.planet ?? campaign.name, planet: color,
      entries: campaignLevels(controller.content, campaign).map((level, index) => {
        const site = level.site ?? sitePositions[index] ?? { x: 23 + index * 23 % 55, z: 26 + index * 17 % 50 };
        return { id: level.id, index, label: level.name, status: missionStatus(save, { campaignId: campaign.id, levelId: level.id }),
          color, x: site.x, y: site.z,
          details: missionOverview(level, facts([['Enemies', enemyCount(level)], ['Victory', credits(level.victoryPayout ?? 0)]])) };
      }) };
  }
  // Easiest first; unrated campaigns go last. Ties keep the editor's library order (sort is stable).
  const rank = (campaign: Campaign) => campaign.preview?.difficulty ?? MAX_DIFFICULTY + 1;
  const campaigns = [...controller.campaigns].sort((a, b) => rank(a) - rank(b));
  return { kind: 'planets', title: 'Choose a planet', planet: undefined, entries: campaigns.map((campaign, index) => ({
    id: campaign.id, index, label: campaign.planet ?? campaign.name, status: campaignStatus(save, controller.content.library, campaign), color: (campaign.appearance ?? DEFAULT_PLANET).ground,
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
    <div class="armory-batches">${RECRUIT_BATCHES.map(count => `<button type="button" data-recruit="${count}" aria-label="Recruit ${count} soldier${count === 1 ? '' : 's'} for ${credits(count * each)}" ${recruitPrice(save, count, settings) !== null ? '' : 'disabled'}>${iconSvg(SOLDIER_ICON)}+${count} · ${credits(count * each)}</button>`).join('')}</div></article>`;
  const shop = controller.canBuyCredits;
  const creditShop = `<article class="campaign-block armory-offer armory-credits"><div><h2>Credits</h2>
    <p class="campaign-muted">${shop ? 'Add credits to your war chest.' : 'Credit packs can be bought in the RUN app.'}</p></div>
    <div class="armory-batches">${CREDIT_PACKS.map(pack => `<button type="button" data-buy-credits="${pack.itemId}" aria-label="Buy ${credits(pack.credits)} for ${pack.price}" ${shop ? '' : 'disabled'}>${iconSvg(CREDITS_ICON)}${credits(pack.credits)} · ${pack.price}</button>`).join('')}</div></article>`;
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
    // The purchase button carries the ability's battle-rail icon (upgrades.ts) in its colour.
    const look = UPGRADES.find(upgrade => upgrade.id === offer.id), icon = look ? iconSvg(look.icon) : '';
    return `<article class="campaign-block armory-offer armory-ability" style="--upgrade:${look?.color ?? 'currentColor'}"><div><h2>${safe(upgradeName(offer.id))}</h2><p class="campaign-muted">${safe(offer.description)}</p></div>
      ${save.abilities.includes(offer.id) ? '<span class="campaign-status">Unlocked</span>' : `<button type="button" data-unlock="${offer.id}" aria-label="Unlock ${safe(upgradeName(offer.id))} for ${credits(price)}" ${armoryPrice(save, offer.id, controller.content.settings.armoryPrices) !== null ? '' : 'disabled'}>${icon}${credits(price)}</button>`}</article>`;
  }).join('')}</div>`;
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
