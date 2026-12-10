import test from 'node:test';
import assert from 'node:assert/strict';
import { sampleLibrary } from '../src/content.ts';
import { deploymentClusters, type ClusterPoint } from '../src/deployment-clusters.ts';
import { ArmyPreview, openingArmy, prepareMission, type CountedSpawn, type PreviewPlacement } from '../src/mission.ts';
import { MAX_SLOPE } from '../src/terrain.ts';

const spacing = { dx: 1, dz: 1, maxSlope: MAX_SLOPE };
/** A w x h block of soldiers on cell centres, its corner at cell (x, z). */
const block = (x: number, z: number, w: number, h: number, y = 0) => {
  const points: ClusterPoint[] = [];
  for (let i = 0; i < w; i++) for (let j = 0; j < h; j++) points.push({ x: x + i + .5, y, z: z + j + .5 });
  return points;
};
const clusters = (...groups: ClusterPoint[][]) => deploymentClusters(groups.map((soldiers, key) => ({ key, soldiers })), spacing);
const keys = (result: ReturnType<typeof clusters>) => result.map(cluster => cluster.keys);

test('isolated placements keep their own clusters', () => {
  const result = clusters(block(0, 0, 2, 2), block(10, 0, 2, 2));
  assert.deepEqual(keys(result), [[0], [1]]);
  assert.deepEqual(result.map(c => c.soldiers), [4, 4]);
  assert.deepEqual(result[0].center, { x: 1, y: 0, z: 1 });
});

test('touching placements share one cluster; a row of empty cells keeps them apart', () => {
  assert.deepEqual(keys(clusters(block(0, 0, 2, 2), block(2, 0, 2, 2))), [[0, 1]], 'Orthogonal neighbours join.');
  assert.deepEqual(keys(clusters(block(0, 0, 2, 2), block(3, 0, 2, 2))), [[0], [1]], 'One empty column separates.');
  assert.deepEqual(keys(clusters(block(0, 0, 2, 2), block(0, 3, 2, 2))), [[0], [1]], 'One empty row separates.');
});

test('diagonal neighbours join, diagonal gaps do not', () => {
  assert.deepEqual(keys(clusters(block(0, 0, 1, 1), block(1, 1, 1, 1))), [[0, 1]]);
  assert.deepEqual(keys(clusters(block(0, 0, 1, 1), block(2, 2, 1, 1))), [[0], [1]]);
  // Floating-point positions within the tolerance still count as neighbours.
  assert.deepEqual(keys(clusters([{ x: .5, y: 0, z: .5 }], [{ x: 1.5 + 1e-6, y: 0, z: 1.5 - 1e-6 }])), [[0, 1]]);
});

test('repeated placements at one point join', () => {
  // The second tap fills cells around the first group.
  assert.deepEqual(keys(clusters(block(0, 0, 2, 2), [...block(-1, -1, 4, 1), ...block(-1, 2, 4, 1)])), [[0, 1]]);
});

test('a bridging placement joins every cluster it touches, including indirectly', () => {
  const result = clusters(block(0, 0, 2, 2), block(10, 0, 2, 2), block(20, 0, 2, 2), block(2, 0, 8, 1), block(30, 0, 1, 1), block(12, 0, 8, 1));
  assert.deepEqual(keys(result), [[0, 1, 2, 3, 5], [4]]);
  assert.equal(result[0].soldiers, 4 * 3 + 8 * 2);
});

test('the center weighs every soldier equally across unequal placements', () => {
  const big = block(0, 0, 3, 3), small = block(3, 1, 1, 1);
  const [cluster] = clusters(big, small), all = [...big, ...small];
  assert.equal(cluster.soldiers, 10);
  assert.ok(Math.abs(cluster.center.x - all.reduce((s, p) => s + p.x, 0) / 10) < 1e-9);
  assert.ok(Math.abs(cluster.center.z - all.reduce((s, p) => s + p.z, 0) / 10) < 1e-9);
  assert.notEqual(cluster.center.x, (1.5 + 3.5) / 2, 'Not the mean of the placement centers.');
});

test('vertically separated surfaces do not merge', () => {
  assert.deepEqual(keys(clusters(block(0, 0, 2, 2, 0), block(2, 0, 2, 2, 6))), [[0], [1]], 'A ledge above is separate.');
  assert.deepEqual(keys(clusters(block(0, 0, 2, 2, 0), block(2, 0, 2, 2, .8))), [[0, 1]], 'A walkable slope joins.');
});

test('a placement without soldiers is its own cluster at its anchor', () => {
  const result = deploymentClusters([{ key: 'a', soldiers: block(0, 0, 1, 1) }, { key: 'b', soldiers: [], anchor: { x: .5, y: 0, z: .5 } }], spacing);
  assert.deepEqual(result.map(c => [c.keys, c.soldiers, c.center]), [[['a'], 1, { x: 1 / 2, y: 0, z: 1 / 2 }], [['b'], 0, { x: .5, y: 0, z: .5 }]]);
});

