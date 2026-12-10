import { STARTER_CAMPAIGN_ID } from './campaign-progress.ts';

/** Historical numbering is retained for interpreting older downloaded records. */
export const LEGACY_ENTRY_STEPS = [
  'game_loaded', 'start_screen_viewed', 'campaign_clicked', 'campaign_screen_viewed',
  'planet_selected', 'mission_selected', 'deployment_viewed', 'mission_started', 'live_mission_started',
] as const;
export const ENTRY_FUNNEL = 'starter_campaign_v2';
export { STARTER_CAMPAIGN_ID };
export const ENTRY_STEPS = [
  'game_loaded', 'start_screen_viewed', 'start_clicked', 'main_menu_viewed', 'campaign_clicked',
  'planet_selected', 'mission_selected', 'deployment_viewed', 'soldiers_placed', 'deploy_clicked',
  'mission_started', 'campaign_results_viewed',
] as const;
export type EntryCheckpoint = typeof ENTRY_STEPS[number];
export type JourneyContext = Record<string, string | number | boolean>;
export interface JourneySink {
  event(name: string, payload: JourneyContext): void;
  funnel(step: number, name: string, funnel: string): void;
}

/** Records progress immediately; exit delivery is best effort, never the sole evidence of progress. */
export class PlayerJourney {
  private readonly started: number;
  private screenAt: number;
  private screen = 'loading';
  private context: JourneyContext = {};
  private player: JourneyContext = {};
  private readonly reached = new Set<EntryCheckpoint>();
  private lastCheckpoint = '';
  private lastAction = '';
  private lastActionAt = 0;
  private ended = false;
  private readonly sink: JourneySink;
  private readonly now: () => number;
  private readonly sessionId: string;
  private readonly build: JourneyContext;

  /** buildId (src/build-id.ts) goes on every payload as build_id; left out when unknown. */
  constructor(sink: JourneySink, now: () => number, sessionId: string, buildId?: string) {
    this.sink = sink; this.now = now; this.sessionId = sessionId;
    this.build = buildId ? { build_id: buildId } : {};
    this.started = this.screenAt = now();
  }
  private payload(extra: JourneyContext = {}): JourneyContext {
    return { ...this.player, ...this.context, ...extra, schema_version: 2, ...this.build, journey_id: this.sessionId, screen: this.screen,
      elapsed_seconds: Math.max(0, (this.now() - this.started) / 1000), last_checkpoint: this.lastCheckpoint,
      last_action: this.lastAction, last_action_elapsed_seconds: this.lastActionAt };
  }
  event(name: string, extra: JourneyContext = {}) {
    if (!['session_end', 'screen_view', 'navigation_error'].includes(name)) {
      this.lastAction = name; this.lastActionAt = Math.max(0, (this.now() - this.started) / 1000);
    }
    this.sink.event(name, this.payload(extra));
  }
  checkpoint(name: EntryCheckpoint, extra: JourneyContext = {}) {
    this.lastCheckpoint = name;
    this.event(name, extra);
    // Funnel counts are once per game open; custom events still describe retries and later missions.
    const step = ENTRY_STEPS.indexOf(name) + 1;
    const context = { ...this.context, ...extra };
    if (step >= 6 && context.campaign_id !== STARTER_CAMPAIGN_ID) return;
    if (name === 'campaign_results_viewed' && context.mode !== 'live') return;
    if (this.reached.has(name)) return;
    this.reached.add(name);
    this.sink.funnel(step, name, ENTRY_FUNNEL);
  }
  /** Facts about the player that every later event carries, such as whether they arrived with saved progress. */
  describePlayer(traits: JourneyContext) { this.player = { ...this.player, ...traits }; }
  /** Whether this game open has already reached a funnel step. */
  hasReached(name: EntryCheckpoint) { return this.reached.has(name); }
  view(screen: string, context: JourneyContext = {}) {
    const changed = this.screen !== screen || JSON.stringify(this.context) !== JSON.stringify(context);
    if (!changed) return;
    const previous = this.screen, seconds = Math.max(0, (this.now() - this.screenAt) / 1000);
    this.screen = screen; this.context = { ...context }; this.screenAt = this.now();
    this.event('screen_view', { previous_screen: previous, previous_screen_seconds: seconds });
  }
  end(trigger: 'hidden' | 'pagehide' | 'quit') {
    if (this.ended) return;
    this.ended = true;
    this.event('session_end', { trigger, duration_seconds: Math.max(0, (this.now() - this.started) / 1000),
      screen_seconds: Math.max(0, (this.now() - this.screenAt) / 1000) });
  }
  resume() { this.ended = false; }
}
