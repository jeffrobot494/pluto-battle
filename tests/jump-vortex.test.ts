import test from 'node:test';
import assert from 'node:assert/strict';
import { JUMP_STAGES, jumpEnd, jumpLevels, jumpPeak } from '../src/menu-ship/jump-vortex.js';

const cases = Object.entries(JUMP_STAGES).map(([name, stages]) => ({ name, stages, reduced: name === 'reduced' }));
const steps = (from: number, to: number, n = 50) => Array.from({ length: n + 1 }, (_, i) => from + (to - from) * i / n);

for (const { name, stages, reduced } of cases) {
  const peak = jumpPeak(stages), end = jumpEnd(stages);
  test(`${name}: the view is fully covered at the peak (the world and the table swap unseen)`, () => {
    assert.equal(jumpLevels(peak, stages, reduced).flash, 1);
  });
  test(`${name}: nothing at the start or after the end`, () => {
    for (const t of [0, end, end + 0.5]) {
      const l = jumpLevels(t, stages, reduced);
      for (const key of ['mouth', 'tunnel', 'bolts', 'flash', 'stretch', 'fov', 'shake', 'ring', 'glow'] as const) assert.equal(l[key], 0, `${key} at t=${t}`);
    }
  });
  test(`${name}: levels stay in range and the disc only grows before the peak`, () => {
    let prev = 0;
    for (const t of steps(0, end, 300)) {
      const l = jumpLevels(t, stages, reduced);
      for (const key of ['mouth', 'mouthFade', 'tunnel', 'bolts', 'flash', 'stretch', 'shake', 'ring', 'glow', 'exit'] as const)
        assert.ok(l[key] >= 0 && l[key] <= 1, `${key} ${l[key]} at t=${t}`);
      assert.ok(Math.abs(l.fov) <= 30, `fov ${l.fov} at t=${t}`);
      if (t <= peak) { assert.ok(l.mouth >= prev); prev = l.mouth; }
    }
  });
}

test('normal: the vortex opens outside, the tunnel hides the world, then the ship comes out', () => {
  const s = JUMP_STAGES.normal, peak = jumpPeak(s);
  const early = jumpLevels(0.5 * s.open, s, false);
  assert.ok(early.mouth > 0 && early.mouth < 0.5 && early.flash === 0, 'a small disc ahead, nothing on screen');
  for (const t of steps(s.open, peak, 20)) assert.equal(jumpLevels(t, s, false).tunnel, 1, `tunnel at t=${t}`);
  const out = jumpLevels(peak + 0.3 * s.out, s, false);
  assert.equal(out.tunnel, 0);
  assert.ok(out.ring > 0 && out.ring < 1, 'the shock ring is on its way out');
  assert.ok(out.flash < 1);
});

test('reduced motion: only a fade', () => {
  for (const t of steps(0, jumpEnd(JUMP_STAGES.reduced), 100)) {
    const l = jumpLevels(t, JUMP_STAGES.reduced, true);
    assert.equal(l.bolts + l.mouth + l.tunnel + l.ring + l.stretch + l.fov + l.shake, 0);
  }
});
