import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PlayerJourney } from '../src/journey.ts';
import { JourneyStorage, JOURNEY_STORAGE_KEY, parseJourneyBundle, MAX_SESSION_EVENTS } from '../src/journey-storage.ts';
import { fetchSessions } from '../scripts/fetch-sessions.mjs';

function setup(id = 'guest-one', sessionId = 'open-one', buildId?: string) {
  let time = Date.parse('2026-12-08T20:00:00Z'), profileId = id, mobile = true;
  const data = new Map<string, string>([['campaign-save', 'untouched']]);
  const warnings: string[] = [], indexed: object[] = [];
  const storage = new JourneyStorage(sessionId, () => time, stage => warnings.push(stage));
  const host = {
    getProfile: () => ({ id: profileId, isAnonymous: true }),
    system: { isMobile: () => mobile },
    appStorage: { getItem: async (key: string) => data.get(key) ?? null,
      setItem: async (key: string, value: string) => { data.set(key, value); } },
    leaderboard: { submitScore: async (params: object) => {
      assert.ok(data.has(JOURNEY_STORAGE_KEY), 'discovery must follow storage acknowledgement');
      indexed.push(params); return { accepted: true };
    } },
  };
  const journey = new PlayerJourney({ event: (name, payload) => storage.record(name, payload), funnel() {} }, () => time, sessionId, buildId);
  return { storage, host, journey, data, indexed, warnings, advance: () => { time += 61_000; }, identity: (id: string) => { profileId = id; },
    desktop: () => { mobile = false; } };
}

test('each stored session records whether it was played on a phone or a desktop', async () => {
  const phone = setup();
  phone.journey.checkpoint('game_loaded');
  await phone.storage.connect(phone.host);
  assert.equal(parseJourneyBundle(phone.data.get(JOURNEY_STORAGE_KEY)!).sessions[0].platform, 'mobile');
  const pc = setup('guest-two', 'open-two');
  pc.desktop();
  pc.journey.checkpoint('game_loaded');
  await pc.storage.connect(pc.host);
  assert.equal(parseJourneyBundle(pc.data.get(JOURNEY_STORAGE_KEY)!).sessions[0].platform, 'desktop');
  assert.throws(() => parseJourneyBundle(JSON.stringify({ schemaVersion: 2, sessions: [{
    ...parseJourneyBundle(pc.data.get(JOURNEY_STORAGE_KEY)!).sessions[0], platform: 'toaster' }] })));
});

test('existing journey ID/events persist before discovery, with no other save writes or raw public metadata', async () => {
  const s = setup();
  s.journey.checkpoint('game_loaded'); s.journey.checkpoint('start_screen_viewed');
  await s.storage.connect(s.host);
  const saved = parseJourneyBundle(s.data.get(JOURNEY_STORAGE_KEY)!);
  assert.equal(saved.sessions[0].sessionId, 'open-one');
  assert.equal(saved.sessions[0].playerId, 'guest-one');
  assert.equal(saved.sessions[0].isAnonymous, true);
  assert.deepEqual(saved.sessions[0].events.map(e => e.name), ['game_loaded', 'start_screen_viewed']);
  assert.equal(s.data.get('campaign-save'), 'untouched');
  assert.deepEqual(Object.keys(s.indexed[0]).sort(), ['duration', 'mode', 'period', 'score']);
});

test('history and event bounds retain launch/latest and preserve three opens, without growing storage keys', async () => {
  const s = setup();
  s.journey.checkpoint('game_loaded');
  for (let i = 0; i < 80; i++) s.journey.checkpoint('mission_started');
  s.journey.end('hidden'); await s.storage.connect(s.host);
  let saved = parseJourneyBundle(s.data.get(JOURNEY_STORAGE_KEY)!);
  assert.equal(saved.sessions[0].events.length, MAX_SESSION_EVENTS);
  assert.equal(saved.sessions[0].events[0].name, 'game_loaded');
  assert.equal(saved.sessions[0].events.at(-1)!.name, 'session_end');
  assert.ok(saved.sessions[0].droppedEvents > 0);
  for (let n = 2; n <= 5; n++) {
    const next = new JourneyStorage(`open-${n}`, Date.now, () => {});
    next.record('game_loaded', { journey_id: `open-${n}` });
    await next.connect(s.host);
  }
  saved = parseJourneyBundle(s.data.get(JOURNEY_STORAGE_KEY)!);
  assert.deepEqual(saved.sessions.map(s => s.sessionId), ['open-3', 'open-4', 'open-5']);
  assert.equal(s.data.size, 2);
});

