# Soldier AI: the Astra brief

Soldiers on foot can be driven by a small hand-authored neural network, which we call *weight-space programming*. You change behaviour by editing numbers in `ai/weights/*.json`, not by writing code. Everything here is deterministic: the same scenario, weights and revision always give the same fight, bit for bit.

## How a model decides

The model makes a decision for each soldier every `decisionInterval` ticks: 12 ticks at 60 Hz, so 5 times a second, staggered by soldier ID.

1. **Candidates.** `src/ai/observation.ts` proposes a few actions:
   - hold idle
   - hold and shoot
   - move to cover
   - back away
   - reposition for a clear shot
   - advance along the navigation field

   Each action has a waypoint, an aim target and a fire flag. The model only ever picks one of these, so it can never ask for anything the game can't carry out.
2. **Features.** `src/ai/features.ts` describes each candidate with about 35 normalised numbers. Each feature lists its name, unit, scale, clamp and a one-line explanation. That file is the reference, so read it before you edit weights.

   The local-advantage features were added for v3:
   - `strengthShare`: our share of the HP that can engage the waypoint within the horizon.
   - `hpEdge`
   - `shotLead`
   - `routeProgress`: walkable route distance gained toward a firing position.
   - `stalled`: this walk was just reported blocked.

   The survival features were added for v4 (survivors return at full health next mission, so a wounded soldier who gets away is worth a whole soldier):
   - `kindFallBack`: a new candidate kind. The soldier falls back several units, behind a healthier ally (on the far side from the main threat) or, failing that, back along the walkable route. It keeps shooting if it has a shot.
   - `hpVsAllies`: own health minus the mean health of nearby allies. Negative means the soldier is the most hurt one around, the one who should step back. Falling back on relative health, not raw health, stops a whole battered line from routing at once.
   - `screened`: the share of nearby enemies whose line to the waypoint passes a healthier ally.

   A weight file that doesn't name a feature ignores it, so older weights behave exactly as before. The strength map, the costly part, is built only for weights that name `strengthShare` (`ObservationOptions.strength`). FallBack candidates are proposed only for weights that name `kindFallBack` (`ObservationOptions.fallBack`).
3. **MLP.** `src/ai/model.ts` scores every candidate with a small multilayer perceptron. It has two outputs:
   - **danger**: the expected share of own HP lost over the horizon.
   - **kill**: the chance of killing the target.
4. **Rule.** `decision.rule` picks one of two rules:
   - `"bands"` (the default; v1 and v2): the soldier picks the candidate in the lowest danger band (`riskBands`, for example `[0.15, 0.35, 0.6]`, gives safe / low / some / high). Ties within a band go to the candidate with the highest kill. Danger always comes first.
   - `"net"` (v3): the soldier picks the highest `kill − dangerWeight × danger`. A big enough kill can justify a little danger. Under bands, two equal lines each see only risk in advancing, so neither moves.

   Traces, the rescore tool and the inspector show each candidate's score.

The weight file format is `"pluto-soldier-mlp"`, with feature names stored next to their columns. `parseModel` validates the file and fails with the first problem it finds. Its SHA-256 hash identifies the weights in every scorecard and replay.

## Cover slots: hide, peek, fire (v7)

Weights that name `kindCoverSlot` (`ObservationOptions.coverSlots`) get **coverSlot** candidates: a plan to use one cover anchor (`terrain.cover.anchors`) deliberately, not just to stand next to it. The loop is seek, reserve, approach, hide, peek and fire, then hide again or relocate.

