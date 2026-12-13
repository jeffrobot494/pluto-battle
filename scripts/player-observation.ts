import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawn } from 'node:child_process';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { ENTRY_FUNNEL } from '../src/journey.ts';

/**
 * The player observation page's data (player-observation.html, dev only). It reads what the existing download commands
 * saved: the Run exports (`npm run analytics:fetch`, artifacts/analytics/<time>/) for the aggregate funnel (funnel.csv)
 * and Run's heartbeat performance (timings.csv), and stored session records (`npm run sessions:fetch`,
 * artifacts/player-sessions/proof) for sessions and mission results. Refresh runs both commands. Nothing here talks to Run itself.
 */

export const FUNNEL = ENTRY_FUNNEL;
export const FUNNEL_LABELS = [
  'Game loaded', 'Title screen shown', 'Start clicked', 'Bridge map ready', 'Destination confirmed',
  'Globe arrived', 'Site selected', 'Deploy tapped', 'Cockpit ready', 'Landing point marked',
  'First launch accepted', 'Results shown', 'Capture shown',
];

const PREVIOUS_FUNNEL = 'starter_campaign_v2';
const PREVIOUS_LABELS = [
  'Game loaded', 'Title screen shown', 'Start clicked', 'Main menu reached', 'Campaign clicked', 'Epsilon IV selected',
  'Mission selected', 'Deployment screen shown', 'First soldiers successfully placed', 'Deploy button clicked',
  'Battle actually started', 'Campaign results screen shown',
];

type Context = Record<string, string | number | boolean>;
export interface StoredEvent { name: string; atUtc: string; elapsedSeconds: number; screen: string; outcome?: string; context?: Context }
export interface StoredSession {
  sessionId: string; playerId: string; isAnonymous?: boolean; startedAtUtc: string; updatedAtUtc: string;
  events: StoredEvent[]; droppedEvents: number;
  /** The game build that recorded it (src/build-id.ts); absent on records saved before builds carried one. */
  buildId?: string;
  /** 'mobile' or 'desktop', from the host SDK. Absent on records saved before sessions carried one: those builds stored phones only. */
  platform?: Platform;
}
export type Platform = 'mobile' | 'desktop';
/** The page's platform picker: every view is computed once per choice. */
export const PLATFORM_FILTERS = ['all', 'mobile', 'desktop'] as const;
export type PlatformFilter = typeof PLATFORM_FILTERS[number];
/** The names the page shows for campaigns and missions, from content/library.json. */
export interface Names { campaigns: Map<string, string>; levels: Map<string, string> }

export interface FunnelRow { step: number; label: string; players: number; percent: number | null }
export interface FunnelVersion { version: string; rows: FunnelRow[] }
export interface SessionRow {
  id: string; player: string; playerId: string; platform: Platform; build: string; runVersion: string | null; startedAtUtc: string; lastEventSeconds: number;
  started: number; won: number; lastAction: { label: string; seconds: number } | null;
  exit: { label: string; detail: string; seconds?: number } | null;
  events: { seconds: number; label: string }[]; droppedEvents: number;
}
export interface MissionRow { mission: string; detail: string; mode: string; wins: number; losses: number; noResult: number; winPercent: number | null }
/** One build's share of the stored sessions, for the page's build picker. */
export interface BuildGroup { build: string; runVersion: string | null; sessions: number; players: number; missions: MissionRow[] }
/** One deploy in analytics/builds.json (written by scripts/deploy.mjs): which Run version a build ID became. */
export interface DeployedBuild { runVersion: string; buildId: string; gameId?: string | null; deployedAtUtc?: string }

export function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [], field = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some(value => value !== '')) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some(value => value !== '')) rows.push(row);
  const [header = [], ...body] = rows;
  return body.map(values => Object.fromEntries(header.map((key, i) => [key, values[i] ?? ''])));
}

/**
 * Run's funnel platforms: `android`, `ios` and `mobile-web` are phones; `web` (and anything else, such as a Steam
 * channel) is desktop.
 */
export function funnelPlatform(name: string): Platform {
  return /android|ios|mobile/i.test(name) ? 'mobile' : 'desktop';
}

