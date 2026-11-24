import { acceptMission, abandonCampaign, battleUnlocks, beginCampaign, currentMission, playerMission,
  setPlacement, unlockAbility, type CampaignContent, type CampaignSave } from './campaign.ts';
import type { CampaignStore } from './campaign-storage.ts';
import { makeId, CAMPAIGN_PRICES } from './content.ts';
import { ownedVehicles, withVehicles, assignOwnedWalker } from './owned-vehicles.ts';
import { DEFAULT_TUNING } from './tuning.ts';
import type { BattleOptions } from './mission-battle.ts';
import type { MissionResult } from './mission.ts';
import type { PlayerJourney } from './journey.ts';
import type { UpgradeId } from './upgrades.ts';

/** Add menu destinations here; neither the simulation nor a 3D scene owns navigation. */
export const FRONTEND_DESTINATIONS = [
  { id: 'campaign', label: 'Campaign' },
  { id: 'armory', label: 'Armory' },
  { id: 'simulator', label: 'Simulator' },
] as const;
export type FrontendDestination = typeof FRONTEND_DESTINATIONS[number]['id'];
export type MenuScreen = 'home' | 'campaign' | 'armory';
export type FrontendScreen = MenuScreen | 'simulator' | 'mission' | 'results' | 'victory';
export type MissionSession = Pick<BattleOptions, 'level' | 'army' | 'settings' | 'tuning' | 'heading' | 'plan' | 'rules'
  | 'savePlan' | 'onStarted' | 'onStartFailed' | 'leave'> & { finish(result: MissionResult): void };
export interface FrontendSessions {
  mission(options: MissionSession): Promise<void>;
  simulator(unlocks: ReadonlySet<UpgradeId>, back: () => void): Promise<void>;
  close(): void;
}
export interface FrontendState {
  screen: FrontendScreen;
  save: CampaignSave;
  busy: boolean;
  error?: string;
  report?: { result: MissionResult; heading: string; finale: boolean };
  victory?: NonNullable<ReturnType<typeof acceptMission>['victory']>;
}
type Journey = Pick<PlayerJourney, 'view' | 'event' | 'checkpoint'>;
type Attempt = { revision: number; plan: NonNullable<CampaignSave['run']>['plan']; runId: string; index: number; acceptanceId: string };

/** Owns application flow and saves. Views only render state and invoke these actions. */
export class FrontendController {
  private screen: FrontendScreen = 'home';
  private busy = false;
  private error?: string;
  private report?: FrontendState['report'];
  private victory?: FrontendState['victory'];
  private attempt?: Attempt;
  private disposed = false;
  private listeners = new Set<(state: FrontendState) => void>();
  readonly content: CampaignContent;
  private store: CampaignStore;
  private sessions: FrontendSessions;
  private journey: Journey;
  private id: () => string;

  constructor(content: CampaignContent, store: CampaignStore, sessions: FrontendSessions, journey: Journey, id = makeId) {
    this.content = content; this.store = store; this.sessions = sessions; this.journey = journey; this.id = id;
  }

