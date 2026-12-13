import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildBuilds, buildFunnel, buildPerformance, buildMissions, buildPlatformViews, buildSessions, funnelPlatform, groupByBuild, newestFirst, parseCsv, runVersions, UNKNOWN_BUILD,
  type StoredEvent, type StoredSession } from '../scripts/player-observation.ts';

const names = { campaigns: new Map([['eps', 'Epsilon IV']]), levels: new Map([['m1', 'First Landing']]) };
const at = (seconds: number) => new Date(Date.UTC(2026, 11, 8, 20, 0, seconds)).toISOString();
const event = (name: string, seconds: number, extra: Partial<StoredEvent> = {}): StoredEvent =>
  ({ name, atUtc: at(seconds), elapsedSeconds: seconds, screen: 'mission', ...extra });
const mission = (attempt: string, mode = 'live') => ({ campaign_id: 'eps', mission_id: 'm1', mission_index: 1, mode, attempt_id: attempt });
const session = (id: string, playerId: string, startSecond: number, events: StoredEvent[]): StoredSession =>
  ({ sessionId: id, playerId, isAnonymous: true, startedAtUtc: at(startSecond), updatedAtUtc: at(startSecond), events, droppedEvents: 0 });

test('csv parsing handles quotes, commas and CRLF', () => {
  assert.deepEqual(parseCsv('a,b\r\n"x, ""y""",2\r\n'), [{ a: 'x, "y"', b: '2' }]);
});

test('funnel counts unique players of the starter funnel against players who opened', () => {
  const csv = ['funnel_name,step_number,step_name,event_count,unique_sessions,unique_players',
    'mission_entry_v1,1,game_loaded,9,9,9', 'starter_campaign_v2,1,game_loaded,4,4,4', 'starter_campaign_v2,3,start_clicked,3,3,1'].join('\n');
  const [only] = buildFunnel(csv)!;
  assert.equal(only.version, 'Unknown version');
  assert.equal(only.rows.length, 12);
  assert.deepEqual(only.rows[0], { step: 1, label: 'Game loaded', players: 4, percent: 100 });
  assert.equal(only.rows[1].players, 0);
  assert.equal(only.rows[2].percent, 25);
  assert.equal(buildFunnel('funnel_name,step_number,unique_players\nmission_entry_v1,1,3'), null);
  const current = buildFunnel(csv + '\nstarter_campaign_v3,1,game_loaded,6,6,6\nstarter_campaign_v3,13,capture_viewed,2,2,2')!;
  assert.equal(current[0].rows.length, 13);
  assert.deepEqual(current[0].rows.at(-1), { step: 13, label: 'Capture shown', players: 2, percent: 33 });
});

test('funnel: one per game version, newest first, platforms added up within a version', () => {
  const csv = ['funnel_name,step_number,unique_players,platform,game_version',
    'starter_campaign_v2,1,2,android,1.9.0', 'starter_campaign_v2,1,3,ios,1.9.0', 'starter_campaign_v2,2,1,ios,1.9.0',
    'starter_campaign_v2,1,4,android,1.50.0', 'starter_campaign_v2,2,4,android,1.50.0', 'starter_campaign_v2,1,1,web,'].join('\n');
  const versions = buildFunnel(csv)!;
  assert.deepEqual(versions.map(v => v.version), ['1.50.0', '1.9.0', 'Unknown version']);
  assert.deepEqual([versions[0].rows[0].players, versions[0].rows[1].percent], [4, 100]);
  assert.deepEqual([versions[1].rows[0].players, versions[1].rows[1].players, versions[1].rows[1].percent], [5, 1, 20]);
});

test('sessions: newest first, players keep one letter, last action ignores the exit', () => {
  const rows = buildSessions([
    session('old', 'p1', 0, [event('game_loaded', 0), event('mission_started', 30, { context: mission('a') }),
      event('mission_finished', 70, { outcome: 'sectoids', context: mission('a') })]),
    session('new', 'p1', 500, [event('game_loaded', 0), event('mission_started', 40, { context: mission('b') }),
      event('mission_finished', 90, { outcome: 'plutonians', context: mission('b') }),
      event('session_end', 120, { screen: 'planet_select', context: { trigger: 'hidden' } })]),
    session('other', 'p2', 200, [event('game_loaded', 0), event('start_screen_viewed', 18)]),
  ], names);
  assert.deepEqual(rows.map(r => [r.id, r.player]), [['new', 'Guest A'], ['other', 'Guest B'], ['old', 'Guest A']]);
  assert.deepEqual(rows[0].lastAction, { label: 'Mission won', seconds: 90 });
  assert.deepEqual(rows[0].exit, { label: 'Backgrounded', seconds: 120, detail: 'may return' });
  assert.equal(rows[0].lastEventSeconds, 120);
  assert.deepEqual([rows[0].started, rows[0].won], [1, 1]);
  assert.equal(rows[0].events.at(-1)!.label, 'Backgrounded on planet select');
  assert.equal(rows[1].exit, null);
  assert.equal(rows[1].lastAction!.label, 'Title viewed');
  assert.equal(rows[2].events[1].label, 'Mission started — Epsilon IV · mission 1 · Live');
  const legacy = buildSessions([session('s', 'p', 0, [event('mission_started', 5), event('session_end', 9, { screen: 'armory' })])], names);
  assert.deepEqual(legacy[0].events.map(e => e.label), ['Mission started', 'Exit recorded on armory']);
  assert.equal(legacy[0].exit!.label, 'Exit recorded');
});

