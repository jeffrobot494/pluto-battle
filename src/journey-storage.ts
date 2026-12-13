import { ENTRY_STEPS, LEGACY_ENTRY_STEPS, V2_ENTRY_STEPS, type JourneyContext } from './journey.ts';

/** A small opt-in extension of PlayerJourney, not a second tracker or a replay format. */
export const JOURNEY_STORAGE_KEY = 'pluto-journey-proof-v1';
export const JOURNEY_DISCOVERY_MODE = 'player_sessions_v1';
export const MAX_SESSION_EVENTS = 64;
export const MAX_STORED_SESSIONS = 3;
const MAX_BYTES = 131_072;
const selected = new Set<string>([...ENTRY_STEPS, ...V2_ENTRY_STEPS, 'mission_finished', 'mission_retreat', 'session_end', 'navigation_error']);
const readableEvents = new Set<string>([...selected, ...LEGACY_ENTRY_STEPS]);
const contextKeys = ['campaign_id', 'campaign_run_id', 'mission_id', 'mission_index', 'mode', 'attempt_id',
  'attempt_number_in_open', 'first_attempt_in_open', 'soldier_count', 'trigger', 'stage', 'returning',
  'last_checkpoint', 'last_action', 'last_action_elapsed_seconds'] as const;
interface StoredEvent { name: string; atUtc: string; elapsedSeconds: number; screen: string; outcome?: string; context?: JourneyContext }
export interface StoredJourney {
  sessionId: string; playerId: string; isAnonymous?: boolean; startedAtUtc: string;
  updatedAtUtc: string; events: StoredEvent[]; droppedEvents: number;
  /** Absent on original proof records; absent means legacy schema 1, not schema 2. */
  eventSchemaVersion?: 1 | 2;
  /** The game build that recorded the session (payload build_id). Absent on records saved before builds had one. */
  buildId?: string;
  /** From the host SDK at connect. Absent on records saved before sessions carried one; those builds stored phones only. */
  platform?: JourneyPlatform;
}
export type JourneyPlatform = 'mobile' | 'desktop';
export interface JourneyBundle { schemaVersion: 1 | 2; sessions: StoredJourney[] }
export interface JourneyStorageHost {
  getProfile(): { id: string; isAnonymous?: boolean };
  system: { isMobile(): boolean };
  appStorage: { getItem(key: string): Promise<string | null>; setItem(key: string, value: string): Promise<void> };
  leaderboard: { submitScore(params: { mode: string; period: string; score: number; duration: number }): Promise<{ accepted: boolean }> };
}

/** Reject incompatible/corrupt data rather than replacing it with an empty history. */
export function parseJourneyBundle(raw: string): JourneyBundle {
  if (new TextEncoder().encode(raw).length > MAX_BYTES) throw new Error('Journey proof exceeds byte limit');
  const value = JSON.parse(raw) as JourneyBundle;
  if (![1, 2].includes(value?.schemaVersion) || !Array.isArray(value.sessions) || value.sessions.length > MAX_STORED_SESSIONS
    || value.sessions.some(s => !s || typeof s.sessionId !== 'string' || !s.sessionId || typeof s.playerId !== 'string' || !s.playerId
      || typeof s.startedAtUtc !== 'string' || !Number.isFinite(Date.parse(s.startedAtUtc))
      || typeof s.updatedAtUtc !== 'string' || !Number.isFinite(Date.parse(s.updatedAtUtc))
      || !Number.isInteger(s.droppedEvents) || s.droppedEvents < 0
      || !Array.isArray(s.events) || s.events.length > MAX_SESSION_EVENTS
      || (s.eventSchemaVersion !== undefined && ![1, 2].includes(s.eventSchemaVersion))
      || (s.buildId !== undefined && typeof s.buildId !== 'string')
      || (s.platform !== undefined && s.platform !== 'mobile' && s.platform !== 'desktop')
      || s.events.some(e => !e || !readableEvents.has(e.name) || typeof e.atUtc !== 'string' || !Number.isFinite(Date.parse(e.atUtc))
        || !Number.isFinite(e.elapsedSeconds) || e.elapsedSeconds < 0 || typeof e.screen !== 'string'))) {
    throw new Error('Invalid journey proof data');
  }
  return value;
}

