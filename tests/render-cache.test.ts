import test from 'node:test';
import assert from 'node:assert/strict';
import { BoxGeometry, Color, InstancedMesh, MeshBasicMaterial } from 'three';
import { GroundRenderCache, InstanceColorCache } from '../src/render-cache.ts';
import { Terrain } from '../src/terrain.ts';

test('instance colors upload only when changed and follow compaction and weapon changes', () => {
  const mesh = new InstancedMesh(new BoxGeometry(), new MeshBasicMaterial(), 4);
  const cache = new InstanceColorCache(mesh, 4), green = new Color('#75ff32'), red = new Color('#ff352b');
  cache.set(0, 0, green); cache.set(1, 1, red); cache.upload();
  const attribute = mesh.instanceColor!, version = attribute.version;
  cache.set(0, 0, green); cache.set(1, 1, red); cache.upload();
  assert.equal(attribute.version, version, 'unchanged colors do not request another GPU upload');
  cache.set(0, 1, red); cache.upload();
  assert.equal(attribute.version, version + 1);
  assert.deepEqual(Array.from(attribute.array.slice(0, 3)), [red.r, red.g, red.b].map(Math.fround));
  // NO_WEAPON is a legitimate first key; it must not collide with an uninitialized cache entry.
  cache.set(2, 255, green); cache.upload();
  assert.deepEqual(Array.from(attribute.array.slice(6, 9)), [green.r, green.g, green.b].map(Math.fround));
  mesh.geometry.dispose(); (mesh.material as MeshBasicMaterial).dispose(); mesh.dispose();
});

test('ground samples are reused only at the same position and invalidated on a rebuild or new terrain', () => {
  const terrain = Terrain.flat(), cache = new GroundRenderCache(2);
  const heightAt = terrain.heightAt.bind(terrain); let reads = 0;
  terrain.heightAt = (x, z) => { reads++; return heightAt(x, z); };
  cache.begin(terrain); cache.sample(0, 1, 2); const firstReads = reads;
  cache.begin(terrain); cache.sample(0, 1, 2);
  assert.equal(reads, firstReads, 'stationary rendering reuses the actual support sample');
  cache.sample(0, 1.5, 2); assert.ok(reads > firstReads, 'movement refreshes support');
  terrain.heights.fill(3); terrain.rebuild();
  cache.begin(terrain); cache.sample(0, 1.5, 2); assert.equal(cache.height[0], 3);
  const next = Terrain.flat(); next.heights.fill(7); next.rebuild();
  cache.begin(next); cache.sample(0, 1.5, 2); assert.equal(cache.height[0], 7);
});

test('cached support and shadow tilt match the sampled sloped terrain', () => {
  const terrain = Terrain.flat(8, 8), cache = new GroundRenderCache(1);
  for (let row = 0; row <= terrain.rows; row++) for (let col = 0; col <= terrain.columns; col++) {
    const x = -8 + col * terrain.dx, z = -8 + row * terrain.dz;
    terrain.heights[row * (terrain.columns + 1) + col] = 2 + 0.2 * x + 0.3 * z;
  }
  terrain.rebuild(); cache.begin(terrain); cache.sample(0, 0.17, 0.29);
  const x = 0.17, z = 0.29;
  assert.equal(cache.height[0], terrain.heightAt(x, z));
  assert.equal(cache.tiltX[0], -Math.PI / 2 + Math.atan((terrain.heightAt(x, z + .12) - terrain.heightAt(x, z - .12)) / .24));
  assert.equal(cache.tiltY[0], -Math.atan((terrain.heightAt(x + .12, z) - terrain.heightAt(x - .12, z)) / .24));
});
