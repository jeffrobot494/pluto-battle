# Mech Walker implementation

Implemented on `codex/mechwalker-plan`, based on committed `master`. The original checkout's uncommitted squad/hangar work was not copied or changed.

## Gameplay

- Both armies share one chassis, exactly two operators, and identical tuning. Each operator independently meets the battle-start rank requirement. They retain their soldier IDs, ranks, inventories and HP, leave the infantry grid while mounted, and do not fire handheld weapons.
- Direct selection preserves pair order; area selection uses stable IDs. Only complete same-army pairs reserve equipment. Stale/failed pairs release reservations. Campaign charges occur only after successful placement. Prebattle placement commits before the clock, or leaves the chassis unfielded.
- Separate walker locomotion uses shared profile-based route fields. Ground steps, low-obstacle crossings, supported foot landings and lifted foot trajectories are checked separately. Infantry and trucks retain their own clearance profiles.
- Fixed-tick foot poses drive rendering, articulated collision and descending relative sweeps. Per-step deduplication prevents repeated damage from a held foot. An already lifted foot completes its committed landing when the chassis stops; planted feet never start steps from elapsed time alone. Real foot strikes damage allies and enemies under an explicit shared tuning flag.
- The physical cannon leads moving targets and uses finite aim speed, a torso arc and seeded spread. Walking widens spread and does not disable firing. There are no rockets or splash damage.
- Tagged world targets let rifles, snipers, rockets and mounted weapons select hulls without inventing soldier IDs for vehicles. Infantry intents accept `aimAtWorld` alongside legacy soldier targets. Combat observation version 2 counts hull/cannon contribution once and excludes mounted handheld loadouts.
- Torso, leg and foot proxies preserve the open leg gap. All projectile and blast contacts, including small foot-level blasts, use one hull HP pool.
- Destruction causes no walker blast or crew injury. Exits wait for the damaging destruction waves to finish, prefer former foot locations, search supported ground and can relocate crowds without damage. Crew rejoin the infantry grid once at their preserved HP.

## Equipment, saves and replay

Typed `OwnedVehicle` records contain persistent ID, type, army, crew IDs and optional squad association. `vehicleVersion: 2` records are authoritative. Legacy `trucks`/`crews` remain truck-only compatibility aliases and are never merged into duplicate chassis. The existing `nextTruck` field allocates identities across both types; its name is retained for save compatibility.

The armory selects driver, gunner and a new/available walker and can release a pair without losing its chassis. Pairing rejects soldiers assigned elsewhere or belonging to different squads. Battlefield controls expose Walker to both armies. Editor test armies/enemy groups support walker percentages and explicit enemy crew ranks. Existing truck access grants initial walker access; no additional unlock tier was invented.

Initial settings: rank 1 minimum (clamped to configured ranks), 600 HP, 1.5-unit speed, 0.85-unit cover height, 0.45-unit terrain step, 2.4-unit stride, 25 HP foot strikes, and a 24-damage cannon with range 13 and 0.65-second interval. All walker settings apply on restart. Walker pricing temporarily shares the existing 80-credit chassis constant with trucks; independent pricing remains a balance decision.

Surviving chassis and exact pairs carry between missions; lost hulls do not. Rank-invalid pairings retain their chassis unassigned with a deployment explanation. Partial deployments do not substitute another operator. Results preserve types/IDs/crews in campaign and editor paths, with existing result-idempotence and save-conflict protections. Combat compatibility is version 6. Checksums include vehicle identities, crew links, gait/step state, contact deduplication, reservations, pending deployments/exits, cooldowns and tagged intent targets.

There is no walker rendering in Squad Management. Both assigned soldiers remain ordinary formation members.

## Model

The subsequent concept-art visual pass replaces the cylinder hull with chamfered armor, a sloped divided canopy containing two capsule crew, twin three-slot shoulder vents, lime cheek panels, transverse hip/knee hinges, armored reverse-jointed legs, broad beveled feet and a framed cannon muzzle. Six instanced part/material families remain; each leg now uses two links. Render and leg-contact queries derive their knees from the same hip/foot pose helper. Front, side and portrait captures are in `artifacts/walker-concept-pass-*.png`. This pass was reviewed visually on the dev server; tests and benchmarks were not rerun at the user's request, so the validation figures below describe the preceding implementation.

The initial procedural model has two adjacent enclosed operator bays with narrow faction-colored front slits, an elevated charcoal hull, two articulated legs/feet and one cannon. Both armies share its geometry and materials. Six instanced part/material batches support the fleet. This is a gameplay greybox, not final approved production art. Gameplay and the earlier mech silhouette were inspected before modeling; the old single-pilot cockpit was not copied.

## Validation commands

```text
npm run test:walkers
npm run benchmark:walkers
npm run build:browser-fixture
```

On Windows, set `BATTLE_STATIC=1`, then run `npm run test:walkers:browser`. Browser workloads cover 1, 12, 24 and 48 walkers per side, eight trucks, and 500 soldiers per side. `WALKER_COUNTS`, `WALKER_MODES` and `WALKER_TICKS` narrow the Node runs. Node modes measure firefights, low-cover traffic and simultaneous foot contacts separately; every case also destroys all walkers and checks exact crew HP preservation.

