# World-collision API implementation plan

Status: steps 1–7 implemented and step 8 partly validated (exact-state equivalence, tests, CPU benchmark); browser FPS captures remain. Optimization candidate 1 (cached cover transforms) is done and kept; the rest remain. See [world-collision.md](world-collision.md).

## Goal

Give AI, combat, movement, navigation, deployment, and tools one public collision API. A caller should not have to remember separate checks for terrain, rocks, cover, soldiers, vehicles, or temporary zones. Adding a new obstacle category should require integrating it centrally and testing its policies, rather than finding every weapon and movement loop.

Implement this first as a behavior-preserving refactor. Keep specialized geometry algorithms and existing spatial indexes behind the boundary initially. A single public API does not require every object to use the same collision shape or spatial index, and does not itself guarantee higher FPS. Evaluate sharing the underlying searches in separate, measurable changes.

Preserve the existing model-driven soldier behavior: it already proposes move-to-cover candidates and evaluates exposure. This work does not introduce new cover-seeking decisions, crouching, reservations, peeking, weapon balance, or damage rules.

## Current situation and baseline

The important existing implementations are:

| Area | Current code | Migration concern |
| --- | --- | --- |
| Ground and rocks | [terrain.ts](src/terrain.ts), [collision.ts](src/collision.ts) | Heightfield support, slopes, convex rock tests, map boundaries, and capsule primitives |
| Cover | [cover.ts](src/cover.ts) | Compound geometry, separate coarse index, destruction, surface normals, and reflectivity |
| Soldier movement and combat | [simulation.ts](src/simulation.ts) | Several paths manually combine static geometry, hulls, and soldier bodies |
| Vehicles | [truck-controller.ts](src/truck-controller.ts), [vehicles.ts](src/vehicles.ts) | Swept footprints, turning clearance, traffic rules, hull contacts, and exclusions for occupants |
| Visibility and decisions | [observation.ts](src/ai/observation.ts), [abilities.ts](src/abilities.ts) | Existing exposure/cover decisions and smoke tests |
| Navigation | [navigation.ts](src/navigation.ts), [truck-navigation.ts](src/truck-navigation.ts) | Static clearance profiles and incrementally updated shared route fields |
| Other callers | [jumpjets.ts](src/jumpjets.ts), [mission.ts](src/mission.ts), [renderer.ts](src/renderer.ts), editor code | Flight clearance, placement, picking, and authored-world validation |

Some terrain queries already include cover, while projectile code intentionally queries static ground and cover separately. That mixed convention is the main maintenance risk. The simulation file also contains projectile physics; changes there must not be confused with changes to AI decision-making.

Record the implementation-start commit and benchmark environment. The current planning baseline is `16846cb`; use a fresh baseline if implementation starts after further gameplay changes.

Existing performance evidence is recorded in [cover-optimization-validation.md](cover-optimization-validation.md) and [cover-frame-rate.md](cover-frame-rate.md). The earlier optimization established lower render CPU cost in one matched desktop workload; it did not establish a reliable simulation-time improvement or a general FPS guarantee. The relative costs of additional obstacle density, changed routes, and the separate collision indexes have not been isolated.

## Public API and contracts

Use `src/world-collision.ts` as the public entry point. Internal adapters can initially call the existing algorithms, then own extracted implementations as callers migrate. Gameplay code imports query types and operations through this entry point.

| Operation | Proposed public method | Responsibility |
| --- | --- | --- |
| Placement | `canOccupy()` | Check support and clearance at a proposed position for a specified actor/profile |
| Planned movement | `checkMovement()` | Check the proposed translation/rotation, support, boundaries, and applicable blockers |
| Physical motion | `sweepBody()` | Find contacts during knockback, falling, and airborne movement |
| Visibility | `hasLineOfSight()` | Apply the central visibility policy |
| Firing | `checkFireLane()` | Check launch/muzzle clearance and the current friendly-blocking policy |
| Projectile flight | `traceProjectile()` | Find the nearest impact along the segment actually traveled during a simulation step |
| Explosions | `queryBlast()` | Enumerate affected objects with the geometric information required by existing blast rules |
| Selection | `pick()` | Apply named selection and obstruction policies for tools |
| Support | `sampleSupport()` | Sample an eligible support surface, currently terrain; this is not proof of clearance or visibility |

