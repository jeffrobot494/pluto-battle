# Vehicle registry refactor: remaining work

A plan for the agent who finishes this. Read it whole before starting. The goal: adding a vehicle kind means adding an
entry to `VEHICLE_TYPES` (plus its tuning keys and a render model), not editing code in 40 places.

## Implementation status (2026-12-10)

Steps 1–4 are implemented. The original plan below is retained as design context.

- Unified deployment commands preserve legacy playback; new callers emit only the registry commands.
- Controller, rider visibility, turret range and crew rules read registry facts. Walker rank gating remains disabled.
- Battle and hangar rendering share `src/vehicle-models.ts`. Squads can form, save, duplicate and reuse one-seat dozers.
- `scripts/vehicle-registry-smoke.mjs` checks a mixed truck/walker/dozer hangar, one-seat Equip assignment and battle mesh counts.
  It writes desktop/portrait screenshots and a report under `artifacts/vehicle-registry-*`.
- TypeScript, the full Node suite and the browser smoke check pass, with no replay fixture changes.
- Original CRLF/lone-LF patterns in the mixed-ending files are preserved. The truck/walker recovery-footprint asymmetry is unchanged.
- Optional step 5 is deferred: controller/metrics renames, enemy content migration and additional route graphs were not performed.

## Where things stand (commit 30544e5)

`src/vehicle-types.ts` is the registry. `VEHICLE_TYPES[typeId]` gives each kind's `key` ('truck' | 'walker' |
'dozer', which is also its upgrade id and its `OwnedVehicle.type`), name, armor, controller ('ground' | 'walker'),
footprint (`disks`, `radius`, `reach`), `hull`, `seats`, `turret` (or null), `health` (a tuning key), `aimHeight`
and, for ground kinds, `drive` (tuning keys for speed, turning, braking and ramming, plus `ramCause`, `crowdRisk` and
`crushesAllies`). Helpers: `TRUCK_TYPE`/`WALKER_TYPE`/`DOZER_TYPE`, `VEHICLE_KEYS`, `vehicleTypeOf(key)`,
`vehicleKeyOf(type)`, `isGround(type)`, `groundType(commandValue)`, `MAX_REACH`, `MAX_DISKS`.

Already reading the registry: ground physics (`truck-controller.ts`), driving AI (`truck-tactics.ts`), stuck
recovery (`truck-recovery.ts`), fleet health/paint/placement/damage (`vehicles.ts`), turret firing guard and live
health rescale (`simulation.ts`), aim height (`world-targets.ts`), owned-vehicle validation (`owned-vehicles.ts`),
squad seats and names (`squad-vehicles.ts`), mission charges, inventory and report rows (`mission-attempt.ts`), and
the rail's crew label (`upgrade-menu.ts`).

The dozer (type 2) was added through this registry and is the test case for every step below: it must keep working
and, at the end, be supported everywhere a truck is.

## Rules for this work

- **Behaviour must not change** for trucks and walkers in steps 1–3. `npm test` runs replay and determinism checks;
  they must stay green with no fixture updates. If a fixture would need updating, the step changed behaviour: stop
  and find out why. The one deliberate exception so far is noted in step 3.