/**
 * Unique players per starter funnel step, one funnel per game version, newest version first; null when the export has
 * no rows for this funnel (on this platform). Within a version the export also splits each step by Run platform; those
 * rows are added up, so a player seen on two platforms counts twice.
 */
export function buildFunnel(csv: string, platform: PlatformFilter = 'all'): FunnelVersion[] | null {
  const matching = parseCsv(csv).filter(row => platform === 'all' || funnelPlatform(row.platform ?? '') === platform);
  const current = matching.filter(row => row.funnel_name === FUNNEL);
  const rows = current.length ? current : matching.filter(row => row.funnel_name === PREVIOUS_FUNNEL);
  const labels = current.length ? FUNNEL_LABELS : PREVIOUS_LABELS;
  if (!rows.length) return null;
  const versions = [...new Set(rows.map(row => row.game_version || UNKNOWN_VERSION))].sort(newestFirst);
  return versions.map(version => {
    const ofVersion = rows.filter(row => (row.game_version || UNKNOWN_VERSION) === version);
    const players = (step: number) => ofVersion.filter(row => Number(row.step_number) === step)
      .reduce((sum, row) => sum + (Number(row.unique_players) || 0), 0);
    const opened = players(1);
    return { version, rows: labels.map((label, i) => {
      const count = players(i + 1);
      return { step: i + 1, label, players: count, percent: opened ? Math.round(count / opened * 100) : null };
    }) };
  });
}

export interface Percentiles { p50: number; p75: number; p90: number; p95: number; p99: number }
export interface PerformanceRow {
  version: string; platform: string; heartbeats: number; players: number;
  fps: Percentiles | null; heapUsedMB: Percentiles | null; heapLimitMB: Percentiles | null; domNodes: Percentiles | null;
}
/**
 * Run's own `game_heartbeat` (sent by the host SDK, not our code): per game version and Run platform, how many
 * heartbeats and players, and percentiles of fps, JS heap and DOM size across those heartbeats. From the
 * custom-event metrics export (`npm run analytics:fetch`, timings.csv). Percentiles from different platforms cannot be
 * merged, so each version keeps one row per Run platform. Newest version first; null when there is no heartbeat.
 */
export function buildPerformance(csv: string, platform: PlatformFilter = 'all'): PerformanceRow[] | null {
  const rows = parseCsv(csv).filter(row => row.game_event_type === 'game_heartbeat'
    && (platform === 'all' || funnelPlatform(row.platform ?? '') === platform));
  if (!rows.length) return null;
  const groups = new Map<string, Record<string, string>[]>();
  for (const row of rows) {
    const key = `${row.game_version || UNKNOWN_VERSION}|${row.platform || 'unknown'}`;
    groups.set(key, [...groups.get(key) ?? [], row]);
  }
  const percentiles = (of: Record<string, string>[], param: string): Percentiles | null => {
    const row = of.find(r => r.param_name === param);
    if (!row) return null;
    const value = (k: string) => Number(row[k]);
    return { p50: value('p50'), p75: value('p75'), p90: value('p90'), p95: value('p95'), p99: value('p99') };
  };
  return [...groups].map(([key, of]) => {
    const [version, runPlatform] = key.split('|');
    const counted = of.find(r => r.param_name === 'fps') ?? of[0];
    return { version, platform: runPlatform, heartbeats: Number(counted.event_count) || 0, players: Number(counted.unique_players) || 0,
      fps: percentiles(of, 'fps'), heapUsedMB: percentiles(of, 'heapUsedMB'), heapLimitMB: percentiles(of, 'heapLimitMB'),
      domNodes: percentiles(of, 'domNodeCount') };
  }).sort((a, b) => newestFirst(a.version, b.version) || a.platform.localeCompare(b.platform));
}

const UNKNOWN_VERSION = 'Unknown version';
export const UNKNOWN_BUILD = 'Unknown build';
const unknown = (label: string) => label === UNKNOWN_VERSION || label === UNKNOWN_BUILD;
/**
 * Run versions: "1.50.0" before "1.9.0". Build IDs ("2026-12-09T15:30:12Z-3d8552a") start with their build time, so they
 * fall through to the text comparison and sort newest first. An unknown version or build goes last.
 */