### Identities and results

- `WorldObjectRef` identifies object kind, stable ID, and a part ID where appropriate. Storage slots must not escape as persistent identities. References to removed/recycled objects resolve safely.
- `WorldHit` reports the object reference, contact point, surface normal, distance, segment fraction, and material/contact properties. Nearest-hit selection and equal-distance precedence are deterministic and initially match the existing query's rules.
- `MovementResult` reports allowed/blocked, permitted movement fraction where supported, support height, and a blocking reason/contact. Ground slope and map-edge failures need explicit reasons; do not invent a surface impact when there is none.
- Blast contacts retain the information needed for each existing target category. Do not silently standardize the different soldier, cover, and vehicle distance/falloff rules.
- Support results identify the supporting surface and height. Preserve today's ground-only behavior during migration; future floors/stairs can extend the support providers without teaching every caller a separate building query.
- Define feet-versus-center coordinates, units, normalized-ray requirements, zero-length segments, endpoint tolerances, and overlap handling. Preserve existing tolerances during migration rather than changing geometry and architecture simultaneously.
- Queries do not move actors, apply damage, reflect projectiles, or destroy objects. Combat and physics resolution consume the results and retain their existing update order.
- Hot loops use caller-owned reusable requests/results and contact buffers. Avoid per-candidate allocations and shared mutable "last hit" outputs that another query can overwrite. Buffer overflow must never silently discard damaging contacts.

### Policies and ownership

Keep purpose-specific rules centrally defined. Visibility, navigation, launch clearance, bolt flight, rocket flight, actor movement, and selection can legitimately see different blockers. Document those differences in a policy matrix and test them. Avoid an easily copied public boolean such as `includeCover = false` that silently omits an obstacle category.

Preserve current smoke behavior explicitly: it participates in sight/launch queries and rocket flight; ordinary bolt flight currently follows a different path. Do not use the refactor to change that behavior. Likewise preserve ordinary-shot friendly blocking, rocket blast friendly damage, shooter/own-vehicle exclusions, and existing visibility treatment of bodies and hulls.

The live battle API binds all required providers to current scene data: terrain, cover, soldier and vehicle stores/indexes, and temporary zones. It should not require a complete world copy or index rebuild every tick. Navigation and generation use an explicitly static query view from the same implementation before a battle exists; they do not construct a second collision implementation. Live movement must not accidentally use the static navigation policy.

Keep specialized numerical routines behind internal adapters. Rendering may read heights or geometry for presentation; reading a height must never be treated as a substitute for a movement/collision query.

## Implementation order

### 1. Inventory callers and capture the behavioral baseline

- List every caller, its current obstacle categories, ordering, tolerances, exclusions, and expected result. Include tests, scenario tooling, editor validation, and physics-based picking.
- Capture deterministic scenarios for built-in and model-controlled soldiers, including existing cover-seeking behavior, mixed weapons, trucks, smoke, blasts, airborne actors, and cover destruction.
- Record actual battle states and outcomes, not just aggregate survivor counts. Capture collision-specific fixtures for ties, overlapping bodies, zero-length movement, rotated/thin cover, and changing cover state.
- Record baseline frame and simulation performance before adding wrappers or diagnostic instrumentation.

Deliverable: a caller/policy matrix and repeatable baseline fixtures.

### 2. Add shared types, the facade, and internal adapters

- Add the public contracts and bind scene providers without introducing a runtime dependency cycle between the collision service and `BattleSimulation`.
- Implement adapters for ground/rocks, cover, soldier capsules, vehicle geometry, and temporary zones. Retain the existing indexes and numerical routines initially.
- Centralize dispatch and hit/result ownership. Copy existing backend scratch outputs into caller-owned results before consulting another backend.
- In tests or a development-only comparison mode, query legacy and new paths from the same unchanged state and compare results. Do not run duplicate queries during normal gameplay.
- Require every registered obstacle category to declare its supported query policies. Missing required handling should fail a contract test rather than silently disappear.