- **Candidates.** Up to 6 free anchors within 8 u whose protected side faces the threat, nearest first, plus the slot the soldier already holds. A slot whose straight walk is blocked by its own cover gets a *via* point round the corner (the peek point, or 0.6 u past it). A side-peek slot hides up to 0.7 u short of its peek edge (`SIDE_HIDE`) when that spot is as hidden as the anchor, so the step out is short.
- **Reservation.** One soldier per slot. A slot is reserved for 1.5 s, refreshed while the soldier makes progress, and released on death, boarding, knockback, cover destruction, two peeks without a shot, or a new plan.
- **Plan hold.** The controller keeps a slot plan at least 0.8 s, unless the slot stops protecting (`slotHidden` < 0.5), a rocket is incoming, or damage spikes. After that it leaves only for a 0.05 score gain.
- **Peek cycle** (`simulation.coverStep`). Behind low cover the soldier crouches to 0.65 u (0.15 s transition). It peeks once the weapon is within 0.15 s of ready, either standing up or stepping out to the side; on a side peek it stays crouched until a standing muzzle has a line to the target. It fires from the peek point, or from where it stopped short of it, but not on the move: a moving aim has about twice the spread, and the cover's edge clips it. Burst time counts from the first shot. It keeps firing while the next shot is under 0.5 s away and the peek is under 0.6 s old, hides by 0.9 s (plus 0.5 s for a side step), then stays hidden at least 0.3 s.
- **Scoring.** Slot options reuse the v6 units through duty-cycle features: exposure = peek share × peek exposure + rest × hidden exposure, with damage scaled to the slower fire cycle. With `coverSlots` on, `dpsAtPoint` also counts enemies that can see the head, not just the muzzle point, for every candidate. New features (`src/ai/features.ts`): `slotHidden`, `slotFlank`, `slotDurability`, `slotBlast`, `slotCrowd`, `coverIdle`, `rocketIncoming` and `inSlot`. In v7 they feed hidden units for flank risk (→ danger), blast risk from rocket carriers in reach of a crowded slot (→ danger), fragile cover (→ danger), no shot from the peek pose (→ less kill), staleness (about 2.5 s+ in a slot without firing: the slot loses kill, and advance and reposition gain it) and rocket-stay (a rocket on the way: staying put → danger).
- **Relocation** comes from those features: a flank, a rocket, repeated damage, a destroyed or blocked slot, an advance order (the commander layer), or about 3 s without progress.

Cover checks for scenarios: `takesCover`, `separateSlots`, `relocates`, `maxExposure`. Scorecards also report seconds exposed, seconds in cover, peeks, slots taken (churn) and cover idle time (in a slot 1.5 s+ after the last shot) for named soldiers.

## Commander layer: squads, odds and a line

`src/ai/commander.ts` adds coordination above the individual soldier. A weight file opts in with a `commander` block: any subset of `CommanderConfig`, with the rest defaulting. Weights without one never build a commander and play exactly as before. The block joins the weights' hash; settings added after v5 (`byWeapon`, `follow`, `supportSize`) join it only when switched on, so v5 keeps its hash.

Every `refreshTicks` (30, so twice a second) the commander:

- **Forms squads.** Each side's soldiers are sorted across the line of advance and cut into squads of about `squadSize` (8), standing side by side. Remnants merge into the nearest squad, and newcomers join one. A side with fewer than `minSide` (6) soldiers left has no squads: a skirmish is the soldiers' own business.
- **Squads by weapon** (`byWeapon`, v6). Soldiers squad with others of the same reach, so one line suits every soldier in the squad. Weapons other than the side's most common form support teams of `supportSize` (3), small enough to stay in one sector of the front. With `follow`, a support team presses when its nearest main squad presses and falls back when it falls back, each to its own line.
- **Measures local odds.** Each squad's odds are the square-law share (DPS × HP) of everyone near it: 0.5 is even.
- **Sets a line and a posture.** The line is a depth short of the nearest enemy front, along the squad's axis. Lines are paced: never more than `slack` ahead of the squad's median soldier (`paceBy`), so the squad arrives together.

| Posture | When | Line |
| --- | --- | --- |
| approach / wait | before the side goes in | the standoff, `margin` outside enemy reach |
| advance | gone in, even odds | `goDepth` × own reach |
| press | odds ≥ `pressAbove` (0.6) | `pressDepth` × own reach |
| hold | engaged at even odds | stays where it is (never moves forward) |
| fallBack | odds < `fallBackBelow` (0.3) | back to the standoff, unpaced |

The side goes in once `assembled` (75%) of it is in place at the standoff, `commitAfter` (4) seconds after the first squad starts waiting, or as soon as any squad is engaged.

Soldiers read the commander through features, and the model still decides how to fight:

- `squadOdds`
- `lineOver`: how far the waypoint is beyond the line
- `lineProgress`: how much nearer the line the waypoint is than the soldier now
- `squadPress`, `squadFallBack`
- the **toLine** candidate (`kindToLine`): a straight step of up to 3 u toward the line, forward or back. It is proposed only for weights that name `kindToLine`.

Lessons from tuning v5 (all against v4 on the tune maps unless noted):

- **Pace by the median soldier, not the last.** Pacing by the 80th percentile let wounded soldiers who were hanging back on purpose freeze every line: the v5 mirror stalled at 90 s in all 16 battles.
- **Fall back only when clearly outgunned.** At `fallBackBelow` 0.4, squads already engaged at slightly bad odds all turned and walked out of reach under fire, and were cut down. v5 lost 0-2 to v4 on the validation map (60 dead vs 17). At 0.3, holdout went from 7-5 to 11-1.
- **The spearhead is off by default.** `spearheadAbove` makes the best hold or advance squad press when none is pressing, so that two even lines do not settle into a standoff. At 0.45 it cost v5 13-3 → 11-5.
- **Keep the line deep enough.** `goDepth` 0.7 with `tolerance` 0.75 went 8-8; 0.85 with 1.5 went 11-5.

