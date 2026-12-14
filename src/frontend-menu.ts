import { VEHICLE_TYPES, WALKER_TYPE, purchasableVehicle } from './vehicle-types.ts';
import { ARMORY, armoryPrice, campaignLevels, recruitPrice } from './campaign.ts';
import { STARTER_CAMPAIGN_ID, campaignStatus, missionStatus, openCampaigns, type CampaignStatus, type MissionStatus } from './campaign-progress.ts';
import { campaignRates, incomeOverview, ownedRates, INCOME_CATCH_UP_HOURS } from './income.ts';
import { PLUTO, type PlanetRates } from './pluto-loop.ts';
import { RECRUIT_BATCHES, armoryCost, recruitCost } from './armory.ts';
import { campaignPreview, credits, creditsText, facts, rewardBadge, safe, upgradeName } from './campaign-views.ts';
import type { FrontendPresenter, FrontendState } from './frontend-controller.ts';
import { ownedVehicles } from './owned-vehicles.ts';
import { walkerRankEligible } from './walker-crew.ts';
import { DEFAULT_TUNING } from './tuning.ts';
import { UPGRADES } from './upgrades.ts';
import { DEFAULT_PLANET, CAMPAIGN_PRICES, MAX_DIFFICULTY, enemyCount, type Campaign } from './content.ts';
import { CREDIT_PACKS } from './credit-shop.ts';
import { levelMapImage } from './level-map-images.ts';
import { SOLDIER_ICON, iconSvg } from './ui-icons.ts';

export function incomeNotice({ bridge }: FrontendState) {
  const grant = bridge.income;
  if (!grant || bridge.receipt) return '';
  const clipped = grant.clippedHours ? ` · ${INCOME_CATCH_UP_HOURS}h limit, up to ${grant.clippedHours}h skipped per planet` : '';
  return `<button type="button" class="holo income-notice" data-dismiss-income>
    Planet income · +${credits(grant.credits)} · +${grant.recruits} recruit${grant.recruits === 1 ? '' : 's'}${grant.armyFull ? ' · Army full' : ''}${clipped} · Dismiss</button>`;
}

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
// ---------------------------------------------------------------------------------------------
// The bridge map (ship presentation): the same data drives the hologram, its labels and their accessible buttons.
// ---------------------------------------------------------------------------------------------
export type BridgeBodyStatus = 'home' | 'available' | 'in-progress' | 'captured' | 'locked' | 'unavailable' | 'uncharted';
export interface BridgeBody {
  id: string; kind: 'home' | 'planet' | 'uncharted'; label: string; status: BridgeBodyStatus; statusLabel: string;
  appearance?: { ground: string; rock: string; sky: string }; campaign?: Campaign;
  /** The ship is here. */
  here: boolean; visited: boolean;
}
export interface BridgeSite { id: string; label: string; status: 'ready' | 'won'; statusLabel: string; lat: number; lon: number; index: number; details: string }

const BODY_STATUS: Record<CampaignStatus, BridgeBodyStatus> = { Completed: 'captured', 'In progress': 'in-progress', Available: 'available', Locked: 'locked', Unavailable: 'unavailable' };
const BODY_LABEL: Record<BridgeBodyStatus, string> = { home: 'Home', captured: 'Captured', 'in-progress': 'In progress', available: 'Available', locked: 'Locked', unavailable: 'Unavailable', uncharted: 'Uncharted' };
/** Worlds on the table with no campaign yet: tappable, but their preview is only "???". */
export const UNCHARTED_WORLDS = 2;
/** Display name for a location id: Pluto, or a campaign's `planet ?? name`. */
export function locationName(controller: FrontendPresenter, location: string) {
  if (location === PLUTO) return 'Pluto';
  const campaign = controller.campaigns.find(item => item.id === location);
  return campaign ? campaign.planet ?? campaign.name : 'Deep space';
}
/** Pluto (home) and every published campaign, with statuses from campaign-progress. `visited`: this session's stops. */
export function bridgeBodies(controller: FrontendPresenter, { save, bridge }: FrontendState, visited: ReadonlySet<string> = new Set()): BridgeBody[] {
  const home: BridgeBody = { id: PLUTO, kind: 'home', label: 'Pluto', status: 'home', statusLabel: 'Home', here: bridge.location === PLUTO, visited: true };
  return [home, ...controller.campaigns.map(campaign => {
    const status = BODY_STATUS[campaignStatus(save, controller.content.library, campaign)];
    const seen = visited.has(campaign.id) && status !== 'captured';
    return { id: campaign.id, kind: 'planet' as const, label: campaign.planet ?? campaign.name, status,
      statusLabel: seen && status === 'available' ? 'Visited' : BODY_LABEL[status],
      appearance: campaign.appearance ?? DEFAULT_PLANET, campaign, here: bridge.location === campaign.id, visited: visited.has(campaign.id) };
  }), ...Array.from({ length: UNCHARTED_WORLDS }, (_, i): BridgeBody => ({ id: `uncharted-${i + 1}`, kind: 'uncharted', label: 'Uncharted world',
    status: 'uncharted', statusLabel: BODY_LABEL.uncharted, here: false, visited: false }))];
}
/** Great-circle distance between two lat/lon points (radians). */
const arc = (a: { lat: number; lon: number }, b: { lat: number; lon: number }) =>
  Math.acos(Math.min(1, Math.max(-1, Math.sin(a.lat) * Math.sin(b.lat) + Math.cos(a.lat) * Math.cos(b.lat) * Math.cos(a.lon - b.lon))));
