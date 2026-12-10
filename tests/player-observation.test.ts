import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildFunnel, buildMissions, buildSessions, parseCsv, type StoredEvent, type StoredSession } from '../scripts/player-observation.ts';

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
