# Multi-level terrain plan: stone bridges and arches

Status: planned on 2026-11-23, not started. Build it on its own worktree and branch.

## Goal

The terrain today is a single heightfield: one ground height for every (x, z). This plan adds **spans**: natural stone bridges and arches whose deck is a second walkable surface. A span can pass over a canyon, a ravine, or the gap between two mesas. Soldiers can:

- walk across the top;
- walk, take cover and fight underneath;
- shoot at, and be shot from, either level;
- be blocked by the stone, which stops sight, bolts and rockets.

The verticality work in part 1 (b157ff8, the `terrainRelief` dial) is the prerequisite: tall relief gives the deep gaps that spans cross.

## Hard rules

1. **Spans off reproduces today exactly.** With the new dial at 0, generation, navigation, simulation and AI must be byte-identical to the base commit.
   - Check with `scripts/verify-world-collision.mjs`-style state hashes and a terrain hash (the part 1 work compared generated `heights` across seeds).
   - Run the check after every phase.
2. **Spans use their own random stream**, seeded from `hash(seed, 'spans')`, so turning spans on never changes the ground generation, cover or rocks drawn before them.
3. **Pinning.** AI scenarios (`src/ai/scenario.ts`), mission levels (`missionTuning` in `src/mission.ts`) and the existing tests pin `terrainSpans: 0`, as they pin `terrainRelief: 1`. AI baselines stay comparable.
4. **Collision questions go through `src/world-collision.ts`** (CLAUDE.md). Span geometry is a new static backend behind `StaticCollisionView`. Follow "Adding a new obstacle type" in `world-collision.md`: new category, a `POLICY_MATRIX` row, contract fixtures, and an allowlist entry for the backend file.
5. Commit each phase separately with its checks green.

## v1 design constraints (keep it simple)

- **At most two levels per column:** the ground and one deck.
  - Spans never overlap each other in plan view; the generator enforces this.
  - So every heightfield cell has at most one span over it: `spanAt: Int16Array(cells)`, where -1 means none.
  - This keeps every lookup O(1) and the navigation layer simple.
- **Infantry only on decks.** Trucks never drive onto a deck. They may drive under one only where the headroom is at least the truck height.
- **No cover objects or rocks on decks** in v1. The deck edge is cover enough, through a low lip (see geometry).
- **Deck edges are walls to walking soldiers.** Navigation keeps them on the deck. Free bodies (blast knockback, ragdoll slides) can go off the edge and fall to the ground. There is no fall damage in the game today; keep it that way.

## Data model (`src/terrain-spans.ts`, new)

```ts
export interface Span {
  id: number;
  /** Centreline in plan, world units: x0, z0, x1, z1, ... (2-4 points, usually 2). */
  points: Float32Array;
  /** Deck top height at each point; linear between points. */
  deck: Float32Array;
  halfWidth: number;     // walkable half width (1.4-2.6)
  thickness: number;     // slab depth at mid-span (0.8-1.6)
  archRise: number;      // extra depth at the ends: the underside curves up toward the middle (arch look)
  lip: number;           // edge lip height above the deck (0.25-0.4); cosmetic plus low cover
}
```

`Terrain` gains these fields:

- `spans: Span[]`
- `spanAt: Int16Array`, rebuilt in `rebuild()`. A cell is marked when its centre is within `halfWidth + margin` of the centreline.

It gains these methods:

- `deckAt(span, x, z)`: the deck top height, or NaN outside the deck footprint. Project onto the centreline and lerp `deck`.
- `undersideAt(span, x, z)`: the deck top minus the thickness profile. The profile is `thickness + archRise * (1 - 4t(1-t))^2` along the length, so the underside is arched.

`forkCover` and any terrain cloning must copy `spans` and `spanAt`. Check every place that copies `heights`.

### Collision geometry

Each span is cut into **segment prisms** about 1 m long along the centreline. Each prism is a convex hexahedron:

- its top quad is on the deck plane, sloped along its length;
- its bottom quad is on the underside, also sloped;
- its sides are vertical.

The lip is a second thin prism on each side. Prisms are built once at `rebuild()` into flat `Float32Array` plane lists (data-oriented, no per-query allocation). Ray tests use slab clipping against 6 planes per prism, with a coarse broad phase over `spanAt` cells along the ray, or an AABB per span when there are fewer than 8 spans.

## Phase 1: tuning, generation and abutments

Files: `src/tuning.ts` (CRLF line endings; preserve them), `src/terrain.ts`, `src/terrain-archetypes.ts`, `src/terrain-spans.ts`.

