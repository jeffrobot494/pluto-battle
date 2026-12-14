import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyStations, DEFAULT_STATION_MAPPING, resolveStation, STATION_LABELS } from '../src/menu-ship/station-screens.js';

const room = [
  { name: 'workstation1', x: -8.75, z: 27.95 }, { name: 'workstation2', x: 8.75, z: 27.95 },
  { name: 'workstation3', x: -9.25, z: 23 }, { name: 'workstation4', x: 9.25, z: 23 },
];

test('stations are classified as seen from the default camera', () => {
  const c = classifyStations(room);
  assert.deepEqual(c, { workstation1: 'front-right', workstation2: 'front-left', workstation3: 'side-right', workstation4: 'side-left' });
  assert.equal(resolveStation('front-left', c), 'workstation2');
  assert.equal(resolveStation(3, c), 'workstation3');
  assert.equal(resolveStation('workstation1', c), 'workstation1');
  assert.equal(resolveStation(DEFAULT_STATION_MAPPING.income, c), 'workstation3');
  assert.equal(STATION_LABELS.income, 'INCOME');
  assert.equal(resolveStation(DEFAULT_STATION_MAPPING.hangar, c), 'workstation1');
});
