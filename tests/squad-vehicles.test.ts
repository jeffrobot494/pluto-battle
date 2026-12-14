import test from 'node:test';
import assert from 'node:assert/strict';
import { initialCampaign, changeSquads, decodeCampaign, type CampaignSave } from '../src/campaign.ts';
import { WEAPON_ID } from '../src/config.ts';
import { CAMPAIGN_PRICES, sampleLibrary } from '../src/content.ts';
import { ownedVehicles, withVehicles } from '../src/owned-vehicles.ts';
import { changeSquadVehicles, reconcileSquadVehicles, vehiclePreview } from '../src/squad-vehicles.ts';
import { duplicateSquad, duplicateSquadPreview } from '../src/squad-management.ts';
import { layoutHangar, VEHICLE_FOOTPRINT } from '../src/squad-hangar-layout.ts';
import { walkerRankEligible } from '../src/walker-crew.ts';
import { createMission, hatchSpawn } from '../src/mission.ts';

const rifle = 1 << WEAPON_ID.rifle, TRUCK = CAMPAIGN_PRICES.truck, WALKER = CAMPAIGN_PRICES.walker;
/** Alpha holds soldiers 1–8; 9–16 are unassigned. */
function fixture(credits = 1000) {
  const initial = initialCampaign();
  initial.army.soldiers = Array.from({ length: 16 }, (_, i) => ({ id: i + 1, name: `Troop${i + 1}`, level: 1, inventory: rifle }));
  initial.nextSoldier = 17; initial.army.credits = credits;
  initial.equipment = ['truck', 'walker', 'dozer'];
  const save = changeSquads(initial, { type: 'create', id: 'a', name: 'Alpha', leader: 1 });
  return changeSquads(save, { type: 'add', id: 'a', soldiers: [2, 3, 4, 5, 6, 7, 8] });
}
const vehicles = (save: CampaignSave) => ownedVehicles(save.army);

test('a full crew forms one vehicle and charges once; idle chassis are used before buying', () => {
  const save = fixture(), before = JSON.stringify(save);
  const truck = changeSquadVehicles(save, { type: 'form-vehicles', id: 'a', vehicle: 'truck', crews: [[1, 2, 3]] });
  assert.deepEqual(vehicles(truck), [{ id: 1, type: 'truck', team: 0, crew: [1, 2, 3], squadId: 'a', active: true }]);
  assert.equal(truck.army.credits, 1000 - TRUCK);
  assert.equal(truck.nextTruck, 2);
  assert.equal(JSON.stringify(save), before, 'the source save is untouched');
  const idle = changeSquadVehicles(truck, { type: 'disband-vehicle', id: 'a', vehicle: 1 });
  assert.deepEqual(vehicles(idle).map(v => [v.squadId, v.active, v.crew.length]), [[undefined, true, 1]], 'disbanding returns the truck to the hangar crew');
  assert.equal(idle.army.credits, 1000 - TRUCK, 'no refund');
  assert.equal(vehiclePreview(idle, 'a', 'truck').stock, 1);
  const reused = changeSquadVehicles(idle, { type: 'form-vehicles', id: 'a', vehicle: 'truck', crews: [[4, 5, 6], [1, 2, 3]] });
  assert.deepEqual(vehicles(reused).map(v => [v.id, v.crew]), [[1, [4, 5, 6]], [2, [1, 2, 3]]]);
  assert.equal(reused.army.credits, 1000 - 2 * TRUCK, 'only the second truck is bought');
});

test('incomplete, outside, riding and unaffordable crews change nothing', () => {
  const save = fixture(TRUCK + WALKER - 1);
  const formed = changeSquadVehicles(save, { type: 'form-vehicles', id: 'a', vehicle: 'walker', crews: [[1, 2]] });
  for (const crews of [[[3, 4]], [[3, 9, 10]], [[1, 3, 4]], [[3, 3, 4]], []]) {
    assert.throws(() => changeSquadVehicles(formed, { type: 'form-vehicles', id: 'a', vehicle: 'truck', crews }));
  }
  assert.throws(() => changeSquadVehicles(formed, { type: 'form-vehicles', id: 'a', vehicle: 'truck', crews: [[3, 4, 5]] }), /Not enough credits/);
  assert.throws(() => changeSquadVehicles(formed, { type: 'disband-vehicle', id: 'b', vehicle: 1 }));
});

test('walkers need no rank while the requirement is off', () => {
  assert.equal(walkerRankEligible(1, 5), true);
  assert.equal(walkerRankEligible(0, 1), false);
});

