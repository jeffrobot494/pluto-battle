import assert from 'node:assert/strict';
import test from 'node:test';
import { ENTRY_STEPS, PlayerJourney, type JourneyContext } from '../src/journey.ts';

function setup() {
  let time = 0;
  const events: { name: string; payload: JourneyContext }[] = [], steps: { step: number; name: string }[] = [];
  const journey = new PlayerJourney({ event: (name, payload) => events.push({ name, payload }),
    funnel: (step, name) => steps.push({ step, name }) }, () => time, 'test-open');
  return { journey, events, steps, at: (value: number) => { time = value; } };
}

test('the entry funnel counts once per open while repeated missions remain observable', () => {
  const { journey, events, steps } = setup();
  for (const step of ENTRY_STEPS) journey.checkpoint(step);
  journey.checkpoint('mission_started', { mission_id: 'second' });
  assert.deepEqual(steps.map(entry => entry.step), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.equal(steps.at(-1)!.name, 'live_mission_started');
  assert.equal(events.filter(event => event.name === 'mission_started').length, 2);
  assert.equal(events.at(-1)!.payload.mission_id, 'second');
});

test('dropout before deployment reports the last real screen and checkpoint without inventing later steps', () => {
  const { journey, events, steps, at } = setup();
  journey.view('start_screen'); journey.checkpoint('start_screen_viewed');
  at(2500); journey.checkpoint('campaign_clicked');
  journey.view('planet_select'); journey.checkpoint('campaign_screen_viewed');
  at(9000); journey.end('hidden'); journey.end('pagehide'); journey.end('quit');
  const exits = events.filter(event => event.name === 'session_end');
  assert.equal(exits.length, 1);
  assert.deepEqual(exits[0].payload, { schema_version: 1, journey_id: 'test-open', screen: 'planet_select',
    elapsed_seconds: 9, last_checkpoint: 'campaign_screen_viewed', trigger: 'hidden', duration_seconds: 9, screen_seconds: 6.5 });
  assert.ok(steps.every(entry => entry.step <= 4));
  journey.resume(); at(12000); journey.end('pagehide');
  assert.equal(events.filter(event => event.name === 'session_end').length, 2);
});

test('screen rerenders do not reset dwell time and changing missions replaces context', () => {
  const { journey, events, at } = setup();
  journey.view('deployment', { mission_id: 'one' });
  at(2000); journey.view('deployment', { mission_id: 'one' });
  at(4000); journey.view('mission', { mission_id: 'one' });
  assert.equal(events.at(-1)!.payload.previous_screen_seconds, 4);
  journey.view('planet_select'); journey.end('hidden');
  assert.equal(events.at(-1)!.payload.mission_id, undefined);
});

test('player traits ride on every later event without being replaced by screen context', () => {
  const { journey, events } = setup();
  journey.describePlayer({ returning: true });
  journey.view('mission_select', { campaign_id: 'epsilon' });
  journey.checkpoint('planet_selected', { resumed: true });
  assert.equal(events.at(-1)!.payload.returning, true);
  assert.equal(events.at(-1)!.payload.campaign_id, 'epsilon');
  assert.ok(journey.hasReached('planet_selected'));
  assert.ok(!journey.hasReached('mission_started'));
});
