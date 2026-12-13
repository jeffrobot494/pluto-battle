import { STARTER_CAMPAIGN_ID } from './campaign-progress.ts';

/** Historical numbering is retained for interpreting older downloaded records. */
export const LEGACY_ENTRY_STEPS = [
  'game_loaded', 'start_screen_viewed', 'campaign_clicked', 'campaign_screen_viewed',
  'planet_selected', 'mission_selected', 'deployment_viewed', 'mission_started', 'live_mission_started',
] as const;
/** `starter_campaign_v2` (Attack list → placement → Deploy click); its names are still emitted as events, never as v3 steps. */
export const V2_ENTRY_STEPS = [
  'game_loaded', 'start_screen_viewed', 'start_clicked', 'main_menu_viewed', 'campaign_clicked',
  'planet_selected', 'mission_selected', 'deployment_viewed', 'soldiers_placed', 'deploy_clicked',
  'mission_started', 'campaign_results_viewed',
] as const;
/**
 * The Pluto loop (bridge map → globe → cockpit). Steps 5+ count only for the starter campaign; results and capture only
 * for live play. `mission_started` is the first accepted launch (the battle clock starts).
 */
export const ENTRY_FUNNEL = 'starter_campaign_v3';
export { STARTER_CAMPAIGN_ID };
export const ENTRY_STEPS = [
  'game_loaded', 'start_screen_viewed', 'start_clicked', 'map_ready', 'destination_confirmed', 'globe_arrived',
  'site_selected', 'deploy_tapped', 'cockpit_ready', 'target_set', 'mission_started', 'results_viewed', 'capture_viewed',
] as const;
export type EntryCheckpoint = typeof ENTRY_STEPS[number] | typeof V2_ENTRY_STEPS[number];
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
    const step = (ENTRY_STEPS as readonly string[]).indexOf(name) + 1;
    if (!step) return; // a v2-only name: an event, not a step of this funnel
    const context = { ...this.context, ...extra };
    if (step >= 5 && context.campaign_id !== STARTER_CAMPAIGN_ID) return;
    if ((name === 'results_viewed' || name === 'capture_viewed') && context.mode !== 'live') return;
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