Lessons from v6 (against v5, tune maps, 1 in 3 or 1 in 7 soldiers with sniper rifles):

- **One line per weapon.** A mixed squad's line suits only some of its soldiers. In v5 a squad half snipers held 20 u out and its rifles never fired; v5 beat v4 only 9-7 with 1 in 3 snipers, against 13-2-1 with rifles only.
- **Support teams must be small.** With few snipers, one sniper squad stretched across the whole front and its odds meant nothing: 8-8. Teams of 3 (`supportSize`) won 14-2.
- **Support follows the main squads.** `follow` took 1 in 3 from 12-4 to 14-2.

`scripts/ai-commander.ts` prints a commander timeline for one battle: each squad's posture, size, odds, line and front, and whether its side has gone in. With `--kinds` it also prints the members' mean distance past the line and their last chosen kinds. It is the first tool to use when a commander-led model stalls or routs:

```
... scripts/ai-commander.ts --weights ai/weights/v5.json --opponent ai/weights/v4.json --map craters:3 --swapped --every 3 --kinds
```

## Skills: weapon training as add-ons

A skill (`ai/skills/<name>.json`, format `"pluto-soldier-skill"`) teaches one weapon. It is not a new base model: `withSkills(base, skills)` bolts any number of skills onto any weight file (v3, v4, ...). Each skill brings its own features and hidden units, and adds to the outputs only through its own units. Removing it removes exactly what it added.

Training is per soldier: `sim.skills[i]` is a bitmask by `WEAPON_ID` (scenarios: `"skills": ["rocket"]` on a soldier, or `army.loadout.<role>.skills`). A soldier uses a skill only when they are trained in its weapon and the loaded model carries it, so any combination of skills per soldier works.

How it works:
- **Untrained soldiers** get exactly the old candidates, with the game choosing the weapon (`selectWeapon`). Every skill unit gates on `trained` or on the weapon-choice copies, so their play is byte-identical with or without skills loaded.
- **Trained soldiers** also see each firing option fired with their other weapons (notes tagged `[rifle]` etc.). The chosen option's weapon goes into the intent (`Intent.weapon`), and the game fires that weapon if the soldier carries it.
- The base model knows nothing about weapons, so a skill must decide between the copies itself. Otherwise the base's unrelated preferences pick the weapon.

Skill features (only measured when the model carries a skill):
- `wpnRifle` … `wpnRocket`: the weapon this option fires.
- `autoWeapon`: the option uses the game's own pick.
- `trained`: the soldier is trained in this option's weapon.
- `blastExtra`, `blastAllies`: what a rocket fired at the target from the waypoint would catch. The rocket bursts on the first soldier in its path, which is often an ally in front. These are set on every firing option of a soldier who carries a rocket, so a skill can also tell when *not* firing it is the mistake.
- `trainedRifle`, `trainedSniper`, `trainedShotgun`, `trainedRocket`: the soldier is trained in that weapon. Unlike `trained`, these are set on every option, including moves that don't fire, so a skill can change where a soldier stands. (The heavy laser in `config.ts` is a developer fixture, not an infantry weapon; it has no skill.)

`rocket-crowd`, the first skill: never waste the single rocket on one soldier, never blast your own side, and otherwise use it exactly as an untrained soldier would. Results:
- `rocket-crowd` scenario: the trained soldier rifles the lone enemy, then rockets the huddle of four. All five are down in 3.3 s; untrained, 0 kills in 8 s.
- `rocket-friendly` scenario: the trained soldier holds the rocket rather than blast the ally standing among the enemy.
- 30 v 30 armies where everyone carries a rocket and only one side is trained, 8 maps × both sides: the trained side wins 11–5 (8–8 when neither is trained). Deaths: 371 trained vs 417 untrained. The trained side's rockets hit 63 friends vs 91.

Rockets can still hit friends because the check happens at decision time, and the shot can come a few ticks later. An earlier draft that also rewarded crowds lost 2–14: it pulled trained soldiers forward into rocket range.

