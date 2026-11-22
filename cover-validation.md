# Battlefield cover — step 2

The first pass adds both approved cover kits to generated sandbox and mission maps, plus explicit placement in the level editor. Either army can use either kit. The brown, red-eyed Sectoid soldiers retain their existing in-game appearance.

## Kit and physical rules

| Human kit | Sectoid kit | Durability |
| --- | --- | --- |
| Low boulder | Low reflector | Indestructible |
| Tall rock shard | Deflector spire | Indestructible |
| Armored barricade | Energy barricade | 150 HP |
| Stacked cargo crates | Armored cargo | 60 HP |
| Broken wall | Breached reflector wall | 180 HP |
| Truck wreck | Sectoid transport wreck | Indestructible scenery |

Geometry is a small union of yaw-rotated, optionally tapered convex prisms. `coverPieces` supplies the same dimensions to rendering and physical ray tests. Movement uses conservative expanded base footprints. Decorative lights/paint and harmless rubble do not collide. Props are not walkable support surfaces. Low cover blocks low trajectories; standing targets can still be hit above it. There is no damage-reduction aura.

Sectoid low reflectors, spires and wall panels physically reflect an ordinary bolt once, using the contacted surface normal. The remaining flight range is preserved and damage falls to 65%. The original shooter attribution and friendly-blocking policy remain in force: this feature does not enable ordinary rifle friendly damage. Crates, wrecks and energy fields absorb bolts. Rockets detonate rather than reflect.

Destructible props become visibly damaged at half health and turn into explicitly nonblocking rubble at zero. Energy barriers flicker when damaged and switch off when destroyed. Bullet damage is unchanged; blast damage to props is three times the normal blast damage, with spatial falloff from the footprint. Rocks and wrecks do not take damage. Persistent wrecks produced by destroyed gameplay vehicles remain a later feature.

All impacts from a tick accumulate before cover states change. Destruction publishes collision and infantry navigation together at the tick boundary, removes stale anchors and builds new ones. Truck graphs detect the cover revision and rebuild under their existing incremental work budget; their previous graph remains conservative until publication. Navigation rebuilding for a destruction batch happens once per tick, rather than once per projectile. Very large maps can still incur a destruction-related CPU spike and need device profiling.

Rockets test cover during flight, independently of their precomputed static-ground impact limit. A barrier destroyed after launch leaves a real opening for a rocket that arrives later.

## Placement, authoring and replay

The dedicated scenery random stream does not consume deployment, aim or terrain-shape randomness. Generated props arrive in point-symmetric human/Sectoid pairs with matching tactical roles. The standard-map target is 32 objects at 100% density, scaled by playable area with a 2,048-object bound. Actual counts vary: steep ground, deployment areas, route reservations and clearance take priority over the density target. A map is not required to contain every family; all twelve remain available in the editor.

Placement keeps the deployment rectangles and mission spawn formations clear, leaves generous gaps, reserves the existing main and alternate approaches where available, and preserves the connected required destinations and existing wide approach. Procedural placements that violate those connections are removed; authored placements that block required connectivity are rejected with an explanation. Existing climbable terrain retains its routes.

In the separate level editor (`npm run editor`), **Battlefield cover** provides style, piece, density, add/move/rotate/delete controls and map selection. Placement snaps the base to terrain support and validates its envelope, neighboring solids, support flatness, spawn clearance, routes and at least one usable protected position. Preview outlines distinguish low/full cover, with protected-position and edge-peek markers.

Levels save optional `cover: { density, placements }`. Each placement has a stable positive ID, `kind`, `style`, world-space `x`/`z`, yaw `angle` in radians, and prefab `version: 1`. Old levels have no authored placements and use the default mixed scatter. Density zero disables scatter. Authored footprints reserve space before procedural placement. Each battle owns fresh cover state; cached terrain previews, retries and replays do not inherit destroyed props.

Combat replay rules advance to version 4; older combat recordings are rejected rather than silently played under different geometry. State hashes include cover identities, types, positions, angles, health, destruction states and projectile bounce counts. New-map rerolls and Restart behavior remain as previously implemented.

Cover anchors already describe direction, stance, protected position and edge peek. The existing movement and targeting use the new obstruction and navigation rules. Deliberate cover selection, reservations, crouching and timed peeking are step 3.

## Verification and performance

The subsequent [optimization validation](cover-optimization-validation.md) covers the collision, movement and rendering improvements, exact-state regression checks, and matched before/after frame captures.

The subsequent [matched frame-rate comparison](cover-frame-rate.md) measures the cover feature against the preceding build, including actual FPS, frame-time tails and simulation rate. Its default-paced 1,000-soldier workload showed a 6.1% median FPS reduction and nearly doubled p95 frame time; the earlier CPU-only observation below is not the frame-rate result.

Verification passed: 269 automated tests, the production TypeScript/Vite build, the focused cover/editor browser check, the existing projectile browser check, and a 5,000-versus-5,000 browser deployment with generated cover. After the final authored-route guard was tightened, the 20 focused cover/mission/replay tests also passed. The cover/editor check uses desktop and phone-sized viewports, not a physical phone.

The cover tests exercise all twelve variants, infantry/vehicle collision, above-cover shots, actual bolt absorption, exact reflected directions, shield states, blast destruction, fresh battle state, saved prefab versions, dynamic rocket openings, truck graph invalidation and deterministic route-preserving generation. An independent Three.js raycaster checks the rendered triangles against physical impacts at several rotations and shot heights.

`node scripts/cover-kit-smoke.mjs` checks generated maps and reproducible Restart, renders the complete kit, destroys a shield, checks a phone viewport and exercises editor placement, movement, rotation, density, intercepted saves and deletion. It expects the game on port 5193 and the editor on 5194; `BATTLE_URL` and `EDITOR_URL` override these. Editor saves are intercepted, so the check does not modify the shipped content library. Reports and screenshots are in ignored `artifacts/cover-*` files.

Scenery geometry is merged into material batches. The complete twelve-piece browser fixture used six cover draw objects; the renderer permits at most seven material/line batches, independent of prop count. Unchanged cover does not rebuild geometry or upload instance data each frame. Projectile and visibility queries visit crossed coarse spatial cells, rather than scanning every prop or the whole bounding rectangle of a diagonal ray.

`node --experimental-strip-types --no-warnings scripts/cover-performance.mjs` ran three alternating pairs of a 1,000-soldier canyon workload, retaining all soldiers, with 200 warmup and 600 measured ticks. On this desktop, median simulation step time was **3.56 ms without added cover** and **4.68 ms with 20 generated objects**; ranges were 3.51–3.58 and 4.19–5.22 ms. Cover changes routes and firing opportunities, so this measures the resulting workload rather than isolated query cost. It is CPU timing only. It does not establish GPU frame rate, phone performance or a 5,000-per-side frame-rate target. Physical Pixel 10 acceptance remains pending.