Deliverable: a tested common boundary before gameplay callers switch.

### 3. Migrate visibility, navigation, and placement

- Route AI sight/exposure queries, shared firing-position fields, navigation clearance profiles, spawn/deployment checks, and editor placement through the API.
- Preserve existing candidate generation, model weights, decision cadence, navigation margins, and field work budgets.
- Preserve static-geometry versus moving-body distinctions: nearby soldiers must not become permanent obstacles in the static walkability map.
- Keep lightweight simulation-facing convenience methods only if they delegate completely to the common API and contain no separate collision logic.

Deliverable: the existing AI makes equivalent decisions through the new boundary.

### 4. Migrate firing checks and projectile flight

- Migrate muzzle clearance, intended firing lanes, turrets, bolts, shotgun pellets, and rockets.
- Return the nearest valid contact across the applicable categories, retaining current equal-distance precedence and exclusions.
- Preserve finite-speed simulation and moving-body relative sweeps where currently used. Do not replace flight with a hit-chance roll or introduce new sweep behavior for another weapon during this refactor.
- Keep the distinction between a safe launch lane and the later physical impact. Preserve ordinary-shot ally absorption/pass-through behavior under each friendly-blocking setting.
- Preserve rocket caching of immutable ground/rock impact limits and live testing of destructible cover during flight. A destroyed barrier must still leave a real opening for an arriving projectile.
- Keep surface-based reflection, damage attribution, projectile lifetime/range, and one-bounce limits in their existing combat resolution stage. Consolidate shared impact dispatch so each weapon does not separately implement every object category.

Deliverable: weapon callers no longer manually combine terrain, cover, hull, and soldier collision results.

### 5. Migrate movement and physical contacts

- Migrate soldier occupancy checks, proposed moves and alternatives, vehicle footprint/turn sweeps, boarding/ejection clearance, jumpjet paths, and airborne/knockback contacts.
- Preserve actor dimensions, grounded/airborne distinctions, slope limits, support rules, movement priority, controlled-soldier squeezing, traffic policies, and the ability of overlapping bodies to separate.
- Retain early exits on the first disqualifying blocker for boolean clearance queries. Avoid collecting an entire neighborhood when the caller only needs a yes/no result.
- Keep broad-phase grids current at the same points in the tick as today so later actors observe the same movement state.

Deliverable: movement/physics callers use the public boundary without changing crowd behavior.

### 6. Migrate explosions and remaining tools

- Return blast contacts through the API while existing combat code applies damage and impulse. Do not introduce blast occlusion, new shielding, or new falloff rules.
- Preserve corpse participation, crew/ejection treatment, queued damage, wreck-chain budgets, and the ordering of simultaneous damage/destruction.
- Migrate physics-based selection and remaining editor/tool queries using explicit policies. Purely visual mesh picking can remain a documented rendering concern.
- Preserve tick-boundary publication of changed cover collision and navigation. Diagnostic queries must not cause destruction or alter hit resolution.

Deliverable: all gameplay collision paths and applicable tools are accounted for in the caller inventory.

### 7. Close bypasses and document extension rules

- Remove or privatize old public collision entry points after their callers migrate. Internal adapters must not call public facade methods recursively or cause double testing.
- Add an automated dependency/boundary check, using existing repository tooling where practical. Reject direct backend collision calls from gameplay code; allow only the collision internals and explicit low-level geometry tests. Audit any remaining exceptions.
- Document the public methods, policies, result lifetimes, geometry-change notifications, and the steps required to add an obstacle type. Link that documentation from the repository's developer guidance.
- Add contract fixtures for each registered obstacle category under every applicable query policy, including explicit nonblocking cases. New categories must not be silently ignored by existing operations.

Deliverable: future developers and coding agents have one approved route, with automated enforcement.

### 8. Validate the completed refactor and benchmark it