- Follow `CLAUDE.md`: collision questions go through `src/world-collision.ts`; commit when a step is done; stage only
  your own hunks (other sessions edit this repo at the same time; `analytics/builds.json` and `content/library.json`
  are usually someone else's).
- **Line endings:** some files are CRLF (`src/main.ts` is mostly CRLF with a few LF lines, `src/tuning.ts`,
  `src/upgrades.ts`, `src/upgrade-menu.ts`), most are LF. Keep each file's endings. Do not use `sed -i` on CRLF files
  in Git Bash (it rewrites them to LF). Before committing, compare lone-LF counts with `git show HEAD:<file>`.
- Do one step per commit. After each: `npx tsc --noEmit` and `npm test` (about 2 minutes, 515 tests at the start).
- Keep the registry free of `three` imports: the simulation runs in Node tests. Render-only data lives on the
  renderer side (step 4).

## Step 1: one deploy command and one paint path

Today there are four commands (`simulation.ts` `Command` union): `deployTrucks`, `deployTruckCrew`, `deployWalkers`,
`deployWalkerCrew`, two paint paths (`VehicleFleet.paint` and `paintWalkers`/`assignWalkers`), and callers branch on
`'walker'`.

1. In `simulation.ts`, add `{ type: 'deployVehicles'; vehicle: number; teams; x; z; radius; solo?; limit? }` and
   `{ type: 'deployVehicleCrew'; vehicle: number; ids }`. Dispatch on `VEHICLE_TYPES[vehicle].controller`: ground goes
   to `paint`/`deployCrews`, walker to `paintWalkers`/`deployCrews(..., WALKER_TYPE)`. Validate `vehicle` like
   `groundType` does (unknown → reject the command, not a silent truck).
2. **Keep the four old commands working.** Saved replays and journey recordings contain them. Map them onto the new
   handler in the dispatcher; do not delete them. New code only emits the new commands.
   Check: does anything compare recorded command shapes (replay hashing, `mission-replay.ts`, analytics)? If replays
   hash commands, emitting new shapes changes new recordings only, which is fine; old recordings must still play.
3. `main.ts`: collapse `deployTrucks`, `deployWalkers` and `deployVehicle` into one `deployVehicle(id, point, radius,
   target)`. `commandAllowed` checks `allowed(vehicleKeyOf(command.vehicle))`. The tap path for walkers (`onTap`,
   about line 354: pick the 2 nearest eligible soldiers) becomes "pick `seats.length` nearest" for kinds whose crew
   must be full (see step 3) and stays as is otherwise.
4. `mission-attempt.ts` `issue()`: one vehicle branch instead of the walker branch plus the ground branch.
   `status()`: the `upgrade.id === 'truck' && range === null` test becomes "the kind has a turret that uses the
   truck turret range" (only trucks today; express it as a registry fact, e.g. `turret.range: 'turret'`, rather than
   comparing ids).
5. `vehicle-benchmark.ts` and `scripts/` callers move to the new command.

Done when: no caller outside the dispatcher emits the old commands; a grep for `deployWalkers\|deployTrucks` finds
only the dispatcher's compatibility mapping and tests of it. Add a test that an old `deployWalkers` command and the
equivalent `deployVehicles` command produce identical battles.

## Step 2: replace hard-coded type checks with registry predicates

Remaining checks (as of 30544e5):

| File | Check | Replace with |
| --- | --- | --- |
| `ai/commander.ts:262`, `ai/observation.ts:186` | `fleet.type[v] !== 1` | `VEHICLE_TYPES[type].controller !== 'walker'` (add `isWalker(type)` beside `isGround`) |
| `replay.ts:57` | `fleet.type[v] === 1` | `isWalker` |
| `renderer.ts:710` | `f.type[v] === 1` (riders not drawn) | a registry fact, e.g. `ridersHidden: true` on the walker |
| `world-collision.ts:17` `fWalker` | `type[v] === 1` | same `ridersHidden` / `isWalker` |
| `simulation.ts:737` `armorFactor` | walker riders take no damage | `ridersHidden` (riders inside a closed hull) |
| `simulation.ts:1134,1137` `fireTurrets` | walker branch | `isWalker`; leave the branch, it is genuinely walker logic |
| `vehicles.ts` (about 15 sites) | `=== WALKER_TYPE` | `isWalker` where it means "legged controller"; keep `WALKER_TYPE` where it really means that one kind |
| `walker-controller.ts:54`, `walker-model.ts:79` | `=== WALKER_TYPE` | `isWalker` |
| `mission-attempt.ts:121` | `upgrade.id === 'truck'` | registry fact from step 1.4 |
| `upgrade-menu.ts:70` `setTruckRange` | hard-wired to the truck tile | loop over kinds with a turret that uses the turret range |

Rule of thumb: if a check asks "is this the legged walker controller?", use `isWalker`; if it asks about a property
(riders hidden, needs turret range, crew must be full), add that property to `VehicleType` and read it. Do not add a
property for something only one kind will ever have.

## Step 3: crew rules in the registry

"A walker needs exactly two crew, each of at least `walkerMinCrewRank`, from one squad" is checked separately in:
`owned-vehicles.ts` (`walkerAssignmentIssue`, `validateOwnedVehicles`), `squad-vehicles.ts`
(`reconcileSquadVehicles`), `mission.ts` (lines about 72, 545, 559, 741), `mission-attempt.ts:326`,
`mission-deploy.ts:68`, `vehicles.ts` (`canAssignWalker`, `placeCrew`, `deployCrews`, `prepareWalkers`), and the
frontend (`frontend-controller.ts:113-116`, `frontend-menu.ts:81-86`).

1. Add to `VehicleType`: `crew: { full: boolean; minRank?: TuningKey }` (walker: `{ full: true, minRank:
   'walkerMinCrewRank' }`; truck and dozer: `{ full: false }`). Seat count stays `seats.length`.