`sniper-range`: a sniper wins at range and loses up close (60 damage every 1.8 s against a rifle's 9 every 0.46 s). A trained sniper therefore discounts the kill value of any option that leaves it exposed or lets enemies close in. It still fights at the front when that is the only ground, and it doesn't hang back at a fixed distance. Results, measured on mixed armies rather than all-sniper ones:
- `sniper-standoff` scenario: one sniper 14 u from three riflemen. Trained, it kills all three and survives; untrained, it dies after two kills.
- 30 v 30, every 5th soldier rifle+sniper, only one side trained, 8 maps × both sides: 14–2. Snipers dead: 41/96 trained vs 92/96 untrained. Adding a shotgun to the carriers: also 14–2.
- Denser sniper squads (8 v 8 half snipers, 16 v 16 one in three) come out about even: no gain, no harm.
- The penalty lowers `kill` rather than raising `danger`. When a sniper is caught inside rifle range, the base's danger is already near 1 on every option. Extra danger saturates all of them, erases the base's own escape signal, and the sniper stands and trades. That version died faster than an untrained sniper.

The results above are historical (code defaults, hitscan). **Distance keeping (2026-12-10, play tuning: health 20, rifle range 18).** At health 20 the exposure features are five times larger, and the original skill broke two ways: its exposure discount drove every option's kill to about 0, so a sniper issued mid-battle stood in the rifle exchange; and its `3 × trainedSniper` gate leaked, lowering kill for untrained soldiers too. The skill now:
- gates at 10 and caps the exposure discount (`exposedCap`), so untrained play with the skill attached is byte-identical to no skills again (`--train none` digests identical);
- keeps distance from the **closest** enemy, seen or not, through three features measured only on trained soldiers' options: `nearestSpacing` (waypoint to the nearest enemy / own longest range), `spacingNow` (the same, from where it stands) and `nearestReach` (that enemy's effective range / own range). Paired units reward the spacing an option gains, `nearestSpacing − spacingNow`, while `spacingNow` is under `nearestReach + 0.15` (and, weaker, `+ 0.21`). A relative reward never saturates `kill`. With `nearestReach` clamped at 0.75 that is 90% / 96% of sniper range against rifles at play tuning (no fixed distances: about 14 u against 10.5-u rifles at code defaults, and capped against enemy snipers). Spacing beyond 0.96 earns nothing, so it does not flee out of reach;
- settles for the shot: the reward switches off while the weapon is within 0.6 s (its settle time) of ready unless the sniper is deep inside the band, so it shoots, then moves during the reload.

Measure it with `scripts/ai-sniper.ts --suite sniper` (scenarios `sniper-assign`, `-stationary`, `-flank`, `-cornered`, `-mixed`, `-squads`, all at play tuning): time to the first outward move and to the band, nearest-enemy distance, time inside enemy range, shots, kills, survival. Results and the army sweeps are in the skill's `notes`. Known limits: v4–v6 ignore rifle long shots in danger (rifles reach 2 × range), so a sniper in the band still takes long-shot hits from several rifles, and a badly wounded one may wait just out of its own reach.

**Sniper targets (all AIs, built-in and models, skills on or off).** A soldier carrying a sniper rifle aims at the visible enemy nearest 22 u away (2 u inside its reach), beyond the rifles' fight, rather than at the nearest one: `Battlefield.sniperTarget` in `src/simulation.ts`. It checks line of sight on at most 4 candidates. If any enemy is within its own reach + 3 u of the sniper, the usual nearest-target rule applies, so a sniper still shoots whoever threatens it. Models get this target as the aim of every firing candidate (`observe`). Before this, a sniper's nearest target was usually also its rifles' target and often died just before the shot.

A due shot that cannot fire (no target, out of reach, lane blocked) retries 3 ticks later, for both the built-in AI and models. The built-in AI used to skip a whole interval, which cost a sniper 1.8 s every time its target died first.

No skill for the other weapons:
- **Shotgun:** fights almost never come within its 4 u reach (0% of the time in 30 v 30 armies), and charging across rifle range to get there is suicidal. Every shotgun skill tried, including one that offered a close-in move, played exactly like no skill. Making shotguns useful is a balance question (range, or close terrain), not an AI one.
- **Laser rifle:** v4 is already the rifle model, and a rifle-only soldier has no weapon choice to make.

In the game, skills follow weapons: a soldier whose AI profile has skills on gets every skill bit (`ALL_SKILLS`), and the observation only counts weapons the soldier carries and the model has a skill for. A weapon issued mid-battle therefore brings its skill with it. There is no training system beyond that yet.

## Tactical Jumpjets prototype

