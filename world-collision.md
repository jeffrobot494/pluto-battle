# World collision API

Walker queries use `static.checkWalker` for the movement profile, `static.checkWalkerFootArc` for lifted trajectories, and `checkWalker`/`walkerLanding` for battle placement and support. `sweepWalkerFoot` reports relative infantry contacts; the fixed-tick gait owns per-step damage deduplication. `exitWalkerCrew` resolves supported exits after the destruction batch. The policy matrix explicitly separates `walker-move`, `walker-contact` and `walker-landing`; low obstacles are admitted only through validated profile rules, while ordinary infantry/truck policies remain distinct.

Every collision question asked by gameplay, AI, navigation, deployment, rendering and tools goes through [src/world-collision.ts](src/world-collision.ts). The geometry backends sit behind it as internal adapters:

- [terrain.ts](src/terrain.ts): heightfield, rocks, map bounds.
- [cover.ts](src/cover.ts): compound cover, normals, reflectivity, destruction.
- [collision.ts](src/collision.ts): capsule and circle primitives.
- [vehicles.ts](src/vehicles.ts): registered vehicle hulls and stable identities.
- [truck-controller.ts](src/truck-controller.ts): truck footprint and infantry contact.
- [walker-collision.ts](src/walker-collision.ts): walker ground/cover profiles, lifted foot trajectories and relative foot contacts.
- [walker-controller.ts](src/walker-controller.ts): authoritative gait and articulated hull/leg/foot proxies.
- [abilities.ts](src/abilities.ts): smoke.

Callers do not have to remember which backends apply to a question. They name the question, and the policy matrix decides which obstacles count. The plan this implements is [world-collision-api-plan.md](world-collision-api-plan.md).

## Two entry points

| Entry point | Scope | Use it for |
| --- | --- | --- |
| `staticWorld(terrain)` → `StaticCollisionView` | Immutable-per-tick ground, rocks and cover of one `Terrain`. There is one view per terrain instance, so a forked terrain has its own view. | Navigation graphs, AI candidate checks, deployment and placement, truck footprints, jumpjet arcs, and anything without a running battle. |
| `sim.collision` → `BattleCollision` | Everything in the static view (`sim.collision.static`), plus soldiers, trucks, smoke and corpses. | Combat, movement, physics, blasts, camera picking. |

### StaticCollisionView

| Method | Answers |
| --- | --- |
| `sampleSupport(x, z)` | Ground height. |
| `canOccupy(x, z, radius)` | Can a body of this radius stand here (walkable ground, rocks, cover)? |
| `checkMovement(x, z, tx, tz, radius)` | Can it walk this straight segment? |
| `checkDrive(x, z, tx, tz, radius, slope, blocker?)` | Can a truck disk drive this segment within `slope`? `blocker` records what refused it. |
| `hasLineOfSight(a, b)` | Static sight: ground, rocks, cover. No smoke. |
| `traceStatic(origin, dir, limit, includeCover = true)` | Distance to the first static contact. With `includeCover = false`, ground and rocks only. |
| `traceCover(origin, dir, limit, padding, hit)` | Cover contact. Fills `hit` with the object id, normal and reflectivity. |
| `queryCoverBlast(x, y, z, radius, out)` | Destructible cover within a blast. |

### BattleCollision