2. Write the predicates once, in `vehicle-types.ts` or a new `vehicle-crew.ts` (no `three`, no DOM):
   `crewSizeOk(type, n)`, `crewRankOk(type, rank, tuning)`. `walker-crew.ts`'s `walkerRankEligible` becomes one use
   of them.
3. Replace each site above with the predicates. `walkerAssignmentIssue` becomes `crewAssignmentIssue(army, vehicle,
   ids, tuning)`; keep its exact messages for walkers (UI tests may assert them).
4. `prepareWalkers` (prebattle commit of walker crews) becomes "kinds whose crew must be full". Check it still only
   affects walkers.
5. The frontend's walker-only assignment UI (`frontend-menu.ts`) can stay walker-only if nothing else has full
   crews; just read the rule from the registry.

Known asymmetry to preserve, not fix: `TruckController.trucksClear` tests walkers with a truck footprint (commented
in place). Changing it changes truck recovery near walkers, which fails the "no behaviour change" rule; if you want
to fix it, do it as its own commit with its own test and say so.

## Step 4: render models by type (unblocks the dozer in the hangar)

Battle renderer (`renderer.ts` `updateVehicles`) hand-wires a truck mesh, a turret mesh, a dozer mesh and the walker
instances. The squad hangar (`squad-hangar-scene.ts` `vehicles()`, about line 289, plus label heights at 202 and 386)
and its layout (`squad-hangar-layout.ts:67-101`) only know trucks and walkers, so owned dozers are not shown.

1. Add a renderer-side registry, e.g. `src/vehicle-models.ts`: per type id, `{ body: () => BufferGeometry, turret?: ()
   => BufferGeometry, labelHeight: number, hangarYaw: number }`, with the walker as a special case pointing at
   `WalkerInstances`. It imports `truck-model.ts`, `dozer-model.ts`, `walker-model.ts`.
2. `renderer.ts`: one instanced mesh per (type, part), built from that map; the per-vehicle loop picks the mesh by
   type. Selection-ring size from `reach` (the dozer already does this). Keep the truck's draw calls identical in
   count and order if a perf test checks them.
3. `squad-hangar-layout.ts`: park every ground kind the way trucks are parked (they are side-on cells); walkers keep
   their own placement. Size the cell from the kind's `hull`.
4. `squad-hangar-scene.ts`: draw from the model map; label heights from it.
5. `squad-vehicles.ts`: add `'dozer'` to `VEHICLE_KINDS` (derive the list from the registry: every kind the hangar
   can draw) so squads can crew dozers; `VehicleKind` widens accordingly. Check `squad-management.ts:75` and
   `frontend-controller.ts:243` still work with a one-seat kind (`changeSquadVehicles` requires crews of exactly
   `seats.length`, which for the dozer is 1).
6. Look at the hangar in the browser with an owned dozer, a truck and a walker in one squad. Send the user a
   screenshot.

## Step 5 (optional, ask the user first): renames and enemy dozers

- `TruckController` → `GroundController`, `TruckTactics` → `GroundTactics`, `TruckRecovery`, `truckGraph`,
  `truckFields`, `TruckBlocker`, metrics names. Pure renames, large diff, conflicts with anyone editing these files.
  Do it only when the user confirms nobody else is working on vehicles, and in its own commit.
- Enemy vehicles in missions: `ArmySetup`/`EnemyGroup` in `content.ts` have `trucks` and `walkers` percentages, and
  `mission.ts` (about lines 290-335) places truck and walker units. Generalising to a per-kind map
  (`vehicles?: Partial<Record<VehicleKey, number>>`) needs content migration and editor UI; it is a content decision.
- The truck route graph (`truck-navigation.ts`, `TRUCK_GRAPH_RADIUS`) is built for the truck's footprint. The dozer
  (radius 0.78 vs 0.52) may wedge in passages the graph says are open. A second graph per footprint costs memory and
  build time; only do it if playtests show dozers getting stuck.

## Out of scope

Dozer balance (tuning only, the user's call), a real dozer model (follows `art/MODELING.md`), and anything in soldier
AI (`src/ai/*` beyond the two one-line checks in step 2).

## Finished when

- `grep -rn "type\[[a-z]*\] [!=]== [0-9]" src` finds nothing, and every `'walker'`/`'truck'` string left in `src`
  is either registry data, upgrade data, content data or a user-facing message.
- Adding a fourth ground kind takes: a `VEHICLE_TYPES` entry, its tuning keys and rows, an upgrade entry, a campaign
  price, and a model in the model map. Prove it by writing that list into the header comment of `VehicleType`.
- All tests pass with no replay fixtures changed; the dozer deploys, drives, crushes, persists and shows in the hangar.
