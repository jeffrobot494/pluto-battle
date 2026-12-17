import test from 'node:test';
import assert from 'node:assert/strict';
import { asSide, battleDate, generate, seeded, total } from '../editor/generate.ts';
import { parseLibrary } from '../src/content.ts';
import { createMission, openingArmy, battlefieldAssetWarnings, levelTerrain } from '../src/mission.ts';

test('Pacific reset uses local calendar dates on both DST transitions', () => {
  for (const [day, hour] of [['2026-03-08', 14], ['2026-11-01', 15]] as const) {
    const start = new Date(day + 'T' + hour + ':00:00Z');
    assert.equal(battleDate(start), day);
    assert.equal(battleDate(new Date(+start - 1), 1), day);
    assert.notEqual(battleDate(new Date(+start - 1)), day);
  }
});

test('generated battle survives library round trip and launches both ways on identical ground', () => {
  const controls = { ...seeded(74319), a: 150, b: 180, size: 96 };
  const draft = generate(controls);
  assert.deepEqual(generate(controls), draft);
  assert.ok(draft.cover!.placements.length);
  assert.ok(draft.emptyVehicles!.length);
  draft.daily!.limits.B = [34, 7];
  const raw = () => JSON.stringify({ version: 1, levels: [], campaigns: [], schedule: { '2026-12-21': draft } });
  const saved = parseLibrary(raw()).schedule!['2026-12-21'];
  assert.deepEqual(saved.daily!.limits, { A: [50, 10], B: [34, 7] });
  const ground = levelTerrain(saved).navigation.walkable;
  for (const side of ['A', 'B'] as const) {
    const level = asSide(saved, side);
    assert.equal(level.testArmy.count, side === 'A' ? 150 : 180);
    assert.equal(total(level.groups), side === 'A' ? 180 : 150);
    assert.deepEqual(levelTerrain(level).navigation.walkable, ground);
    assert.deepEqual(battlefieldAssetWarnings(level, {}), []);
    const army = openingArmy(level.testArmy, level.seed);
    const start = createMission(level, army, { counts: level.daily!.friendly.map(g => g.count), zones: [] });
    assert.equal(start.sim.used, 330);
  }
  draft.daily!.limits.B = [7, 34];
  assert.throws(() => parseLibrary(raw()));
});
