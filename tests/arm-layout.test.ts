import assert from 'node:assert/strict';
import test from 'node:test';
import { ARM_MOUNTS, armAnchors, armMount } from '../src/arm-layout.ts';

const xy = (count: number) => armAnchors(count).map(({ x, y }) => [x, y]);

test('arm anchors are laid out by count, not by soldier type', () => {
  assert.deepEqual(xy(0), []);
  assert.deepEqual(xy(1), [[0, 1]]);
  assert.deepEqual(xy(2), [[1, 0], [-1, 0]]);
  assert.deepEqual(xy(3), [[1, -1], [-1, -1], [0, 1]]);
  assert.deepEqual(xy(4), [[1, -1], [-1, -1], [1, 1], [-1, 1]]);
});

test('five or more arms are evenly spaced from the top, on the frame edge', () => {
  for (const count of [5, 6, 7, 8, 12]) {
    const anchors = armAnchors(count);
    assert.equal(anchors.length, count);
    assert.deepEqual([anchors[0].x, anchors[0].y], [0, 1]);
    anchors.forEach(({ x, y }, i) => {
      assert.ok(Math.abs(Math.max(Math.abs(x), Math.abs(y)) - 1) < 1e-9, `anchor ${i} of ${count} is on the edge`);
      const angle = Math.atan2(-y, x) * 180 / Math.PI, want = -90 + i * 360 / count;
      const off = ((angle - want) % 360 + 540) % 360 - 180;
      assert.ok(Math.abs(off) < 1e-6, `anchor ${i} of ${count} at ${angle}°, want ${want}°`);
    });
  }
  assert.deepEqual(xy(8), [[0, 1], [1, 1], [1, 0], [1, -1], [0, -1], [-1, -1], [-1, 0], [-1, 1]]);
});

test('corner anchors keep the four original corner mounts', () => {
  assert.equal(armMount({ x: 1, y: 1 }), ARM_MOUNTS[0]);
  assert.equal(armMount({ x: -1, y: 1 }), ARM_MOUNTS[1]);
  assert.equal(armMount({ x: 1, y: -1 }), ARM_MOUNTS[2]);
  assert.equal(armMount({ x: -1, y: -1 }), ARM_MOUNTS[3]);
});

test('other anchors place a corner arm at the anchor, reaching in toward the centre', () => {
  const top = armMount({ x: 0, y: 1 });
  assert.ok(Math.abs(top.position[0]) < Math.abs(ARM_MOUNTS[0].position[0]) / 2, 'the top arm comes in near the middle');
  assert.ok(top.position[1] > ARM_MOUNTS[2].position[1], 'the top arm is above the bottom ones');
  const right = armMount({ x: 1, y: 0 }), left = armMount({ x: -1, y: 0 });
  assert.ok(right.position[0] < 0 && left.position[0] > 0, 'screen right is model -x');
  assert.equal(right.mirror, false); assert.equal(left.mirror, true);
  for (const mount of [top, right, left, ...armAnchors(7).map(armMount)])
    assert.ok([...mount.position, ...mount.rotation].every(Number.isFinite));
});
