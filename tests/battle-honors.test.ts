import assert from 'node:assert/strict';
import test from 'node:test';
import { battleHonors, promoteHonoree } from '../src/battle-honors.ts';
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
  assert.deepEqual(honors.map(h => h.soldier.id), [1, 2]);
  const promoted = promoteHonoree(result.army.soldiers, honors[0], 10);
  assert.equal(promoted[0].level, 2); assert.equal(result.army.soldiers[0].level, 1);
  assert.throws(() => promoteHonoree(promoted, honors[0], 10));
  assert.throws(() => promoteHonoree(result.army.soldiers, honors[1], 10));
  result.outcome = 'sectoids'; assert.deepEqual(battleHonors(result), []);
  result.outcome = 'plutonians'; result.report!.soldiers.forEach(s => s.kills = 0);
  assert.deepEqual(battleHonors(result), []);
});