export function newestFirst(a: string, b: string) {
  if (unknown(a) || unknown(b)) return Number(unknown(a)) - Number(unknown(b));
  const pa = a.split('.').map(Number), pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pb[i] || 0) - (pa[i] || 0);
    if (diff) return diff;
  }
  return b.localeCompare(a);
}

const modeName = (mode: unknown) => mode === 'live' ? 'Live' : mode === 'simulate' ? 'Simulated' : 'Not recorded';
const won = (event: StoredEvent) => event.outcome === 'plutonians';

/** Schema-1 records (older builds) carry no campaign, mission or mode. */
function missionName(context: Context | undefined, names: Names) {
  if (context?.campaign_id === undefined) return { mission: 'Mission not recorded', detail: 'Older build: no campaign or mission saved' };
  const campaign = names.campaigns.get(String(context?.campaign_id)) ?? 'Unknown campaign';
  const index = context?.mission_index;
  return { mission: `${campaign} · mission ${index ?? '?'}`, detail: names.levels.get(String(context?.mission_id)) ?? '' };
}

function eventLabel(event: StoredEvent, names: Names): string {
  const c = event.context ?? {};
  const mission = () => c.campaign_id === undefined ? '' : ` — ${missionName(c, names).mission} · ${modeName(c.mode)}`;
  switch (event.name) {
    case 'game_loaded': return 'Game loaded';
    case 'start_screen_viewed': return 'Title viewed';
    case 'start_clicked': return 'Start clicked';
    case 'main_menu_viewed': return 'Main menu reached';
    case 'campaign_clicked': return 'Opened Campaign';
    case 'campaign_screen_viewed': return 'Campaign screen viewed';
    case 'planet_selected': return `Selected ${names.campaigns.get(String(c.campaign_id)) ?? 'a planet'}`;
    case 'mission_selected': return `Mission selected${mission()}`;
    case 'deployment_viewed': return 'Deployment viewed';
    case 'soldiers_placed': return typeof c.soldier_count === 'number' ? `Placed ${c.soldier_count} soldiers` : 'Soldiers placed';
    case 'deploy_clicked': return 'Deploy clicked';
    case 'mission_started': return `Mission started${mission()}`;
    case 'live_mission_started': return 'Live battle started';
    case 'mission_finished': return `${won(event) ? 'Mission won' : event.outcome === 'draw' ? 'Mission drawn' : 'Mission lost'}${mission()}`;
    case 'mission_retreat': return `Retreated${mission()}`;
    case 'campaign_results_viewed': return 'Campaign results shown';
    case 'navigation_error': return `Navigation error${c.stage ? ` (${c.stage})` : ''}`;
    case 'session_end': return `${exitLabel(c.trigger)} on ${event.screen.replace(/_/g, ' ') || 'unknown screen'}`;
    default: return event.name.replace(/_/g, ' ');
  }
}
function exitLabel(trigger: unknown) {
  return trigger === 'hidden' ? 'Backgrounded' : trigger === 'pagehide' ? 'Page closed' : trigger === 'quit' ? 'Quit' : 'Exit recorded';
}
/** The short form of the last thing the player did, for the sessions table. */
function actionLabel(event: StoredEvent): string {
  switch (event.name) {
    case 'mission_finished': return won(event) ? 'Mission won' : event.outcome === 'draw' ? 'Mission drawn' : 'Mission lost';
    case 'mission_retreat': return 'Retreated';
    case 'mission_started': case 'live_mission_started': return 'Mission started';
    default: return eventLabel(event, { campaigns: new Map(), levels: new Map() }).split(' — ')[0];
  }
}

const buildOf = (s: StoredSession) => s.buildId || UNKNOWN_BUILD;
export const platformOf = (s: StoredSession): Platform => s.platform === 'desktop' ? 'desktop' : 'mobile';

/** Sessions grouped by the build that recorded them, newest build first; records without a build ID last. */
export function groupByBuild(sessions: StoredSession[]): { build: string; sessions: StoredSession[] }[] {
  const groups = new Map<string, StoredSession[]>();
  for (const s of sessions) groups.set(buildOf(s), [...groups.get(buildOf(s)) ?? [], s]);
  return [...groups.keys()].sort(newestFirst).map(build => ({ build, sessions: groups.get(build)! }));
}

