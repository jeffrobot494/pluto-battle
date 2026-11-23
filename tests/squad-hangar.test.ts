import test from 'node:test';
import assert from 'node:assert/strict';
import { hangarFrame, layoutHangar, makeHangarPreview } from '../src/squad-hangar-layout.ts';

test('hangar contains every soldier exactly once, squads by size and one rank-sorted reserve', () => {
  const army = makeHangarPreview();
  army.squads.reverse();
  const layout = layoutHangar(army), groups = layout.formations;
  assert.deepEqual(groups.map(g => g.slots.length), [64, 36, 16, 124]);
  assert.equal(new Set(groups.flatMap(g => g.slots.map(s => s.soldier.id))).size, 240);
  const free = groups.at(-1)!;
  assert.ok(free.unassigned);
  assert.ok(free.slots.every((s, i) => !i || free.slots[i - 1].soldier.level >= s.soldier.level));
  for (let i = 1; i < groups.length; i++) assert.ok(groups[i].x - groups[i].side / 2 > groups[i - 1].x + groups[i - 1].side / 2);
});
test('camera fits portrait army and individual formations, including empty and large armies', () => {
  for (const army of [{ soldiers: [], squads: [] }, makeHangarPreview(1), makeHangarPreview(1000), makeHangarPreview(5000)]) {
    const layout = layoutHangar(army);
    for (const aspect of [320 / 480, 412 / 650, 915 / 300]) {
      for (const formation of [undefined, ...layout.formations]) {
        const frame = hangarFrame(layout, formation, aspect);
        assert.ok(Number.isFinite(frame.vertical));
        assert.ok(frame.vertical * aspect >= (formation?.side ?? layout.width) + 2.3 - 1e-6);
        for (const slot of formation?.slots ?? []) assert.ok(Math.abs(slot.x - formation!.x) < formation!.side / 2);
      }
    }
  }
});
test('invalid shared membership is rejected without modifying the source army', () => {
  const army = makeHangarPreview(), before = JSON.stringify(army);
  army.squads[1].members.push(1);
  assert.throws(() => layoutHangar(army), /only one squad/);
  army.squads[1].members.pop();
  assert.equal(JSON.stringify(army), before);
});