- Run the full automated suite and production TypeScript/Vite build. Use focused browser checks for projectiles, reflections, destruction, explosions, truck interaction, selection, and editor placement.
- Compare deterministic state against the implementation-start baseline, extending [verify-cover-optimization.mjs](scripts/verify-cover-optimization.mjs) with model-controlled cover-seeking and smoke cases. Existing coverage of six scenarios and 240 sampled state checks is a starting point, not complete coverage.
- Cover scene reset/restart, object removal/slot reuse, nested/consecutive queries with retained results, and destruction between projectile launch and arrival.
- Use the same rules at equal contact distances. If testing exposes an existing gameplay bug, record it separately; do not quietly fix it inside a behavior-preserving migration. Reassess replay versioning if any observable simulation change is intentionally accepted.
- Compare matched browser captures at 1,000 soldiers with both default pacing and uncapped throughput. Include a roomy 10,000-soldier stress case with actual cover and a separate destruction-burst scenario.
- Report FPS, p95/p99, CPU simulation time per tick, CPU render submission, simulation rate, dropped simulation time, object counts, and run ranges. Keep resolution, camera, terrain/cover layout, equipment, seeds, and sustained soldier counts matched.

Deliverable: an enforced API boundary, equivalent gameplay, and a measured performance report. Fix any repeatable API-related performance regression before accepting the refactor.

## Optimization candidates

These are hypotheses to test after the boundary is correct, except for avoiding new allocations and preserving existing early exits, which are requirements from the start. Change one mechanism at a time. A cleaner API alone is not evidence of an FPS gain.

| Priority | Candidate | Why it could help | Correctness and measurement requirements |
| --- | --- | --- | --- |
| High | Cache static cover transforms, bounds, and shape constants | Cover queries currently recompute object/piece trigonometry and transformed positions. Compute unchanged quantities when placement or collision state changes. | Invalidate on move, rotation, prefab/state change, reset, and deletion. Initially preserve the same arithmetic; separately validate any new plane representation against rotated/tapered geometry and boundary hits. Count avoided work and measure query CPU time. |
| High | Remove duplicated queries within one operation | Central dispatch can prevent checking cover twice or repeating ground/shape tests already proven by an earlier sweep. | Audit exact query purpose, endpoints, radii, and tolerances. Prove a result is reusable before removing the second test. Compare query counts, contacts, and complete battle state. |
| High | Allocation-free boolean and nearest-hit paths | Movement and visibility often need only a yes/no answer; traces need only the closest contact. Avoid creating intermediate candidate lists, closures, and hit objects. | Preserve early exit, tie semantics, and result ownership. Any-hit visibility must retain its endpoint tolerance and smoke policy. Measure allocations/GC and frame-time tails as well as mean CPU time. |
| Medium-high | Shared nearby-obstacle search for rocks and cover | A common static broad phase could find candidates once instead of performing independent searches. Keep exact shape tests specialized. | Prototype behind the facade. Current terrain and cover grids have different resolutions; forcing both into one grid may cost more. Compare sparse/dense maps, long rays, small sweeps, and index memory/build cost. Preserve deterministic contact precedence. |
| Medium-high | Tighten nearest-hit traversal bounds | Once a close blocker is found, later cells or categories that cannot contain a nearer valid contact need no detailed tests. | Account for swept radius, padded neighboring cells, origin overlap, and equal-distance hits. Do not stop solely at an uninflated cell boundary. Measure visited cells and exact shape tests. |
| Medium | Extend shared proofs of empty/clear space | Existing terrain and cover occupancy tables already reject clear regions. A combined conservative mask or per-cell vertical bounds may eliminate more work for all actors. | Keep the existing fast paths. A proof must cover the entire footprint/segment, height, slope, and applicable categories. A coarse "open cell" flag is insufficient near edges. Invalidate for geometry changes and profile/radius changes; never rebuild the whole map every tick just because actors moved. |
| Medium | Cache exact repeated static visibility subqueries | AI candidate evaluation and launch checks may revisit identical endpoints. Reusing the immutable-geometry result could save repeated rays. | First measure duplicate frequency. Key exact endpoints, query policy/padding, world identity, and terrain/cover collision revisions. Evaluate smoke and dynamic blockers against current state unless their own revisions are included. Bound cache size and lookup cost; do not reduce AI decision frequency or reuse stale results for moving endpoints. |
| Medium, later | Update changed static regions and navigation locally | Destroying a few props currently can trigger substantial reindexing/navigation work. Dirty-region or tile updates could reduce destruction spikes. | Preserve a consistent tick-boundary view and route correctness. Handle summed-area table dependencies and any affected connectivity/clearance beyond the edited cells. Compare against a complete rebuild. Measure burst p95/p99 separately from steady-state FPS. |
| Later, only if profiling supports it | Tune spatial cell sizes or per-category partitions | Larger scenes may benefit from different bucket sizes or a coarse hierarchy. | Measure candidate counts and index-maintenance cost across unit/prop densities. Retain incremental updates for moving actors. A spatial layout that helps 10,000 units may regress normal battles. |

