import test from 'node:test';
import assert from 'node:assert/strict';
import { SHIP_ORBIT_PARK, SHIP_ORBIT_SECONDS, SHIP_ORBIT_TILT, shipOrbitAngle, shipOrbitFrame } from '../src/menu-ship/ship-orbit.js';

const dot = (a: number[], b: number[]) => a.reduce((sum, v, i) => sum + v * b[i], 0);
const len = (a: number[]) => Math.sqrt(dot(a, a));
const close = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);

test('one slow revolution per period, starting at the front of the planet', () => {
  assert.ok(SHIP_ORBIT_SECONDS >= 10 && SHIP_ORBIT_SECONDS <= 20);
  close(shipOrbitAngle(0, true), -Math.PI / 2);
  close(shipOrbitAngle(SHIP_ORBIT_SECONDS, true) - shipOrbitAngle(0, true), 2 * Math.PI);
});

test('reduced motion parks the ship at one spot whatever the time', () => {
  assert.equal(shipOrbitAngle(0, false), SHIP_ORBIT_PARK);
  assert.equal(shipOrbitAngle(123.4, false), SHIP_ORBIT_PARK);
  const { position, heading } = shipOrbitFrame(SHIP_ORBIT_PARK);
  assert.ok(position[0] > 0 && position[1] < 0 && position[2] > 0, 'lower right, in front of the planet');
  assert.ok(heading[0] > 0.8, 'nose mostly to the right');
});

test('the nose is tangent to the orbit and the deck faces the viewer', () => {
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * 2 * Math.PI;
    const { position, heading, up } = shipOrbitFrame(a);
    close(len(position), 1); close(len(heading), 1); close(len(up), 1);
    close(dot(position, heading), 0); close(dot(heading, up), 0); close(dot(position, up), 0);
    // The heading is the direction of travel: a small step forward moves along it.
    const next = shipOrbitFrame(a + 1e-6).position;
    assert.ok(dot(next.map((v, k) => v - position[k]), heading) > 0);
    assert.ok(up[2] > 0 && up[1] > 0, 'deck tilted towards the viewer');
  }
});

test('on screen the orbit is an ellipse whose top and bottom clear the planet by sin(tilt)', () => {
  close(shipOrbitFrame(Math.PI / 2).position[1], Math.sin(SHIP_ORBIT_TILT));
  close(shipOrbitFrame(-Math.PI / 2).position[1], -Math.sin(SHIP_ORBIT_TILT));
  assert.ok(shipOrbitFrame(Math.PI / 2).position[2] < 0, 'far half passes behind');
});