1. Add the tuning entry "Stone bridges" (`terrainSpans`) to the Deployment group:
   - integer, 0 to 4; the default to try is 2;
   - restart required;
   - `DEFAULT_TUNING.terrainSpans`.
   - Pin it to 0 in `missionTuning`, the scenario tuning, `tests/terrain.test.ts` (symmetric test) and `tests/truck-trace.test.ts`. Grep for `terrainRelief: 1` and add it next to each one.
2. Add `placeSpans(terrain, plan, ctx, count, rng)`. It runs in `generateTerrain` after the heightfield and ramps are final, and before rocks, cover and navigation repair. Candidate search:
   - **Endpoints:** sample points on high ground: plan pads and features, canyon rims, mesa tops, escarpment top steps. Require a near-flat 3x3 neighbourhood (slope < 0.35).
   - **Pairs:**
     - plan length 10-40 m;
     - end height difference at most 0.3 × length (deck grade ≤ 0.3, below `MAX_SLOPE` and comfortable to walk);
     - the ground under the middle 60% sits at least `CLEAR_MIN = 3.5` m below the deck line (a real gap);
     - neither end is inside a deployment pad (`padClearance`);
     - the span does not come within `halfWidth + 3` of another span in plan.
   - **Score:** gap depth × how much the span shortens the walking route between its ends (use a cheap coarse BFS on the walkable grid, or the straight-line vs ramp detour ratio). Prefer spans that make real tactical shortcuts. Take the best `count`, greedily, honouring the separation rule.
   - **Per archetype:**
     - canyon: across the canyon;
     - mesas: between neighbouring mesa tops;
     - escarpment and terraces: an arch over a ravine or a lower step;
     - flat archetypes: none.
3. **Abutments.** Grade a small landing at each end, using a `carveRamp`-style blend with radius about `halfWidth + 1.5`, so the ground height equals the deck height at the end. The heightfield and the deck then meet with no step; this is how soldiers walk on and off. Only run it when spans exist (rule 1).
4. **Headroom.** Under the deck, the ground is usable only where `underside - ground >= HEADROOM_FOOT` (2.1 m). Ground with less headroom (near the abutments, where the arch meets the hillside) is marked unwalkable in Phase 3. The generator should prefer spans whose low-headroom band is short.
5. Rerun connectivity repair after placement. The repair must understand span links (Phase 3), so in Phase 1 only check that the spans are sensible. Write a debug dump script, `scripts/dump-spans.ts`: seeds × archetypes → span count, length, gap depth and shortcut ratio.

Checks:
- Spans 0 is byte-identical.
- Spans 2 gives at least 1 span on 80% or more of canyon and mesa seeds.
- Every span passes its constraints.

## Phase 2: support and collision through world-collision

Files: `src/world-collision.ts`, `src/terrain.ts` (raycast/visible adapters), `world-collision.md`, `tests/world-collision.test.ts`.