Recommended experiment order: static transform caches; duplicate-query elimination; allocation/early-exit improvements; shared static broad-phase prototype; tighter traversal; additional clear-space/visibility reuse; destruction-region updates; larger-scale index tuning.

### Existing improvements to preserve

The current implementation already has shared terrain hard-cell tables, cover occupancy tables and global vertical rejection, cached prefab extents, exclusion of non-solid rubble, avoidance axis rejection, and a traversal path that avoids repeating cover tests at support samples. Rendering also caches proven-flat ground support and avoids unused soldier-pose rotation conversions. Treat these as the baseline, not new proposed speedups. See [the existing validation](cover-optimization-validation.md).

Do not reintroduce the previous per-soldier movement-neighborhood cache unchanged. It gathered whole candidate lists before testing moves and lost the original early-exit advantage; its benefit was not consistent and it was removed. Any replacement needs a distinct design and its own evidence.

### Measurement rules

- Add inexpensive diagnostic counts by query purpose and backend: query calls, visited spatial cells, candidate objects, exact shape tests, and cache hits/misses. Detailed timings and tracing should be opt-in so instrumentation does not become normal gameplay overhead.
- Measure CPU-only fixed-work scenarios and actual browser frames separately. Run profilers/query-count experiments separately from acceptance FPS captures; do not run tests or other benchmarks concurrently with those captures.
- To isolate costs, use an internal benchmark harness that replays identical rays/sweeps against the current and proposed implementations at controlled obstacle densities. Measure dispatch, spatial traversal, and shape tests separately where practical. This complements whole-battle tests, where added obstacles also change routes and firing opportunities; it does not introduce public bypass flags for gameplay.
- Use immutable before/after source snapshots, at least three alternating pairs, matched workloads, and recorded run ranges. Existing starting points are [benchmark-cover.mjs](scripts/benchmark-cover.mjs) and [benchmark-cover-cpu.mjs](scripts/benchmark-cover-cpu.mjs).
- Attribute savings carefully. A reduction in a collision microbenchmark is not automatically a frame-rate improvement; CPU render submission is not GPU completion. Overlapping before/after ranges do not establish a stable percentage improvement under the repository's current comparison rule.
- Preserve simulated projectiles, actor counts, collision geometry, AI cadence, and visual settings during a matched optimization test. Approximation, changed tactics, reduced collision accuracy, and quality reductions require separate proposals.
- Keep reproducible behavior and maintenance benefits even if unifying the API is performance-neutral. Retain a new optimization only when its benefit and complexity are justified by the relevant measurements.

## Completion criteria

- Gameplay and applicable tools use the public API; the boundary check catches unapproved direct backend access.
- Every current obstacle category is covered by contract fixtures under all applicable policies, with intentional exceptions documented.
- Existing AI behavior, damage, reflections, exclusions, geometry tolerances, and tick ordering match the baseline in the expanded deterministic scenarios.
- Query results have explicit ownership, stable references, and no hidden dependence on a backend's mutable last-hit fields.
- The API introduces no repeatable regression in normal-battle performance. Large-battle and destruction-burst limitations are reported honestly.
- New buildings, mechs, or aircraft can integrate collision centrally through the documented adapters/policies rather than adding independent tests to every caller.
