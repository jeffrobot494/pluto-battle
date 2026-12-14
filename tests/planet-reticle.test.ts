import test from 'node:test';
import assert from 'node:assert/strict';
import { ReticleScheduler, squigglePath, RETICLE_MIN_WAIT, RETICLE_MAX_WAIT } from '../src/menu-ship/planet-reticle.ts';

function seeded(seed = 7) {
  let a = seed;
  return () => ((a = (Math.imul(a, 1664525) + 1013904223) >>> 0) / 4294967296);
}

/** Run at 50 ms steps; returns the start times and ids of each hint. */
function run(s: ReticleScheduler, ids: string[], ms: number, from = 0, active = () => true) {
  const starts: { t: number; id: string }[] = [];
  let prev: string | null = null;
  for (let t = from; t <= from + ms; t += 50) {
    const f = s.step(t, ids, active());
    if (f.id !== null && prev === null) starts.push({ t, id: f.id });
    prev = f.id;
  }
  return starts;
}

test('never picks pluto, and never repeats when 2+ eligible', () => {
  const s = new ReticleScheduler(seeded());
  const starts = run(s, ['pluto', 'a', 'b', 'c'], 120_000);
  assert.ok(starts.length > 10);
  assert.ok(starts.every((h) => h.id !== 'pluto'));
  for (let i = 1; i < starts.length; i++) assert.notEqual(starts[i]!.id, starts[i - 1]!.id);
  assert.deepEqual(new Set(run(new ReticleScheduler(seeded()), ['pluto'], 20_000)), new Set());
});

test('a single eligible planet may repeat', () => {
  const starts = run(new ReticleScheduler(seeded()), ['a'], 30_000);
  assert.ok(starts.length >= 2);
});

test('waits 2.5 to 4.5 s between hints', () => {
  for (const r of [0, 0.999999]) {
    const s = new ReticleScheduler(() => r);
    assert.equal(s.step(0, ['a', 'b']).phase, 'idle');
    const wait = r === 0 ? RETICLE_MIN_WAIT : RETICLE_MAX_WAIT;
    assert.equal(s.step(wait - 10, ['a', 'b']).phase, 'idle');
    assert.equal(s.step(wait + 1, ['a', 'b']).phase, 'in');
  }
  const starts = run(new ReticleScheduler(seeded(3)), ['a', 'b', 'c'], 60_000);
  for (let i = 1; i < starts.length; i++) {
    const gap = starts[i]!.t - starts[i - 1]!.t - 1500; // hint lasts 1.5 s
    assert.ok(gap >= RETICLE_MIN_WAIT - 50 && gap <= RETICLE_MAX_WAIT + 100, `gap ${gap}`);
  }
});

test('phases and opacity over time', () => {
  const s = new ReticleScheduler(() => 0);
  s.step(0, ['a', 'b']);
  const t0 = RETICLE_MIN_WAIT;
  assert.deepEqual(
    [0, 40, 80, 120].map((d) => s.step(t0 + d, ['a', 'b']).opacity),
    [0, 0.8, 0.2, 1],
  );
  assert.equal(s.step(t0 + 150, ['a', 'b']).phase, 'hold');
  assert.equal(s.step(t0 + 1000, ['a', 'b']).opacity, 1);
  const out = s.step(t0 + 1400, ['a', 'b']);
  assert.equal(out.phase, 'out');
  assert.ok(out.opacity < 1);
  assert.equal(s.step(t0 + 1500, ['a', 'b']).phase, 'idle');
});

test('pausing hides and restarts the wait', () => {
  const s = new ReticleScheduler(() => 0);
  s.step(0, ['a', 'b']);
  assert.equal(s.step(RETICLE_MIN_WAIT + 10, ['a', 'b']).phase, 'in');
  assert.equal(s.step(RETICLE_MIN_WAIT + 100, ['a', 'b'], false).phase, 'idle');
  const resume = 10_000;
  assert.equal(s.step(resume, ['a', 'b'], true).phase, 'idle');
  assert.equal(s.step(resume + RETICLE_MIN_WAIT - 10, ['a', 'b']).phase, 'idle');
  assert.equal(s.step(resume + RETICLE_MIN_WAIT + 1, ['a', 'b']).phase, 'in');
});

test('no eligible body, or the shown one vanishing, hides it', () => {
  const s = new ReticleScheduler(() => 0);
  s.step(0, ['a', 'b']);
  const f = s.step(RETICLE_MIN_WAIT, ['a', 'b']);
  assert.equal(f.phase, 'in');
  const gone = s.step(RETICLE_MIN_WAIT + 20, ['other']);
  assert.equal(gone.phase, 'idle');
  assert.equal(s.step(RETICLE_MIN_WAIT + 40, []).phase, 'idle');
});

test('squiggle is stable per planet id', () => {
  const a = squigglePath('zenobia');
  assert.deepEqual(a, squigglePath('zenobia'));
  assert.notEqual(a.d, squigglePath('mars').d);
  assert.ok(a.width >= 36 && a.width <= 60);
});