The tactical Jumpjets prototype adds optional control for escapes, clear firing angles and useful route shortcuts. It is **experimental**. The editable skill is `artifacts/jumpjet-balanced.json`, outside the automatic `ai/skills/` bundle. `tests/jumpjet-ai.test.ts` contains a frozen fixture network so the capability's tests work in a fresh checkout. See `ai/results/jumpjets.md` for the original prototype measurements and limitations.

A skill's existing `weapon` field can name `jumpjets`; inventory/training slots come from `INFANTRY_ITEM_ID`, while actual firing weapons still come from `WEAPON_ID`. A soldier needs the item, its training bit, and the loaded skill. An issued item inherits the profile's existing skills setting.

Trained carriers explicitly choose between walking/holding (`Intent.jump = false`) and jumping to an exact landing (`true`). Omitting the field preserves automatic hopping for existing controllers. Rejected launches spend no cooldown and request a new decision; a landing blocked after takeoff retains the spent cooldown. A jump already in flight keeps its original destination.

The observation samples two rings (5 and 9 units, eight directions each), validates flight arcs and landings with the simulation's pure planner, and keeps at most six jump options. They can cross terrain that walking candidates cannot. Travel time is the actual 0.85-second flight; route exposure samples three points along the lifted arc. Destination and approaching threats still contribute to the base model's danger estimate.

New features, available only to opted-in trained carriers:

- `kindJump`, `trainedJumpjets`: the action and training gates.
- `jumpEscapeGain`: current exposure minus landing exposure and estimated flight damage. Height alone earns no reward.
- `jumpShotGain`: gains a clear shot at a target **already within weapon reach**. Closing into range earns no angle bonus.
- `jumpRouteSaved`: walking time avoided for equivalent route progress, minus flight time. Zero for unknown routes or an existing clear shot.

The fixture network charges a cooldown cost for every jump, discounts exposed landings, rewards clear angles and route time saved, and rewards escape only when its safety improvement exceeds the soldier's remaining-health fraction. These are starting weights, not a demonstrated army improvement.

Run the dedicated paired scenarios with:

```
node --experimental-strip-types --no-warnings scripts/ai-test.ts --suite jumpjets --weights ai/weights/v4.json --skills artifacts/jumpjet-balanced.json --baseline ai/weights/v4.json --repeat 2
```

The suite checks escape, a rock-blocked firing angle, a navigation shortcut, preserving an already productive shot, and rejecting sniper-covered landing angles. `jumps` checks count executed jumps, rather than merely chosen candidates; flat fixtures can opt into navigation with `terrain.navigation: true`.

For army comparisons, give both sides identical equipment and train only the candidate (`ai-sweep --weapons jumpjets --every 3 --train cand --opponent self`). Also run `--train none`. `ai-bench` now accepts `--skills`, `--weapons` and `--every`, so it measures actual carriers rather than an unused skill.

## Workflow

On Windows PowerShell, `npm run x -- --flags` drops the flags. Run the scripts directly instead:

```
node --experimental-strip-types --no-warnings scripts/ai-test.ts --scenario wounded-shotgunner --weights ai/weights/v2.json --baseline legacy
```

### `scripts/ai-test.ts`: run scenarios

| Flag | What it does |
| --- | --- |
| `--scenario <name>` (repeatable) | Run one or more scenarios. |
| `--suite practice\|validation\|scale` | Run every scenario in a suite. |
| `--weights <file>` | The weights to use. |
| `--opponent-weights <file>` | Weights for the opponent side when it runs the model: a head-to-head, for example v3 vs v2 in `mirror-army`. By default the opponent uses `--weights`. |
| `--skills <a,b>` / `--opponent-skills <a,b>` | Attach skills (`ai/skills/<name>.json`, or a path) to `--weights` / `--opponent-weights`. |
| `--baseline legacy\|scripted\|other.json` | Also run a baseline to compare against. |
| `--trace <name,...>` / `--trace-all` | Which soldiers to trace. |
| `--timeline <ticks>` | Print a timeline at that tick interval. |
| `--repeat <n>` | Run each scenario several times. A mismatch between repeats is a determinism bug. |
| `--swap` | Army scenarios only: swap the two sides. |

Each run writes these files to `artifacts/ai/runs/<scenario>/<label>/`:
- `summary.txt`: checks, score and the decision trace for the soldiers you are watching.
- `scorecard.json`
- `trace.json`: every model decision for traced soldiers, with all candidates, features and outputs.
- `replay.json`: a v2 replay that the browser can open.

### `scripts/ai-rescore.ts`: try weights on recorded decisions