test('corrupt history, unknown profile and identity changes preserve existing storage', async () => {
  for (const raw of ['not json', '{"schemaVersion":3,"sessions":[]}']) {
    const s = setup(); s.data.set(JOURNEY_STORAGE_KEY, raw);
    s.journey.checkpoint('game_loaded'); await s.storage.connect(s.host);
    assert.equal(s.data.get(JOURNEY_STORAGE_KEY), raw); assert.equal(s.indexed.length, 0);
  }
  const unknown = setup('unknown-user'); unknown.journey.checkpoint('game_loaded'); await unknown.storage.connect(unknown.host);
  assert.equal(unknown.data.has(JOURNEY_STORAGE_KEY), false);
  const s = setup(); s.journey.checkpoint('game_loaded'); await s.storage.connect(s.host);
  const before = s.data.get(JOURNEY_STORAGE_KEY);
  s.identity('other-player'); s.journey.end('quit'); await s.storage.flush();
  assert.equal(s.data.get(JOURNEY_STORAGE_KEY), before);
  assert.ok(s.warnings.some(w => w.includes('identity changed')));
});

test('failed writes cannot advertise a record; later event retries without throwing into gameplay', async () => {
  const s = setup(), write = s.host.appStorage.setItem;
  s.host.appStorage.setItem = async () => { throw new Error('offline'); };
  s.journey.checkpoint('game_loaded'); await s.storage.connect(s.host);
  assert.equal(s.indexed.length, 0);
  s.host.appStorage.setItem = write; s.journey.checkpoint('start_screen_viewed'); await s.storage.flush();
  assert.equal(s.indexed.length, 1);
  assert.equal(parseJourneyBundle(s.data.get(JOURNEY_STORAGE_KEY)!).sessions[0].events.length, 2);
});

test('discovery rejection preserves records and retries only on an event after cooldown', async () => {
  const s = setup(); let submits = 0;
  s.host.leaderboard.submitScore = async () => ({ accepted: ++submits > 1 });
  s.journey.checkpoint('game_loaded'); await s.storage.connect(s.host);
  assert.equal(submits, 1); assert.ok(s.data.has(JOURNEY_STORAGE_KEY));
  s.journey.checkpoint('start_screen_viewed'); await s.storage.flush(); assert.equal(submits, 1);
  s.advance(); s.journey.checkpoint('campaign_clicked'); await s.storage.flush(); assert.equal(submits, 2);
});

test('a delayed save is serialized and followed by the newer snapshot', async () => {
  const s = setup(); const write = s.host.appStorage.setItem;
  let release!: () => void, started!: () => void;
  const waiting = new Promise<void>(resolve => { started = resolve; });
  let calls = 0;
  s.host.appStorage.setItem = async (key, value) => {
    if (++calls === 1) { started(); await new Promise<void>(resolve => { release = resolve; }); }
    await write(key, value);
  };
  s.journey.checkpoint('game_loaded'); const connected = s.storage.connect(s.host);
  await waiting;
  s.journey.checkpoint('start_screen_viewed'); s.journey.end('hidden');
  release(); await connected;
  assert.equal(calls, 2);
  assert.deepEqual(parseJourneyBundle(s.data.get(JOURNEY_STORAGE_KEY)!).sessions[0].events.map(e => e.name),
    ['game_loaded', 'start_screen_viewed', 'session_end']);
});

