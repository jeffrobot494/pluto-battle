import test from 'node:test';
import assert from 'node:assert/strict';
import { SHIP_ORBIT_PARK, SHIP_ORBIT_SECONDS, shipOrbitAngle, shipOrbitAxes, shipOrbitFrame, shipOrbitReach } from '../src/menu-ship/ship-orbit.js';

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
  const { position, heading } = shipOrbitFrame(SHIP_ORBIT_PARK, 0.2, 0.25);
  assert.ok(position[0] > 0 && position[1] < 0 && position[2] > 0, 'lower right, in front of the planet');
  assert.ok(heading[0] > 0.7, 'nose mostly to the right');
});

test('the nose is tangent to the orbit and the deck faces the viewer', () => {
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * 2 * Math.PI;
    const { position, heading, up } = shipOrbitFrame(a, 0.2, 0.3);
    close(len(heading), 1); close(len(up), 1); close(dot(heading, up), 0);
    close(position[0] ** 2 / 0.04 + position[1] ** 2 / 0.09, 1); // on the screen ellipse
    const next = shipOrbitFrame(a + 1e-4, 0.2, 0.3).position.map((v, k) => v - position[k]);
    close(dot(next, heading) / len(next), 1, 1e-3);
    assert.ok(up[2] > 0 && up[1] > 0, 'deck tilted towards the viewer');
  }
  assert.ok(shipOrbitFrame(Math.PI / 2, 0.2, 0.3).position[2] < 0, 'far half passes behind');
});

const base = { keepOut: 0.12, shipHalf: 0.06, gap: 0.02, preferred: 0.3 };
const min = base.keepOut + base.shipHalf + base.gap;

test('with open space the orbit is a circle at the preferred radius', () => {
  assert.deepEqual(shipOrbitAxes({ ...base, obstacles: [{ dx: 3, dy: 0, radius: 0.2 }] }), { across: 0.3, upDown: 0.3 });
});

test('a neighbour beside the planet pulls the orbit in so the ship stays clear of it', () => {
  const obstacles = [{ dx: 0.5, dy: 0.1, radius: 0.19 }, { dx: -0.5, dy: 0, radius: 0.2 }, { dx: 0.2, dy: -0.8, radius: 0.33 }];
  const { across, upDown } = shipOrbitAxes({ ...base, obstacles });
  assert.ok(across < 0.3 && across >= min);
  for (const o of obstacles) {
    const room = Math.hypot(o.dx, o.dy) - o.radius - base.shipHalf - base.gap;
    assert.ok(shipOrbitReach(across, upDown, o.dx, o.dy) <= room + 1e-9, 'stops short of every obstacle');
  }
});

test('when a neighbour leaves no room the local planet still wins', () => {
  const { across, upDown } = shipOrbitAxes({ ...base, obstacles: [{ dx: 0.3, dy: 0, radius: 0.2 }] });
  close(across, min);
  assert.equal(upDown, 0.3);
  assert.ok(Math.min(across, upDown) >= min);
});
