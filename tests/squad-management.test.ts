import test from 'node:test';
import assert from 'node:assert/strict';
import { initialCampaign, changeSquads, decodeCampaign } from '../src/campaign.ts';
import { WEAPON_ID } from '../src/config.ts';
import { JUMPJET_BIT } from '../src/equipment.ts';
import { duplicateSquad, duplicateSquadPreview } from '../src/squad-management.ts';

const rifle = 1 << WEAPON_ID.rifle, sniper = 1 << WEAPON_ID.sniper, rocket = 1 << WEAPON_ID.rocket;
function fixture() {
  const initial = initialCampaign();
  initial.army.soldiers = Array.from({ length: 8 }, (_, i) => ({ id: i + 1, name: `Troop${i + 1}`, level: 1, inventory: rifle }));
  initial.nextSoldier = 9; initial.army.credits = 1000;
  let save = changeSquads(initial, { type: 'create', id: 'a', name: 'Alpha', leader: 2 });
  save = changeSquads(save, { type: 'add', id: 'a', soldiers: [1] });
  save.army.soldiers[0].inventory |= sniper | JUMPJET_BIT;
  save.army.soldiers[1].inventory |= rocket;
  return save;
}
test('duplicate preserves exact equipment overlap and leader position, and charges only the copy', () => {
  const save = fixture(), before = JSON.stringify(save);
  const preview = duplicateSquadPreview(save, 'a');
  assert.equal(preview.cost, 100);
  const next = duplicateSquad(save, 'a', 'b'), copy = next.squads[1];
  assert.deepEqual(copy.members, [3, 4]);
  assert.equal(copy.leader, 3);
  assert.equal(next.army.soldiers[2].inventory, rifle | rocket);
  assert.equal(next.army.soldiers[3].inventory, rifle | sniper | JUMPJET_BIT);
  assert.equal(next.army.credits, 900);
  assert.equal(JSON.stringify(save), before);
  const another = duplicateSquad(next, 'b', 'c');
  assert.equal(another.squads[2].name, 'Alpha copy 2');
});
test('unaffordable copies get the full headcount and no extra gear, without discarding recruits’ purchases', () => {
  const save = fixture(); save.army.credits = 0;
  save.army.soldiers[2].inventory |= sniper;
  const preview = duplicateSquadPreview(save, 'a');
  assert.equal(preview.affordable, false); assert.equal(preview.cost, 0);
  const next = duplicateSquad(save, 'a', 'b');
  assert.equal(next.squads[1].members.length, 2);
  assert.equal(next.army.credits, 0);
  assert.equal(next.army.soldiers[2].inventory, rifle);
  assert.equal(next.army.soldiers[3].inventory, rifle);
  assert.equal(next.equipmentStock?.sniper, 1);
  assert.equal(next.army.soldiers[0].inventory, save.army.soldiers[0].inventory);
});
test('duplicate reuses returned and stocked gear before buying, including exact-credit affordability', () => {
  const save = fixture();
  save.army.soldiers[2].inventory |= sniper; // Source position 0 wants a rocket, not a sniper.
  save.equipmentStock = { rocket: 1, jumpjets: 1 };
  save.army.credits = 0;
  assert.equal(duplicateSquadPreview(save, 'a').affordable, true);
  const next = duplicateSquad(save, 'a', 'b');
  assert.equal(next.army.credits, 0);
  assert.equal(next.equipmentStock?.sniper, 0);
  assert.equal(next.equipmentStock?.rocket, 0);
  assert.equal(next.equipmentStock?.jumpjets, 0);
  const exact = fixture(); exact.army.credits = 100;
  assert.equal(duplicateSquad(exact, 'a', 'b').army.credits, 0);
});
test('insufficient recruits and stale/invalid source IDs never create partial squads or spend credits', () => {
  const save = fixture(); save.army.soldiers = save.army.soldiers.slice(0, 3);
  const before = JSON.stringify(save);
  assert.equal(duplicateSquadPreview(save, 'a').missing, 1);
  assert.throws(() => duplicateSquad(save, 'a', 'b'), /Not enough/);
  assert.throws(() => duplicateSquad(save, 'missing', 'b'), /no longer exists/);
  assert.throws(() => duplicateSquad(fixture(), 'a', 'a'), /already exists/);
  assert.equal(JSON.stringify(save), before);
});
test('shared stock round-trips while invalid counts and item names are rejected', () => {
  const save = duplicateSquad(fixture(), 'a', 'b');
  save.revision = 1; save.operation = 'test';
  assert.deepEqual(decodeCampaign(JSON.stringify(save)).equipmentStock, save.equipmentStock);
  for (const equipmentStock of [{ sniper: -1 }, { jumpjets: 1.5 }, { invalid: 1 }, null])
    assert.throws(() => decodeCampaign(JSON.stringify({ ...save, equipmentStock })), /equipment stock/);
});
test('paid duplicates are included in campaign spending; size-only copies do not add spending', () => {
  const save = fixture();
  save.run = { id: 'run', campaignId: 'test', revision: 'test', levelIds: ['one'], index: 0,
    plan: { zone: 0, zones: [] }, accepted: [], armorySpent: 7 };
  assert.equal(duplicateSquad(save, 'a', 'b').run!.armorySpent, 107);
  save.army.credits = 0;
  assert.equal(duplicateSquad(save, 'a', 'b').run!.armorySpent, 7);
});