const fnv = (text: string) => { let h = 0x811c9dc5; for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193); } return h >>> 0; };
/**
 * Stable globe coordinates for one planet's sites, keyed by mission identity: the level's authored `site` (x across the
 * map becomes longitude round the whole globe, z latitude), or a hash of campaign and level ids. Sites closer than about
 * 26 degrees are nudged east, in authored order, so each keeps a touch-sized target.
 */
export function siteCoordinates(campaignId: string, levels: readonly { id: string; site?: { x: number; z: number } }[]) {
  const placed: { lat: number; lon: number }[] = [];
  return levels.map(level => {
    const h = fnv(`${campaignId}:${level.id}`);
    let point = level.site
      ? { lon: (level.site.x / 100) * 2 * Math.PI - Math.PI, lat: (0.5 - level.site.z / 100) * 1.5 }
      : { lon: (h % 3600) / 3600 * 2 * Math.PI - Math.PI, lat: ((h >>> 12) % 1000 / 1000 - 0.5) * 1.3 };
    for (let tries = 0; tries < 12 && placed.some(other => arc(other, point) < 0.45); tries++) point = { ...point, lon: point.lon + 0.62 };
    placed.push(point);
    return point;
  });
}
/** One planet's mission sites with statuses, coordinates and preview markup. */
export function bridgeSites(controller: FrontendPresenter, { save }: FrontendState, campaignId: string): BridgeSite[] {
  const campaign = controller.campaigns.find(item => item.id === campaignId);
  if (!campaign) return [];
  const levels = campaignLevels(controller.content, campaign), coordinates = siteCoordinates(campaign.id, levels);
  return levels.map((level, index) => {
    const won = missionStatus(save, { campaignId, levelId: level.id }) === 'Completed';
    return { id: level.id, label: level.name, status: won ? 'won' as const : 'ready' as const, statusLabel: won ? 'Completed' : 'Ready',
      ...coordinates[index], index,
      details: missionOverview(level, facts([['Enemies', enemyCount(level)], ['Victory', credits(level.victoryPayout ?? 0)]])) };
  });
}
const rates = (value: PlanetRates) => `+${credits(value.creditsPerHour)}/h · +${value.recruitsPerHour} Plutonian${value.recruitsPerHour === 1 ? '' : 's'}/h`;
/** A world's short preview on the bridge: art, difficulty, rewards and what it gives once captured. */
export function bodyPreview(controller: FrontendPresenter, state: FrontendState, body: BridgeBody) {
  if (body.kind === 'uncharted') return '<p class="bridge-uncharted" aria-label="Unknown">???</p>';
  if (body.kind === 'home') return `<p>Home system of the Plutonian fleet.${body.here ? ' The ship is holding position here.' : ''}</p>`;
  const campaign = body.campaign!;
  const captured = body.status === 'captured';
  const rate = captured ? ownedRates(state.save, campaign.id) ?? campaignRates(campaign) : campaignRates(campaign);
  const income = rate.creditsPerHour || rate.recruitsPerHour ? rates(rate) : '';
  const rows: [string, string][] = [
    ...(income ? [[captured ? 'Contributes' : 'Once captured', income] as [string, string]] : []),
    ...(campaign.rewards?.length ? [[captured ? 'Equipment won' : 'Equipment reward', `<span class="campaign-reward">${campaign.rewards.map(rewardBadge).join('')}</span>`] as [string, string]] : []),
  ];
  return `${campaignPreview(campaign)}${rows.length ? facts(rows) : ''}`;
}
/** Why a locked world is locked: the starter campaign gates every other one. */
export function lockedReason(controller: FrontendPresenter) {
  const starter = controller.campaigns.find(campaign => campaign.id === STARTER_CAMPAIGN_ID);
  return `Capture ${safe(starter ? starter.planet ?? starter.name : 'the first planet')} to unlock.`;
}
/** Whether the player may travel to `id` now (Pluto always; a campaign once unlocked). */
export function canTravel(controller: FrontendPresenter, { save }: FrontendState, id: string) {
  return id === PLUTO || openCampaigns(save, controller.content.library).some(campaign => campaign.id === id);
}