```
... scripts/ai-rescore.ts --trace <trace.json> --soldier shotgunner --tick 211 --weights ai/weights/v2.json --weights my-edit.json
```

This re-scores recorded decisions with one or more weight files and shows where they would choose differently. Use it to check an edit on the exact moment you are trying to fix before you run anything. Without `--tick`, it lists every decision where the weight files disagree.

### `scripts/ai-bench.ts`: cost at scale

```
... scripts/ai-bench.ts --count 500 --weights ai/weights/v2.json --ticks 900 --seeds 3,11
```

This reports the time per tick for the model against the legacy AI in a 500-vs-500 battle, split into shared summaries (threat map), per-soldier observation (candidates, raycasts) and inference. The model must stay affordable on phones.

### `scripts/ai-sweep.ts`: army battles across maps

```
... scripts/ai-sweep.ts --weights ai/weights/v4.json                                  # vs the built-in AI
... scripts/ai-sweep.ts --weights my-v5.json --opponent ai/weights/v4.json             # head-to-head
... scripts/ai-sweep.ts --weights ai/weights/v4.json --opponent self --skills sniper-range --weapons sniper --every 5
```

This runs 30 v 30 army battles on generated maps, each map from both sides to cancel spawn advantages. It prints one line per run and then a tally: wins on survivors, deaths, wounded saved and lost, friendly hits, and specialist deaths. Use it to back up any "wins N-M over K maps" claim. A practice scenario is one map from one side.

