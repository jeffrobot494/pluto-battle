import { purchasableVehicle, type PurchasableVehicleKey } from './vehicle-types.ts';
import { battleHonors, promoteHonoree, promoteHonorees, type BattleHonor } from './battle-honors.ts';
import { rankCap } from './game-settings.ts';
import { acceptDefeat, acceptMission, battleUnlocks, changeSquads, missionToPlay, playerMission,
  recruitPrice, recruitSoldiers, resetProfile, setPlacement, unlockAbility, grantPurchasedCredits, settleCreditClaim, type CampaignContent, type CampaignSave } from './campaign.ts';
import { nextReadyMission, openCampaigns, playableCampaigns, playableMission, type MissionRef } from './campaign-progress.ts';
import { empireRates, ownedRates, settleIncome, startIncome, type IncomeClock } from './income.ts';
import { LOOP_PRESENTATION, NO_RATES, PLUTO, type BridgeState, type CaptureReceipt, type IncomeGrant, type ResultActions, type ShipLocation } from './pluto-loop.ts';
import { CREDIT_PACKS, CreditsAlreadyConsumed, type CreditShop } from './credit-shop.ts';
import type { CampaignStore } from './campaign-storage.ts';
import { makeId, CAMPAIGN_PRICES } from './content.ts';
import { ownedVehicles, assignOwnedWalker, setVehicleActivity, type OwnedVehicle } from './owned-vehicles.ts';
import { DEFAULT_TUNING } from './tuning.ts';
import type { BattleOptions } from './mission-battle.ts';
import type { MissionResult } from './mission.ts';
import type { JourneyContext, PlayerJourney } from './journey.ts';
import type { UpgradeId } from './upgrades.ts';
import type { HangarArmy } from './squad-hangar-layout.ts';
import { VEHICLE_KINDS, changeSquadVehicles, purchaseChassis, vehiclePreview } from './squad-vehicles.ts';
import { SQUAD_ITEMS, assignSquadEquipment, squadEquipmentPreview, duplicateSquad, duplicateSquadPreview, type SquadManagement } from './squad-management.ts';
import { snapshotSquadView, type SquadSessionContext, type SquadViewContext } from './squad-screen-state.ts';
import { FrontendNavigation, presentationScreen, routeKey, type FrontendRoute, type MenuRoute, type OpenRoute,
  type NavigationState, type ViewPosition } from './frontend-navigation.ts';

/** Add menu destinations here; neither the simulation nor a 3D scene owns navigation. */
export const FRONTEND_DESTINATIONS = [
  { id: 'campaign', label: 'Campaign' },
  { id: 'armory', label: 'Armory' },
  { id: 'income', label: 'Income' },
  { id: 'hangar', label: 'Hangar' },
  { id: 'simulator', label: 'Simulator' },
] as const;
export type FrontendDestination = typeof FRONTEND_DESTINATIONS[number]['id'];
export const MENU_SCREENS = ['home', 'campaign', 'armory', 'income'] as const;
export type MenuScreen = typeof MENU_SCREENS[number];
export type FrontendScreen = MenuScreen | 'squads' | 'hangar' | 'simulator' | 'mission' | 'results' | 'victory';
export const isMenuScreen = (screen: FrontendScreen): screen is MenuScreen => MENU_SCREENS.some(menu => menu === screen);
const sellsCredits = (screen: FrontendScreen) => screen === 'armory' || screen === 'income';
/** Simulate: nothing the battle does is kept. Live: the result is saved, win or lose, and leaving a started battle is a retreat. */
export type MissionMode = 'simulate' | 'live';
export type MissionSession = Pick<BattleOptions, 'level' | 'army' | 'squads' | 'settings' | 'tuning' | 'plan' | 'rules'
  | 'savePlan' | 'onStarted' | 'onStartFailed' | 'onSoldiersPlaced' | 'onDeployClicked' | 'leave' | 'mode' | 'retreat' | 'deployment' | 'onReady' | 'onTargetSet'> & { finish(result: MissionResult): void };
export interface FrontendSessions {
  hangar?(vehicles: OwnedVehicle[], living: number, back: () => void, change: (id: number, active: boolean) => Promise<OwnedVehicle[]>): Promise<void>;
  squads?(army: HangarArmy, back: () => void, management: SquadManagement, context: SquadSessionContext): Promise<void>;
  mission(options: MissionSession): Promise<void>;
  simulator(unlocks: ReadonlySet<UpgradeId>, back: () => void): Promise<void>;
  close(): void;
  /** Dismiss the top native modal before a route or scene receives Back. */
  closeModal?(): boolean;
  /** Delegate protected deployment/battle Back to the existing session menu. */
  requestBack?(): boolean | void;
}
export interface FrontendState {
  readonly navigation: NavigationState;
  screen: FrontendScreen;
  /** Frozen snapshot; presenters cannot mutate the committed profile through this object. */
  readonly save: Readonly<CampaignSave>;
  busy: boolean;
  error?: string;
  report?: { result: MissionResult; heading: string; finale: boolean; mode: MissionMode; honors: BattleHonor[]; actions: ResultActions };
  victory?: NonNullable<ReturnType<typeof acceptMission>['victory']>;
  /** Where the ship is, and any capture receipt or income notice waiting on the bridge. */
  readonly bridge: Readonly<BridgeState>;
  /** A trusted epoch and its monotonic sample point. Only the display extrapolates from it. */
  readonly incomeTime?: Readonly<{ epochMs: number; sampledAt: number }>;
}
export interface FrontendOptions {
  /** Trusted time for captured-planet income; without it no income is settled (and none is started early). */
  clock?: IncomeClock;
}
/** Thrown inside a commit to cancel a write that turned out to change nothing. */
class NothingDue extends Error {}
type Journey = Pick<PlayerJourney, 'view' | 'event' | 'checkpoint' | 'describePlayer'>;
type Attempt = { revision: number; plan: NonNullable<CampaignSave['deployment']>['plan']; mission: MissionRef; acceptanceId: string; mode: MissionMode; context: JourneyContext;
  /** A live result once it is saved; `victory` when it won the campaign. */
  saved?: { victory?: FrontendState['victory']; receipt?: CaptureReceipt } };
