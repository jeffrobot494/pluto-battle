import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { acceptMission, abandonCampaign, beginCampaign, changeSquads, decodeCampaign, initialCampaign } from '../src/campaign.ts';
import { CampaignStore, memoryCampaignStorage } from '../src/campaign-storage.ts';
import { parseLibrary } from '../src/content.ts';
import { defaultGameSettings } from '../src/game-settings.ts';
import { changeSquadRoster, reconcileSquads, validSquads } from '../src/squads.ts';
import { layoutHangar } from '../src/squad-hangar-layout.ts';

const content = {
  library: parseLibrary(readFileSync(new URL('./fixtures/campaign-library.json', import.meta.url), 'utf8')),
  settings: defaultGameSettings(),
};
const campaign = content.library.campaigns[0];
function fixture() {
  let save = beginCampaign(initialCampaign(), content, campaign, 'squad-run');
  save.army.soldiers[1].level = 3;
  save.army.soldiers[2].level = 4;
  save = changeSquads(save, { type: 'create', id: 'alpha', name: 'Alpha', leader: 1 });
  return changeSquads(save, { type: 'add', id: 'alpha', soldiers: [2, 3] });
}

test('membership, renaming and leader changes use existing IDs without copying or changing gear', () => {
  const save = fixture(), army = JSON.stringify(save.army), before = JSON.stringify(save);
  const renamed = changeSquads(save, { type: 'rename', id: 'alpha', name: '  Vanguard  ' });
  const led = changeSquads(renamed, { type: 'leader', id: 'alpha', soldier: 2 });
  assert.deepEqual(led.squads, [{ id: 'alpha', name: 'Vanguard', leader: 2, members: [1, 2, 3] }]);
  assert.equal(led.army, save.army);
  assert.equal(JSON.stringify(led.army), army);
  assert.equal(JSON.stringify(save), before);
  const layout = layoutHangar({ soldiers: led.army.soldiers, squads: led.squads });
  assert.equal(layout.formations[0].slots[1].soldier, save.army.soldiers[1]);
  assert.ok(layout.formations[0].slots[1].leader);
});

test('shared, missing and duplicate members are rejected atomically', () => {
  const save = fixture(), before = JSON.stringify(save);
  for (const command of [
    { type: 'create' as const, id: 'beta', name: 'Beta', leader: 1 },
    { type: 'add' as const, id: 'alpha', soldiers: [4, 999999] },
    { type: 'add' as const, id: 'alpha', soldiers: [4, 4] },
    { type: 'remove' as const, id: 'alpha', soldiers: [4] },
    { type: 'leader' as const, id: 'alpha', soldier: 4 },
    { type: 'rename' as const, id: 'alpha', name: ' ' },
    { type: 'delete' as const, id: 'missing' },
    { type: 'create' as const, id: 'unassigned', name: 'Reserved', leader: 4 },
  ]) assert.throws(() => changeSquads(save, command));
  assert.equal(JSON.stringify(save), before);
});

test('removing leaders elects the highest-ranked member; empty and deleted squads return soldiers with gear intact', () => {
  const save = fixture();
  const removed = changeSquads(save, { type: 'remove', id: 'alpha', soldiers: [1] });
  assert.deepEqual(removed.squads[0], { id: 'alpha', name: 'Alpha', leader: 3, members: [2, 3] });
  const disbanded = changeSquads(removed, { type: 'remove', id: 'alpha', soldiers: [2, 3] });
  const deleted = changeSquads(save, { type: 'delete', id: 'alpha' });
  assert.deepEqual(disbanded.squads, []);
  assert.deepEqual(deleted.squads, []);
  assert.equal(deleted.army, save.army);
  assert.equal(layoutHangar({ ...deleted.army, squads: deleted.squads }).formations[0].slots.length, save.army.soldiers.length);
});