const level = { ...sampleLibrary().levels[0], spawnMode: 'free' as const };
const world = (p: { x: number; z: number }) => ({ x: (p.x / 50 - 1) * level.width / 2, z: (p.z / 50 - 1) * level.length / 2, y: 0 });
const view = (preview: ArmyPreview) => preview.placements.map(p => ({ kind: p.kind, index: p.index, ids: p.simIds.map(id => preview.records.get(id)!.id) }));
const previewClusters = (preview: ArmyPreview) => {
  const { sim } = preview.mission;
  return deploymentClusters(preview.placements.map(key => ({ key, soldiers: key.simIds.map(id => { const i = sim.byId.get(id)!; return { x: sim.x[i], y: sim.y[i], z: sim.z[i] }; }) })),
    { dx: sim.terrain.dx, dz: sim.terrain.dz, maxSlope: MAX_SLOPE }).map(c => ({ keys: c.keys.map((k: PreviewPlacement) => k.index), soldiers: c.soldiers, center: c.center }));
};

test('preview placements map each zone to its soldiers through taps, rebuilds, rollback, restore and clearing', () => {
  const army = openingArmy({ ...level.testArmy, count: 30, trucks: 0 }, level.seed);
  const preview = new ArmyPreview(prepareMission(level), army), spawn: CountedSpawn = { counts: [], zones: [] };
  preview.show(spawn);
  assert.deepEqual(preview.placements, []);
  const here = world(level.spawn), far = { ...here, x: here.x + 25 };
  const add = (zone: ReturnType<ArmyPreview["placeTapGroup"]>) => { assert.notEqual(typeof zone, "string", String(zone)); if (typeof zone !== 'string') spawn.zones.push(zone); };
  add(preview.placeIdentifiedGroup(spawn, far, [30, 29, 28], 'alpha'));
  add(preview.placeTapGroup(spawn, here));
  add(preview.placeTapGroup(spawn, here));
  const incremental = view(preview);
  assert.deepEqual(incremental.map(p => [p.kind, p.index, p.ids.length]), [['zone', 0, 3], ['zone', 1, 5], ['zone', 2, 5]]);
  assert.deepEqual(incremental[0].ids, [30, 29, 28]);
  assert.equal(new Set(preview.placements.flatMap(p => p.simIds)).size, 13, 'Simulation IDs belong to one placement each.');
  const clustersBefore = previewClusters(preview);
  assert.deepEqual(clustersBefore.map(c => [c.keys, c.soldiers]), [[[0], 3], [[1, 2], 10]], 'Repeated taps join; the far squad stays separate.');

  // A failed squad placement rolls back to the same membership.
  assert.equal(typeof preview.placeIdentifiedGroup(spawn, world(level.groups[0].position), [27, 26], 'beta'), 'string');
  assert.deepEqual(view(preview).map(p => p.ids.length), [3, 5, 5]);

  // Full rebuild and a checkpoint restore (a fresh preview of the saved plan) keep membership and centers.
  preview.show(spawn);
  const rebuilt = previewClusters(preview);
  assert.deepEqual(rebuilt.map(c => [c.keys, c.soldiers]), clustersBefore.map(c => [c.keys, c.soldiers]));
  const restored = new ArmyPreview(prepareMission(level), army); restored.show(structuredClone(spawn));
  assert.deepEqual(view(restored).map(p => [p.kind, p.index, p.ids.length]), incremental.map(p => [p.kind, p.index, p.ids.length]));
  assert.deepEqual(view(restored)[0].ids, [30, 29, 28]);
  const again = previewClusters(restored);
  assert.deepEqual(again.map(c => [c.keys, c.soldiers]), rebuilt.map(c => [c.keys, c.soldiers]));
  again.forEach((c, i) => { assert.ok(Math.abs(c.center.x - rebuilt[i].center.x) < 1e-9 && Math.abs(c.center.z - rebuilt[i].center.z) < 1e-9); });

  preview.clear();
  assert.deepEqual(preview.placements, []);
});

test('preview placements include populated preset starting positions', () => {
  const fixed = { ...level, spawnMode: 'fixed' as const }, army = openingArmy({ ...level.testArmy, count: 12, trucks: 0 }, level.seed);
  const preview = new ArmyPreview(prepareMission(fixed), army);
  preview.show({ counts: [6], zones: [] });
  assert.deepEqual(preview.placements.map(p => [p.kind, p.index, p.simIds.length]), [['start', 0, 6]]);
  preview.show({ counts: [0], zones: [] });
  assert.deepEqual(preview.placements, []);
});