| Method | Policy | Notes |
| --- | --- | --- |
| `hasLineOfSight(a, b)` | sight | Static sight plus active smoke. Soldiers and hulls never block sight. |
| `traceSight(origin, dir, distance)` | sight-trace | Distance to the first sight blocker. |
| `traceStatic(…)` | muzzle / rocket-limit | Same as the static view. |
| `checkFireLane(i, origin, dir, distance, hit)` | launch-lane | First hull, then first soldier. A nearer soldier overrides the hull. Allies count only while `friendlyBlocking` is on. The caller decides whether to hold fire. |
| `beginBoltFlight()` then `traceBolt(n, …, hit)` | bolt-flight | Call `beginBoltFlight` once per tick before tracing bolts. Precedence: terrain, cover, hulls, then soldiers (strictly nearer). Smoke is ignored. Normals and reflectivity are set only for cover. |
| `traceRocket(n, …, hit)` | rocket-flight | Smoke, cover, hulls (not the owner's truck), then soldiers (`<=` distance). Rockets strike allies. `hit.blocked` is the impact flag. |
| `canOccupy(ignore, x, z, radius, base?, out?)` | foot-occupy | Static occupancy, then soldiers, then hulls. |
| `checkStep(i, x, z, squeeze?, out?)` | foot-step | One walking step for soldier `i`, including the squeeze-past and step-away exemptions. |
| `checkStaticStep(i, x, z)` | foot-static | Static part only. Used after the speed clamp shortens a step. |
| `sweepBody(i, dir, length, hit)` | body-sweep | Free-body physics: ground support, map edges, `WALL` when the static world refuses the new spot, truck feet, then soldier capsules. |
| `queryBlast(x, y, z, radius, out, exclude?)` | blast | Reports contacts; the simulation applies damage and impulse. No occlusion. |
| `pickVehicle(origin, dir, far)` | pick-vehicle | The camera ray's truck slot or -1. Terrain and cover hide hulls. |

## Policies

`POLICY_MATRIX` in world-collision.ts gives one answer for every query policy and obstacle category (ground, rock, cover, map-edge, soldier, vehicle, smoke). The answers are:

- `blocks`
- `ignored`
- `friendly-policy`: allies count only with friendly blocking.
- `reported`: returned to the caller, who decides.
- `gated`: tested by the static view's occupancy check, not by a ray.
- `exits`: the query ends there without a contact.

A test checks that the matrix is complete. When you change what a query honours, update the matrix and its contract test in the same change.

## Results and lifetimes

- **`WorldHit`** has these fields: `kind`, `slot`, `id`, `distance`, point `x/y/z`, normal `nx/ny/nz` and `reflective`.
  - Results are written into a caller-owned `WorldHit`. Nothing is returned by reference to backend state, so results never depend on a backend's mutable last-hit fields (`castHull`'s `rayHit`, cover's `hit`, `sweepFoot`'s normal), which are copied out immediately.
  - Keep one `WorldHit` per purpose, as the simulation does (`laneHit`, `flightHit`, `bodyHit`). A nested query into a different `WorldHit` leaves the first intact.
  - `blocked` is true for any contact except none and map edge.
- **`MovementResult`** has `allowed`, `reason` and `blockerKind/blockerSlot`. It is optional, and the boolean paths do not fill it, so they keep their early exits. `reason` is one of:
  - `OK`
  - `OUT_OF_BOUNDS`
  - `ZERO_LENGTH`
  - `BLOCKED_STATIC`
  - `BLOCKED_SOLDIER`
  - `BLOCKED_VEHICLE`
- **`BlastContacts`** is a growable kind/slot/distance list, cleared by each `queryBlast`. Order is part of the contract, because it fixes damage application order:
  1. cover
  2. living soldiers from the grid
  3. corpses
  4. hulls

  A soldier's distance is -1; the simulation computes its falloff.
- **Identity.** `slot` is valid only during the tick it was produced. `id` (soldier id, truck id, cover object id) survives slot reuse; store `id` and resolve it with `sim.byId` or the fleet when you need it later.

## Adding a new obstacle type (building, mech, aircraft)

1. Add a kind constant and `KIND_NAMES` entry. Add a category to `ObstacleCategory` and `OBSTACLE_CATEGORIES`.
2. Decide its answer for every policy in `POLICY_MATRIX`. The completeness test fails until you do.
3. Implement the geometry in its own backend module with its own spatial index if needed, then call it from the relevant `BattleCollision` or `StaticCollisionView` methods:
   - Place it in their existing precedence order.
   - Write into the caller's result object.
   - Preserve each method's early exits.
   - Static geometry belongs in `StaticCollisionView` so navigation and AI pick it up too.
4. Add contract fixtures to [tests/world-collision.test.ts](tests/world-collision.test.ts) for each policy where it blocks or is reported, and for at least one where it is ignored.
5. Add the backend file to the boundary allowlist in that test only if it is an adapter, never a gameplay caller.

No caller outside world-collision.ts should need to change.

## Boundary and exceptions

The boundary test in [tests/world-collision.test.ts](tests/world-collision.test.ts) scans `src/` and `editor/` and fails on direct backend calls outside the adapter files. The calls it catches are:

- `terrain.raycast`, `terrain.visible`
- `canStand`, `canTraverse`, `driveClear`
- `cover.raycast`, `cover.blast`
- `castHull`, `blocksFoot`, `sweepFoot`
- `raycastSmoke`
- imports of collision.ts

Intentional exceptions:

- **Truck traffic** (truck-controller.ts). The controller's truck/infantry traffic sweep uses `rayCircle` directly. It is part of the truck adapter, and `checkDrive` covers the static footprint.
- **Ally-lane feature** (`laneBlocked` in [src/ai/observation.ts](src/ai/observation.ts)). This 2D planning heuristic over the observation's local ally list feeds a model feature. It is not a collision query, and real lanes use `checkFireLane`.
- **Tests.** Tests may call backends directly to test them.

