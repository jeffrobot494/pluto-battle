# Pluto Battle soldier AI build plan

Build a switchable infantry controller, a test runner that plays repeatable fights, and a replay inspector that shows what a soldier saw and why it chose its next move. The first playable test is a wounded shotgunner using a rock for cover, then taking a shot when a rifleman comes close.

The runtime function `decide(battlefield, soldierId)` returns `{ moveTo, aimAt, fire }`. All model-controlled soldiers share one set of weights. Each soldier makes a tactical decision about five times a second. Pluto Battle carries it out in the existing 60 Hz simulation.

| Where | What it does |
| --- | --- |
| Game simulation | Supplies battlefield state and applies movement, aim, and fire. It resolves collision, line of sight, cooldowns, damage, and physics. |
| Soldier controller | Turns the battlefield into a short list of possible actions, scores each one with the model, and chooses the intent. |
| Test runner | Loads a scenario, runs the real simulation without graphics, and saves a scorecard and decision log. |
| Replay inspector | Replays the same fight in the browser and shows the decision log alongside the action. |
| Astra | Writes or edits the model's weights, runs practice scenarios, and uses the results to decide which weights to change. The browser evaluates the weights locally. |

## 1. Build the headless runner and the first fight

Use the same TypeScript simulation that the browser uses. Start from the patterns in `scripts/balance-check.mjs` for seeded batches, `tests/terrain.test.ts` for placing a rock, and `tests/vantage.test.ts` for constructing a small battle with exact spawns. Save named scenarios as data so we can change a position or weapon and rerun the fight without editing the runner.

A scenario records its version, terrain fixture or map and seed, battle seed, starting soldiers and their weapons and health, controller assignments, any scripted events with their simulation ticks, and the time limit. Use scenario names for individual soldiers and resolve them to the simulation's stable IDs at spawn. Record the game revision and the resolved starting settings with each run.

**First scenario.** Spawn the wounded shotgunner behind a rock and the rifleman in the open beyond shotgun range. Script the rifleman's approach around the rock while the game still handles its legal shots and damage. Set up a brief window where the shotgunner can take a short step to get a clear shot while the rifleman is in range. Validate the geometry with a scripted shotgunner first. The scenario should check that the shotgunner survives, stays protected through the opening threat, and lands the shot when the window opens. Also record how today's AI does against the same opponent.

**Done when** the same command runs the fixture twice with matching events and outcome. The scorecard identifies the moment each check passed or failed.

## 2. Connect the controller and record its decisions

Add a controller boundary inside `BattleSimulation.step()` for on-foot infantry. Keep the current controller as the default and allow the runner and a developer setting to select controllers per side. Use a scripted controller to exercise the same intent interface the model will use. Truck crews continue to use their existing controls during the infantry experiment.

- **Move.** Accept a short waypoint on reachable ground or a request to hold. Use existing terrain, steering, and collision code to get there. Include a step along the existing navigation field as a possible action for advancing over longer distances. That field leads toward enemy positions, so a chosen cover waypoint needs to be followed as its own local goal. Budget any extra route queries.
- **Aim and fire.** Pass a target ID and a fire request. Track the live target between decisions and let the game apply its weapon-selection, range, terrain, friendly-blocking, and cooldown rules at the moment of firing. Clear stale intents on death or a change such as boarding a vehicle. Reconsider a blocked waypoint or a dead target on the next available decision slot.
- **Schedule.** Start with one decision every 12 simulation ticks, staggered across soldiers. Build the shared observation from a consistent tick boundary before applying that tick's movement. Use stable tie-breaking and simulation ticks so the same setup can be rerun.

For watched soldiers, log the tick, inputs with units and feature names, candidates and reasons any were ruled out, scores, chosen intent, and what the simulation did with it. Include events such as reaching cover, getting blocked, holding fire, firing, and taking damage. Save summaries for the rest of the battle. Capture detailed traces on demand and around interesting events so a 1,000-soldier run stays manageable.

**Done when** a test shows the difference between choosing a bad move and choosing a good move that the game cannot execute. The default controller reproduces the same baseline runs and passes the existing simulation and replay tests.

## 3. Build the observation and write the first weights

Give the controller a shared battlefield snapshot containing every living ally and enemy, terrain, and cover. Precompute the static map from terrain and navigation data. Update shared occupancy and threat summaries from all units at decision time. For each soldier, use the spatial grid to pull exact details on units that could affect the options it is considering, including threats whose weapons reach from farther away. The first model reads those shared summaries and local details. Every distant unit contributes to the shared view.

| What the model receives | Examples |
| --- | --- |
| The soldier | Health, recent damage, movement state, carried weapons, active weapon range and damage, time until it can fire |
| Allies and enemies | Team presence across the map, local positions and elevation, enemy weapon reach, friendly units in the firing line |
| Terrain and cover | Walkable ground, elevation, obstacles and cover relative to threats, how exposed the route to a candidate waypoint is |
| Proposed action | Waypoint and travel time, target and distance, whether the action requests fire, shot availability now and from the proposed position |

Start with a small, bounded list of complete action options per soldier. Include holding position with the trigger released, holding position and shooting at a target, moving toward cover, backing away, repositioning for a shot, and advancing along a legal route when those options exist. The game generates feasible waypoints and targets. The model chooses among them. A clear shot and a safe route should appear as measured facts in the input so a trace can show when either fact was missing.

