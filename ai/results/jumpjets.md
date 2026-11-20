# Tactical Jumpjets: first prototype

Experimental, not bundled in `ai/skills/`. The engine capability and paired scenarios are ready for review; these weights have not earned shipping status because the army comparisons are worse than the untrained control.

The editable skill is `artifacts/jumpjet-balanced.json` in this worktree. The portable fixture network in `tests/jumpjet-ai.test.ts` preserves the tested policy for regression tests. No base-model weights or model identities were changed.

## Focused behavior

The `jumpjets` suite passes 10/10 checks on v4, repeated twice with matching digests. The same equipped v4 without the skill passes 4/10.

| Case | Trained | Same model without skill |
| --- | --- | --- |
| Escape | Survives at 45 HP; one jump | Dies |
| Blocked firing angle | First hit at 0.317 s; one jump | No hits in 6 s |
| Route shortcut | First hit at 3.333 s; one jump | First hit at 5.200 s |
| Existing productive shot | No jump; same fight digest | Same fight |
| Sniper-covered angles | No jump; same fight digest | Same fight |

The angle fixture keeps the target inside the shooter's initial weapon reach. The shortcut has a real navigation field around a low rock. The two negative cases test cooldown conservation and unsafe landings rather than merely checking that a jump occurred.

## Army comparisons

30 v 30; identical jumpjet equipment on both sides, one carrier in three. Only the candidate side is trained. Tune uses eight maps from both sides (16 battles); holdout uses six previously untuned archetypes from both sides (12 battles). W-L is based on survivors, as in `ai-sweep`.

| Base | Map set | Trained W-L | Dead, trained / untrained | Carrier deaths, trained / untrained |
| --- | --- | --- | --- | --- |
| v4 | tune | 7-9 | 362 / 331 | 122 / 107 |
| v4 | holdout | 3-9 | 307 / 232 | 106 / 82 |
| v6 | tune | 7-9 | 333 / 303 | 105 / 106 |
| v6 | holdout | 5-7 | 266 / 188 | 84 / 62 |

The untrained control (`--train none`) went 8-8 with identical losses on both sides. These results show local tactical capability, not an overall army improvement. More conservative cooldown/landing penalties and a health-sensitive escape reward were also tried on tune; they did not establish an army advantage. No tuning was done against holdout.

## Verification

- Dedicated jumpjet execution tests: 11/11, including deterministic scenario repeats, an untrained-carrier digest comparison, explicit walk/automatic compatibility, pure planning, invalid landings, and replanning when a landing becomes occupied.
- Existing practice: 34/35; validation: 14/15 (existing failing checks remain).
- Full tests: 229/231. The two failures are the pre-existing `ai.test.ts` rock-fight baseline expectation and untrained-sniper digest expectation, previously reproduced on unchanged master.
- Production build and TypeScript check pass.
- Baseline v4/v5/v6 mirror sweeps: all 48 before/after digests identical before final reward refinements; the refinements are gated to trained Jumpjets. Final results-library digest comparison is recorded below when the refresh finishes.

## Reproduction

```
node --experimental-strip-types --no-warnings --test tests/jumpjet-ai.test.ts tests/jumpjets.test.ts
node --experimental-strip-types --no-warnings scripts/ai-test.ts --suite jumpjets --weights ai/weights/v4.json --skills artifacts/jumpjet-balanced.json --baseline ai/weights/v4.json --repeat 2
node --experimental-strip-types --no-warnings scripts/ai-sweep.ts --weights ai/weights/v4.json --opponent self --skills artifacts/jumpjet-balanced.json --weapons jumpjets --every 3 --train cand --maps tune
node --experimental-strip-types --no-warnings scripts/ai-bench.ts --count 500 --ticks 360 --seeds 3 --modes 1 --weapons jumpjets --every 3 --skills artifacts/jumpjet-balanced.json
```

Prototype skill file SHA-256: `01a8c35f32d39942105b4ebe3e74cc293fcf06a8cc5c68f1ec450da14d9c2122`.

Before further tuning, inspect representative carrier deaths from the full-army sweeps. The next question is whether the selected landing actually creates sustained friendly firepower and survival after arrival; passing the isolated cases is insufficient evidence to bundle this policy.


## Final compatibility and cost

All 36 refreshed library cells (576 battles) reproduce the previous committed battle digests exactly. A final cleanup repaired four existing descriptions/comments after the refresh began. The source-key proof reconstructs the precise earlier source key using only those strings; the results metadata was carried forward to the clean source key because execution did not change. `jumpjets.json` records that proof and the comparison counts.

At a fixed 500-vs-500 snapshot (seed 3, tick 210, one carrier in three, 1,000 living soldiers), median observation plus scoring cost increased from 211 to 366 microseconds per decision (+73%, four measured passes after warmup). Both models scored the same unchanged simulation snapshot, with alternating measurement order. This is a desktop diagnostic, not a phone measurement. The larger candidate search and extra scoring make pruning a requirement before enabling the skill broadly. A live 500-vs-500 `ai-bench` run is also recorded in `jumpjets.json`; its wall times were collected while regression workers were running and should not be treated as an isolated frame budget.

The two-file `ai-rescore` CLI also received a one-line loader-callback fix: array indices must not be passed as the optional skills argument. Comparing the initial and final composed models on the saved shortcut trace succeeds (all 51 chosen decisions agree on that trace).