export type BackResult = 'modal' | 'session' | 'back' | 'root' | 'blocked';

/** Owns application flow and saves. Views only render state and invoke these actions. */
export class FrontendController {
  private screen: FrontendScreen = 'home';
  private busy = false;
  private error?: string;
  private report?: FrontendState['report'];
  private victory?: FrontendState['victory'];
  private attempt?: Attempt;
  /** The planet whose mission was opened last this visit; the Armory's Continue returns to its missions. */
  private lastPlanet?: string;
  private disposed = false;
  private started = false;
  private squadSession = 0;
  private squadView?: SquadViewContext;
  private navigation = new FrontendNavigation();
  private modals: { generation: number; dismiss: () => void }[] = [];
  private writes = new Set<Promise<unknown>>();
  private presentedSave?: CampaignSave;
  private presentedRevision = -1;
  private listeners = new Set<(state: FrontendState) => void>();
  readonly content: CampaignContent;
  private store: CampaignStore;
  private sessions: FrontendSessions;
  private journey: Journey;
  private readonly missionOpens = new Map<string, number>();
  private id: () => string;
  private shop?: CreditShop;
  /** Accepted Armory recruitments not yet saved, oldest first; each is priced against the save after those before it. */
  private recruits: { count: number; price: number }[] = [];
  /** The tail of the recruitment queue; it never rejects. Other actions wait for it while recruits are queued, so saves never overlap. */
  private recruitQueue: Promise<unknown> = Promise.resolve();
  /** Session-only: every visit starts above Pluto; conquests and income are in the save. */
  private bridge: BridgeState = { location: PLUTO };
  private clock?: IncomeClock;
  private incomeTime?: FrontendState['incomeTime'];
  private pendingIncome?: { operation: string; grant: IncomeGrant };

  constructor(content: CampaignContent, store: CampaignStore, sessions: FrontendSessions, journey: Journey, id = makeId, shop?: CreditShop, options: FrontendOptions = {}) {
    this.content = content; this.store = store; this.sessions = sessions; this.journey = journey; this.id = id; this.shop = shop; this.clock = options.clock;
    // Hosted builds keep the save between visits; a saved revision means this player has played before.
    journey.describePlayer({ returning: store.save.revision > 0 });
  }
  /** Whether the game can sell credit packs (only inside the RUN host). */
  get canBuyCredits() { return !!this.shop; }