/**
 * Build ID → the Run version it was deployed as. A build deployed more than once (e.g. to another game ID) lists each
 * version, newest first. Builds never deployed through `npm run deploy` are absent.
 */
export function runVersions(log: DeployedBuild[]): Map<string, string> {
  const versions = new Map<string, string[]>();
  for (const entry of log) {
    if (typeof entry?.buildId !== 'string' || typeof entry.runVersion !== 'string') continue;
    const list = versions.get(entry.buildId) ?? [];
    if (!list.includes(entry.runVersion)) versions.set(entry.buildId, [...list, entry.runVersion]);
  }
  return new Map([...versions].map(([build, list]) => [build, list.sort(newestFirst).join(', ')]));
}

/** Per build: its Run version when known, session and player counts, and its mission results. */
export function buildBuilds(sessions: StoredSession[], names: Names, versions = new Map<string, string>()): BuildGroup[] {
  return groupByBuild(sessions).map(({ build, sessions: ofBuild }) => ({ build, runVersion: versions.get(build) ?? null, sessions: ofBuild.length,
    players: new Set(ofBuild.map(s => s.playerId)).size, missions: buildMissions(ofBuild, names) }));
}

/** Newest session first. Players are lettered by their first session, so the same player keeps one name. */
export function buildSessions(sessions: StoredSession[], names: Names, versions = new Map<string, string>()): SessionRow[] {
  const byStart = [...sessions].sort((a, b) => a.startedAtUtc.localeCompare(b.startedAtUtc));
  const letters = new Map<string, string>();
  for (const s of byStart) if (!letters.has(s.playerId)) letters.set(s.playerId, letter(letters.size));
  return byStart.reverse().map(s => {
    const events = [...s.events].sort((a, b) => a.elapsedSeconds - b.elapsedSeconds);
    const last = events.at(-1);
    const action = [...events].reverse().find(e => e.name !== 'session_end' && e.name !== 'navigation_error');
    const end = [...events].reverse().find(e => e.name === 'session_end');
    return {
      id: s.sessionId, playerId: s.playerId, platform: platformOf(s), build: buildOf(s), runVersion: versions.get(buildOf(s)) ?? null, startedAtUtc: s.startedAtUtc,
      player: `${s.isAnonymous === false ? 'Player' : 'Guest'} ${letters.get(s.playerId)}`,
      lastEventSeconds: last?.elapsedSeconds ?? 0,
      started: events.filter(e => e.name === 'mission_started').length,
      won: events.filter(e => e.name === 'mission_finished' && won(e)).length,
      lastAction: action ? { label: actionLabel(action), seconds: action.elapsedSeconds } : null,
      exit: end ? { label: exitLabel(end.context?.trigger), seconds: end.elapsedSeconds,
        detail: end.context?.trigger === 'hidden' ? 'may return' : '' } : null,
      events: events.map(e => ({ seconds: e.elapsedSeconds, label: eventLabel(e, names) })),
      droppedEvents: s.droppedEvents,
    };
  });
}
function letter(i: number): string { return (i >= 26 ? letter(Math.floor(i / 26) - 1) : '') + String.fromCharCode(65 + i % 26); }

/**
 * Battles per mission and mode. Each mission_started is one attempt; its result is the mission_finished or
 * mission_retreat with the same attempt_id (older records without one: the latest open attempt of that mission).
 * A retreat is a loss. Attempts with no recorded result are counted apart and left out of win %.
 */
