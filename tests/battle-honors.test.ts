import assert from 'node:assert/strict';
import test from 'node:test';
import { battleHonors, promoteHonoree, promoteHonorees } from '../src/battle-honors.ts';
import { capturePromotions, honorTally, trackHonorBaseline } from '../src/result-summary.ts';
import type { MissionResult } from '../src/mission.ts';
import type { AttemptReport } from '../src/mission-attempt.ts';

test('honors recognize every top surviving participant, including evacuees and capped soldiers, excluding fallen and reserves', () => {
  const result: MissionResult = { outcome: 'plutonians', defeated: 20, spent: 0,
    army: { soldiers: [1, 2, 3, 4].map(id => ({ id, name: 'Vek', level: id === 2 ? 10 : 1, inventory: 1 })), crews: [], credits: 0 },
    report: { soldiers: [
      { id: 1, name: 'Vek', status: 'Survived', kills: 3 }, { id: 2, name: 'Vek', status: 'Evacuated', kills: 3 },
      { id: 3, name: 'Vek', status: 'Survived', kills: 1 }, { id: 4, name: 'Vek', status: 'In reserve', kills: 0 },
      { id: 5, name: 'Vek', status: 'Fallen', kills: 9 },
    ] } as AttemptReport };
  const honors = battleHonors(result);
  const labels = trackHonorBaseline(new Map(), honors);
  const batch = promoteHonorees(result.army.soldiers, [honors[1], ...honors], 10);
  assert.deepEqual(batch.promoted, [1]);
  assert.deepEqual(batch.recognized, [1, 2]);
  assert.throws(() => promoteHonorees(batch.soldiers, honors, 10), /army changed/);
  assert.deepEqual(honorTally(honors, 1, labels).outstanding, []);
  const awarded = honors.map((h, i) => ({ ...h, soldier: batch.soldiers[i], promoted: true }));
  assert.deepEqual(honorTally(awarded, 10, labels), { total: 2, promoted: [1], outstanding: [], capped: 1 });
  assert.deepEqual(capturePromotions({ promoted: 2, promotedIds: [1, 2] }, [1]), { army: 2, honors: 1, people: 2 });
  assert.deepEqual(honors.map(h => h.soldier.id), [1, 2]);
  const promoted = promoteHonoree(result.army.soldiers, honors[0], 10);
  assert.equal(promoted[0].level, 2); assert.equal(result.army.soldiers[0].level, 1);
  assert.throws(() => promoteHonoree(promoted, honors[0], 10));
  assert.throws(() => promoteHonoree(result.army.soldiers, honors[1], 10));
  result.outcome = 'sectoids'; assert.deepEqual(battleHonors(result), []);
  result.outcome = 'plutonians'; result.report!.soldiers.forEach(s => s.kills = 0);
  assert.deepEqual(battleHonors(result), []);
});