test('developer tool discovers two guests, downloads only proof records and repeats without duplicate session files', async () => {
  const one = setup(), two = setup('guest-two', 'open-two');
  for (const s of [one, two]) { s.journey.checkpoint('game_loaded'); await s.storage.connect(s.host); }
  const output = mkdtempSync(join(tmpdir(), 'pluto-session-proof-'));
  const calls: string[][] = [];
  const run = (args: string[]) => {
    calls.push(args);
    const file = args[args.indexOf('--save') + 1];
    if (args[0] === 'leaderboard') writeFileSync(file, JSON.stringify(args[1] === 'config'
      ? { instances: [{ mode: 'player_sessions_v1', period: 'alltime', leaderboardId: 'proof-board' }] }
      : { entries: [{ profileId: 'guest-one' }, { profileId: 'guest-two' }], shadowBannedEntries: null }));
    else {
      assert.deepEqual(args.slice(0, 2), ['storage', 'get']); assert.equal(args[3], JOURNEY_STORAGE_KEY);
      writeFileSync(file, (args[2] === 'guest-one' ? one : two).data.get(JOURNEY_STORAGE_KEY)!);
    }
  };
  const options = { gameId: 'test-game', output };
  const first = fetchSessions(options, run), count = readdirSync(output).length;
  const second = fetchSessions(options, run);
  assert.equal(first.players.length, 2); assert.equal(first.failures.length, 0);
  assert.deepEqual(first.players, second.players); assert.equal(readdirSync(output).length, count);
  assert.equal(JSON.parse(readFileSync(join(output, first.players[0].sessions[0]), 'utf8')).playerId, 'guest-one');
  // Partial failure is visible; it must not be silently reported as a complete download.
  const failed = fetchSessions({ ...options, players: ['guest-one', 'guest-two'] }, args => {
    if (args[2] === 'guest-two') throw new Error('denied'); run(args);
  });
  assert.equal(failed.players.length, 1); assert.equal(failed.failures.length, 1);
  assert.ok(calls.every(args => !['set', 'clear', 'import', 'remove'].includes(args[1])));
  const fallback = fetchSessions(options, args => {
    if (args[0] === 'leaderboard' && args[1] === 'config') {
      writeFileSync(args[args.indexOf('--save') + 1], JSON.stringify({ instances: [] }));
    } else {
      if (args[0] === 'leaderboard') assert.equal(args[2], 'test-game_player_sessions_v1_alltime');
      run(args);
    }
  });
  assert.equal(fallback.discovery, 'private-board-fallback'); assert.equal(fallback.players.length, 2);
});

test('schema 2 retains readable legacy sessions and stores bounded campaign/mode/attempt/last-action context', async () => {
  const s = setup();
  const old = { sessionId: 'legacy-open', playerId: 'guest-one', startedAtUtc: '2026-12-08T19:00:00Z',
    updatedAtUtc: '2026-12-08T19:01:00Z', droppedEvents: 0,
    events: [{ name: 'mission_finished', atUtc: '2026-12-08T19:01:00Z', elapsedSeconds: 60, screen: 'mission_results', outcome: 'plutonians' }] };
  s.data.set(JOURNEY_STORAGE_KEY, JSON.stringify({ schemaVersion: 1, sessions: [old] }));
  s.journey.checkpoint('mission_started', { campaign_id: 'campaign-one', campaign_run_id: 'run', mission_id: 'mission-one',
    mode: 'simulate', attempt_id: 'attempt', attempt_number_in_open: 2, first_attempt_in_open: false });
  s.journey.event('mission_finished', { outcome: 'sectoids', mode: 'simulate', mission_id: 'mission-one' });
  s.journey.end('hidden');
  await s.storage.connect(s.host);
  const saved = parseJourneyBundle(s.data.get(JOURNEY_STORAGE_KEY)!);
  assert.equal(saved.schemaVersion, 2); assert.deepEqual(saved.sessions[0], old);
  assert.equal(saved.sessions[1].eventSchemaVersion, 2);
  const [start, finish, exit] = saved.sessions[1].events;
  assert.equal(start.context!.campaign_id, 'campaign-one'); assert.equal(start.context!.attempt_number_in_open, 2);
  assert.equal(start.context!.first_attempt_in_open, false); assert.equal(finish.context!.mode, 'simulate');
  assert.equal(finish.outcome, 'sectoids'); assert.equal(exit.context!.trigger, 'hidden');
  assert.equal(exit.context!.last_action, 'mission_finished');
});

test('the build ID rides on every payload and is saved once on the session; older records without one still load', async () => {
  const s = setup('guest-one', 'open-one', '2026-12-09T15:30:12Z-3d8552a');
  const payloads: Record<string, unknown>[] = [];
  const journey = new PlayerJourney({ event: (_, payload) => payloads.push(payload), funnel() {} }, () => 0, 'x', 'b1');
  journey.checkpoint('game_loaded');
  assert.equal(payloads[0].build_id, 'b1');
  s.journey.checkpoint('game_loaded'); s.journey.checkpoint('start_screen_viewed');
  await s.storage.connect(s.host);
  const saved = parseJourneyBundle(s.data.get(JOURNEY_STORAGE_KEY)!);
  assert.equal(saved.sessions[0].buildId, '2026-12-09T15:30:12Z-3d8552a');
  assert.equal(saved.sessions[0].events[0].context!.build_id, undefined, 'stored once per session, not per event');
  const legacy = { schemaVersion: 2, sessions: [{ ...saved.sessions[0], buildId: undefined }] };
  assert.equal(parseJourneyBundle(JSON.stringify(legacy)).sessions[0].buildId, undefined);
  assert.throws(() => parseJourneyBundle(JSON.stringify({ schemaVersion: 2, sessions: [{ ...saved.sessions[0], buildId: 7 }] })));
});