export function buildMissions(sessions: StoredSession[], names: Names): MissionRow[] {
  const rows = new Map<string, MissionRow & { order: string }>();
  for (const s of sessions) {
    const open: { key: string; attemptId: unknown; missionId: unknown; mode: unknown; result?: 'win' | 'loss' }[] = [];
    for (const e of [...s.events].sort((a, b) => a.elapsedSeconds - b.elapsedSeconds)) {
      const c = e.context ?? {};
      if (e.name === 'mission_started') {
        const key = `${c.campaign_id}|${c.mission_id}|${c.mode}`;
        if (!rows.has(key)) {
          const { mission, detail } = missionName(c, names);
          rows.set(key, { mission, detail, mode: modeName(c.mode), wins: 0, losses: 0, noResult: 0, winPercent: null,
            order: `${mission}|${c.mode === 'live' ? 0 : 1}` });
        }
        open.push({ key, attemptId: c.attempt_id, missionId: c.mission_id, mode: c.mode });
      } else if (e.name === 'mission_finished' || e.name === 'mission_retreat') {
        const attempt = c.attempt_id !== undefined ? open.find(a => a.attemptId === c.attempt_id && !a.result)
          : open.findLast(a => !a.result && a.missionId === c.mission_id && a.mode === c.mode);
        if (attempt) attempt.result = e.name === 'mission_finished' && won(e) ? 'win' : 'loss';
      }
    }
    for (const a of open) {
      const row = rows.get(a.key)!;
      if (a.result === 'win') row.wins++; else if (a.result === 'loss') row.losses++; else row.noResult++;
    }
  }
  return [...rows.values()].sort((a, b) => a.order.localeCompare(b.order, undefined, { numeric: true }))
    .map(({ order: _, ...row }) => ({ ...row, winPercent: row.wins + row.losses ? Math.round(row.wins / (row.wins + row.losses) * 100) : null }));
}

/** analytics/builds.json; empty when missing or unreadable. */
export function readBuildLog(root: string): DeployedBuild[] {
  try {
    const log = JSON.parse(readFileSync(resolve(root, 'analytics/builds.json'), 'utf8'));
    return Array.isArray(log) ? log : [];
  } catch { return []; }
}

export function readNames(root: string): Names {
  const library = JSON.parse(readFileSync(resolve(root, 'content/library.json'), 'utf8')) as
    { levels: { id: string; name: string }[]; campaigns: { id: string; name: string; planet?: string }[] };
  return {
    campaigns: new Map(library.campaigns.map(c => [c.id, c.planet || c.name])),
    levels: new Map(library.levels.map(l => [l.id, l.name])),
  };
}

/** Everything one platform choice shows. */
export interface PlatformView {
  funnel: FunnelVersion[] | null;
  /** Run's heartbeat performance per version and Run platform; null when nothing is downloaded or none matches. */
  performance: PerformanceRow[] | null;
  sessions: SessionRow[];
  players: number;
  /** Mission results across every build. */
  missions: MissionRow[];
  builds: BuildGroup[];
}
export interface Observation {
  funnel: { downloadedAtUtc: string | null };
  sessions: { downloadedAtUtc: string | null; possiblyTruncated: boolean; failures: number };
  platforms: Record<PlatformFilter, PlatformView>;
}

/** One platform's share of the downloads. Players letter across all platforms, so a player keeps one name in every view. */
export function buildPlatformViews(funnelCsv: string | null, sessions: StoredSession[], names: Names,
  versions = new Map<string, string>(), timingsCsv: string | null = null): Record<PlatformFilter, PlatformView> {
  const rows = buildSessions(sessions, names, versions);
  return Object.fromEntries(PLATFORM_FILTERS.map(platform => {
    const of = sessions.filter(s => platform === 'all' || platformOf(s) === platform);
    return [platform, {
      funnel: funnelCsv === null ? null : buildFunnel(funnelCsv, platform),
      performance: timingsCsv === null ? null : buildPerformance(timingsCsv, platform),
      sessions: rows.filter(r => platform === 'all' || r.platform === platform),
      players: new Set(of.map(s => s.playerId)).size,
      missions: buildMissions(of, names),
      builds: buildBuilds(of, names, versions),
    }];
  })) as Record<PlatformFilter, PlatformView>;
}