/** The Assault Walkers section is hidden for now; flip this to bring it back (its code and data are kept). */
const SHOW_WALKER_ARMORY = false;
function creditPacks(shop: boolean, income = false) {
  const title = income ? 'Buy Credits' : 'Credits';
  const note = income ? (shop ? '' : 'Available in the RUN app.') : (shop ? 'Add credits to your war chest.' : 'Credit packs can be bought in the RUN app.');
  return `<article class="campaign-block armory-offer armory-credits"><div><h2>${title}</h2>
    ${note ? `<p class="campaign-muted">${note}</p>` : ''}</div>
    <div class="armory-batches">${CREDIT_PACKS.map(pack => `<button type="button" data-buy-credits="${pack.itemId}" aria-label="Buy ${creditsText(pack.credits)} for ${pack.price}" ${shop ? '' : 'disabled'}>${credits(pack.credits)} · ${pack.price}</button>`).join('')}</div></article>`;
}

const plutonians = (count: number) => `${count.toLocaleString()} Plutonian${count === 1 ? '' : 's'}`;

export function incomeMenu(controller: FrontendPresenter, state: FrontendState) {
  const { rates, sources, next } = incomeOverview(state.save, controller.content.library);
  const waiting = sources.some(source => source.throughMs === null && (source.creditsPerHour || source.recruitsPerHour));
  return `<div class="income-menu">
    ${creditPacks(controller.canBuyCredits, true)}
    <section class="campaign-block"><h2>Per hour</h2>
      <dl class="income-rates">
        <div><dt>Credits</dt><dd>${rates.creditsPerHour.toLocaleString()}</dd></div>
        <div><dt>Plutonians</dt><dd>${rates.recruitsPerHour.toLocaleString()}</dd></div>
      </dl>
    </section>
    <section class="campaign-block">
      <div class="income-payout-heading"><h2>Next payout</h2>${next ? `<span role="timer" data-income-countdown="${next.at}">Waiting for trusted time</span>` : ''}</div>
      ${next ? `<p class="income-payout-amount">+${credits(next.credits)} · +${plutonians(next.recruits)}</p>
        <p class="campaign-muted">${next.planets.map(safe).join(' · ')}${next.armyLimited ? ' · Army capacity limits recruits' : ''}</p>`
        : `<p class="campaign-muted">${waiting ? 'Waiting for trusted time' : sources.length ? 'No payouts scheduled' : 'Capture a planet to start earning income.'}</p>`}
    </section>
    ${sources.length ? `<section class="campaign-block"><h2>Income sources</h2><ul class="income-sources">
      ${sources.map(source => `<li><strong>${safe(source.name)}</strong>
        <span>${credits(source.creditsPerHour)}/h · ${plutonians(source.recruitsPerHour)}/h</span>
        ${next && source.throughMs === null && (source.creditsPerHour || source.recruitsPerHour) ? '<small>Waiting for trusted time</small>' : ''}</li>`).join('')}
    </ul></section>` : ''}
    ${incomeNotice(state)}
  </div>`;
}

/** Update the clock in place so its ticks leave focus and the panel's scroll position alone. */
export function updateIncomeCountdown(menu: HTMLElement, sample: FrontendState['incomeTime']) {
  const timer = menu.querySelector<HTMLElement>('[data-income-countdown]');
  if (!timer) return false;
  const left = sample ? Number(timer.dataset.incomeCountdown) - sample.epochMs - (performance.now() - sample.sampledAt) : undefined;
  let label = 'Waiting for trusted time';
  if (left !== undefined) {
    const seconds = Math.max(0, Math.ceil(left / 1000));
    const minutes = Math.floor(seconds / 60), hours = Math.floor(minutes / 60);
    const mm = String(minutes % 60).padStart(2, '0'), ss = String(seconds % 60).padStart(2, '0');
    label = seconds === 0 ? 'Payout pending' : hours ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
  }
  if (timer.textContent !== label) timer.textContent = label;
  return left !== undefined && left <= 0;
}