| Flag | What it does |
| --- | --- |
| `--weights <file\|legacy>`, `--skills <a,b>` | The candidate side. |
| `--opponent legacy\|self\|<file>`, `--opponent-skills` | The other side (default `legacy`). `self` is a mirror on the candidate's controller. Use it for skill experiments, where only the candidate side is trained. |
| `--maps <set\|list>` | `tune` (default: 8 maps), `quick` (the first 4), `validation` (craters:3, the `army-craters` map, so don't tune on it), `holdout` (6 archetypes nothing was tuned on), `all`, `skill-reports`, or a list like `craters:5,canyon:23`. |
| `--weapons <a,b>`, `--every <n>`, `--specialists both\|cand`, `--train cand\|both\|none` | Give every nth soldier extra weapons, and train one side, both or neither in them. `--train none` is the control. |
| `--per-team`, `--time`, `--seed`, `--one-side`, `--filter`, `--wounded <hp>` | Army size, time limit (90 s), simulation seed (201), skip swapped runs, run only matching labels, and the threshold for counting a soldier as wounded (40). |
| `--save <file>`, `--compare <file>` | Save the sweep, or compare digests with a saved one. Identical digests mean identical fights. Use this to prove a code change leaves existing weights unchanged: save before the change, compare after. A changed digest sets exit code 1. |

The v4 weight notes (vs legacy: 16-0, 171 dead, 90 wounded saved) reproduce on `tune`. The `rocket-crowd` and `sniper-range` numbers in this README reproduce on `skill-reports`, which includes the validation map. Report new work on `tune`, and confirm it on `validation` and `holdout`.

### `scripts/ai-replay.ts`: why a saved battle went the way it did

```
... scripts/ai-replay.ts                                    # newest file in artifacts/replays
... scripts/ai-replay.ts artifacts/replays/pluto-replay-<time>.json --every 2 --until 20
```

This tool re-runs a battle replay, or a flag's replay, headlessly. It checks every recorded state hash and prints a timeline for each side. It takes a couple of seconds, even at 100 v 100. The columns are:

- alive and died
- shots (every shot that fires hits)
- **reach**: soldiers with an enemy in range, meaning guns actually in the fight
- **front 2/5/10**: soldiers within 2, 5 and 10 u of their side's most forward soldier. A thin front against a thick one means that side is arriving piecemeal.
- mean predicted danger and kill
- the mix of chosen candidate kinds

Totals and the hash check follow the timeline. Run it first, before you write any ad-hoc analysis.

### Model identities

The enemy AI comes in three tiers. Each new model should belong to one of them:

1. **Dumb animals**: the built-in AI.
2. **Intelligent but uncoordinated fighters** who retreat when wounded: v4.
3. **A disciplined army**, which should be the strongest. It falls back when it lacks the advantage, presses when it has it, and works to create it: v6 (squads by weapon), which replaced v5, both built on the commander layer (see above). Many future models are expected to use that layer.

v7 ("cover fighter") is v6 plus deliberate cover use (see *Cover slots* above). It's a disciplined-army model and a candidate to replace v6.

v1–v3 are retired to `ai/weights/retired/`. They aren't bundled or in the results library; tests still use them as fixtures. Their final 30 v 30 records are in commit d4d0bd0's battery run: v2 was a weaker v1, and v4 superseded v3.

### Results library: `ai/results/` (read this before running a test)

Every model in `ai/weights` has already played the built-in AI, itself, and each other model under four conditions: 30 v 30 and 100 v 100, each with rifles only or with 1 in 7 soldiers carrying a sniper rifle. Each cell is 16 battles: the `tune` maps, from both sides, with a 90 s limit. The battery is defined in `src/ai/results.ts`.

- **`ai/results/summary.md`** lists each model's traits and stats, followed by the head-to-head grids. Read it first. It usually answers "how does vN behave" or "does vN beat vM" without running anything.
- **`ai/results/results.json`** holds the full data: per-side deaths, wounded saved and lost, hits, decision mix, advance and cohesion at first contact, cohesion 10 s later, gun share, and digests. **Gun share** is a side's share of all soldiers with an enemy inside their weapon range, averaged each second over the 20 s after first contact. Because every shot hits, the side with more guns in reach wins disproportionately, so gun share above 50% means the side created the local advantage.
- **`/ai-results.html`** on the dev server (`npm run dev`) shows the same results as a page, refreshed every 10 s. It's dev-only and not part of the build.

**When a cell goes stale.** A cell records the hashes of its two models and a *code key*: a hash of every source file reachable by imports from `src/ai/sweep.ts`. Editing a model therefore makes only that model's cells stale. Editing the simulation or AI code makes every cell stale. Stale cells show with `*` in the summary and faded on the page.

To bring the cells up to date:

```
npm run ai:watch                                   # leave running: reruns stale cells whenever ai/weights or src/ change
... scripts/ai-results.ts                          # one refresh: only missing or stale cells (~900 battles from scratch)
... scripts/ai-results.ts --status                 # what is current, stale or missing; runs nothing
... scripts/ai-results.ts --only v3 --force        # rerun one model's cells
```

The runner uses worker threads at below-normal priority, by default one per core minus four (`--jobs n` sets the count). It saves each cell as soon as it finishes. A battle that runs past 180 s of real time is stopped and counted as timed out. Commit the refreshed `ai/results/` together with any model or code change.

## Suites

The suites are defined in `ai/scenarios/suites.json`.

- **practice**: hand-built situations, each with a few named checks. Iterate on these. `mirror-army` puts 30 v 30 on the model, both sides, on a crater field. Its `casualties` checks fail when the two lines stall out of reach, as v2 does. `rotate-wounded` checks that a wounded soldier gives the front to a fresh ally and lives; v3 and the built-in AI lose it.
- **validation**: scenarios you **don't tune against**. Run them only to confirm that a change generalises. If you tune against them, they stop telling you anything.
- **cover**: `cover-wounded-outranged`, `cover-two-slots`, `cover-flanked` and `cover-peek-duel`, the acceptance tests for cover slots (v7). Tune on these.
- **scale**: `army-500`, used for performance and sanity checks.
- **sniper**: distance keeping for trained sniper carriers at play tuning (see *Skills*). Run with `scripts/ai-sniper.ts --suite sniper --weights W --skills sniper-range,rocket-crowd` for the distance metrics.

A scenario file (`ai/scenarios/*.json`) contains:
- terrain (rocks, craters, hills)
- soldiers with names, teams, HP, weapons and positions
- per-side controllers (`model` / `legacy` / `scripted`)
- scripted behaviour
- a `watch` list
- `checks`: survives, kills, takes a safe shot, no waypoint shuffling, casualties (at least `min` deaths, optionally for one team and `before` a tick), takes cover, separate slots, relocates, max exposure, and so on.

## Iteration loop

1. Run the practice suite with `--baseline legacy` and read `summary.txt` for each failing check.
2. Open that run's `replay.json` in the inspector and find the decision that went wrong.
3. Look at that decision's features. Edit the weights, either in a copy (`ai/weights/v3.json`) or by changing a few numbers.
4. `ai-rescore` the bad decision with the old and new weights, and confirm the choice changes for the right reason.
5. Re-run practice and then validation. Run `ai-sweep` against legacy and head-to-head against the previous version (and on `holdout`). If you changed code under `src/`, run `ai-sweep --compare` to show that older weights still play the same. Run `ai-bench` if you added width.
6. Commit the new weight file. Never edit a weight file that a published replay or scorecard refers to. Make a new version instead.

## Decision inspector (browser)

Run `npm run dev`, then open `/?replay=/artifacts/ai/runs/<scenario>/<label>/replay.json`, or use **Load replay file** in the replay panel.

- The replay re-runs the scenario from its embedded scenario, settings and weights, and checks state hashes against the recorded checkpoints and decisions against the embedded trace.
- The panel shows, for the selected soldier:
  - the decision in force
  - every candidate with its band, danger and kill
  - the rule that picked the winner
  - the chosen candidate's features
  - what happened before the next decision
- On the map, the waypoint is drawn as a green dashed line. The target line is red, and solid while the soldier is firing.
- Flag buttons jump to key moments: the first exposure, first shot, first hit, blocked moves, death and each scenario check.
- Seeking backward re-runs the fight from the start.
- Limitation: if a run drifts between Node and the browser, the inspector flags the tick where it diverged. It doesn't fall back to recorded positions.

## In the game

Every soldier follows an **AI profile**: the built-in behaviour, or a model with weapon skills on or off. `installSoldierAi` (`src/ai/game-controllers.ts`) installs a profile per soldier, so built-in and model soldiers can share a side. Soldiers on the same weights share one controller. Soldiers spawned later follow their side's default. Each model has a short tag (`MODEL_TAGS` in `src/ai-catalog.ts`: v1 first draft, v2 cautious, v3 aggressive, v4 wounded fall back). The tags live in code because changing a weight file changes its hash.

**Sandbox.** The **Tuning → Soldier AI** tab chooses, for each side, the built-in AI or any bundled weight file, plus a weapon skills checkbox (greyed out for the built-in AI). The choice takes effect at the next battle. Battle replays (v1) store the full weight files, with the skills included, and each side's skills flag (`soldierAi[n].skills`; older replays have none and read as off). So they always play back the way they were recorded.

**Missions.** The level editor's **Game settings** screen (`npm run editor`) holds global settings. **Save** writes them to `content/game-settings.json`, which the game bundles (`GAME_SETTINGS` in `src/content-library.ts`):
- **AI profiles:** name, model and skills. The Built-in profile can't be changed or deleted. Deleting a profile lists the ranks and levels that use it and switches them to Built-in.
- **Player ranks:** 1 to 10, each with a name and a profile. Player soldiers follow their rank's profile. The number of ranks is the promotion cap, and soldiers above a lowered cap count as the top rank.

Each level picks its **Enemy AI** profile (`Level.enemyProfile`; missing or deleted means Built-in). With the default settings (one Built-in profile, ten Built-in ranks), missions play exactly as they did before profiles existed. The sandbox keeps its own ten-level roster; ranks apply only to missions.

### Flagging mistakes

When a soldier does something wrong, select it and press **⚑ Flag AI mistake** on its card. The game pauses. Write what the soldier should have done, then press **Save flag**. This saves `pluto-flag-<date>-t<tick>-s<id>.json`, which holds the note, the soldier and the battle replay up to that moment.

Under `npm run dev`, exported files go to `artifacts/replays/` in the repo (gitignored), not the browser's Downloads folder. That covers **Save replay file** (the whole battle so far, mid-battle too), flags, truck traces and benchmark reports, and it works from a phone on the LAN as well. Production builds download as usual. The newest file there is usually the one the person means. The button works in live battles and in v1 replays. It doesn't appear for trucks or during scenario (v2) playback.

Turn a flag into a scenario:

```
node --experimental-strip-types --no-warnings scripts/ai-flag.ts pluto-flag-....json [--back 2] [--radius 25] [--allies 8] [--enemies 16] [--seconds 8] [--name x] [--run]
```

- It re-runs the battle and confirms the state hash at the flagged tick matches. If it doesn't, it warns you.
- The scenario starts `--back` seconds before the flag, because people flag after they see the mistake.
- It keeps the flagged soldier as `subject`, plus the nearest allies and enemies on foot within the radius. Soldiers keep their position, HP and weapons. Soldiers that overlap are moved apart slightly so they can be placed.
- The output is `ai/scenarios/flags/<name>.json`, with the player's note in `description`.
- The checks are placeholders (survives, no shuffling, safe shot). **Replace them with checks for what the subject should have done.** The note says what that is.
- The weights are the ones the battle used: the matching file in `ai/weights`, or a copy saved beside the scenario if none matches. If the battle used the built-in AI, the newest bundled weights are used.
- It lists what the scenario leaves out: vehicles, distant enemies, cooldowns, momentum, orders. Read that list before you trust a result.

When a flagged scenario reproduces the mistake and the checks fail for the right reason, move it into `practice`, or into `validation` if you won't tune against it.