export class JourneyStorage {
  private readonly session: StoredJourney;
  private host?: JourneyStorageHost;
  private history: StoredJourney[] = [];
  private dirty = false;
  private writing?: Promise<void>;
  private stopped = false;
  private indexed = false;
  private indexAttemptAt = -Infinity;
  private readonly now: () => number;
  private readonly report: (stage: string) => void;
  constructor(sessionId: string, now: () => number = Date.now,
    report: (stage: string) => void = stage => console.warn(`Journey proof: ${stage}`)) {
    this.now = now; this.report = report;
    const stamp = new Date(now()).toISOString();
    this.session = { sessionId, playerId: '', startedAtUtc: stamp, updatedAtUtc: stamp, events: [], droppedEvents: 0, eventSchemaVersion: 2 };
  }
  record(name: string, payload: JourneyContext) {
    if (this.stopped || !selected.has(name)) return;
    if (payload.journey_id !== this.session.sessionId) return;
    this.session.updatedAtUtc = new Date(this.now()).toISOString();
    const event: StoredEvent = { name, atUtc: this.session.updatedAtUtc,
      elapsedSeconds: typeof payload.elapsed_seconds === 'number' && Number.isFinite(payload.elapsed_seconds)
        ? Math.max(0, payload.elapsed_seconds) : 0,
      screen: String(payload.screen ?? '').slice(0, 80) };
    if (typeof payload.build_id === 'string' && !this.session.buildId) this.session.buildId = payload.build_id.slice(0, 80);
    if (typeof payload.outcome === 'string') event.outcome = payload.outcome.slice(0, 40);
    event.context = {};
    for (const key of contextKeys) {
      const value = payload[key];
      if (typeof value === 'string') event.context[key] = value.slice(0, 256);
      else if (typeof value === 'boolean' || typeof value === 'number' && Number.isFinite(value)) event.context[key] = value;
    }
    if (this.session.events.length === MAX_SESSION_EVENTS) {
      this.session.events.splice(1, 1); // Keep launch plus the most recent observations.
      this.session.droppedEvents++;
    }
    this.session.events.push(event);
    this.dirty = true;
    void this.flush();
  }
  async connect(host: JourneyStorageHost) {
    try {
      const profile = host.getProfile();
      if (!profile.id || profile.id === 'unknown-user' || profile.id.length > 256) throw new Error('No real profile');
      this.session.playerId = profile.id;
      if (typeof profile.isAnonymous === 'boolean') this.session.isAnonymous = profile.isAnonymous;
      this.session.platform = host.system.isMobile() ? 'mobile' : 'desktop';
      const raw = await host.appStorage.getItem(JOURNEY_STORAGE_KEY);
      this.history = raw === null ? [] : parseJourneyBundle(raw).sessions;
      if (host.getProfile().id !== profile.id || this.history.some(s => s.playerId !== profile.id)) throw new Error('Identity mismatch');
      this.host = host;
      await this.flush();
    } catch { this.stopped = true; this.report('initialization failed; existing data preserved'); }
  }
  flush(): Promise<void> {
    if (!this.host || this.stopped) return Promise.resolve();
    if (this.writing) return this.writing;
    this.writing = this.write().finally(() => { this.writing = undefined; });
    return this.writing;
  }
  private async write() {
    const host = this.host!;
    try {
      while (this.dirty && !this.stopped) {
        if (host.getProfile().id !== this.session.playerId) { this.stopped = true; this.report('identity changed; collection stopped'); return; }
        this.dirty = false;
        const bundle: JourneyBundle = { schemaVersion: 2, sessions: [...this.history.filter(s => s.sessionId !== this.session.sessionId), this.session].slice(-MAX_STORED_SESSIONS) };
        const raw = JSON.stringify(bundle);
        parseJourneyBundle(raw);
        await host.appStorage.setItem(JOURNEY_STORAGE_KEY, raw);
        // Discovery follows an acknowledged save. No event payloads or storage keys in the public board.
        if (!this.indexed && this.now() - this.indexAttemptAt >= 60_000 && host.getProfile().id === this.session.playerId) {
          this.indexAttemptAt = this.now();
          try {
            this.indexed = (await host.leaderboard.submitScore({ mode: JOURNEY_DISCOVERY_MODE, period: 'alltime',
              score: Math.floor(this.now() / 60_000), duration: 0 })).accepted;
            if (!this.indexed) this.report('discovery rejected; saved record remains available by player ID');
          } catch { this.report('discovery failed; saved record remains available by player ID'); }
        }
      }
    } catch { this.dirty = true; this.report('save failed; retry on next selected journey event'); }
  }
}