Use one small neural network for scoring, shared across options and soldiers. A starting shape is a fixed list of named input features, one hidden layer of 16 ReLU units, and two outputs per option. One output estimates danger to the soldier over the next few seconds. The other scores the chance of killing the target. Save the architecture, feature order, and scaling rules with the numeric matrices and biases, validate their shape and values, and identify each weight file by its content hash. Use the same model evaluator in Node and the browser.

**Put survival first in the decision rule.** Discard impossible actions, then take options in the safest estimated risk band and choose the best kill opportunity among them. Fix the risk bands before comparing versions. Score danger for the whole action, including travel to cover and the effect of stopping an immediate threat with a shot. The model estimates danger. Test actual survival in the simulation.

Give Astra the game rules, feature definitions and ranges, candidate list, network layout, and a few worked examples. Ask it to write the initial matrices and biases directly. Then give it practice runs and decision logs and have it revise the weights directly, keeping the scenarios, feature meanings, and scoring rules fixed for each comparison. This follows the paper's direct weight writing and its practice-and-edit procedure for Go. [Sparks of Weight-Space Programming, Experiments 5 and 6](https://rikiyat.github.io/blog/weight-space-programming/)

**Done when** Astra's weights drive both halves of the rock fight and the decision log shows a sensible change in scores as the rifleman comes into range. A saved observation can be scored with two weight files to show how an edit changes the choice at the same instant.

## 4. Add the browser replay inspector

Extend the existing recorder and viewer in `src/replay.ts` and `src/main.ts`. Give model runs a versioned replay format with the scenario, seed, settings, simulation revision, and exact weight artifact. Include checkpoint hashes and link the decision trace by tick and soldier ID. Existing battle replays should still open.

- Open a run, select a soldier, and jump to a flagged decision. Pause or step through the next few ticks.
- Show the chosen waypoint, target, and movement or firing outcome in the game view. Let the inspector show the top alternatives and both scores.
- Check that playback reproduces the headless run. Flag the first divergent checkpoint. For a run that drifts between Node and the browser, use recorded positions and combat events for the flagged clip so it still depicts the original run.

**Done when** the user can open the rock fight, jump to the first exposure or shot, and see the same decision and outcome that Astra sees in the log.

## 5. Evaluate, tune, and scale up

Add small practice scenarios first. Keep unfamiliar maps, seeds, and loadouts in a validation suite for deciding whether to accept a new version. Run candidate and legacy controllers against the same opponents with matched starting conditions. For army battles, swap which faction gets the candidate to account for map and spawn advantages.

| Scenario | What it checks |
| --- | --- |
| Rock and wounded shotgunner | Uses cover while outranged and takes a safe shot when the rifleman closes |
| Open ground with a clear shot | Engages when it has a good chance of killing the enemy safely |
| Blocked shot and crowded cover | Holds fire when an ally crosses the shot, and responds when the path to cover is blocked |
| Canyon or hill | Uses legal routes, considers elevation, and avoids shuffling at blocked paths |
| Mixed weapons and explosions | Responds to weapon range and cooldown, then resumes sensible movement after knockback |
| 500 vs. 500 | Makes decisions within the mobile frame budget while combat is active |

For fixed-duration comparisons, report survival count or rate first, then enemy casualties, time to first effective shot, damage taken, wins, and timeouts. Attribute kills to the controller's side when scripted events can also kill units. Set explicit fixture checks for passing up a safe shot and repeatedly switching between waypoints. A soldier can pass a survival check and fail its engagement check in the same run. Keep the previous weights and compare new versions on the same suite.

Profile the shared observation, candidate generation, inference, and navigation separately. Compare frame p95/p99, simulation rate, and dropped simulation time to the baseline. Use the existing target of 60 FPS at 500 vs. 500 on a physical Pixel 10 in Chrome, including repeated blasts. Start with five decisions per second and adjust it only after measuring response quality and cost. Budget the number of candidates and expensive geometry queries first. Keep the model behind the developer setting until the gameplay checks and device comparison pass. The existing benchmark procedure is in the performance section of `README.md`.

## What Astra runs

Keep the scenario fixtures and accepted weights in version control under `ai/scenarios/` and `ai/weights/`. Put generated runs under `artifacts/ai/`. The first implementation could expose these commands:

```text
npm run ai:test -- --scenario wounded-shotgunner --weights ai/weights/v1.json --trace shotgunner
npm run ai:test -- --suite practice --weights ai/weights/v1.json --baseline legacy
```

The runner produces a readable summary, a JSON scorecard, a trace for the watched soldier, and a replay. Add a way to rescore one saved observation with another set of weights, so Astra can check exactly what an edit changed before rerunning the fight. With those in hand, Astra can find the first questionable decision, check whether it came from missing information, the model's scores, or execution in the game, then make the smallest corresponding edit. Rerun that scenario and the practice suite after each weight change. Use the validation suite to choose the version to put in the game.

**First build milestone** is one real fight that runs through the same controller interface with scripted intent and then with Astra-authored weights. It produces a survival and engagement result, a trace, and a replay the user can inspect. The rest of the suite uses that same path.