test('accepted results clean up casualties without assigning replacements or losing reserves and remaining equipment', () => {
  const save = fixture(), army = structuredClone(save.army);
  army.soldiers = army.soldiers.filter(s => s.id !== 1);
  army.soldiers.find(s => s.id === 3)!.inventory = 0;
  const next = acceptMission(save, content, 'squad-run', 0, { outcome: 'plutonians', army, defeated: 1, spent: 0 }).next;
  assert.deepEqual(next.squads[0], { id: 'alpha', name: 'Alpha', leader: 3, members: [2, 3] });
  assert.equal(next.army.soldiers.find(s => s.id === 3)!.inventory, 0);
  assert.equal(next.army.soldiers.length, army.soldiers.length);
  assert.equal(save.squads[0].leader, 1, 'unaccepted/retried results leave the checkpoint untouched');
  const wiped = acceptMission(save, content, 'squad-run', 0, { outcome: 'plutonians', army: { ...army, soldiers: army.soldiers.filter(s => s.id > 3) }, defeated: 1, spent: 0 }).next;
  assert.deepEqual(wiped.squads, []);
});

test('squads survive campaign abandonment, final promotions, and starting another campaign', () => {
  const save = fixture();
  assert.deepEqual(abandonCampaign(save).squads, save.squads);
  const result = { outcome: 'plutonians' as const, army: structuredClone(save.army), defeated: 0, spent: 0 };
  const middle = acceptMission(save, content, 'squad-run', 0, result).next;
  const completed = acceptMission(middle, content, 'squad-run', 1, result).next;
  assert.deepEqual(completed.squads, save.squads);
  const continued = beginCampaign(completed, content, content.library.campaigns[1], 'next-run');
  assert.deepEqual(continued.squads, save.squads);
  assert.ok(validSquads(continued.squads, continued.army.soldiers));
});

test('older saves migrate to no squads; valid rosters round-trip and corrupt rosters fail', async () => {
  const memory = memoryCampaignStorage(), store = await CampaignStore.open(memory, content);
  await store.commit(() => fixture());
  const reloaded = (await CampaignStore.open(memory, content)).save;
  assert.deepEqual(reloaded.squads, store.save.squads);
  assert.deepEqual(reloaded.army, store.save.army);
  const legacy = JSON.parse((await memory.read())!);
  delete legacy.squads;
  assert.deepEqual(decodeCampaign(JSON.stringify(legacy)).squads, []);
  for (const squads of [null, {}, [{ ...reloaded.squads[0], leader: 99 }], [{ ...reloaded.squads[0], members: [1, 1] }],
    [{ ...reloaded.squads[0], members: [1, 999999] }], [...reloaded.squads, { ...reloaded.squads[0], id: 'beta' }]]) {
    assert.throws(() => decodeCampaign(JSON.stringify({ ...reloaded, squads })), /squad roster/);
  }
});

test('stale membership edits cannot overwrite another saved change', async () => {
  const memory = memoryCampaignStorage(), first = await CampaignStore.open(memory, content);
  await first.commit(() => fixture());
  const second = await CampaignStore.open(memory, content);
  await first.commit(save => changeSquads(save, { type: 'rename', id: 'alpha', name: 'Changed' }));
  await assert.rejects(second.commit(save => changeSquads(save, { type: 'delete', id: 'alpha' })), /changed elsewhere/);
  assert.equal(second.save.squads[0].name, 'Changed');
});

test('equal-rank successor selection is deterministic and keeps a living leader', () => {
  const { army, squads } = fixture();
  const soldiers = army.soldiers.map(s => ({ ...s, level: 2 }));
  assert.equal(reconcileSquads(squads, soldiers)[0].leader, 1);
  assert.equal(reconcileSquads(squads, soldiers.filter(s => s.id !== 1))[0].leader, 2);
  assert.throws(() => changeSquadRoster({ soldiers: [], squads: [] }, { type: 'delete', id: 'missing' }), /no longer exists/);
});