  get state(): FrontendState {
    return { screen: this.screen, save: this.store.save, busy: this.busy, error: this.error, report: this.report, victory: this.victory };
  }
  assignWalker(ids: number[], chassis?: number) {
    return this.work(async () => {
      if (this.screen !== 'armory') throw new Error('Open the Armory to assign a walker.');
      await this.store.commit(save => {
        const vehicles = ownedVehicles(save.army), minimum = Math.min(this.content.settings.ranks.length, this.content.tuning?.walkerMinCrewRank ?? DEFAULT_TUNING.walkerMinCrewRank);
        if (chassis !== undefined) return { ...save, army: assignOwnedWalker(save.army, chassis, ids, minimum) };
        if (!battleUnlocks(save).has('walker')) throw new Error('Walker equipment is locked.');
        if (save.army.credits < CAMPAIGN_PRICES.walker) throw new Error('Not enough credits for a walker.');
        const id = Math.max(save.nextTruck, ...vehicles.map(v => v.id + 1));
        vehicles.push({ id, type: 'walker', team: 0, crew: [] });
        const army = assignOwnedWalker(withVehicles(save.army, vehicles), id, ids, minimum);
        army.credits -= CAMPAIGN_PRICES.walker;
        return { ...save, nextTruck: id + 1, army, run: save.run ? { ...save.run, armorySpent: save.run.armorySpent + CAMPAIGN_PRICES.walker } : null };
      });
    });
  }
  get campaigns() { return this.content.library.campaigns.filter(item => item.levels.length && item.published !== false); }
  subscribe(listener: (state: FrontendState) => void) {
    this.listeners.add(listener);
    listener(this.state);
    return () => { this.listeners.delete(listener); };
  }
  start() { this.menu('home'); }
  private publish() { if (!this.disposed) for (const listener of this.listeners) listener(this.state); }
  private async work(action: () => Promise<void>) {
    if (this.busy || this.disposed) return;
    this.busy = true; this.error = undefined; this.publish();
    try { await action(); }
    catch (reason) {
      this.error = reason instanceof Error ? reason.message : String(reason);
      this.journey.event('navigation_error', { stage: 'frontend_action' });
    } finally { this.busy = false; this.publish(); }
  }
  private menu(screen: MenuScreen) {
    this.sessions.close();
    this.attempt = undefined; this.report = undefined; this.victory = undefined;
    this.screen = screen;
    if (screen === 'home') {
      this.journey.view('start_screen'); this.journey.checkpoint('start_screen_viewed');
    } else if (screen === 'armory') this.journey.view('armory');
    else if (this.store.save.run) this.journey.view('mission_select', {
      campaign_id: this.store.save.run.campaignId, mission_index: this.store.save.run.index + 1,
    });
    else { this.journey.view('planet_select'); this.journey.checkpoint('campaign_screen_viewed'); }
    this.publish();
  }
  navigate(destination: FrontendDestination | 'home') {
    return this.work(async () => {
      if (this.screen === 'home' && destination !== 'home') {
        this.journey.event('start_action', { destination });
        if (destination === 'campaign') this.journey.checkpoint('campaign_clicked');
      }
      if (destination !== 'simulator') { this.menu(destination); return; }
      const back = this.screen === 'armory' ? 'armory' : 'campaign';
      this.sessions.close(); this.attempt = undefined;
      this.screen = 'simulator'; this.publish();
      try {
        await this.sessions.simulator(battleUnlocks(this.store.save), () => { void this.navigate(back); });
        if (!this.disposed) this.journey.view('simulator');
      } catch (reason) { this.menu(back); throw reason; }
    });
  }
  selectCampaign(id: string) {
    return this.work(async () => {
      const campaign = this.campaigns.find(item => item.id === id);
      if (!campaign || this.screen !== 'campaign') throw new Error('This campaign is unavailable.');
      const runId = this.id();
      await this.store.commit(previous => beginCampaign(previous, this.content, campaign, runId), runId);
      this.journey.checkpoint('planet_selected', { campaign_id: id });
      this.menu('campaign');
    });
  }
  openMission() { return this.work(() => this.launchMission()); }
  private check(attempt: Attempt, save = this.store.save) {
    if (this.attempt !== attempt || save.revision !== attempt.revision) {
      throw new Error('The mission checkpoint changed. Return to the menu and reopen the mission.');
    }
  }
  private async launchMission(planOverride?: Attempt['plan']) {
    const data = this.store.save, { run, campaign, level, finale } = currentMission(data, this.content);
    const context = { campaign_id: campaign.id, mission_id: level.id, mission_index: run.index + 1 };
    const heading = `${campaign.planet ?? campaign.name} · Level ${run.index + 1} of ${run.levelIds.length}`;
    const plan = structuredClone(planOverride ?? run.plan);
    this.sessions.close(); this.report = undefined;
    const attempt: Attempt = { revision: data.revision, plan, runId: run.id, index: run.index, acceptanceId: this.id() };
    this.attempt = attempt; this.screen = 'mission'; this.publish();
    this.journey.checkpoint('mission_selected', context);
    try {
      await this.sessions.mission({
        level: playerMission(level, campaign), plan, army: data.army, settings: this.content.settings,
        tuning: this.content.tuning, heading,
        rules: { finale, payout: level.victoryPayout ?? 0, nextTruck: data.nextTruck, unlocks: [...battleUnlocks(data)] },
        onStarted: () => { this.journey.view('mission', context); this.journey.checkpoint('mission_started', context); },
        onStartFailed: () => this.journey.event('navigation_error', { ...context, stage: 'deploy_army' }),
        savePlan: async draft => {
          this.check(attempt);
          if (JSON.stringify(draft) === JSON.stringify(this.store.save.run?.plan)) return;
          const updated = await this.store.commit(previous => {
            this.check(attempt, previous);
            return setPlacement(previous, run.id, run.index, draft);
          });
          attempt.revision = updated.revision;
        },
        leave: () => { void this.navigate('campaign'); },
        finish: result => {
          if (this.disposed || this.attempt !== attempt || this.screen !== 'mission') return;
          this.report = { result, heading, finale }; this.screen = 'results';
          this.journey.view('mission_results', context);
          this.journey.event('mission_finished', { ...context, outcome: result.outcome });
          this.publish();
        },
      });
      if (!this.disposed) {
        this.journey.view('deployment', context); this.journey.checkpoint('deployment_viewed', context);
      }
    } catch (reason) { this.menu('campaign'); throw reason; }
  }
  retryMission() {
    return this.work(async () => {
      if (this.screen !== 'results' || !this.attempt) throw new Error('There is no mission to retry.');
      this.check(this.attempt);
      await this.launchMission(this.attempt.plan);
    });
  }
  acceptResult() {
    return this.work(async () => {
      if (this.screen !== 'results' || !this.report || !this.attempt) throw new Error('There is no result to accept.');
      const attempt = this.attempt, result = this.report.result;
      this.check(attempt);
      const { victory } = acceptMission(this.store.save, this.content, attempt.runId, attempt.index, result);
      await this.store.commit(previous => {
        this.check(attempt, previous);
        return acceptMission(previous, this.content, attempt.runId, attempt.index, result).next;
      }, attempt.acceptanceId);
      if (!victory) { this.menu('armory'); return; }
      this.sessions.close(); this.attempt = undefined; this.report = undefined;
      this.victory = victory; this.screen = 'victory';
      this.journey.view('campaign_victory', { campaign_id: victory.campaign.id });
      this.publish();
    });
  }
  unlock(id: Parameters<typeof unlockAbility>[1]) {
    return this.work(async () => {
      if (this.screen !== 'armory') throw new Error('Open the Armory to purchase an ability.');
      await this.store.commit(previous => unlockAbility(previous, id, this.content.settings.armoryPrices));
    });
  }
  abandon() {
    return this.work(async () => {
      if (this.screen !== 'campaign') throw new Error('Open the campaign menu first.');
      await this.store.commit(abandonCampaign);
      this.menu('campaign');
    });
  }
  dispose() { this.disposed = true; this.listeners.clear(); this.sessions.close(); }
}