1. **Support query.** `sampleSupport(x, z, y?)`:
   - Without `y`, it returns the ground (today's meaning; keeps every existing caller exact).
   - With `y`, it returns the highest walkable surface whose top is ≤ `y + STEP_UP` (0.45): the deck if the soldier is on or just below its top, otherwise the ground.
   - Add `surfaceAt(x, z, y)`, which returns `{ y, span }`, where `span` is -1 for ground. Code that needs to know the level uses it.
2. **Rays.** `terrain.raycast` and `terrain.visible` (the heightfield and rock backends) get a span prism test. So do `traceStatic`, `hasLineOfSight`, `traceSight`, `traceBolt` and `traceRocket`, through the static view.
   - Spans count as a new obstacle category, `span`, with the policy row: blocks sight, muzzle, bolt-flight, rocket-flight, rocket-limit and pick-vehicle; blocks body-sweep (underside and top are solid); gated for occupancy.
   - Normals come from the prism face hit, so bolts striking the underside get correct impact normals.
3. **Occupancy and movement.**
   - `canOccupy(x, z, radius, y?)` and `checkMovement(..., y?)`:
     - **On a deck** (the support at y is the span): inside `halfWidth - radius` across the deck, and the step stays on the same span or leaves through an abutment end.
     - **On the ground:** today's checks, plus a refusal where a span overhead has headroom below `HEADROOM_FOOT`.
   - `checkDrive`: refuses any deck support, and refuses ground under a span with `underside - ground < HEADROOM_TRUCK` (3.4; check `TRUCK` dimensions).
4. **Blasts.** `queryBlast` has no occlusion today. Add one cheap rule: a contact is skipped when the segment from the blast centre to it crosses a span prism. Only test this when either end's cell has a span (`spanAt`). Without the rule, rockets on the deck would kill everyone underneath through the stone.
5. **Body sweep.** `sweepBody` uses `sampleSupport(x, z, y)` and hits the prism faces. A body pushed past the deck edge loses deck support and falls.

Contract fixtures:
- a ray under a deck reaches the ground;
- a ray through a deck stops at the top or underside face with the right normal;
- sight is blocked between soldiers above and below;
- a blast above does not hit a soldier below;
- occupancy is refused under low headroom;
- a truck is refused on a deck and under low headroom.

Check: spans 0 byte-identical (`scripts/verify-world-collision.mjs`, all 12 scenes).

## Phase 3: navigation layers

Files: `src/navigation.ts` (842 lines; the largest change), `src/terrain.ts` (`connectIslands` and repair), and their callers.

The approach is **world-aligned sparse layer nodes**.

1. **Node ids.**
   - Ground nodes stay `0 .. cells-1`.
   - Deck nodes are appended: `cells + k` for each cell under a span whose centre is on the deck (within `halfWidth - profile.radius`).
   - `layerCell: Int32Array(deckCount)` maps a deck node to its ground cell, so `x(node)` and `z(node)` work unchanged through that cell.
   - `deckNode: Int32Array(cells)` maps a cell to its deck node, or -1. Under the v1 rule there is at most one per cell.
2. **Arrays.** Every per-node array (`walkable`, `edges`, `elevation`, `regions`, `clearance`, `crowding`, `congestion`, flow-field scores, `firing`, `screen`, heap capacity) is sized `nodeCount = cells + deckCount` instead of `cells`.
   - Audit every `% columns` / `/ columns` use in navigation.ts and its callers so they go through `x(node)`, `z(node)` or a `cellOf(node)` helper.
   - `elevation` holds the deck height for deck nodes.
3. **Edges.**
   - The `edges` bitmask (8 directions) keeps its meaning. For a deck node, direction d points to the neighbour cell's deck node if it exists and `traverse` passes on the deck. Neighbour lookup: `deckNode[cell + offset]`.
   - **Links between levels:**
     - At each abutment, the deck nodes nearest the end link to the adjacent ground nodes. Deck height and ground height match within `STEP_UP` there, because Phase 1 graded the landing.
     - Store these few links in CSR form (`linkStart`, `linkTo`) and visit them in the field and path loops after the bitmask neighbours.
     - Ground nodes under the span never link to deck nodes above them.
4. **Profile predicates** get a `y`/level argument:
   - `stand(terrain, x, z, span)` and `traverse(..., span)`.
   - The truck profile returns false for any span other than -1.
5. **Lookups.**
   - `nodeAt(x, z, y?)`, `goalAt(x, z, y?)` and `direction(team, x, z, y?)` pick the layer with `surfaceAt`.
   - Without `y`, they mean ground, so existing callers are exact. Then pass `sim.y[i]` from every soldier caller.
   - `findPath` takes start and end `y`.
6. **Firing positions and screening** (`FIRE_BLOCK` and `fireEye`): seeds and sight checks use node elevation, so firing from a deck down into a canyon works.
   - Fire blocks bucket by cell. Deck and ground nodes in one block are fine because they are separate seeds.
7. **Connectivity repair** (`connectIslands`, the `ISLAND_ROUNDS` loop) runs on the layered graph. A deck with no linked end is an island: drop that span rather than ramping to it.
8. **Low-headroom ground** under a span is unwalkable for infantry, and the truck test from Phase 2 applies to trucks.

Tests:
- a path from rim A to rim B crosses the deck and is shorter than the canyon route;
- a path along the canyon floor passes under the deck;
- `nodeAt` with y on the deck returns the deck node, and with y on the floor the ground node;
- a flow field from the floor to the deck leads to the abutment;
- spans 0 gives identical node arrays.

## Phase 4: simulation, jumpjets and trucks

Files: `src/simulation.ts`, `src/jumpjets.ts`, `src/truck-controller.ts`, `src/truck-recovery.ts`, `src/truck-tactics.ts`, `src/mission-deploy.ts`, `src/spatial-grid.ts`.

1. **Walking** (`safeMove`, about line 606): `groundY = sampleSupport(x, z, this.y[i])` instead of `terrain.heightAt`. The speed clamp loop uses the same call.
2. **Bodies** (`integrateBodies` and `moveBody`, about lines 1290-1345): `ground` and `support` come from `sampleSupport(x, z, this.y[i])`.
   - The "rising terrain lifts a body" rule must not lift a body under the deck onto the deck. It is safe because `STEP_UP` bounds it.
3. **Spawns and teleports** (lines 562, `truck-recovery.ts:315`, `mission-deploy.ts:65`): ground level. Deployment pads are never under spans (Phase 1).
4. **Soldier vs soldier contact.** The spatial grid is 2D, so a soldier on the deck and one directly below share grid cells.
   - Every soldier-soldier test (foot-step, occupancy, squeeze, capsule sweep, fire-lane soldier hits) must ignore pairs whose height difference is more than the capsule height (about 1.8).
   - Fire lanes and bolts are already 3D rays against capsules; verify this. The occupancy and step tests are probably 2D circles; add the dy guard there.
   - The guard is a no-op at spans 0 because all soldiers in contact range are within about 1 m in height.
5. **Explosions on ground** (line 1818): `y: sampleSupport(cx, cz, hintY) + 0.4`, where hintY is the source's y.
6. **Jumpjets** (`src/jumpjets.ts`, lines 36-47):
   - The landing height is `surfaceAt(landing, from.y + arcPeak)`, meaning the highest surface below the arc's descent. Jumping onto a deck from below is allowed when the arc clears the prism; the arc check already goes through `traceStatic`, which now includes spans.
   - The landing must have a navigation node on that layer.
7. **Trucks:**
   - `truck-controller.ts:62/91` stays on the ground, using `sampleSupport(x, z)` with no y.
   - The truck navigation profile excludes decks, and `checkDrive` handles headroom.
   - `truck-tactics.ts:548` (turret sight height) stays ground-level.
8. **Corpses:** `corpse-renderer.ts` and any corpse physics use the support at the corpse's own y.

Tests:
- a soldier walks rim to rim over the deck and its y follows the deck;
- a soldier walks under it on the floor;
- a blast pushes a soldier off the deck and it lands on the floor;
- a jumpjet lands on the deck;
- a truck reroutes around the deck;
- two soldiers stacked above and below each other do not block one another.

Check: spans 0 byte-identical across all 12 verify scenes.

## Phase 5: AI observation and maps

Files: `src/ai/observation.ts` (lines 307 and 816), `src/ai/shadow-map.ts` (lines 100 and 157), the exposure field if present, `src/ai/scenario.ts`, the commander and squad layers. Load the `soldier-ai` skill before touching `src/ai/*`.

1. **Candidate positions** come from navigation nodes, so candidates on the deck use deck elevation. Replace `heightAt(px, pz)` with the candidate node's elevation, or with `sampleSupport(px, pz, soldierY)`.
2. **Shadow and exposure maps** are 2D grids keyed by cell. Under v1 a cell can have two surfaces, so key these maps by navigation node (sized `nodeCount`), or keep a second deck-layer buffer. Pick whichever fits the map's code. "Tall cover" checks (line 157) compare against the surface the soldier would stand on.
3. **Cover-seeking and peek logic:** the deck lip is low cover, and the stone underside gives overhead protection. Do not add new features or weights in this phase. Make sure the existing features read the correct height, so the current weights play sensibly on decks.
   - Behaviour tuning for bridges (holding a bridge, avoiding standing under one being shelled) is a follow-up using the soldier-ai workflow.
4. **Scenarios and baselines:** the scenarios pin `terrainSpans: 0` (Phase 1), so `ai/results` stay comparable.
   - Add one new opt-in scenario, "canyon-bridge", for manual review and to give future AI work a test bed. Do not add it to the default suites yet.

Check: AI scenario results at spans 0 match the base commit (`ai-test` with the same suite and seeds).

## Phase 6: rendering

Files: `src/renderer.ts`, `src/render-cache.ts`, a new span mesh builder (`src/span-mesh.ts`), `src/corpse-renderer.ts`, `src/ability-renderer.ts`, `src/scale-zone-cue.ts`, `src/ai-inspector.ts`.

1. **Span mesh.** Build from `Span`:
   - the deck top ribbon with the lip;
   - the side faces;
   - the arched underside;
   - abutment flares that blend the ends into the hillside.

   Use a little vertex noise (seeded by span id) along the sides and underside so it reads as natural stone rather than a plank. Use the terrain palette's rock or cliff colour (`TerrainPalette`) so it matches each planet. It must cast and receive shadows like the terrain mesh.
2. **Ground picking** (`renderer.ts:426-434`): the camera ray uses `traceStatic` (it includes spans), so clicking a deck returns the deck point. Move orders then need a y. Thread y through the order path to `goalAt(x, z, y)`.
3. **Overlays and markers** placed with `heightAt` (move markers, scale-zone cue, inspector, ability rings, smoke, fire):
   - **Placement for a soldier or order:** use that soldier's or order's y.
   - **Placement for a world point picked by the camera:** use the picked y.
   - Smoke stays 2D in the simulation (sight blocking). Visually it sits at the ability's y.
4. **render-cache.ts** (ground height and normal cache for decals): ground only. Decals on a deck use the span's surface; skip deck decals in v1 if that is simpler.
5. **Camera floor** (`renderer.ts:827`): the camera minimum height stays ground-based, but must also avoid sitting inside a span prism. Push it out if it is inside one.
6. **POV cameras** (`renderer.ts:821`, hero and replay cams): pass the support at the followed soldier's y.

Check: a visual pass in the running game (use the `run` skill) on canyon and mesa seeds at relief 1.8 and spans 2. Take screenshots from above, at deck level and from the canyon floor.

## Phase 7: tests and determinism sweep

- New test file `tests/terrain-spans.test.ts`: generation constraints, support query, prisms, nav links and headroom.
- Extend `tests/world-collision.test.ts`: the policy matrix row, fixtures and the boundary allowlist for `terrain-spans.ts`.
- Byte-identity at spans 0:
  - the terrain hash over at least 20 seeds × all archetypes;
  - `scripts/verify-world-collision.mjs` (12 scenes, 480 checks);
  - AI suite results.
- `npm test` and `npm run build`. The three tests that already fail (sniper upgrade, projectile engagement range, v2-vs-v3 mirror) should stay the only failures.
- Optional: run `scripts/benchmark-cover-cpu.mjs` at spans 2 vs 0. The behaviour-first rule applies, so only make sure nothing degrades badly; do not optimise yet.

## Phase 8: missions, editor and replays

- **Sandbox replays** record tuning, so `terrainSpans` replays as recorded. If any simulation path changes at spans 0 (it must not), bump `COMBAT_VERSION` in `src/projectiles.ts`.
- **Missions** (`Level` in `src/content.ts`) are seeded (`terrain`, `seed`) and pinned to relief 1 and spans 0. Optionally add `Level.spans?: number` so authored levels can opt in, with relief alongside. That needs a level-editor control and validation (pads clear of spans; no enemy groups placed on low-headroom ground). Defer this until the sandbox version has been played.
- **Editor deployment validation** (`coverPlacementIssue` in navigation.ts, about line 752): refuse cover on decks and under low headroom.

## Risks and open questions

- **Navigation arrays.** Code that assumes `nodeCount === cells` is the biggest bug source. Grep for `.columns`, `cells` and `rows *` across src/ and src/ai/ before Phase 3, and list every site.
- **Smoke** is 2D, so smoke on a deck also hides soldiers below it. This is acceptable in v1; note it.
- **Blast occlusion** applies only to spans. Cover and terrain still do not occlude blasts, which is today's behaviour.
- **Snipers on decks** may dominate canyon maps. That is a balance question for after play-testing, not for this plan.
- **Symmetric maps.** Span placement is not mirrored. For symmetric archetypes, either mirror spans or place none. Recommend none in v1.
- **Performance.** The support query is O(1) (`spanAt`). Prism ray tests run only when the ray passes span cells. Navigation grows by `deckCount`, a few hundred nodes. None of this is expected to matter at about 50 soldiers.

## Order of work and checkpoints

| Phase | Deliverable | Gate |
| --- | --- | --- |
| 1 | Spans generated, abutments graded, dump script | spans 0 identical; constraints hold |
| 2 | Support, rays, occupancy and blasts in world-collision | collision contract tests; verify script identical |
| 3 | Layered navigation | path tests; spans 0 identical node arrays |
| 4 | Simulation, jumpjets, trucks, stacked soldiers | movement tests; verify script identical |
| 5 | AI reads correct heights | AI suite identical at spans 0 |
| 6 | Span mesh, picking, overlays | visual pass in the game |
| 7 | Full test and determinism sweep | all green except the three known failures |
| 8 | Mission/editor opt-in (optional) | level validation tests |