test('a damaged truck takes new crew into its empty seats for free, in the same command as new crews', () => {
  let save = fixture();
  save = changeSquadVehicles(save, { type: 'form-vehicles', id: 'a', vehicle: 'truck', crews: [[1, 2, 3]] });
  save = { ...save, army: withVehicles(save.army, vehicles(save).map(v => ({ ...v, crew: [1] }))) };
  assert.deepEqual(vehiclePreview(save, 'a', 'truck').open, [{ vehicle: 1, seats: 2 }]);
  const credits = save.army.credits;
  save = changeSquadVehicles(save, { type: 'form-vehicles', id: 'a', vehicle: 'truck', board: [{ vehicle: 1, soldiers: [4, 5] }], crews: [[6, 7, 8]] });
  assert.deepEqual(vehicles(save).map(v => v.crew), [[1, 4, 5], [6, 7, 8]]);
  assert.equal(save.army.credits, credits - TRUCK);
  assert.throws(() => changeSquadVehicles(save, { type: 'form-vehicles', id: 'a', vehicle: 'truck', board: [{ vehicle: 1, soldiers: [2] }], crews: [] }), /already in a vehicle|no room/);
});

test('removing a crew member or deleting the squad returns its vehicles to stock', () => {
  let save = fixture();
  save = changeSquadVehicles(save, { type: 'form-vehicles', id: 'a', vehicle: 'truck', crews: [[1, 2, 3], [4, 5, 6]] });
  save = changeSquads(save, { type: 'remove', id: 'a', soldiers: [2] });
  assert.deepEqual(vehicles(save).map(v => v.squadId), [undefined, 'a']);
  assert.deepEqual(vehicles(save)[1].crew, [4, 5, 6]);
  save = changeSquads(save, { type: 'delete', id: 'a' });
  assert.ok(vehicles(save).every(v => v.squadId === undefined && v.active), 'stock is hangar-crewed');
});

test('duplicate copies vehicles with the copied crew in the same seats, on stock first, and prices the rest', () => {
  let save = fixture();
  save = changeSquadVehicles(save, { type: 'form-vehicles', id: 'a', vehicle: 'truck', crews: [[2, 3, 4]] });
  save = changeSquadVehicles(save, { type: 'form-vehicles', id: 'a', vehicle: 'walker', crews: [[5, 6]] });
  save = { ...save, army: withVehicles(save.army, [...vehicles(save), { id: 9, type: 'walker', team: 0, crew: [] }]), nextTruck: 10 };
  const preview = duplicateSquadPreview(save, 'a');
  assert.equal(preview.cost, TRUCK, 'the walker comes from stock');
  const next = duplicateSquad(save, 'a', 'b'), copy = next.squads.find(q => q.id === 'b')!;
  const seat = (id: number) => copy.members[save.squads[0].members.indexOf(id)];
  const copies = vehicles(next).filter(v => v.squadId === 'b');
  assert.deepEqual(copies.map(v => [v.id, v.type, v.crew]), [[9, 'walker', [seat(5), seat(6)]], [10, 'truck', [seat(2), seat(3), seat(4)]]]);
  assert.equal(next.army.credits, save.army.credits - TRUCK);
  assert.equal(next.nextTruck, 11);
});

test('after a battle, survivors keep their vehicle; strangers, battle purchases and empty hulls go to stock', () => {
  const save = fixture();
  const army = withVehicles(save.army, [
    { id: 1, type: 'truck', team: 0, crew: [1, 9], squadId: 'a' },
    { id: 2, type: 'truck', team: 0, crew: [2, 3] },
    { id: 3, type: 'walker', team: 0, crew: [4], squadId: 'a' },
    { id: 4, type: 'truck', team: 0, crew: [], squadId: 'a' },
  ]);
  const after = ownedVehicles(reconcileSquadVehicles(army, save.squads, true));
  assert.deepEqual(after.map(v => [v.id, v.squadId]), [[1, 'a'], [2, undefined], [3, undefined], [4, undefined]]);
  assert.deepEqual(after[0].crew, [1]);
});

test('saves from before squad vehicles load with their crewed chassis in stock', () => {
  const save = fixture();
  save.revision = 1; save.nextTruck = 3;
  save.army = withVehicles(save.army, [{ id: 1, type: 'truck', team: 0, crew: [9, 10, 11] }, { id: 2, type: 'walker', team: 0, crew: [1, 2], squadId: 'a' }]);
  const loaded = ownedVehicles(decodeCampaign(JSON.stringify(save)).army);
  assert.deepEqual(loaded.map(v => v.squadId), [undefined, 'a']);
  assert.deepEqual(loaded[1].crew, [1, 2]);
});

test('Hangar activity decides deployment independently of squad preferences', () => {
  const level = sampleLibrary().levels[0], save = fixture();
  const fielded = (crew: number[], active: boolean) => {
    const army = withVehicles(save.army, [{ id: 1, type: 'truck', team: 0, crew, active, ...(crew.length ? { squadId: 'a' } : {}) }]);
    const { sim, trucks } = createMission(level, army, level.spawn);
    for (const id of trucks.keys()) assert.notEqual(sim.vehicles.seat(sim.vehicles.byId.get(id)!, 0), -1, 'it starts crewed');
    return trucks.size;
  };
  assert.equal(fielded([], true), 1);
  assert.equal(fielded([1, 2, 3], false), 0);
});

