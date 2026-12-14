import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ReticleScheduler, squigglePath, RETICLE_MIN_WAIT, RETICLE_MAX_WAIT,
  RETICLE_IN_MS, RETICLE_HOLD_MS, RETICLE_OUT_MS,
} from '../src/menu-ship/planet-reticle.ts';

const cycle = RETICLE_IN_MS + RETICLE_HOLD_MS + RETICLE_OUT_MS;

test('planets start at different times and can be visible together', () => {
  const delays = [0, 0.999999];
  const random = () => delays.shift()!;
  const near = new ReticleScheduler(random), far = new ReticleScheduler(random);
  near.step(0);
  far.step(0);
  assert.equal(near.step(RETICLE_MIN_WAIT).phase, 'in');
  assert.equal(far.step(RETICLE_MIN_WAIT).phase, 'idle');
  const overlap = RETICLE_MAX_WAIT + RETICLE_IN_MS;
  assert.equal(near.step(overlap).phase, 'hold');
  assert.equal(far.step(overlap).phase, 'hold');
});

test('rolls a fresh wait after each flicker cycle', () => {
  const delays = [0, 0.999999, 0];
  const s = new ReticleScheduler(() => delays.shift() ?? 0);
  s.step(0);
  let start = 0;
  for (const wait of [RETICLE_MIN_WAIT, RETICLE_MAX_WAIT, RETICLE_MIN_WAIT]) {
    assert.equal(s.step(start + wait - 1).phase, 'idle');
    assert.equal(s.step(start + wait).phase, 'in');
    start += wait + cycle;
    assert.equal(s.step(start).phase, 'idle');
  }
});

test('a reticle is visible most of the time, even at the longest wait', () => {
  const s = new ReticleScheduler(() => 0.999999);
  let visible = 0;
  for (let t = 0; t < 20_000; t += 10) {
    if (s.step(t).opacity > 0) visible += 10;
  }
  assert.ok(visible > 10_000);
});

test('phases and opacity over time', () => {
  const s = new ReticleScheduler(() => 0);
  s.step(0);
  const t0 = RETICLE_MIN_WAIT;
  assert.deepEqual(
    [0, 40, 80, 120].map((d) => s.step(t0 + d).opacity),
    [0, 0.8, 0.2, 1],
  );
  assert.equal(s.step(t0 + RETICLE_IN_MS).phase, 'hold');
  assert.equal(s.step(t0 + RETICLE_IN_MS + RETICLE_HOLD_MS - 1).opacity, 1);
  const out = s.step(t0 + cycle - RETICLE_OUT_MS / 2);
  assert.equal(out.phase, 'out');
  assert.ok(out.opacity < 1);
  assert.equal(out.smooth, 0.5);
  assert.equal(s.step(t0 + cycle).phase, 'idle');
});

test('a reset starts a new wait when updates resume', () => {
  const s = new ReticleScheduler(() => 0);
  s.step(0);
  assert.equal(s.step(RETICLE_MIN_WAIT + 10).phase, 'in');
  s.reset();
  const resume = 10_000;
  assert.equal(s.step(resume).phase, 'idle');
  assert.equal(s.step(resume + RETICLE_MIN_WAIT - 1).phase, 'idle');
  assert.equal(s.step(resume + RETICLE_MIN_WAIT).phase, 'in');
});

test('squiggle is stable per planet id', () => {
  const a = squigglePath('zenobia');
  assert.deepEqual(a, squigglePath('zenobia'));
  assert.notEqual(a.d, squigglePath('mars').d);
  assert.ok(a.width >= 36 && a.width <= 60);
});
