import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { sampleLibrary, parseLibrary } from '../src/content.ts';
import { ArmyPreview, deployArmy, openingArmy, prepareMission, type CountedSpawn } from '../src/mission.ts';
import { initialCampaign, decodeCampaign, setPlacement } from '../src/campaign.ts';
import { defaultGameSettings } from '../src/game-settings.ts';
import { JUMPJET_BIT } from '../src/equipment.ts';

for (const mode of ['free', 'fixed', 'choice'] as const) test(`squad IDs and gear survive preview, placement and reserves in ${mode} deployment`, () => {
  const { levels: [first, second] } = sampleLibrary(), level = mode === 'choice' ? second : { ...first, spawnMode: mode };
  const army = openingArmy({ ...level.testArmy, count: 12, trucks: 0 }, level.seed);
  army.soldiers[10].inventory = (1 << 2) | JUMPJET_BIT;
  const prepared = prepareMission(level), preview = new ArmyPreview(prepared, army);
  const spawn: CountedSpawn = { counts: mode === 'free' ? [] : mode === 'fixed' ? [0] : level.zones.map(() => 0), zones: [] };
  preview.show(spawn);
  const center = mode === 'choice' ? level.zones[0] : level.spawn;
  const point = { x: (center.x / 50 - 1) * level.width / 2, z: (center.z / 50 - 1) * level.length / 2, y: 0 };
  const group = preview.placeIdentifiedGroup(spawn, point, [11, 9, 7], 'alpha');
  assert.notEqual(typeof group, 'string'); if (typeof group === 'string') return;
  spawn.zones.push(group);
  assert.deepEqual([...preview.records.values()].map(s => s.id), [11, 9, 7]);
  const positions = [...preview.records].map(([id, s]) => { const i = prepared.sim.byId.get(id)!; return [s.id, prepared.sim.x[i], prepared.sim.z[i]]; });
  const live = deployArmy(prepareMission(level), army, spawn);
  assert.deepEqual([...live.soldiers.values()].map(s => s.id), [11, 9, 7]);
  assert.deepEqual([...live.soldiers].map(([id, s]) => { const i = live.sim.byId.get(id)!; return [s.id, live.sim.x[i], live.sim.z[i]]; }), positions);
  assert.equal(live.sim.inventory[live.sim.byId.get([...live.soldiers.keys()][0])!], army.soldiers[10].inventory);
  assert.equal(live.reserve.soldiers.length, 9);
  assert.ok(live.reserve.soldiers.every(s => ![11, 9, 7].includes(s.id)));
  assert.deepEqual([...deployArmy(prepareMission(level), army, structuredClone(spawn)).soldiers.values()].map(s => s.id), [11, 9, 7], 'Serialized spawn is sufficient for replay.');
});
test('mixed loose troops and multiple squads have no repeated identities; removing a squad frees its members', () => {
  const level = { ...sampleLibrary().levels[0], spawnMode: 'free' as const }, army = openingArmy({ ...level.testArmy, count: 20, trucks: 0 }, level.seed);
  const preview = new ArmyPreview(prepareMission(level), army), spawn: CountedSpawn = { counts: [], zones: [] };
  preview.show(spawn);
  const point = { x: (level.spawn.x / 50 - 1) * level.width / 2, z: (level.spawn.z / 50 - 1) * level.length / 2, y: 0 };
  for (const [id, members] of [['a', [20, 18]], ['b', [19, 17]]] as const) {
    const zone = preview.placeIdentifiedGroup(spawn, point, [...members], id); assert.notEqual(typeof zone, 'string');
    if (typeof zone !== 'string') spawn.zones.push(zone);
  }
  const loose = preview.placeTapGroup(spawn, point); assert.notEqual(typeof loose, 'string');
  if (typeof loose !== 'string') spawn.zones.push(loose);
  const live = deployArmy(prepareMission(level), army, spawn);
  assert.equal(new Set([...live.soldiers.values()].map(s => s.id)).size, live.soldiers.size);
  assert.deepEqual([...live.soldiers.values()].slice(0, 4).map(s => s.id), [20, 18, 19, 17]);
  assert.equal(typeof preview.placeIdentifiedGroup(spawn, point, [20, 18], 'a'), 'string');
  spawn.zones.splice(0, 1); preview.show(spawn);
  assert.ok(![...preview.records.values()].some(s => [20, 18].includes(s.id)));
  const again = preview.placeIdentifiedGroup(spawn, point, [20, 18], 'a'); assert.notEqual(typeof again, 'string');
});
test('illegal or crowded squad placement is atomic and does not change existing groups', () => {
  const level = { ...sampleLibrary().levels[0], spawnMode: 'free' as const }, army = openingArmy({ ...level.testArmy, count: 12, trucks: 0 }, level.seed);
  const preview = new ArmyPreview(prepareMission(level), army), spawn: CountedSpawn = { counts: [], zones: [] }; preview.show(spawn);
  const enemy = level.groups[0].position, forbidden = { x: (enemy.x / 50 - 1) * level.width / 2, z: (enemy.z / 50 - 1) * level.length / 2, y: 0 };
  assert.equal(typeof preview.placeIdentifiedGroup(spawn, forbidden, [11, 12], 'a'), 'string');
  assert.equal(preview.records.size, 0); assert.equal(spawn.zones.length, 0);
  assert.equal(typeof preview.placeIdentifiedGroup(spawn, null, [11, 12], 'a'), 'string');
  assert.equal(typeof preview.placeIdentifiedGroup(spawn, forbidden, [11, 11], 'a'), 'string');
  const point = { x: (level.spawn.x / 50 - 1) * level.width / 2, z: (level.spawn.z / 50 - 1) * level.length / 2, y: 0 };
  const placed = preview.placeIdentifiedGroup(spawn, point, [1, 2], 'first'); assert.notEqual(typeof placed, 'string');
  if (typeof placed !== 'string') spawn.zones.push(placed);
  const before = [...preview.records], free = preview.freeNodes;
  Object.defineProperty(preview, 'freeNodes', { value: { nodes: free.nodes.slice(0, 2), x: free.x.slice(0, 2), z: free.z.slice(0, 2) } });
  assert.equal(typeof preview.placeIdentifiedGroup(spawn, point, [10, 11, 12], 'crowded'), 'string');
  assert.deepEqual([...preview.records], before, 'A squad that cannot fit leaves existing preview assignments intact.');
});
test('adding an exact squad to an older loose-troop checkpoint keeps the original loose recipients', () => {
  const level = { ...sampleLibrary().levels[0], spawnMode: 'free' as const }, army = openingArmy({ ...level.testArmy, count: 20, trucks: 0 }, level.seed);
  const preview = new ArmyPreview(prepareMission(level), army), spawn: CountedSpawn = { counts: [], zones: [] }; preview.show(spawn);
  const point = { x: (level.spawn.x / 50 - 1) * level.width / 2, z: (level.spawn.z / 50 - 1) * level.length / 2, y: 0 };
  const loose = preview.placeTapGroup(spawn, point); assert.notEqual(typeof loose, 'string'); if (typeof loose !== 'string') spawn.zones.push(loose);
  const previous = [...preview.records.values()].map(s => s.id), members = army.soldiers.filter(s => !previous.includes(s.id)).slice(-3).map(s => s.id);
  const squad = preview.placeIdentifiedGroup(spawn, point, members, 'later'); assert.notEqual(typeof squad, 'string');
  if (typeof squad !== 'string') spawn.zones.push(squad);
  assert.deepEqual([...preview.records.values()].slice(0, previous.length).map(s => s.id), previous);
  assert.deepEqual([...deployArmy(prepareMission(level), army, spawn).soldiers.values()].map(s => s.id), [...previous, ...members]);
});
test('invalid exact rosters are rejected by deployment and saved checkpoints', () => {
  const content = { library: parseLibrary(readFileSync(new URL('./fixtures/campaign-library.json', import.meta.url), 'utf8')), settings: defaultGameSettings() };
  const campaign = content.library.campaigns[0], save = initialCampaign(), mission = { campaignId: campaign.id, levelId: campaign.levels[0] };
  const level = content.library.levels.find(l => l.id === campaign.levels[0])!;
  const zone = { ...level.spawn, radius: 10, count: 2, squadId: 'a', soldierIds: [91, 92] };
  for (const zones of [[{ ...zone, soldierIds: [91, 91] }], [{ ...zone, soldierIds: [91] }], [{ ...zone, soldierIds: [91, 999999] }], [zone, zone]]) {
    const plan = { zone: 0, counts: [], zones };
    assert.throws(() => setPlacement(save, mission, plan));
    assert.throws(() => deployArmy(prepareMission(level), save.army, plan));
  }
  const next = setPlacement(save, mission, { zone: 0, counts: [], zones: [zone] }); next.revision = 1; next.operation = 'placed';
  assert.deepEqual(decodeCampaign(JSON.stringify(next)).deployment!.plan.zones[0].soldierIds, [91, 92]);
});