test('active vehicles start the battle with their hangar crew aboard, driver first', () => {
  const level = sampleLibrary().levels[0], save = fixture();
  const army = withVehicles(save.army, [{ id: 1, type: 'truck', team: 0, crew: [11, 9, 10], active: true }]);
  for (const spawn of [level.spawn, hatchSpawn()]) {
    const { sim, trucks, soldiers, reserve } = createMission(level, army, spawn);
    const [battleId] = [...trucks.keys()], v = sim.vehicles.byId.get(battleId)!;
    const seated = [0, 1, 2].map(role => soldiers.get(sim.id[sim.vehicles.seat(v, role)])?.id);
    assert.deepEqual(seated, [11, 9, 10]);
    assert.equal(sim.vehicles.team[v], 0);
    assert.ok(!reserve.soldiers.some(soldier => [9, 10, 11].includes(soldier.id)), 'crew is not held in reserve');
  }
});

test('hangar parks walkers in the back rows and trucks in place, hiding their crew', () => {
  let save = fixture();
  save = changeSquadVehicles(save, { type: 'form-vehicles', id: 'a', vehicle: 'truck', crews: [[2, 3, 4]] });
  save = changeSquadVehicles(save, { type: 'form-vehicles', id: 'a', vehicle: 'walker', crews: [[5, 6]] });
  save = { ...save, army: withVehicles(save.army, [...vehicles(save), { id: 7, type: 'truck', team: 0, crew: [] }]) };
  const layout = layoutHangar({ soldiers: save.army.soldiers, squads: save.squads, vehicles: vehicles(save) });
  const alpha = layout.formations.find(f => f.id === 'a')!, free = layout.formations.find(f => f.unassigned)!;
  assert.deepEqual(alpha.slots.map(s => s.soldier.id), [1, 7, 8]);
  assert.equal(alpha.members, 8);
  assert.deepEqual(alpha.vehicles.map(v => v.type).sort(), ['truck', 'walker']);
  assert.deepEqual(free.vehicles.map(v => v.id), [7], 'stock chassis park with the unassigned');
  assert.equal(free.slots.length, 8);
  const walker = alpha.vehicles.find(v => v.type === 'walker')!;
  const halfDepth = VEHICLE_FOOTPRINT.walker.rows * .94 / 2;
  assert.ok(alpha.slots.every(s => s.z > walker.z + halfDepth - 1e-6), 'soldiers stand in front of the walker');
  for (const v of alpha.vehicles) for (const s of alpha.slots) {
    const size = VEHICLE_FOOTPRINT[v.type];
    assert.ok(Math.abs(s.x - v.x) >= size.columns * .94 / 2 - 1e-6 || Math.abs(s.z - v.z) >= size.rows * .94 / 2 - 1e-6, 'no soldier inside a footprint');
  }
});

test('one-seat dozers form, persist, duplicate and park beside other squad vehicles', () => {
  let save = fixture(10000);
  for (const [vehicle, crews] of [
    ['truck', [[1, 2, 3]]], ['walker', [[4, 5]]], ['dozer', [[6], [7]]],
  ] as const) save = changeSquadVehicles(save, { type: 'form-vehicles', id: 'a', vehicle, crews: crews.map(c => [...c]) });
  assert.equal(save.army.credits, 10000 - TRUCK - WALKER - 2 * CAMPAIGN_PRICES.dozer);
  assert.equal(vehiclePreview(save, 'a', 'dozer').seats, 1);
  save.revision = 1;
  const decoded = decodeCampaign(JSON.stringify(save));
  assert.deepEqual(ownedVehicles(decoded.army), vehicles(save));
  const formation = layoutHangar({ soldiers: save.army.soldiers, squads: save.squads, vehicles: vehicles(save) }).formations.find(f => f.id === 'a')!;
  assert.equal(formation.vehicles.length, 4);
  assert.deepEqual(formation.slots.map(s => s.soldier.id), [8]);
  const parked = formation.vehicles.map(v => ({ ...v, size: VEHICLE_FOOTPRINT[v.type] }));
  for (const [i, a] of parked.entries()) {
    for (const b of parked.slice(i + 1)) assert.ok(
      Math.abs(a.x - b.x) >= (a.size.columns + b.size.columns) * .94 / 2 - 1e-6
      || Math.abs(a.z - b.z) >= (a.size.rows + b.size.rows) * .94 / 2 - 1e-6, 'vehicle cells never overlap');
    for (const s of formation.slots) assert.ok(Math.abs(a.x - s.x) >= a.size.columns * .94 / 2 - 1e-6
      || Math.abs(a.z - s.z) >= a.size.rows * .94 / 2 - 1e-6, 'crew and infantry never occupy a vehicle cell');
  }
  const copy = duplicateSquad(save, 'a', 'dozer-copy');
  assert.equal(vehicles(copy).filter(v => v.squadId === 'dozer-copy' && v.type === 'dozer').length, 2);
  const idle = changeSquadVehicles(save, { type: 'disband-vehicle', id: 'a', vehicle: 3 });
  assert.equal(vehiclePreview(idle, 'a', 'dozer').stock, 1);
  const reused = changeSquadVehicles(idle, { type: 'form-vehicles', id: 'a', vehicle: 'dozer', crews: [[6]] });
  assert.equal(reused.army.credits, idle.army.credits);
  assert.deepEqual(vehicles(reused).find(v => v.id === 3)?.crew, [6]);
});