test('missions: attempts per mode, retreat is a loss, unfinished attempts are left out of win %', () => {
  const rows = buildMissions([
    session('s1', 'p1', 0, [
      event('mission_started', 10, { context: mission('a') }), event('mission_finished', 20, { outcome: 'plutonians', context: mission('a') }),
      event('mission_started', 30, { context: mission('b') }), event('mission_retreat', 40, { outcome: 'sectoids', context: mission('b') }),
      event('mission_started', 50, { context: mission('c') }),
      event('mission_started', 60, { context: mission('d', 'simulate') }), event('mission_finished', 70, { outcome: 'sectoids', context: mission('d', 'simulate') }),
    ]),
    // Schema 1: no attempt IDs; the result goes to the latest open attempt of that mission and mode.
    session('s2', 'p2', 0, [
      event('mission_started', 10, { context: { campaign_id: 'eps', mission_id: 'm1', mission_index: 1, mode: 'live' } }),
      event('mission_finished', 20, { outcome: 'plutonians', context: { campaign_id: 'eps', mission_id: 'm1', mission_index: 1, mode: 'live' } }),
    ]),
    // Schema 1 from older builds: no context at all.
    session('s3', 'p3', 0, [event('mission_started', 10), event('mission_finished', 20, { outcome: 'plutonians' })]),
  ], names);
  assert.deepEqual(rows, [
    { mission: 'Epsilon IV · mission 1', detail: 'First Landing', mode: 'Live', wins: 2, losses: 1, noResult: 1, winPercent: 67 },
    { mission: 'Epsilon IV · mission 1', detail: 'First Landing', mode: 'Simulated', wins: 0, losses: 1, noResult: 0, winPercent: 0 },
    { mission: 'Mission not recorded', detail: 'Older build: no campaign or mission saved', mode: 'Not recorded', wins: 1, losses: 0, noResult: 0, winPercent: 100 },
  ]);
});

test('version sort: Run versions numerically, build IDs by build time, unknown last', () => {
  assert.deepEqual(['1.9.0', 'Unknown version', '1.50.0', '1.10.0', '2.0.0'].sort(newestFirst),
    ['2.0.0', '1.50.0', '1.10.0', '1.9.0', 'Unknown version']);
  assert.deepEqual([UNKNOWN_BUILD, '2026-12-08T23:59:59Z-ffffff1', '2026-12-10T01:00:00Z-0000001-dirty', '2026-12-09T15:30:12Z-3d8552a'].sort(newestFirst),
    ['2026-12-10T01:00:00Z-0000001-dirty', '2026-12-09T15:30:12Z-3d8552a', '2026-12-08T23:59:59Z-ffffff1', UNKNOWN_BUILD]);
});

test('sessions and mission stats group by build, newest first; records without a build ID land in Unknown build', () => {
  const older = '2026-12-08T10:00:00Z-aaaaaaa', newer = '2026-12-09T10:00:00Z-bbbbbbb';
  const win = (id: string, playerId: string, buildId?: string) => ({ ...session(id, playerId, 0, [
    event('mission_started', 10, { context: mission(id) }), event('mission_finished', 20, { outcome: 'plutonians', context: mission(id) })]), buildId });
  const loss = (id: string, playerId: string, buildId?: string) => ({ ...session(id, playerId, 0, [
    event('mission_started', 10, { context: mission(id) }), event('mission_retreat', 20, { context: mission(id) })]), buildId });
  const sessions: StoredSession[] = [win('a', 'p1'), loss('b', 'p1', older), win('c', 'p2', newer), win('d', 'p3', newer), win('e', 'p3', older)];
  assert.deepEqual(groupByBuild(sessions).map(g => [g.build, g.sessions.map(s => s.sessionId)]),
    [[newer, ['c', 'd']], [older, ['b', 'e']], [UNKNOWN_BUILD, ['a']]]);
  const builds = buildBuilds(sessions, names);
  assert.deepEqual(builds.map(b => [b.build, b.sessions, b.players]), [[newer, 2, 2], [older, 2, 2], [UNKNOWN_BUILD, 1, 1]]);
  assert.deepEqual(builds.map(b => [b.missions[0].wins, b.missions[0].losses]), [[2, 0], [1, 1], [1, 0]]);
  assert.deepEqual(Object.fromEntries(buildSessions(sessions, names).map(r => [r.id, r.build])),
    { a: UNKNOWN_BUILD, b: older, c: newer, d: newer, e: older });
  assert.equal(buildBuilds([], names).length, 0);
});

