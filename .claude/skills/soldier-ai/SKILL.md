---
name: soldier-ai
description: Workflow for changing how soldiers on foot behave in pluto-battle. Behaviour lives in hand-authored neural-net weights (ai/weights/*.json), weapon-skill add-ons (ai/skills/*.json), candidate and feature code (src/ai/observation.ts, src/ai/features.ts), and a deterministic test harness (scripts/ai-test.ts, ai-rescore, ai-sweep, ai-results, ai-replay, ai-commander, ai-bench, ai-flag) with a results library (ai/results/summary.md). Use whenever the task is about soldier AI or tactics, e.g. "make snipers smarter", "soldiers should take cover", "wounded soldiers keep dying", a new weights version or weapon skill, a flagged AI mistake (pluto-flag-*.json), AI scenarios or suites, or adding an observation feature or candidate. Also use before changing src/ai/* or the simulation code those files read, because the change can alter existing weights' play.
---

# Soldier AI work

Soldier behaviour is **weight-space programming**: you change numbers in JSON, not code, wherever you can. Everything is deterministic. The same scenario, weights and code give the same fight, bit for bit, and a digest proves it.

## Read first, every time

1. `ai/README.md`: the whole brief. It covers how a model decides, skills, every tool's flags, the suites, the iteration loop, the inspector, and turning flags into scenarios. Don't skip it. It also records which approaches already failed and why.
2. `src/ai/features.ts`: every feature's name, unit, scale, clamp and meaning. You need this before editing any weight.
3. `ai/results/summary.md`: every model's measured traits and head-to-head record, kept current by `npm run ai:watch`. **Answer from it before running any test.** Run new battles only for what it doesn't cover, and run them in the background (`run_in_background`) or in parallel with short timeouts. Never chain long sweeps in the foreground while the person waits.
4. The `notes` array in the latest `ai/weights/v*.json` and in each `ai/skills/*.json`. These record the design reasoning and the measured results that your change must match or beat.

## Running things (Windows)

`npm run x -- --flags` drops the flags in PowerShell. Always run the scripts directly:

```
node --experimental-strip-types --no-warnings scripts/<tool>.ts ...
```

| Tool | Use it to |
| --- | --- |
| `ai-test.ts --suite practice\|validation --weights W --baseline legacy` | Run the named-check scenarios. Output goes to `artifacts/ai/runs/<scenario>/<label>/` (`summary.txt`, `trace.json`, `replay.json`). |
| `ai-rescore.ts --trace T --soldier S [--tick N] --weights A [--skills a,b] --weights B` | Show whether a weight edit changes one recorded decision, before you run anything. |
| `ai-results.ts [--status] [--only vN] [--force]` | Refresh the results library (`ai/results/`): only stale or missing cells run. `npm run ai:watch` does this automatically on every change. |
| `ai-sweep.ts --weights W [--opponent legacy\|self\|V] [--maps tune\|holdout\|validation]` | Run 30 v 30 army battles on 8 maps, from both sides, with a tally. This is the evidence for any win/loss claim. `--save` and `--compare` check digests. |
| `ai-replay.ts [replay.json] [--every s] [--until s]` | Explain a saved battle in about 2 s: per-side timeline of deaths, shots, guns in reach, formation depth and decision mix, with hash checks. With no path it reads the newest file in `artifacts/replays/`. |
| `ai-bench.ts --count 500 --weights W` | Measure cost per tick. The model has to run on phones. |
| `ai-commander.ts --weights W [--opponent V] [--map craters:3] [--swapped] [--every s] [--kinds]` | Commander timeline for one battle (commander-led models, e.g. v5): each squad's posture, odds, line and front; with `--kinds`, members' distance past the line and chosen kinds. Use it first when a squad model stalls or routs. |
| `ai-sniper.ts --suite sniper --weights W --skills sniper-range` | Sniper distance keeping per scenario: time to an outward move and to the band, nearest-enemy distance, time inside enemy range, shots, kills, survival; runs twice for a determinism check. |
| `ai-flag.ts <pluto-flag-*.json>` | Turn a player's flagged mistake into a scenario under `ai/scenarios/flags/`. |

## Rules that are easy to break

- **Fix models in place; don't pile up versions.** Each model has an identity (its `MODEL_TAGS` tag). When a model has an obvious flaw, fix that model's file and keep its identity. Don't abandon it for a new version. Old replays still play, because they embed their weights. Record each edit in the file's `notes` (date, what changed, before/after numbers from `ai/results`). Add a new version only for a genuinely new identity, and agree it with the person first.
- **Commit refreshed `ai/results/` with every model or code change**, so the library matches the code.
- **Everything in `ai/weights/` and `ai/skills/` ships.** `src/ai-catalog.ts` bundles every file there into the sandbox picker. With skills on, it attaches *every* skill to the model. Keep experiments in `artifacts/` (gitignored) until they've earned a version.
- **When you add a version**, give it a tag in `MODEL_TAGS` (`src/ai-catalog.ts`). Put its reasoning and measured results in its `notes`.
- **Never tune against validation.** That means the `validation` suite and `ai-sweep --maps validation`. Use them, plus `--maps holdout`, only to confirm a change at the end. If a result only holds on maps you tuned on, say so.
- **Existing weights must play exactly as before** when you change code under `src/ai/` or the simulation they read. New features are measured only for weights that name them. New candidate kinds are proposed only when the weights name them (see `ObservationOptions`). Skill units must gate on `trained`, so untrained soldiers stay byte-identical. To prove it:
  - Before the change: `ai-sweep --weights ai/weights/v4.json --opponent self --save artifacts/ai/sweeps/before.json`. Do the same for each older version you could affect.
  - After the change: rerun with `--compare` on the same file. Every digest must be identical. If any digest changed, either the change is intended and you explain it, or it's a bug.
- **Run `ai-test --repeat 2` (the default for one scenario) after touching code.** A digest mismatch between repeats is a determinism bug. Fix that before anything else.
- **Run `ai-bench`** if you add hidden units, features or candidates, and report the cost change.

## Replays and flags from the person

When the person says "look at this match" or "I flagged one", check `artifacts/replays/` first. Under `npm run dev`, **Save replay file** and **Save flag** write there: `pluto-replay-*.json` (a v1 battle replay with both sides' weights) and `pluto-flag-*.json` (a replay up to the flagged tick, plus soldier id and note). Take the newest unless they name one. Flags go through `ai-flag.ts`.

For "why did this side win or lose", **run `ai-replay.ts` first and answer from its timeline.** Don't write scratch scripts or read the replay/observer APIs unless the timeline can't answer the question. Then confirm the cause isn't a one-off: run `ai-sweep` with the same two models head-to-head at the replay's army size (`--per-team`). Reply quickly. The person is waiting while they watch matches.

## The loop

1. Reproduce the problem: an existing scenario, a new hand-built one in `ai/scenarios/`, or `ai-flag.ts` on a flag file. Then **replace its placeholder checks** with checks for what the soldier should have done. Confirm the scenario fails for the right reason.
2. Find the bad decision. Read the trace in `summary.txt` or `trace.json`, or open `replay.json` in the inspector (`npm run dev`, `/?replay=/artifacts/ai/runs/...`). Read the chosen candidate's features and every alternative's danger and kill.
3. Choose the smallest fix, in this order:
   - change weights
   - add hidden units over existing features
   - add a feature
   - add a candidate kind

   Weapon-specific behaviour belongs in a skill, not the base model.
4. `ai-rescore` the bad decision with the old and new weights. The choice should change for the reason you intended.
5. Measure:
   - `ai-test --suite practice --baseline legacy`
   - `ai-sweep` against legacy, plus head-to-head against the previous version (`--opponent ai/weights/vN.json`)
   - for skills, `--opponent self` with `--train cand`, and with `--train none` as the control
   - finally `--suite validation` and `ai-sweep --maps holdout`
6. Commit the new file. Put the numbers in the commit message and in the file's `notes`. Update `ai/README.md` if you added a feature, candidate, skill or tool.

## Lessons already paid for

- A sniper caught inside rifle range already has danger near 1 on every option, so penalties added to `danger` saturate and erase the escape signal. Lower `kill` instead (`sniper-range`). The same applies to wounded fall-back in v4.
- Hp-relative features (exposure, closing, threat) are 5x larger at play health 20 than at 100. A skill gate like `3 × trained` leaks into untrained soldiers there, and an absolute penalty saturates `kill` to 0 on every option. Gate with a big constant (10+), check `--train none` digests against no skills, and reward *relative* gains (`nearestSpacing − spacingNow`) instead of absolute penalties (`sniper-range`, 2026-12-10).
- Rewarding crowds for rockets pulled trained soldiers forward into rocket range: 2–14. Only *suppressing* bad rocket shots helped.
- Shotgun skills can't help: fights almost never come within 4 u. That's a balance question, not an AI one.
- Under the `bands` rule, two equal lines stall out of reach (v2 mirror). The `net` rule (v3) fixed it.
- Fall back on *relative* health (`hpVsAllies`), not raw HP, or a whole battered line routs at once.
- Survivors return at full HP next mission, so a wounded soldier who escapes is worth a whole soldier. Value survival, not just kills.

## Reporting

Report results as numbers from the tools, never as impressions: practice and validation pass counts, sweep W–L, deaths, wounded saved, digest checks and bench cost. Say which map set each number came from. Say which checks still fail.
