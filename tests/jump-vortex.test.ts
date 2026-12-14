import test from 'node:test';
import assert from 'node:assert/strict';
import { vortexLevels } from '../src/menu-ship/jump-vortex.js';

const STAGES = {
  normal: { warpIn: 0.85, hold: 0.35, warpOut: 0.9 },
  quick: { warpIn: 0.3, hold: 0.15, warpOut: 0.45 },
  reduced: { warpIn: 0.25, hold: 0.15, warpOut: 0.3 },
};
const cases = Object.entries(STAGES).map(([name, stages]) => ({ name, stages, reduced: name === 'reduced' }));
const steps = (from: number, to: number, n = 50) => Array.from({ length: n + 1 }, (_, i) => from + (to - from) * i / n);

for (const { name, stages, reduced } of cases) {
  const { warpIn, hold, warpOut } = stages;
  test(`${name}: fully covered from 0.9 × warpIn through the hold`, () => {
    for (const t of steps(0.9 * warpIn, warpIn + hold)) {
      const l = vortexLevels(t, stages, reduced);
      assert.equal(l.covered, 1, `covered at t=${t}`);
      assert.equal(l.burst, 0, `burst at t=${t}`);
    }
  });
  test(`${name}: clear at the start and after the end`, () => {
    const start = vortexLevels(0, stages, reduced);
    assert.equal(start.open, 0);
    assert.equal(start.covered, 0);
    assert.equal(start.bolts, 0);
    for (const t of [warpIn + hold + warpOut, warpIn + hold + warpOut + 0.5]) {
      const l = vortexLevels(t, stages, reduced);
      assert.equal(l.covered, 0);
      assert.equal(l.burst, 1);
      assert.equal(l.bolts, 0);
    }
  });
  test(`${name}: levels stay in 0..1 and the cover grows monotonically during warpIn`, () => {
    let prev = 0;
    for (const t of steps(0, warpIn + hold + warpOut, 200)) {
      const l = vortexLevels(t, stages, reduced);
      for (const v of Object.values(l)) assert.ok(v >= 0 && v <= 1, `level ${v} at t=${t}`);
      if (t <= warpIn) { assert.ok(l.open >= prev); prev = l.open; }
    }
  });
}

test('reduced motion has no bolts', () => {
  for (const t of steps(0, 1, 100)) assert.equal(vortexLevels(t, STAGES.reduced, true).bolts, 0);
});

test('normal: bolts during the hold, none early', () => {
  const s = STAGES.normal;
  assert.equal(vortexLevels(0.3 * s.warpIn, s, false).bolts, 0);
  assert.equal(vortexLevels(s.warpIn + 0.1, s, false).bolts, 1);
  assert.ok(vortexLevels(s.warpIn + s.hold + 0.5 * s.warpOut, s, false).bolts < 0.5);
});