test('the deploy log labels builds with their Run version; unlogged and unknown builds get none', () => {
  const versions = runVersions([{ runVersion: '1.51.0', buildId: 'b1' }, { runVersion: '1.9.0', buildId: 'b1' },
    { runVersion: '1.51.0', buildId: 'b1' }, { runVersion: '1.52.0', buildId: 'b2' }, { bad: true } as never]);
  assert.deepEqual([...versions], [['b1', '1.51.0, 1.9.0'], ['b2', '1.52.0']]);
  const sessions = [{ ...session('s1', 'p1', 0, []), buildId: 'b2' }, { ...session('s2', 'p1', 9, []), buildId: 'b3' }, session('s3', 'p2', 5, [])];
  assert.deepEqual(buildBuilds(sessions, names, versions).map(b => [b.build, b.runVersion]), [['b3', null], ['b2', '1.52.0'], [UNKNOWN_BUILD, null]]);
  assert.deepEqual(buildSessions(sessions, names, versions).map(r => [r.id, r.runVersion]), [['s2', null], ['s3', null], ['s1', '1.52.0']]);
});

test('platform: every view splits into mobile and desktop; untagged records are mobile; players keep one letter', () => {
  const csv = ['funnel_name,step_number,unique_players,platform,game_version',
    'starter_campaign_v2,1,2,android,1.52.0', 'starter_campaign_v2,1,1,mobile-web,1.52.0', 'starter_campaign_v2,1,4,web,1.52.0',
    'starter_campaign_v2,1,5,web,1.51.0'].join('\n');
  const played = (id: string, playerId: string, start: number, platform?: 'mobile' | 'desktop') => ({ ...session(id, playerId, start, [
    event('mission_started', 10, { context: mission(id) }), event('mission_finished', 20, { outcome: 'plutonians', context: mission(id) })]), platform });
  const views = buildPlatformViews(csv, [played('phone', 'p1', 0, 'mobile'), played('old', 'p2', 5), played('pc', 'p1', 9, 'desktop')], names);
  assert.deepEqual(views.all.funnel!.map(v => [v.version, v.rows[0].players]), [['1.52.0', 7], ['1.51.0', 5]]);
  assert.deepEqual(views.mobile.funnel!.map(v => [v.version, v.rows[0].players]), [['1.52.0', 3]]);
  assert.deepEqual(views.desktop.funnel!.map(v => [v.version, v.rows[0].players]), [['1.52.0', 4], ['1.51.0', 5]]);
  assert.deepEqual(views.all.sessions.map(r => [r.id, r.player, r.platform]),
    [['pc', 'Guest A', 'desktop'], ['old', 'Guest B', 'mobile'], ['phone', 'Guest A', 'mobile']]);
  assert.deepEqual(views.mobile.sessions.map(r => r.id), ['old', 'phone']);
  assert.deepEqual(views.desktop.sessions.map(r => [r.id, r.player]), [['pc', 'Guest A']]);
  assert.deepEqual([views.all.players, views.mobile.players, views.desktop.players], [2, 2, 1]);
  assert.deepEqual([views.all.missions[0].wins, views.mobile.missions[0].wins, views.desktop.missions[0].wins], [3, 2, 1]);
  assert.deepEqual([views.mobile.builds[0].sessions, views.desktop.builds[0].sessions], [2, 1]);
  assert.equal(buildPlatformViews(null, [], names).desktop.funnel, null);
  assert.deepEqual(['android', 'ios', 'mobile-web', 'web', 'steam'].map(funnelPlatform), ['mobile', 'mobile', 'mobile', 'desktop', 'desktop']);
});

test('performance: Run heartbeat percentiles per version and Run platform, newest first, filtered by platform', () => {
  const head = 'game_event_type,param_name,platform,game_version,event_count,p50,p75,p90,p95,p99,unique_players,row_kind';
  const csv = [head,
    'game_heartbeat,fps,web,1.9.0,40,39.5,42.7,44.5,46.3,48.5,1,parameter',
    'game_heartbeat,heapUsedMB,web,1.9.0,40,100,110,120,130,140,1,parameter',
    'game_heartbeat,fps,android,1.50.0,38,59.2,60,60.1,60.1,60.1,2,parameter',
    'game_heartbeat,fps,mobile-web,1.50.0,5,52.9,59.8,59.9,59.9,59.9,1,parameter',
    'mission_started,elapsed_seconds,android,1.50.0,10,1,2,3,4,5,2,parameter'].join('\n');
  const all = buildPerformance(csv)!;
  assert.deepEqual(all.map(r => `${r.version} ${r.platform}`), ['1.50.0 android', '1.50.0 mobile-web', '1.9.0 web']);
  assert.deepEqual([all[0].heartbeats, all[0].players, all[0].fps?.p50, all[0].heapUsedMB], [38, 2, 59.2, null]);
  assert.deepEqual([all[2].fps?.p95, all[2].heapUsedMB?.p50], [46.3, 100]);
  assert.deepEqual(buildPerformance(csv, 'desktop')!.map(r => r.platform), ['web']);
  assert.equal(buildPerformance([head, 'mission_started,elapsed_seconds,web,1.0.0,1,1,1,1,1,1,1,parameter'].join('\n')), null);
  assert.equal(buildPlatformViews(null, [], names, new Map(), csv).mobile.performance?.length, 2);
});