The initial shared dependency installation lacked package `.bin` wrappers. The final worktree has its own copy of the existing dependencies, with command wrappers rebuilt offline. Normal `npm run build` now succeeds; the original checkout's dependencies were not modified. The editor's production target was aligned with its existing ES2022 development target so its top-level-await entry point also builds successfully.

Ignored evidence artifacts: `artifacts/walker-simulation-benchmark.json`, `artifacts/walker-browser-benchmark.json`, `artifacts/walkers-desktop.png` and `artifacts/walkers-mobile.png`. Behavior tests cover qualification, pair exclusivity, wounded crew exits, moving fire, targetability, leg gaps, foot-level blasts, physical low-cover crossings, allied/enemy strikes, stationary deduplication, migration, mission carryover and replay with four simulation ticks per render interval.

## Acceptance limits

Physical target-phone performance is unmeasured. Desktop headless Chromium evidence is not mobile acceptance. Browser samples are short and use low visual quality; no matched-baseline speedup claim is made. Independent equipment balance, final art approval, long-duration mobile profiling and authored campaign balance still need product validation. Future rockets and full Squad Management vehicle layouts remain outside this implementation as planned.

The branch started at `cb54b35`. While it was being implemented, master advanced with squad/recruitment work and the test-only long-shot corrections in `74cad2e`. Only that test-only patch was brought into this branch: the obsolete retired-AI comparison was removed upstream, and rifle/sniper out-of-range fixtures now respect long-shot reach. The unrelated squad/recruitment changes were not imported.


## Final validation results — November 23, 2026

- Full regression suite with the upstream long-shot test correction: **315 passed, 0 failed**.
- Final dedicated walker suite, including the additional crowded map-edge exit case: **21 passed, 0 failed**.
- Focused walker/truck/collision/campaign/Just Tap integration run before that last extra case: **76 passed, 0 failed**.
- TypeScript check, production build, browser fixture build and editor build succeeded. Diff whitespace checks preserve the repository's existing per-file LF/CRLF format.
- Twelve Node stress cases completed (four fleet sizes × firefight/cover/stomp modes). Every mass-destruction run preserved all crew HP, emitted no walker death blast and ended with zero pending exits. No projectile pool saturation was observed.
- Browser validation completed all four fleet sizes without page errors. Walker rendering retained six part families and 20 total scene draw calls. Desktop and 390×844 portrait screenshots were visually inspected.

### Desktop headless Chromium, low quality

Four-second samples after warmup; all cases have 500 soldiers per army and eight trucks total. The number on foot changes when mounting; these results are not a matched-baseline speedup comparison.

| Walkers/army | Mounted total | On foot total | FPS | Frame p95 / p99 ms | Actual sim Hz | Dropped sim seconds | Scene draw calls |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 28 | 972 | 48.1 | 18.4 / 35.8 | 60.0 | 0.000 | 20 |
| 12 | 72 | 928 | 52.8 | 18.4 / 18.7 | 59.9 | 0.000 | 20 |
| 24 | 120 | 880 | 55.5 | 18.3 / 18.7 | 60.0 | 0.000 | 20 |
| 48 | 216 | 784 | 55.5 | 18.3 / 18.6 | 59.8 | 0.000 | 20 |

### Fixed-tick Node workloads

360 ticks per case, first 60 excluded from timing samples. Values are desktop CPU milliseconds per simulation tick, not FPS. Mass-exit timing is the total CPU time across the budgeted destruction/exit interval, including ordinary simulation work, not a single-frame pause.

| Mode | Walkers/army | Mean tick ms | p95 / p99 ms | Foot strikes | Total destruction/exit interval ms |
| --- | --- | --- | --- | --- | --- |
| firefight | 1 | 5.33 | 9.16 / 12.29 | 0 | 8.15 |
| firefight | 12 | 9.50 | 14.81 / 17.82 | 0 | 11.88 |
| firefight | 24 | 8.47 | 11.55 / 16.56 | 0 | 43.26 |
| firefight | 48 | 9.85 | 12.26 / 13.32 | 0 | 30.73 |
| cover | 1 | 7.60 | 10.35 / 12.08 | 0 | 6.55 |
| cover | 12 | 9.06 | 13.32 / 17.06 | 0 | 12.96 |
| cover | 24 | 10.06 | 14.74 / 16.25 | 0 | 30.90 |
| cover | 48 | 13.17 | 18.54 / 21.01 | 0 | 70.18 |
| stomps | 1 | 4.90 | 7.71 / 9.45 | 2 | 4.29 |
| stomps | 12 | 6.99 | 9.52 / 11.42 | 26 | 14.00 |
| stomps | 24 | 8.77 | 11.58 / 13.34 | 63 | 26.42 |
| stomps | 48 | 12.04 | 15.03 / 15.95 | 138 | 47.40 |

The 48-per-army cover case exceeded the 16.7 ms frame budget at p95/p99 even on this desktop workload. Further mobile profiling and tuning are required before claiming dozens-scale phone acceptance.
