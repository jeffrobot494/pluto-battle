import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { parseLibrary } from '../src/content.ts';
import { levelTerrain, startPositions } from '../src/mission.ts';
import { addTerrainWorld } from '../src/terrain-renderer.ts';
import type { Terrain } from '../src/terrain.ts';

const RAW = readFileSync(new URL('../content/library.json', import.meta.url), 'utf8');
const LIBRARY = parseLibrary(RAW);
const EPSILON = '1403785823-667967081-513658031-2602943539';
const detail = () => ({ texture: new THREE.Texture(), strength: { value: 0 } });
const build = (terrain: Terrain) => { const world = new THREE.Group(); addTerrainWorld(world, terrain, detail()); world.updateMatrixWorld(true); return world; };

test('only Epsilon IV asks for the mining-outpost scenery, and the library rejects unknown scenery', () => {
  assert.deepEqual(LIBRARY.levels.filter(l => l.scenery).map(l => [l.id, l.scenery]), [[EPSILON, 'mining']]);
  const data = JSON.parse(RAW);
  data.levels.find((l: { id: string }) => l.id === EPSILON).scenery = 'volcano';
  assert.throws(() => parseLibrary(JSON.stringify(data)));
});

test('mining scenery dresses only the mining level; other terraces maps keep their bare skirt', () => {
  for (const level of LIBRARY.levels) {
    const { terrain } = levelTerrain(level), world = build(terrain);
    const mining = !!world.getObjectByName('mining-scenery'), sand = !!world.getObjectByName('sand-scenery');
    assert.equal(terrain.scenery, level.scenery ?? null, level.name);
    assert.equal(mining, level.id === EPSILON, `${level.name} mining`);
    if (level.id === EPSILON) assert.ok(sand, 'Epsilon IV sits in the sandy basin');
    else if (level.terrain === 'terraces') assert.ok(!sand, `${level.name} unchanged`);
  }
});

test('the mining dressing is render-only: terrain, cover, rocks and deployment are identical without it', () => {
  const level = LIBRARY.levels.find(l => l.id === EPSILON)!, bare = { ...level, scenery: undefined };
  const snapshot = (l: typeof level) => {
    const { terrain } = levelTerrain(l);
    return JSON.stringify({
      heights: Array.from(terrain.heights), rocks: terrain.rocks,
      cover: terrain.cover.objects.map(o => [o.id, o.kind, o.x, o.z, o.angle, o.pieces]), anchors: terrain.cover.anchors,
      ramps: terrain.ramps, start: startPositions(l),
    });
  };
  assert.equal(snapshot(level), snapshot(bare));
});

test('mining dressing stays outside the battlefield, is batched, and is fully disposed', () => {
  const level = LIBRARY.levels.find(l => l.id === EPSILON)!, { terrain } = levelTerrain(level), world = build(terrain);
  const group = world.getObjectByName('mining-scenery')!;
  const meshes: THREE.Mesh[] = []; group.traverse(o => { if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh); });
  assert.ok(meshes.length <= 4, `${meshes.length} draws`);
  for (const mesh of meshes) {
    // Dust vertices are placed in the shader around their source points.
    const attribute = mesh.geometry.getAttribute(mesh.name === 'mining-dust' ? 'dustCenter' : 'position');
    assert.ok(attribute.count > 0, mesh.name);
    for (let i = 0; i < attribute.count; i++) {
      const x = attribute.getX(i), z = attribute.getZ(i);
      assert.ok(Math.abs(x) > terrain.halfWidth || Math.abs(z) > terrain.halfDepth, `${mesh.name} vertex ${i} at ${x}, ${z} is inside the battlefield`);
    }
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const material of materials) assert.ok(!(material as THREE.MeshBasicMaterial).map, 'no textures to leak');
  }
  // Sand keeps off the ground the outpost took.
  const reserved = group.userData.reserved as { x: number; z: number; radius: number }[];
  for (const p of world.getObjectByName('sand-scenery')!.userData.placements as { x: number; z: number; radius: number }[]) {
    for (const r of reserved) assert.ok(Math.hypot(p.x - r.x, p.z - r.z) > r.radius + p.radius - 1e-9, `${p.kind} on reserved ground`);
  }
  // The renderer's world teardown (renderer.ts, on a new map and on exit) releases every geometry and material.
  let disposed = 0, total = 0;
  const geometries = new Set<THREE.BufferGeometry>(), materials = new Set<THREE.Material>();
  world.traverse(o => { const m = o as THREE.Mesh; if (m.geometry) geometries.add(m.geometry); if (m.material) for (const x of Array.isArray(m.material) ? m.material : [m.material]) materials.add(x); });
  for (const item of [...geometries, ...materials]) { total++; item.addEventListener('dispose', () => disposed++); }
  world.traverse(object => { const mesh = object as THREE.InstancedMesh; if (mesh.isInstancedMesh) mesh.dispose(); mesh.geometry?.dispose(); if (mesh.material) for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) m.dispose(); });
  assert.equal(disposed, total);
  for (const mesh of meshes) assert.ok(geometries.has(mesh.geometry));
});

test('mining dressing is seeded: the same map always gets the same layout', () => {
  const level = LIBRARY.levels.find(l => l.id === EPSILON)!, { terrain } = levelTerrain(level);
  const layout = () => Array.from((build(terrain).getObjectByName('mining-props') as THREE.Mesh).geometry.getAttribute('position').array);
  assert.deepEqual(layout(), layout());
});