  get state(): FrontendState {
    if (this.presentedRevision !== this.store.save.revision) {
      this.presentedSave = freezeSnapshot(structuredClone(this.store.save));
      this.presentedRevision = this.store.save.revision;
    }
    return { navigation: this.navigation.state, screen: this.screen, save: this.presentedSave!, busy: this.busy, error: this.error, report: this.report, victory: this.victory,
      bridge: Object.freeze({ ...this.bridge }), incomeTime: this.incomeTime };
  }
  assignWalker(ids: number[], chassis?: number) {
    return this.work(async () => {
      if (this.screen !== 'armory') throw new Error('Open the Armory to assign a walker.');
      await this.store.commit(save => {
        const minimum = Math.min(this.content.settings.ranks.length, this.content.tuning?.walkerMinCrewRank ?? DEFAULT_TUNING.walkerMinCrewRank);
        if (chassis !== undefined) return { ...save, army: assignOwnedWalker(save.army, chassis, ids, minimum) };
        const bought = purchaseChassis(save, 'walker');
        return { ...bought, army: assignOwnedWalker(bought.army, bought.nextTruck - 1, ids, minimum) };
      });
    });
  }
  get campaigns() { return playableCampaigns(this.content.library); }
  subscribe(listener: (state: FrontendState) => void) {
    if (this.disposed) return () => {};
    this.listeners.add(listener);
    listener(this.state);
    return () => { this.listeners.delete(listener); };
  }
  start() {
    if (this.disposed || this.started) return;
    this.started = true; this.menu('home', { id: 'home' }, 'reset');
    void this.checkIncome();
  }
  private publish() { if (!this.disposed) for (const listener of this.listeners) listener(this.state); }
  private async work(action: () => Promise<void>) {
    if (this.busy || this.disposed) return;
    this.busy = true; this.error = undefined; this.publish();
    try { if (this.recruits.length) await this.recruitQueue; await action(); }
    catch (reason) {
      this.error = reason instanceof Error ? reason.message : String(reason);
      this.journey.event('navigation_error', { stage: 'frontend_action' });
    } finally { this.busy = false; this.publish(); }
  }
  private async trackWrite<T>(write: Promise<T>): Promise<T> {
    this.writes.add(write);
    try { return await write; } finally { this.writes.delete(write); }
  }
  private async settleWrites() {
    while (this.writes.size) await Promise.all([...this.writes]);
    if (this.disposed) throw new Error('This frontend is closed.');
  }
  private setRoute(route: FrontendRoute, mode: 'push' | 'replace' | 'reset' | 'restore') {
    if (mode === 'push') this.navigation.open(route);
    else if (mode !== 'restore') this.navigation[mode](route);
    this.screen = presentationScreen(route);
  }
  private closeSession() {
    this.squadSession++;
    const modals = this.modals; this.modals = [];
    for (const modal of modals.reverse()) modal.dismiss();
    this.sessions.close();
  }
  private menu(screen: MenuScreen, route: MenuRoute = { id: screen },
    mode: 'push' | 'replace' | 'reset' | 'restore' = 'replace') {
    this.closeSession();
    this.attempt = undefined; this.report = undefined; this.victory = undefined;
    this.incomeTime = undefined;
    this.setRoute(route, mode);
    if (screen === 'home') {
      this.journey.view('home'); // Title/main-menu mounts are observed by their actual presenters.
    } else if (sellsCredits(screen)) {
      this.journey.view(screen);
      // Restore earlier purchases after navigation and any initial Income settlement finish.
      if (this.shop || screen === 'income') setTimeout(async () => {
        if (this.screen !== screen) return;
        if (screen === 'income') await this.checkIncome();
        await this.collectCredits();
      }, 0);
    }
    else if ('planetId' in route) {
      // Opening a planet's globe or one of its sites means the ship is there (the ship view animates the jump first).
      this.bridge = { ...this.bridge, location: route.planetId };
      const campaign = { campaign_id: route.planetId };
      this.journey.view('mission_select', campaign);
    }
    else { this.journey.view('planet_select'); }
    this.publish();
    if (screen === 'campaign' && route.id === 'planet' && mode === 'push') {
      this.journey.checkpoint('planet_selected', { campaign_id: route.planetId });
    }
    if (route.id === 'mission-details' && mode === 'push') this.journey.checkpoint('site_selected', { campaign_id: route.planetId, mission_id: route.missionId });
  }
  navigate(destination: FrontendDestination | 'home' | 'squads') {
    return this.open({ id: destination });
  }
  /** Remember renderer-only context without changing game state or republishing the screen. */
  remember(view: Partial<ViewPosition>) {
    if (this.disposed) return;
    this.navigation.remember(view);
    if (view.squad) this.squadView = snapshotSquadView(view.squad);
  }
  registerModal(dismiss: () => void) {
    if (this.disposed) return () => {};
    const modal = { generation: this.navigation.state.generation, dismiss };
    this.modals.push(modal);
    return () => { this.modals = this.modals.filter(item => item !== modal); };
  }
  closeModal() {
    if (this.disposed) return false;
    while (this.modals.length) {
      const modal = this.modals.pop()!;
      if (modal.generation === this.navigation.state.generation) { modal.dismiss(); return true; }
    }
    return this.sessions.closeModal?.() ?? false;
  }
  private validateRoute(route: OpenRoute) {
    if (route.id === 'planet' && !openCampaigns(this.store.save, this.content.library).some(campaign => campaign.id === route.planetId)) throw new Error('This campaign is unavailable.');
    if (route.id === 'mission-details') playableMission(this.store.save, this.content.library, { campaignId: route.planetId, levelId: route.missionId });
  }
  open(route: OpenRoute) {
    return this.work(async () => {
      if (['mission', 'results'].includes(this.screen)) throw new Error('Use the battle menu or result actions before leaving this mission.');
      this.validateRoute(route);
      if (routeKey(route) === routeKey(this.navigation.state.current.route)) return;
      await this.settleWrites();
      const destination = route.id;
      if (this.screen === 'home' && destination !== 'home') {
        const section = destination === 'planet' ? 'campaign' : destination;
        if (section !== 'hangar') this.journey.event('start_action', { destination: section });
        if (section === 'campaign') this.journey.checkpoint('campaign_clicked');
      }
      await this.activate(route, destination === 'home' || this.screen === 'victory' ? 'reset' : 'push');
    });
  }
  private async activate(route: OpenRoute, mode: 'push' | 'restore' | 'reset') {
      const destination = route.id;
      if (destination === 'hangar') {
        this.closeSession(); this.attempt = undefined;
        this.setRoute(route, mode); this.publish();
        const generation = this.navigation.state.generation;
        let revision = this.store.save.revision;
        const current = () => !this.disposed && this.screen === 'hangar' && generation === this.navigation.state.generation;
        try {
          if (!this.sessions.hangar) throw new Error('The Hangar is unavailable.');
          const { army } = this.store.save;
          await this.sessions.hangar(ownedVehicles(army), army.soldiers.length, () => { if (current()) void this.back(); }, async (id, active) => {
            await this.trackWrite(this.store.commit(previous => {
              if (!current()) throw new Error('The Hangar is closed.');
              if (previous.revision !== revision) throw new Error('The fleet changed. Reopen the Hangar to continue.');
              return { ...previous, army: setVehicleActivity(previous.army, id, active) };
            }));
            revision = this.store.save.revision; this.publish();
            return ownedVehicles(this.store.save.army);
          });
        } catch (reason) { await this.recoverCaller(); throw reason; }
        return;
      }
      if (destination === 'squads') {
        this.closeSession(); this.attempt = undefined;
        this.setRoute(route, mode); this.publish();
        const generation = this.navigation.state.generation;
        const back = () => { if (!this.disposed && generation === this.navigation.state.generation) void this.back(); };
        try {
          if (!this.sessions.squads) throw new Error('Squad management is unavailable.');
          const key = ++this.squadSession;
          let revision = this.store.save.revision;
          const read = () => {
            const save = this.state.save;
            const unlocks = battleUnlocks(save);
            return Object.freeze({ army: Object.freeze({ soldiers: save.army.soldiers, squads: save.squads, vehicles: ownedVehicles(save.army) }), credits: save.army.credits,
              unlocked: Object.freeze(SQUAD_ITEMS.filter(item => unlocks.has(item.id)).map(item => item.id)),
              vehicles: Object.freeze(VEHICLE_KINDS.filter(kind => (unlocks as ReadonlySet<string>).has(kind) || ownedVehicles(save.army).some(v => v.type === kind))) });
          };
          const initial = this.navigation.state.current.view.squad ?? (route.selectedId
            ? snapshotSquadView({ focusedId: route.selectedId, viewMode: 'squad', page: 'home',
              selectedSoldiers: [] }) : this.squadView);
          await this.sessions.squads(read().army, back, {
            read, duplicatePreview: id => freezeSnapshot(structuredClone(duplicateSquadPreview(this.store.save, id))),
            equipmentPreview: (id, selected, item) => freezeSnapshot(structuredClone(squadEquipmentPreview(this.store.save, id, selected, item))),
            vehiclePreview: (id, kind) => freezeSnapshot(structuredClone(vehiclePreview(this.store.save, id, kind))),
            change: async command => {
              await this.trackWrite(this.store.commit(previous => {
                if (this.disposed || this.screen !== 'squads' || key !== this.squadSession) throw new Error('This squad screen is closed.');
                if (previous.revision !== revision) throw new Error('The army changed. Reopen the Hangar to continue.');
                if (command.type === 'give-equipment' && !new Set<string>(battleUnlocks(previous)).has(command.item)) throw new Error('This equipment is still locked.');
                if (command.type === 'form-vehicles' && !new Set<string>(battleUnlocks(previous)).has(command.vehicle)
                  && !ownedVehicles(previous.army).some(v => v.type === command.vehicle)) throw new Error('This vehicle is still locked.');
                if ('item' in command) return assignSquadEquipment(previous, command);
                if (command.type === 'form-vehicles' || command.type === 'disband-vehicle') return changeSquadVehicles(previous, command);
                return command.type === 'duplicate' ? duplicateSquad(previous, command.id, command.newId) : changeSquads(previous, command);
              }));
              revision = this.store.save.revision; this.publish(); return read();
            },
          }, { initial, remember: context => {
            if (!this.disposed && generation === this.navigation.state.generation) this.remember({ selectedId: context.focusedId, squad: context });
          } });
          if (!this.disposed) this.journey.view('squads');
        } catch (reason) { await this.recoverCaller(); throw reason; }
        return;
      }
      if (destination !== 'simulator') { this.menu(presentationScreen(route) as MenuScreen, route as MenuRoute, mode); return; }
      this.closeSession(); this.attempt = undefined;
      this.setRoute(route, mode); this.publish();
      const generation = this.navigation.state.generation;
      try {
        await this.sessions.simulator(battleUnlocks(this.store.save), () => {
          if (!this.disposed && generation === this.navigation.state.generation) void this.back();
        });
        if (!this.disposed) this.journey.view('simulator');
      } catch (reason) { await this.recoverCaller(); throw reason; }
  }
  private async recoverCaller() {
    if (this.disposed) return;
    if (!await this.restoreCaller()) this.menu('home', { id: 'home' }, 'reset');
  }
  private async restoreCaller() {
    while (this.navigation.back()) {
      const route = this.navigation.state.current.route as OpenRoute;
      try { this.validateRoute(route); } catch { continue; }
      await this.activate(route, 'restore'); return true;
    }
    return false;
  }
  async back(): Promise<BackResult> {
    if (this.disposed || this.busy) return 'blocked';
    if (this.closeModal()) return 'modal';
    if (this.screen === 'mission') { this.sessions.requestBack?.(); return 'session'; }
    if (this.screen === 'squads' && this.sessions.requestBack?.() === true) return 'session';
    if (this.screen === 'results') return 'blocked';
    let result: BackResult = 'root';
    await this.work(async () => {
      await this.settleWrites();
      if (this.screen === 'victory') { this.menu('campaign', { id: 'campaign' }, 'reset'); result = 'back'; return; }
      if (await this.restoreCaller()) result = 'back';
    });
    return result;
  }
  /** Open deployment, simulated or live, for any unwon mission of any campaign. */
  openMission(mode: MissionMode, mission: MissionRef) { return this.work(async () => {
    if (this.screen !== 'campaign') throw new Error('Open the campaign mission before deployment.');
    await this.settleWrites();
    if (mode === 'live' && this.clock) await this.settleDue().catch(reason => console.warn('Income settlement deferred', reason));
    await this.launchMission(mode, mission);
  }); }
  private check(attempt: Attempt, save = this.store.save) {
    if (this.disposed || this.attempt !== attempt || save.revision !== attempt.revision) {
      throw new Error('The mission checkpoint changed. Return to the menu and reopen the mission.');
    }
  }
  private async launchMission(mode: MissionMode, ref: MissionRef, planOverride?: Attempt['plan'], history?: 'push' | 'replace') {
    const data = this.store.save, { campaign, level, index, finale, mission, plan: saved } = missionToPlay(data, this.content, ref);
    const attemptKey = `${campaign.id}:${level.id}:${mode}`;
    const attemptNumber = (this.missionOpens.get(attemptKey) ?? 0) + 1;
    this.missionOpens.set(attemptKey, attemptNumber);
    const attemptId = this.id();
    const context = { campaign_id: campaign.id, mission_id: level.id, mission_index: index + 1, mode,
      attempt_number_in_open: attemptNumber, first_attempt_in_open: attemptNumber === 1, attempt_id: attemptId };
    const heading = `${campaign.planet ?? campaign.name} · Level ${index + 1} of ${campaign.levels.length}`;
    const plan = structuredClone(planOverride ?? saved);
    const retry = history ? history === 'replace' : this.screen === 'results';
    this.closeSession(); this.report = undefined;
    const attempt: Attempt = { revision: data.revision, plan, mission, acceptanceId: attemptId, mode, context };
    this.lastPlanet = campaign.id;
    this.attempt = attempt;
    const route = { id: 'deploy', planetId: campaign.id, missionId: level.id } as const;
    this.setRoute(route, retry ? 'replace' : 'push'); this.publish();
    this.journey.checkpoint('mission_selected', context);
    if (mode === 'live') this.journey.checkpoint('deploy_tapped', context);
    try {
      await this.sessions.mission({
        level: playerMission(level, campaign), plan, army: data.army, squads: data.squads, settings: this.content.settings,
        tuning: this.content.tuning, mode,
        deployment: mode === 'live' && LOOP_PRESENTATION.hatchCampaign ? 'hatch' : 'plan',
        rules: { finale, payout: level.victoryPayout ?? 0, nextTruck: data.nextTruck, unlocks: [...battleUnlocks(data)] },
        onSoldiersPlaced: count => {
          if (!this.disposed && this.attempt === attempt && this.screen === 'mission') this.journey.checkpoint('soldiers_placed', { ...context, soldier_count: count });
        },
        onDeployClicked: () => {
          if (!this.disposed && this.attempt === attempt && this.screen === 'mission') this.journey.checkpoint('deploy_clicked', context);
        },
        onReady: () => {
          if (!this.disposed && this.attempt === attempt && this.screen === 'mission') this.journey.checkpoint('cockpit_ready', context);
        },
        onTargetSet: () => {
          if (!this.disposed && this.attempt === attempt && this.screen === 'mission') this.journey.checkpoint('target_set', context);
        },
        onStarted: () => {
          if (this.disposed || this.attempt !== attempt || this.screen !== 'mission') return;
          this.setRoute({ ...route, id: 'battle' }, 'replace'); this.publish();
          this.journey.view('mission', context); this.journey.checkpoint('mission_started', context);
        },
        onStartFailed: () => {
          if (!this.disposed && this.attempt === attempt) this.journey.event('navigation_error', { ...context, stage: 'deploy_army' });
        },
        savePlan: async draft => {
          this.check(attempt);
          if (this.screen !== 'mission') throw new Error('This deployment is closed.');
          if (JSON.stringify(draft) === JSON.stringify(missionToPlay(this.store.save, this.content, mission).plan)) return;
          const updated = await this.trackWrite(this.store.commit(previous => {
            this.check(attempt, previous);
            return setPlacement(previous, mission, draft);
          }));
          attempt.revision = updated.revision;
        },
        leave: () => {
          if (this.disposed || this.attempt !== attempt || this.screen !== 'mission') return;
          void this.work(async () => { await this.settleWrites(); await this.recoverCaller(); });
        },
        retreat: result => {
          if (this.disposed || this.attempt !== attempt || this.screen !== 'mission' || mode !== 'live') return;
          this.journey.event('mission_retreat', { ...context, outcome: result.outcome });
          void this.work(async () => { await this.settleWrites(); await this.saveLive(attempt, result); this.toShip(attempt); });
        },
        finish: result => {
          if (this.disposed || this.attempt !== attempt || this.screen !== 'mission') return;
          const won = result.outcome === 'plutonians';
          this.report = { result, heading, finale, mode, honors: mode === 'live' ? battleHonors(result) : [],
            actions: { saved: mode !== 'live', returnPrimary: !won || finale } };
          this.setRoute({ ...route, id: 'results' }, 'replace');
          this.journey.view('mission_results', context); this.journey.checkpoint('results_viewed', context);
          this.journey.event('mission_finished', { ...context, outcome: result.outcome });
          this.publish();
          // A live result is saved the moment the battle ends, so closing the game on the results screen cannot undo it.
          if (mode === 'live') void this.work(async () => { await this.settleWrites(); await this.saveLive(attempt, result); });
        },
      });
      if (!this.disposed && this.attempt === attempt && this.navigation.state.current.route.id === 'deploy') {
        this.journey.view('deployment', context); this.journey.checkpoint('deployment_viewed', context);
      }
    } catch (reason) { await this.recoverCaller(); throw reason; }
  }
  /** Armory's Continue: the missions of the planet last played (Back then leads to the planets), or the planet list. */
  continueCampaign() {
    const planetId = this.lastPlanet;
    if (!planetId || !openCampaigns(this.store.save, this.content.library).some(campaign => campaign.id === planetId)) return this.navigate('campaign');
    return this.work(async () => {
      if (!['home', 'campaign', 'armory'].includes(this.screen)) throw new Error('Use the battle menu or result actions before leaving this mission.');
      await this.settleWrites();
      this.resetToMissions(planetId);
      this.menu('campaign', { id: 'planet', planetId }, 'restore');
    });
  }
  /** Simulated results: fight the same simulation again. */
  retryMission() {
    return this.work(async () => {
      if (this.screen !== 'results' || !this.attempt || this.attempt.mode !== 'simulate') throw new Error('There is no simulation to retry.');
      this.check(this.attempt);
      await this.launchMission('simulate', this.attempt.mission, this.attempt.plan);
    });
  }
  /** Simulated results: open the same mission live, deployed as last saved (the placement just simulated). */
  playLive() {
    return this.work(async () => {
      if (this.screen !== 'results' || !this.attempt || this.attempt.mode !== 'simulate') throw new Error('There is no simulation to fight live.');
      this.check(this.attempt);
      await this.launchMission('live', this.attempt.mission);
    });
  }
  /** Simulated results: back to mission select with the same mission chosen. Nothing from the battle is kept. */
  returnToMissions() {
    return this.work(async () => {
      if (this.screen !== 'results' || !this.attempt || this.attempt.mode !== 'simulate') throw new Error('There is no simulation to leave.');
      this.check(this.attempt);
      const { campaignId, levelId } = this.attempt.mission;
      this.resetToMissions(campaignId);
      this.menu('campaign', { id: 'mission-details', planetId: campaignId, missionId: levelId }, 'replace');
    });
  }
  /** Older presenters' Continue: the same as Return to Ship. */
  acceptResult() { return this.returnToShip(); }
  /**
   * Return to Ship: saves a live result first (if that has not happened yet), then wipes back to the bridge. After a
   * capture the ship waits above the captured planet with its receipt; otherwise it returns to the same planet's globe
   * with the site marked won or still available. Defeat, draw and retreat keep their loss rules (already saved).
   */
  returnToShip() {
    return this.work(async () => {
      const attempt = this.attempt, report = this.report;
      // Simulated results keep their own (dormant) actions: Retry, Back to missions, Fight live.
      if (this.screen !== 'results' || !attempt || !report || attempt.mode !== 'live') throw new Error('There is no result to accept.');
      await this.saveLive(attempt, report.result);
      this.toShip(attempt);
    });
  }
  /**
   * Next Mission after a non-final live win: saves, then goes straight into the live deployment of the next ready site
   * on the same planet (authored order from the won site, wrapping once), the same launch as mission select's Deploy.
   * History reads globe > site preview > deploy, so leaving the deployment lands on that site's preview.
   * With no ready site left it returns to the globe and says why.
   */
  nextMission() {
    return this.work(async () => {
      const attempt = this.attempt, report = this.report;
      if (this.screen !== 'results' || !attempt || !report || attempt.mode !== 'live' || report.result.outcome !== 'plutonians') throw new Error('There is no next mission to open.');
      await this.saveLive(attempt, report.result);
      if (attempt.saved?.receipt) throw new Error('This planet is captured. Return to the ship.');
      const next = nextReadyMission(this.store.save, this.content.library, attempt.mission);
      if (!next) { this.toShip(attempt); this.error = 'No other mission is ready on this planet.'; return; }
      await this.settleWrites();
      this.bridge = { ...this.bridge, location: next.campaignId };
      this.resetToMissions(next.campaignId);
      this.navigation.open({ id: 'mission-details', planetId: next.campaignId, missionId: next.levelId });
      if (this.clock) await this.settleDue().catch(reason => console.warn('Income settlement deferred', reason));
      await this.launchMission('live', next, undefined, 'push');
    });
  }
  retryResultSave() {
    return this.work(async () => {
      const attempt = this.attempt, report = this.report;
      if (this.screen !== 'results' || !attempt || !report || attempt.mode !== 'live') throw new Error('There is no live result to save.');
      await this.saveLive(attempt, report.result);
    });
  }
  /** Promote All: every outstanding Battle Honor in one save and one operation id; a repeat or stale batch grants nothing. */
  promoteAll() {
    return this.work(async () => {
      const attempt = this.attempt, report = this.report;
      if (this.screen !== 'results' || !attempt || !report || attempt.mode !== 'live') throw new Error('There is no promotion to award.');
      await this.saveLive(attempt, report.result);
      const cap = rankCap(this.content.settings);
      const pending = report.honors.filter(honor => !honor.promoted && honor.soldier.level < cap);
      if (!pending.length) return;
      const ids = [...new Set(pending.map(honor => honor.soldier.id))].sort((a, b) => a - b);
      const updated = await this.store.commit(previous => {
        this.check(attempt, previous);
        return { ...previous, army: { ...previous.army, soldiers: promoteHonorees(previous.army.soldiers, pending, cap).soldiers } };
      }, `${attempt.acceptanceId}:promote-all:${ids.join(',')}`);
      attempt.revision = updated.revision;
      for (const honor of pending) {
        honor.soldier = { ...updated.army.soldiers.find(s => s.id === honor.soldier.id)! };
        honor.promoted = true;
      }
      this.journey.event('honors_promoted', { count: ids.length, bulk: true });
    });
  }
  /**
   * Bridge map: move the ship to `target` (Pluto or an open planet) and open that planet's globe. The ship view plays
   * the jump first; the same target skips travel. A captured planet can be revisited; locked ones are refused.
   */
  travel(target: ShipLocation) {
    return this.work(async () => {
      if (!['home', 'campaign'].includes(this.screen)) throw new Error('Return to the bridge before travelling.');
      if (target !== PLUTO && !openCampaigns(this.store.save, this.content.library).some(campaign => campaign.id === target)) throw new Error('This planet is locked.');
      await this.settleWrites();
      this.bridge = { ...this.bridge, location: target };
      if (target === PLUTO) { this.menu('home', { id: 'home' }, 'reset'); return; }
      this.navigation.reset({ id: 'home' });
      this.menu('campaign', { id: 'planet', planetId: target }, 'push');
      this.journey.checkpoint('globe_arrived', { campaign_id: target });
    });
  }
  /** The capture receipt was read; it never comes back and granted nothing when shown. */
  dismissReceipt() {
    if (this.disposed || !this.bridge.receipt) return;
    this.bridge = { ...this.bridge, receipt: undefined }; this.publish();
  }
  /**
   * The receipt's View the map: closes it and zooms out from the captured planet's globe to the system map (route
   * `home`, where Back from a globe lands). The ship stays above the captured planet.
   */
  viewMap() {
    return this.work(async () => {
      if (!this.bridge.receipt) return;
      this.bridge = { ...this.bridge, receipt: undefined };
      if (!['home', 'campaign'].includes(this.screen)) { this.publish(); return; }
      await this.settleWrites();
      this.menu('home', { id: 'home' }, 'reset');
    });
  }
  dismissIncome() {
    if (this.disposed || !this.bridge.income) return;
    this.bridge = { ...this.bridge, income: undefined }; this.publish();
  }
  /**
   * Safe checkpoint for captured-planet income (load, resume, bridge return, hourly while idle on the bridge): pays
   * whole hours owed. Never during an attempt, results or another write; skipped when nothing is due.
   */
  async checkIncome() {
    if (!this.store.save.completed.length || !this.clock || this.disposed || this.busy || this.attempt || !isMenuScreen(this.screen)) return;
    const generation = this.navigation.state.generation;
    const now = await this.trustedNow();
    if (this.disposed || this.busy || this.attempt || generation !== this.navigation.state.generation) return;
    if (this.screen === 'income') {
      this.incomeTime = now === undefined ? undefined : Object.freeze({ epochMs: now, sampledAt: performance.now() });
      this.publish();
    }
    try { if (!this.pendingIncome && (now === undefined || !settleIncome(this.store.save, this.content, now))) return; }
    catch (reason) { console.warn('Income settlement deferred', reason); return; }
    // A background checkpoint never shows the player an error: a conflict or lost response reloads the save, and the
    // next checkpoint recomputes what is still due (never reapplying a stale delta).
    await this.work(async () => {
      if (this.attempt) return;
      try { await this.settleDue(now); } catch (reason) { console.warn('Income settlement deferred', reason); }
    });
  }
  private async trustedNow() {
    try { return await this.clock?.now(); } catch { return undefined; }
  }
  /** Inside work(): commit any income owed at `now` as one atomic write with a stable operation id. */
  private async settleDue(now?: number) {
    if (!this.store.save.completed.length) return;
    if (this.pendingIncome && !this.store.hasPendingOperation(this.pendingIncome.operation)) this.pendingIncome = undefined;
    const timestamp = now ?? await this.trustedNow();
    if (!this.pendingIncome && (timestamp === undefined || !settleIncome(this.store.save, this.content, timestamp))) return;
    const operation = this.pendingIncome?.operation ?? `income:${this.store.save.revision}:${timestamp}`;
    try {
      await this.trackWrite(this.store.commit(previous => {
        const due = timestamp === undefined ? undefined : settleIncome(previous, this.content, timestamp);
        if (!due) throw new NothingDue();
        this.pendingIncome = { operation, grant: due.grant };
        return due.next;
      }, operation));
      const grant = this.pendingIncome?.grant;
      if (grant && (grant.credits || grant.recruits || grant.clippedHours || grant.armyFull)) this.bridge = { ...this.bridge, income: grant };
    } catch (reason) {
      if (!(reason instanceof NothingDue)) throw reason;
    } finally {
      if (!this.store.hasPendingOperation(operation)) this.pendingIncome = undefined;
    }
  }
  /** Save one individually selected live Battle Honor, independently of the battle's already committed rewards. */
  promoteSoldier(id: number) {
    return this.work(async () => {
      const attempt = this.attempt, report = this.report;
      if (this.screen !== 'results' || !attempt || !report || attempt.mode !== 'live') throw new Error('There is no promotion to award.');
      await this.saveLive(attempt, report.result);
      const honor = report.honors.find(h => h.soldier.id === id);
      if (!honor || honor.promoted) return;
      const cap = rankCap(this.content.settings);
      const updated = await this.store.commit(previous => {
        this.check(attempt, previous);
        return { ...previous, army: { ...previous.army, soldiers: promoteHonoree(previous.army.soldiers, honor, cap) } };
      }, `${attempt.acceptanceId}:promote:${id}`);
      attempt.revision = updated.revision;
      honor.soldier = { ...updated.army.soldiers.find(s => s.id === id)! };
      honor.promoted = true;
    });
  }