export function armoryMenu(controller: FrontendPresenter, { save }: FrontendState) {
  const settings = controller.content.settings, each = recruitCost(settings), soldiers = save.army.soldiers.length;
  const recruitment = `<article class="campaign-block armory-offer armory-recruit"><div><h2>Recruitment</h2>
    <p class="campaign-muted"><strong class="armory-count" data-soldier-count>${soldiers}</strong> soldier${soldiers === 1 ? '' : 's'} · ${credits(each)} per recruit</p></div>
    <div class="armory-batches">${RECRUIT_BATCHES.map(count => `<button type="button" data-recruit="${count}" aria-label="Recruit ${count} soldier${count === 1 ? '' : 's'} for ${creditsText(count * each)}" ${recruitPrice(save, count, settings) !== null ? '' : 'disabled'}>${iconSvg(SOLDIER_ICON)}+${count} · ${credits(count * each)}</button>`).join('')}</div></article>`;
  const minimum = Math.min(controller.content.settings.ranks.length, controller.content.tuning?.walkerMinCrewRank ?? DEFAULT_TUNING.walkerMinCrewRank);
  const vehicles = ownedVehicles(save.army), reserved = new Set(vehicles.flatMap(v => v.crew));
  const eligible = save.army.soldiers.filter(s => walkerRankEligible(s.level, minimum) && !reserved.has(s.id));
  const options = eligible.map(s => `<option value="${s.id}">${safe(s.name)} · Rank ${s.level}</option>`).join('');
  const free = vehicles.filter(v => v.type === VEHICLE_TYPES[WALKER_TYPE].key && !v.crew.length);
  const walker = `<section class="campaign-block"><h2>Assault walkers</h2><p>Driver and gunner · minimum rank ${minimum} each</p>
    <label>Driver<select data-walker-driver>${options}</select></label><label>Gunner<select data-walker-gunner>${eligible.map((s, index) => `<option value="${s.id}" ${index === 1 ? 'selected' : ''}>${safe(s.name)} · Rank ${s.level}</option>`).join('')}</select></label>
    <label>Chassis<select data-walker-chassis><option value="">New · ${creditsText(CAMPAIGN_PRICES.walker)}</option>${free.map(v => `<option value="${v.id}">Walker #${v.id} · available</option>`).join('')}</select></label>
    <button data-assign-walker ${eligible.length < VEHICLE_TYPES[WALKER_TYPE].seats.length ? 'disabled' : ''}>Assign pair</button>
    ${vehicles.filter(v => v.type === VEHICLE_TYPES[WALKER_TYPE].key && v.crew.length).map(v => `<p>Walker #${v.id}: ${v.crew.map(id => safe(save.army.soldiers.find(s => s.id === id)?.name ?? id)).join(' + ')} <button data-release-walker="${v.id}">Unassign</button></p>`).join('')}</section>`;
  const chassis = VEHICLE_TYPES.map(kind => {
    if (!purchasableVehicle(kind.key) || !save.equipment.includes(kind.key)) return '';
    const price = CAMPAIGN_PRICES[kind.key], icon = UPGRADES.find(upgrade => upgrade.id === kind.key);
    return `<article class="campaign-block armory-offer"><div><h2>${safe(kind.name)}</h2>
      <p class="campaign-muted">${kind.crew.minimum} ${kind.crew.minimum === 1 ? 'operator' : 'operators'}</p></div>
      <button type="button" data-buy-vehicle="${kind.key}" aria-label="Buy ${safe(kind.name)} for ${creditsText(price)}" ${save.army.credits < price ? 'disabled' : ''}>${icon ? iconSvg(icon.icon) : ''}${credits(price)}</button></article>`;
  }).join('');
  return (SHOW_WALKER_ARMORY ? walker : '') + `<div class="armory-list">${creditPacks(controller.canBuyCredits)}${recruitment}${chassis}${ARMORY.map(offer => {
    const price = armoryCost(controller.content.settings.armoryPrices, offer.id);
    // The purchase button carries the ability's battle-rail icon (upgrades.ts) in its colour.
    const look = UPGRADES.find(upgrade => upgrade.id === offer.id), icon = look ? iconSvg(look.icon) : '';
    return `<article class="campaign-block armory-offer armory-ability" style="--upgrade:${look?.color ?? 'currentColor'}"><div><h2>${safe(upgradeName(offer.id))}</h2><p class="campaign-muted">${safe(offer.description)}</p></div>
      ${save.abilities.includes(offer.id) ? `<span class="campaign-status" data-unlocked="${offer.id}">Unlocked</span>` : `<button type="button" data-unlock="${offer.id}" aria-label="Unlock ${safe(upgradeName(offer.id))} for ${creditsText(price)}" ${armoryPrice(save, offer.id, controller.content.settings.armoryPrices) !== null ? '' : 'disabled'}>${icon}${credits(price)}</button>`}</article>`;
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