## Validation of the refactor

The refactor is behaviour-preserving. The baseline is an immutable snapshot of commit 58be67b in `artifacts/world-collision-baseline/source-58be67b` (gitignored).

- **Exact state.** [scripts/verify-world-collision.mjs](scripts/verify-world-collision.mjs) runs 12 scenes side by side for 1,200 ticks each. Every 30 ticks it compares a SHA-256 of all soldier, projectile, rocket, vehicle and intent arrays, plus counters and cover HP/state. The scenes cover:
  - the six cover-optimization scenes
  - model-driven cover seeking
  - model vs built-in AI with trucks
  - smoke
  - friendly pass-through with blasts
  - jumpjets
  - mixed weapons with real deaths and corpses

  Result: all 12 scenes and all 480 checks are identical to the baseline.
- **Tests and build.** `npm test` passes 285 of 285, including 10 new contract and boundary tests. `npm run build` is clean.
- **CPU benchmark.** `scripts/benchmark-cover-cpu.mjs`, baseline vs refactor; see the results below.

The benchmark is a 500-soldier canyon battle with 20 cover objects, measured in Node workers after 240 warm-up ticks. It ran four times, giving 12 alternating before/after pairs on a busy development machine:

| Side | Median ms/step | Range |
| --- | --- | --- |
| Baseline 58be67b | 4.67 | 3.94–7.19 |
| World-collision API | 4.69 | 3.74–5.70 |

The difference is +0.5%, and the ranges overlap almost completely. No repeatable regression shows up in simulation CPU time. This is Node CPU time only, not a browser frame-rate result. The first run's median alone said +23%, which shows why a single 3-pair run is not evidence.

Not done: matched browser FPS captures at 1,000 and 10,000 soldiers, and a destruction-burst capture. Those need an idle machine and a real browser. The optimization candidates in the plan are separate follow-up experiments.

## Optimization experiments

The plan's candidates are tried one at a time, each behind the API. A candidate is kept only when it is exact and its measured gain justifies it.

### 1. Cached cover transforms and shape constants (kept)

`CoverWorld.cache` (`PieceCache` in [cover.ts](src/cover.ts)) stores, for every solid cover piece:

- its world centre
- the cos/sin of the object and piece rotations
- its tapered side slopes and plane-normal lengths

Before this, every ray, ground sweep and blast recomputed four trig calls per piece and six `Math.hypot` calls per piece ray.

- **When it updates.** `reindex()` rebuilds the cache. Every add, remove, clear, reset and destruction already goes through `reindex()`. `commit()` refreshes one object when a damage state swaps its pieces without a reindex.
- **Exactness.** The cached values come from exactly the expressions the queries used to evaluate, and the arithmetic order is unchanged, so answers are bit-identical. `verify-world-collision.mjs` against a snapshot of 0d3dbab matched on all 12 scenes and 480 checks, including the destruction scenes.
- **Test.** A test in [tests/cover.test.ts](tests/cover.test.ts) compares 400 random rays, sweeps and blasts against a freshly indexed copy after add, remove, damage, destruction and reset. It fails if the rebuild is skipped.
- **Query cost.** [scripts/benchmark-cover-queries.mjs](scripts/benchmark-cover-queries.mjs) replays 60,000 identical near-cover queries in 5 alternating process pairs (canyon, 20 objects). Every run gave identical answers.

| Query | Before median (range) | After median (range) | Change |
| --- | --- | --- | --- |
| Rays | 205.5 ms (159.4–330.8) | 116.1 ms (99.9–131.4) | −43%; ranges separate |
| Ground sweeps | 37.1 ms (23.5–56.3) | 23.1 ms (19.9–38.8) | −37%; ranges overlap |
| Blasts (6,000) | 5.3 ms (3.9–7.4) | 5.1 ms (3.7–5.9) | none established |

- **Whole battle.** With `benchmark-cover-cpu.mjs` (500 soldiers, canyon), 2 runs gave 6 pairs, and the cached version was faster in 5 of the 6. The before median was 8.54 ms/step and the after median 7.71 ms/step. The machine was busy (5.6–10.7 ms/step) and the ranges overlap, so the battle-level gain is likely modest and not established.
- **Cost.** The cache holds ten Float64 values per solid piece, a few kB for a normal map.