  /** Saves a live result, won or lost, once; a failed save is tried again by Continue. */
  private async saveLive(attempt: Attempt, result: MissionResult) {
    if (attempt.saved) return;
    this.check(attempt);
    const won = result.outcome === 'plutonians';
    const { victory } = won ? acceptMission(this.store.save, this.content, attempt.mission, result) : { victory: undefined };
    // A capture starts its planet's income in the same save; the trusted time is read first, outside the reducer.
    const now = victory ? await this.trustedNow() : undefined;
    this.check(attempt);
    const updated = await this.store.commit(previous => {
      this.check(attempt, previous);
      if (!won) return acceptDefeat(previous, this.content, attempt.mission, result);
      const accepted = acceptMission(previous, this.content, attempt.mission, result);
      return accepted.victory ? startIncome(accepted.next, this.content, accepted.victory.campaign.id, now) : accepted.next;
    }, attempt.acceptanceId);
    attempt.revision = updated.revision;
    attempt.saved = { victory, receipt: victory ? captureReceipt(victory, updated, attempt.context) : undefined };
    if (this.report && this.attempt === attempt) {
      const next = won && !victory ? nextReadyMission(updated, this.content.library, attempt.mission) : undefined;
      this.report.actions = { saved: true, next, returnPrimary: !next };
    }
    // Campaign completion may already have granted its separate army-wide bonus.
    for (const honor of this.report?.honors ?? []) {
      const soldier = updated.army.soldiers.find(s => s.id === honor.soldier.id);
      if (soldier) honor.soldier = { ...soldier };
    }
  }
  /** Rebuild the Back trail C&C (system map) → `campaignId`'s globe under a screen that follows a battle. */
  private resetToMissions(campaignId: string) {
    this.navigation.reset({ id: 'home' });
    this.navigation.open({ id: 'planet', planetId: campaignId });
  }
  /** Leave a settled (or simulated) battle for the bridge; Back can never re-enter it. */
  private toShip(attempt: Attempt) {
    if (this.disposed || this.attempt !== attempt) return;
    const { campaignId } = attempt.mission, receipt = attempt.saved?.receipt;
    this.bridge = { ...this.bridge, location: campaignId, ...(receipt ? { receipt } : {}) };
    if (receipt || openCampaigns(this.store.save, this.content.library).some(campaign => campaign.id === campaignId)) {
      this.navigation.reset({ id: 'home' });
      this.menu('campaign', { id: 'planet', planetId: campaignId }, 'push');
    } else this.menu('home', { id: 'home' }, 'reset');
    // After this action's work() has finished: settle anything due on the way back to the bridge.
    setTimeout(() => void this.checkIncome(), 0);
  }
  unlock(id: Parameters<typeof unlockAbility>[1]) {
    return this.work(async () => {
      if (this.screen !== 'armory') throw new Error('Open the Armory to purchase an ability.');
      await this.store.commit(previous => unlockAbility(previous, id, this.content.settings.armoryPrices));
    });
  }
  buyVehicle(key: string) {
    return this.work(async () => {
      if (this.screen !== 'armory' || !purchasableVehicle(key)) throw new Error('This chassis is unavailable to buy.');
      await this.store.commit(previous => purchaseChassis(previous, key));
    });
  }
  /**
   * Recruits one batch. Taps are not blocked while an earlier recruitment is saving: each is accepted at once if it is
   * affordable after the recruitments already queued, then saved in order against the latest save. An unaffordable tap
   * is refused immediately. A failed save drops the queued recruitments behind it (none of them were charged).
   * Resolves true once this batch is saved.
   */
  recruit(count: number): Promise<boolean> {
    if (this.disposed || this.busy) return Promise.resolve(false);
    const refuse = (message: string) => { this.error = message; this.publish(); return Promise.resolve(false); };
    if (this.screen !== 'armory') return refuse('Open the Armory to recruit soldiers.');
    const save = this.store.save, queued = this.recruits.reduce((sum, entry) => sum + entry.count, 0);
    const projected = { ...save, army: { ...save.army, soldiers: save.army.soldiers.concat(Array(queued)),
      credits: save.army.credits - this.recruits.reduce((sum, entry) => sum + entry.price, 0) } };
    const price = recruitPrice(projected, count, this.content.settings);
    if (price === null) return refuse('These soldiers cannot be recruited now.');
    const entry = { count, price };
    this.recruits.push(entry);
    if (this.error !== undefined) { this.error = undefined; this.publish(); }
    const saved = this.recruitQueue.then(async () => {
      if (this.recruits[0] !== entry) return false; // dropped by a failed save or dispose before its turn
      try {
        await this.store.commit(previous => recruitSoldiers(previous, count, this.content.settings));
        return true;
      } catch (reason) {
        this.recruits = [];
        this.error = reason instanceof Error ? reason.message : String(reason);
        this.journey.event('navigation_error', { stage: 'frontend_action' });
        return false;
      } finally {
        if (this.recruits[0] === entry) this.recruits.shift();
        this.publish();
      }
    });
    this.recruitQueue = saved;
    return saved;
  }
  /** Real-money checkout for a credit pack; the credits land in the save once the order completes. */
  buyCredits(itemId: string) {
    return this.work(async () => {
      if (!sellsCredits(this.screen)) throw new Error('Open Income or the Armory to buy credits.');
      const pack = CREDIT_PACKS.find(item => item.itemId === itemId);
      if (!pack) throw new Error('This credit pack is not for sale.');
      if (!this.shop) throw new Error('Credit packs can be bought in the RUN app.');
      this.journey.event('credit_pack_checkout', { item_id: pack.itemId });
      if (!await this.shop.purchase(pack.itemId)) return;
      this.journey.event('credit_pack_purchased', { item_id: pack.itemId, credits: pack.credits });
      await this.claimCredits();
    });
  }
  /** Opening either shop picks up credits from checkouts that completed after a reload. */
  private async collectCredits() {
    if (!this.shop || this.busy || this.disposed || !sellsCredits(this.screen)) return;
    let owed: number;
    try { owed = this.store.save.creditClaim ? 1 : await this.shop.owed(); }
    catch (error) { console.warn('Purchased credits unavailable', error); return; }
    if (owed > 0 && sellsCredits(this.screen)) await this.work(() => this.claimCredits());
  }
  /**
   * Moves the server's purchased credits into the save. The credits and a claim are saved first, then the server
   * entitlement is consumed under the claim's reference, then the claim is cleared; an interrupted claim is finished
   * on the next call with the same reference, so credits are never lost or added twice.
   */
  private async claimCredits() {
    const shop = this.shop!;
    const settle = async (claim: NonNullable<CampaignSave['creditClaim']>) => {
      try { await shop.consume(claim.amount, claim.referenceId); }
      catch (error) { if (!(error instanceof CreditsAlreadyConsumed)) throw error; }
      await this.store.commit(previous => settleCreditClaim(previous, claim.referenceId));
    };
    const open = this.store.save.creditClaim;
    if (open) await settle(open);
    const amount = await shop.owed();
    if (amount <= 0) return;
    const claim = { referenceId: this.id(), amount };
    await this.store.commit(previous => grantPurchasedCredits(previous, claim));
    await settle(claim);
  }
  /**
   * Dev console only (src/dev/dev-console.ts, never loaded in release builds): commits `update` to the save through
   * the normal store and redraws. Throws instead of setting the menu error so the console can print it.
   */
  async devApply(update: (save: CampaignSave) => CampaignSave) {
    if (this.busy || this.disposed) throw new Error('The game is busy; try again.');
    this.busy = true; this.error = undefined; this.publish();
    try { if (this.recruits.length) await this.recruitQueue; await this.store.commit(update); } finally { this.busy = false; this.publish(); }
  }
  /** Settings → Reset profile: wipes all progress, unlocks and bought credits back to a new player's save. */
  resetProfile() {
    return this.work(async () => {
      if (this.screen !== 'home' && this.screen !== 'campaign') throw new Error('Open Settings to reset the profile.');
      await this.store.commit(previous => resetProfile(previous, this.content.settings));
      this.bridge = { location: PLUTO }; this.lastPlanet = undefined; this.pendingIncome = undefined;
      this.menu('home', { id: 'home' }, 'reset');
      this.journey.event('profile_reset');
    });
  }
  dispose() {
    if (this.disposed) return;
    this.disposed = true; this.attempt = undefined; this.recruits = []; this.listeners.clear(); this.closeSession();
  }
}

