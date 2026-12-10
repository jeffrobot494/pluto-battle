import test from 'node:test';
import assert from 'node:assert/strict';
import { WEAPON_ID } from '../src/config.ts';
import { DEPLOY_CATEGORIES, defaultDeployCategory, deployCategoryOf, soldiersByCategory, unlockedDeployCategories } from '../src/deploy-categories.ts';
import { sampleLibrary } from '../src/content.ts';
import { ArmyPreview, deployArmy, openingArmy, prepareMission, type CountedSpawn } from '../src/mission.ts';
import { JUST_TAP } from '../src/just-tap.ts';

const bit = (...weapons: number[]) => weapons.reduce((mask, weapon) => mask | 1 << weapon, 0);
const { rifle, sniper, rocket, shotgun } = WEAPON_ID;

test('each soldier is exactly one type: rocket launcher over sniper rifle over laser rifle', () => {
  assert.equal(deployCategoryOf(bit(rifle)).id, 'rifle');
  assert.equal(deployCategoryOf(bit(rifle, sniper)).id, 'sniper');
  assert.equal(deployCategoryOf(bit(sniper)).id, 'sniper');
  assert.equal(deployCategoryOf(bit(rifle, rocket)).id, 'rocket');
  assert.equal(deployCategoryOf(bit(rifle, sniper, rocket)).id, 'rocket');
  // No listed weapon: still deployable, as basic infantry.
  assert.equal(deployCategoryOf(bit(shotgun)).id, 'rifle');
  assert.equal(deployCategoryOf(0).id, 'rifle');
});

test('buttons unlock with their weapons, laser rifles always; a locked type\'s soldiers stay deployable', () => {
  assert.deepEqual(unlockedDeployCategories(() => false).map(c => c.id), ['rifle']);
  assert.deepEqual(unlockedDeployCategories(id => id === 'sniper').map(c => c.id), ['rifle', 'sniper']);
  assert.deepEqual(unlockedDeployCategories(() => true).map(c => c.id), ['rifle', 'sniper', 'rocket']);
  const sniperOnly = unlockedDeployCategories(id => id === 'sniper');
  assert.equal(deployCategoryOf(bit(rifle, sniper, rocket), sniperOnly).id, 'sniper');
  assert.equal(deployCategoryOf(bit(rifle, rocket), sniperOnly).id, 'rifle');
});

test('grouping counts every soldier once, in army order', () => {
  const soldiers = [bit(rifle), bit(rifle, sniper), bit(rocket, sniper), bit(rifle), bit(sniper)].map((inventory, id) => ({ id, inventory }));
  const groups = soldiersByCategory(soldiers, DEPLOY_CATEGORIES);
  assert.deepEqual([...groups].map(([id, list]) => [id, list.map(s => s.id)]), [['rifle', [0, 3]], ['sniper', [1, 4]], ['rocket', [2]]]);
  assert.equal([...groups.values()].reduce((sum, list) => sum + list.length, 0), soldiers.length);
});

test('default selection: laser rifles when any are left, else the first type with soldiers, else the first type', () => {
  const counts = (rifle: number, sniper: number, rocket: number) => new Map([['rifle', rifle], ['sniper', sniper], ['rocket', rocket]]);
  assert.equal(defaultDeployCategory(DEPLOY_CATEGORIES, counts(3, 2, 1)), 'rifle');
  assert.equal(defaultDeployCategory(DEPLOY_CATEGORIES, counts(0, 2, 1)), 'sniper');
  assert.equal(defaultDeployCategory(DEPLOY_CATEGORIES, counts(0, 0, 1)), 'rocket');
  assert.equal(defaultDeployCategory(DEPLOY_CATEGORIES, counts(0, 0, 0)), 'rifle');
});

test('tapping one type deploys batches of that type only, without topping up a short batch, and launches with their gear', () => {
  const level = { ...sampleLibrary().levels[0], spawnMode: 'free' as const };
  const army = openingArmy({ ...level.testArmy, count: 20, trucks: 0, walkers: 0 }, level.seed);
  // Seven snipers; the rest laser riflemen.
  army.soldiers.forEach((s, i) => { s.inventory = i % 3 === 1 ? bit(rifle, sniper) : bit(rifle); });
  const snipers = army.soldiers.filter(s => deployCategoryOf(s.inventory).id === 'sniper');
  assert.equal(snipers.length, 7);
  const preview = new ArmyPreview(prepareMission(level), army), spawn: CountedSpawn = { counts: [], zones: [] };
  preview.show(spawn);
  const point = { x: (level.spawn.x / 50 - 1) * level.width / 2, z: (level.spawn.z / 50 - 1) * level.length / 2, y: 0 };
  const left = () => {
    const placed = new Set([...preview.records.values()].map(s => s.id));
    return soldiersByCategory(army.soldiers.filter(s => !placed.has(s.id)), DEPLOY_CATEGORIES).get('sniper')!;
  };
  for (const expected of [5, 2]) {
    const ids = left().slice(0, JUST_TAP.deploymentCount).map(s => s.id);
    const zone = preview.placeIdentifiedGroup(spawn, point, ids, undefined, true);
    assert.notEqual(typeof zone, 'string'); if (typeof zone === 'string') return;
    assert.equal(zone.count, expected);
    spawn.zones.push(zone);
  }
  assert.equal(left().length, 0);
  assert.ok([...preview.records.values()].every(s => deployCategoryOf(s.inventory).id === 'sniper'));
  const live = deployArmy(prepareMission(level), army, structuredClone(spawn));
  assert.deepEqual([...live.soldiers.values()].map(s => s.id).sort((a, b) => a - b), snipers.map(s => s.id));
  for (const [simId, record] of live.soldiers) assert.equal(live.sim.inventory[live.sim.byId.get(simId)!], record.inventory);
  assert.equal(live.reserve.soldiers.length, 13);
  // Taking a group back frees its soldiers for their type again.
  spawn.zones.pop(); preview.show(spawn);
  assert.equal(left().length, 2);
});