/** The latest downloads, read fresh on each request. */
export function loadObservation(root: string): Observation {
  const names = readNames(root);
  const versions = runVersions(readBuildLog(root));
  const analytics = resolve(root, 'artifacts/analytics');
  const latest = existsSync(analytics) ? readdirSync(analytics).filter(d => existsSync(resolve(analytics, d, 'funnel.csv'))).sort().at(-1) : undefined;
  const funnelCsv = latest ? readFileSync(resolve(analytics, latest, 'funnel.csv'), 'utf8') : null;
  const timingsPath = latest ? resolve(analytics, latest, 'timings.csv') : null;
  const timingsCsv = timingsPath && existsSync(timingsPath) ? readFileSync(timingsPath, 'utf8') : null;
  const funnel = { downloadedAtUtc: latest ? latest.replace(/T(\d\d)-(\d\d)-(\d\d)-(\d+)Z$/, 'T$1:$2:$3.$4Z') : null };

  const proof = resolve(root, 'artifacts/player-sessions/proof');
  const manifestPath = resolve(proof, 'manifest.json');
  const sessions: StoredSession[] = [];
  let manifest: { fetchedAtUtc?: string; possiblyTruncated?: boolean; failures?: unknown[]; players?: { sessions?: string[] }[] } = {};
  if (existsSync(manifestPath)) {
    manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    for (const file of (manifest.players ?? []).flatMap(p => p.sessions ?? [])) {
      if (!/^[\w-]+\.json$/.test(file)) continue;
      try {
        const s = JSON.parse(readFileSync(resolve(proof, file), 'utf8')) as StoredSession;
        if (typeof s.sessionId === 'string' && typeof s.playerId === 'string' && Array.isArray(s.events)) sessions.push(s);
      } catch { /* A file that cannot be read is left out; the rest still show. */ }
    }
  }
  return {
    funnel,
    sessions: { downloadedAtUtc: manifest.fetchedAtUtc ?? null, possiblyTruncated: !!manifest.possiblyTruncated,
      failures: manifest.failures?.length ?? 0 },
    platforms: buildPlatformViews(funnelCsv, sessions, names, versions, timingsCsv),
  };
}

function runScript(root: string, args: string[]): Promise<string | null> {
  return new Promise(done => {
    // windowsHide gives the child its own hidden console. Without it the child shares the dev server's console, and
    // when that is gone (the terminal or agent that started `npm run dev` has closed) Windows fails the child before it
    // runs: exit 3221225794, STATUS_DLL_INIT_FAILED.
    const child = spawn(process.execPath, args, { cwd: root, windowsHide: true });
    let output = '';
    child.stdout.on('data', chunk => { output += chunk; });
    child.stderr.on('data', chunk => { output += chunk; });
    child.on('error', error => done(error.message));
    child.on('close', code => done(code === 0 ? null : output.trim().split('\n').at(-1) || `exited with ${code}`));
  });
}

/** Runs both download commands; a failure in one does not stop the other. Returns their error messages. */
export async function refreshObservation(root: string): Promise<string[]> {
  const errors: string[] = [];
  const funnel = await runScript(root, ['scripts/fetch-journey.mjs']);
  if (funnel) errors.push(`Funnel download: ${funnel}`);
  const sessions = await runScript(root, ['--experimental-strip-types', '--no-warnings', 'scripts/fetch-sessions.mjs']);
  if (sessions) errors.push(`Session download: ${sessions}`);
  return errors;
}

/**
 * Dev-only Vite plugin. GET /api/player-observation returns the latest downloads; POST /api/player-observation/refresh
 * downloads again first. One refresh runs at a time; a second request waits for it.
 */
export function playerObservation(root: string) {
  let refreshing: Promise<string[]> | undefined;
  return {
    name: 'pluto-player-observation',
    apply: 'serve' as const,
    configureServer(server: { middlewares: { use(path: string, handler: (req: IncomingMessage, res: ServerResponse) => void): void } }) {
      server.middlewares.use('/api/player-observation', async (request, response) => {
        response.setHeader('Content-Type', 'application/json');
        try {
          let errors: string[] = [];
          if (request.url?.startsWith('/refresh')) {
            if (request.method !== 'POST') { response.statusCode = 405; response.end('{"error":"POST to refresh"}'); return; }
            refreshing ??= refreshObservation(root).finally(() => { refreshing = undefined; });
            errors = await refreshing;
          }
          response.end(JSON.stringify({ ...loadObservation(root), errors }));
        } catch (error) {
          response.statusCode = 500;
          response.end(JSON.stringify({ error: error instanceof Error ? error.message : String(error) }));
        }
      });
    },
  };
}