/** Both DOM and scene presenters depend on state/actions, not a renderer or storage implementation. */
export type FrontendActions = Pick<FrontendController, 'open' | 'navigate' | 'back' | 'remember' | 'registerModal' | 'closeModal'
  | 'openMission' | 'continueCampaign' | 'retryMission' | 'playLive' | 'returnToMissions' | 'acceptResult' | 'unlock' | 'recruit' | 'buyCredits' | 'buyVehicle' | 'assignWalker' | 'resetProfile'
  | 'returnToShip' | 'nextMission' | 'promoteSoldier' | 'promoteAll' | 'travel' | 'dismissReceipt' | 'viewMap' | 'dismissIncome' | 'checkIncome'>;
export type FrontendPresenter = FrontendActions & Pick<FrontendController, 'state' | 'content' | 'campaigns' | 'canBuyCredits'>;

/** The bridge receipt for a capture, from the victory and the save that recorded it. */
function captureReceipt(victory: NonNullable<FrontendState['victory']>, save: CampaignSave, journey: JourneyContext): CaptureReceipt {
  const { campaign } = victory;
  return { campaign, journey, planet: campaign.planet ?? campaign.name, accepted: victory.accepted, creditReward: victory.creditReward,
    unlocked: victory.unlocked, owned: (campaign.rewards ?? []).filter(id => !victory.unlocked.includes(id)), promoted: victory.promoted,
    rates: ownedRates(save, campaign.id) ?? NO_RATES, totalRates: empireRates(save), incomePending: save.incomeByCampaign?.[campaign.id]?.throughMs === null,
    balance: save.army.credits, soldiers: save.army.soldiers.length };
}
function freezeSnapshot<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) freezeSnapshot(child);
    Object.freeze(value);
  }
  return value;
}
