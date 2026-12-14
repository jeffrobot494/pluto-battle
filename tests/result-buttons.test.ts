import assert from 'node:assert/strict';
import test from 'node:test';
import type { BattleHonor } from '../src/battle-honors.ts';
import { resultActionsView } from '../src/campaign-views.ts';
import { resultButtons, type ResultAction, type ResultsSummary } from '../src/result-summary.ts';

// Regression: Promote and Return to Ship / Next Mission were once shown together (the earlier single-button fix in
// frontend.ts was dropped when live results moved to the compact presenter). They must never be visible at once.

const honor = (id: number): BattleHonor => ({ soldier: { id, name: `Vek ${id}`, level: 1 }, kills: 3, promoted: false } as unknown as BattleHonor);

function summary(pending: number, actions: ResultAction[]): ResultsSummary {
  const outstanding = Array.from({ length: pending }, (_, i) => honor(i + 1));
  return {
    outcome: 'victory', title: 'Victory', deaths: 0, leftBehind: 0, casualties: 0, balance: 100, balancePending: false,
    closing: 100, captureBonus: 0, otherChange: 0, save: 'saved',
    honors: { total: pending + 1, promoted: [99], outstanding, capped: 0 },
    actions, nextReady: actions.includes('next'),
  };
}

for (const actions of [['next', 'return'], ['return']] as ResultAction[][]) {
  for (const pending of [0, 1, 2, 14]) {
    test(`${pending} pending, ${actions.includes('next') ? 'with' : 'without'} a next mission: promotion and navigation never show together`, () => {
      const s = summary(pending, actions), buttons = resultButtons(s);
      const html = resultActionsView(s, false);
      const promote = /data-results-promote/.test(html), navigate = /data-result-action/.test(html);
      assert.ok(!(promote && navigate), 'Promote and Return/Next are never visible together');
      if (pending) assert.doesNotMatch(html, /Return to Ship|Next Mission/);
      if (pending) {
        assert.equal(buttons.kind, 'promote');
        assert.ok(promote && !navigate);
        if (pending > 1) assert.match(html, new RegExp(`data-results-promote="all"[^>]*>.*Promote All \\(${pending}\\)`));
        else assert.match(html, /data-results-promote="1"[^>]*>.*Promote Vek 1/);
      } else {
        assert.deepEqual(buttons, { kind: 'navigate', actions });
        assert.ok(navigate && !promote);
        assert.match(html, /data-result-action="return"[^>]*>Return to Ship/);
        assert.equal(/data-result-action="next"[^>]*>Next Mission/.test(html), actions.includes('next'));
      }
    });
  }
}

test('a defeat (no honors) offers navigation only', () => {
  const s = { ...summary(0, ['return']), honors: undefined };
  assert.deepEqual(resultButtons(s), { kind: 'navigate', actions: ['return'] });
});
