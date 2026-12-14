import assert from 'node:assert/strict';
import test from 'node:test';
import { initialCampaign, changeSquads, decodeCampaign } from '../src/campaign.ts';
import { assignSquadEquipment, squadEquipmentPreview, duplicateSquad } from '../src/squad-management.ts';
import { WEAPON_ID } from '../src/config.ts';
import { JUMPJET_BIT } from '../src/equipment.ts';
const sniper = 1 << WEAPON_ID.sniper, rifle = 1 << WEAPON_ID.rifle;
function fixture() {
  let save = initialCampaign();
  save = changeSquads(save, { type: 'create', id: 'a', name: 'Alpha', leader: 1 });
  save = changeSquads(save, { type: 'add', id: 'a', soldiers: [2, 3, 4] });
  save.army.credits = 1000;
  return save;
}
test('explicit recipients preserve same-soldier overlap and disjoint selections', () => {
  let save = fixture(); const before = JSON.stringify(save);
  save = assignSquadEquipment(save, { type: 'give-equipment', id: 'a', item: 'sniper', soldiers: [1, 2] });
  save = assignSquadEquipment(save, { type: 'give-equipment', id: 'a', item: 'jumpjets', soldiers: [1, 2] });
  assert.deepEqual(save.army.soldiers.filter(s => s.inventory & sniper).map(s => s.id), [1, 2]);
  assert.deepEqual(save.army.soldiers.filter(s => s.inventory & JUMPJET_BIT).map(s => s.id), [1, 2]);
  save = assignSquadEquipment(save, { type: 'remove-equipment', id: 'a', item: 'jumpjets', soldiers: [1, 2] });
  save = assignSquadEquipment(save, { type: 'give-equipment', id: 'a', item: 'jumpjets', soldiers: [3, 4] });
  assert.deepEqual(save.army.soldiers.filter(s => s.inventory & JUMPJET_BIT).map(s => s.id), [3, 4]);
  assert.equal(save.army.credits, 930);
  assert.equal(JSON.stringify(fixture()), before, 'source fixture remains unchanged');
});
test('partial purchases use stable squad order, leave unfunded soldiers unchanged, and spend stock first', () => {
  const save = fixture(); save.army.credits = 10; save.equipmentStock = { sniper: 1 };
  const preview = squadEquipmentPreview(save, 'a', [4, 3, 2, 1], 'sniper');
  assert.deepEqual(preview.offered, [1, 2]); assert.deepEqual(preview.unfunded, [3, 4]);
  assert.equal(preview.fromStock, 1); assert.equal(preview.bought, 1); assert.equal(preview.cost, 10);
  const next = assignSquadEquipment(save, { type: 'give-equipment', id: 'a', item: 'sniper', soldiers: [4, 3, 2, 1] });
  assert.equal(next.army.credits, 0); assert.equal(next.equipmentStock?.sniper, 0);
  assert.ok(next.army.soldiers[0].inventory & sniper); assert.equal(next.army.soldiers[2].inventory, rifle);
  assert.equal(save.army.credits, 10); assert.equal(save.equipmentStock.sniper, 1);
});
test('already-owned items are never charged twice; Select owners identifies exact recipients', () => {
  let save = fixture();
  save = assignSquadEquipment(save, { type: 'give-equipment', id: 'a', item: 'sniper', soldiers: [1, 3] });
  const preview = squadEquipmentPreview(save, 'a', [1, 2, 3], 'sniper');
  assert.deepEqual(preview.owners, [1, 3]); assert.equal(preview.owned, 2); assert.equal(preview.cost, 10);
  save = assignSquadEquipment(save, { type: 'give-equipment', id: 'a', item: 'sniper', soldiers: [1, 3] });
  assert.equal(save.army.credits, 980);
});
test('removing gear preserves credits and other equipment; stock can be reused in another squad', () => {
  let save = fixture();
  save = assignSquadEquipment(save, { type: 'give-equipment', id: 'a', item: 'sniper', soldiers: [1, 2] });
  const credits = save.army.credits;
  save = assignSquadEquipment(save, { type: 'remove-equipment', id: 'a', item: 'sniper', soldiers: [1, 2, 3] });
  assert.equal(save.equipmentStock?.sniper, 2); assert.equal(save.army.credits, credits);
  assert.equal(save.army.soldiers[0].inventory, rifle);
  save = changeSquads(save, { type: 'create', id: 'b', name: 'Beta', leader: 5 });
  save.army.credits = 0;
  save = assignSquadEquipment(save, { type: 'give-equipment', id: 'b', item: 'sniper', soldiers: [5] });
  assert.equal(save.equipmentStock?.sniper, 1); assert.equal(save.army.credits, 0); assert.ok(save.army.soldiers[4].inventory & sniper);
});
test('empty, duplicate, outsider and unavailable-item commands cannot change or charge the army', () => {
  const save = fixture(), before = JSON.stringify(save);
  for (const soldiers of [[], [1, 1], [1, 5], [999]]) assert.throws(() => assignSquadEquipment(save, { type: 'give-equipment', id: 'a', item: 'sniper', soldiers }));
  assert.throws(() => assignSquadEquipment(save, { type: 'give-equipment', id: 'a', item: 'rifle', soldiers: [1] }));
  assert.throws(() => assignSquadEquipment(save, { type: 'give-equipment', id: 'missing', item: 'sniper', soldiers: [1] }));
  assert.equal(JSON.stringify(save), before);
});
test('no credits still permits assigning stocked items and reports every other recipient as unfunded', () => {
  const save = fixture(); save.army.credits = 0; save.equipmentStock = { jumpjets: 1 };
  const preview = squadEquipmentPreview(save, 'a', [1, 2, 3, 4], 'jumpjets');
  assert.equal(preview.cost, 0); assert.deepEqual(preview.offered, [1]); assert.deepEqual(preview.unfunded, [2, 3, 4]);
  assert.equal(squadEquipmentPreview(save, 'a', [1], 'rocket').offered.length, 0);
});
test('equipment edits round-trip and duplication copies the exact purchased recipient pattern', () => {
  let save = fixture();
  save = assignSquadEquipment(save, { type: 'give-equipment', id: 'a', item: 'sniper', soldiers: [1, 2] });
  save = assignSquadEquipment(save, { type: 'give-equipment', id: 'a', item: 'jumpjets', soldiers: [1, 2] });
  save = duplicateSquad(save, 'a', 'copy'); save.revision = 1; save.operation = 'test';
  const decoded = decodeCampaign(JSON.stringify(save)), members = decoded.squads[1].members;
  assert.ok(decoded.army.soldiers.find(s => s.id === members[0])!.inventory & sniper);
  assert.ok(decoded.army.soldiers.find(s => s.id === members[0])!.inventory & JUMPJET_BIT);
  assert.equal(decoded.army.soldiers.find(s => s.id === members[2])!.inventory, rifle);
});
