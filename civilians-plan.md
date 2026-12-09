# Civilians plan

Civilians are unarmed non-combatants on the battlefield. They gather around buildings and props, hide or flee when fighting comes near, and can be killed by stray bolts, rockets, blasts and vehicles. They are not part of either army. They never count toward soldier totals, `sim.alive`, the commander layer or victory. Rescue and protection objectives are a possible later extension, and the data model below leaves room for them.

This plan was written against master `68779cd`. Read [CLAUDE.md](CLAUDE.md) and [world-collision.md](world-collision.md) first.

## 1. Decisions in one paragraph

Civilians live in their own structure-of-arrays store, `sim.civilians` (new `src/civilians.ts`), with their own `SpatialGrid`. They do not take soldier slots on a third team. Every collision question about them goes through a new `CIVILIAN` obstacle kind and category in `src/world-collision.ts`. Their behaviour is a small deterministic state machine (idle, alarmed, flee, hide, cower), not the neural-net infantry controller. They are drawn from shared parts in `src/soldier-model.ts`: a smaller unarmed body, visible eyes and the expression system. When a battle has no civilians, the simulation runs exactly as it does today, with identical state hashes, AI baselines and replays.

## 2. Why a separate store rather than team 2

Soldier code assumes exactly two teams throughout:

- `Team = 0 | 1` and `1 - this.team[i]` in `nearest`, `sniperTarget` and `castBeam` (src/simulation.ts, src/world-collision.ts).
- `alive = new Uint16Array(2)` and the victory test at the end of `BattleSimulation.step()` (src/simulation.ts ~line 1607).
- `SpatialGrid.teamCounts` and `blockCounts`, which hold two arrays each (src/spatial-grid.ts).
- `aliveShare` in src/ai/observation.ts, the per-team flow fields in src/navigation.ts (`beginField(team, …)`), the commander squads (src/ai/commander.ts), casualties (`Casualty.team`) and mission rewards (src/mission-attempt.ts).

A third team in those arrays would need a guard in every one of these places, and each missed guard would be a silent bug: a civilian counted as a target, holding up victory, or being fed into model features. A separate store means a civilian is invisible to all of that code unless a feature asks for it by name. It also keeps the hot soldier loops and their memory unchanged.

The cost is that a few queries have to check two grids: bolts, rockets, blasts, fire lanes and occupancy. World-collision already exists to hold that kind of logic. Its "Adding a new obstacle type" section is the recipe this plan follows.

## 3. Data model: `src/civilians.ts`

```ts
export const CIV_IDLE = 0, CIV_ALARMED = 1, CIV_FLEE = 2, CIV_HIDE = 3, CIV_COWER = 4;
export class Civilians {
  readonly capacity: number; count = 0;               // dense; dead civilians keep their slot until the battle ends
  readonly id: Uint32Array;                           // from sim.nextId, so ids never collide with soldiers or trucks
  readonly x, z, y, previousX, previousZ, previousY: Float64Array;
  readonly facing: Float32Array; readonly radius: Float32Array; readonly height: Float32Array;
  readonly hp: Float32Array; readonly diedAt: Float64Array;
  readonly state: Uint8Array; readonly stateUntil: Float64Array;
  readonly homeX, homeZ: Float32Array;                // the building or prop they cluster around
  readonly goalX, goalZ: Float32Array; readonly path: Int32Array[]; readonly pathAt: Uint16Array;
  readonly fear: Float32Array;                        // 0..1, decays; drives state and expression
  readonly crouch: Float32Array;                      // reuses the soldier crouch idea (cowering)
  readonly look: Uint8Array;                          // appearance variant index (colours / shape), visual only
  readonly group: Uint16Array;                        // authored spawn group; reserved for rescue/protect objectives
  readonly grid: SpatialGrid;                         // its own grid, single "team"
  readonly byId = new Map<number, number>();
  aliveCount = 0; deaths = 0; casualties: CivilianCasualty[] = [];
}
export interface CivilianCasualty { id: number; group: number; source: number; cause: 'bolt' | 'rocket' | 'blast' | 'vehicle' | 'walker' }
```

Notes on the store:

- **Ownership.** `BattleSimulation` creates it with the capacity from the level (0 by default), as `readonly civilians: Civilians`. It has its own RNG stream, `civilianRng`, seeded from the battle seed the same way as `aiRng` and `corpseRng`. This keeps civilians from shifting the soldier RNG streams.
- **Size.** Civilians are slightly smaller than soldiers. A starting point is `radius = 0.8 × tuning.radius` and `height = 0.85 × CONFIG.soldier.height`. Both are stored per civilian, so children or variants can come later. Collision uses the real values. They are not cosmetic, because a smaller target is harder to hit by accident.
- **Spawning.** `spawnCivilian(x, z, home, group, look)` mirrors the start of `spawn()`. It clamps to the bounds, checks placement with `collision.canOccupy(-1, x, z, r)`, which must also check other civilians (see §5), and assigns an id from `sim.nextId++`.
- **Death and corpses.** A civilian dies in place and becomes a ragdoll-free corpse. The first version has no body physics: it uses a simple fall pose, the same way `SoldierPose.set(fall)` is driven. Corpses are not reused mid-battle; the store is sized for the level.

## 4. Behaviour

Civilian behaviour is a deterministic state machine in `src/civilian-behaviour.ts`. It is called from `BattleSimulation.step()` right after soldier movement and before `fleet.step()`. Civilians therefore move in the same phase as soldiers, and the bolt sweeps in `traceBolt` see this tick's motion. It does not go through `InfantryController` or the intent buffer. That keeps the soldier AI harness (the soldier-ai skill, ai/weights/*, scenario digests) untouched, and civilians cost nothing in `decideInfantry`.

### Perception (staggered, every ~0.25 s per civilian, by id like `decideInfantry`)

Fear rises from danger signals near the civilian and decays over time. All the signals are things the simulation already produces:

| Signal | Source | Fear |
| --- | --- | --- |
| Bolt passed or struck within ~3 units | `sim.shots` (ShotEvents) end points and impacts this tick | +0.3 |
| Explosion within 2 × radius | `sim.explosions` (ExplosionEvents) | +0.8 |
| Soldier death within ~6 units | `sim.events` 'death' | +0.5 |
| Any soldier within ~8 units, more for an enemy-looking soldier | `sim.grid` cell scan (both teamCounts) | +0.1 per tick nearby |
| Truck or walker within ~6 units | `sim.vehicles` | +0.4 |
| Civilian near them panicking | own grid | small contagion term (+0.1) |

Each signal also records a **danger point**: a fear-weighted centroid with an exponential decay. Flight is directed away from that point.

### States

- **IDLE.** The civilian mills within a few units of `home`: short random walks to points that pass `staticWorld(terrain).canOccupy`, with pauses and turns to face neighbours. This produces the requested look of clusters around buildings.
- **ALARMED** (fear > 0.25). The civilian stops, turns toward the danger point and crouches slightly, for 0.3–0.8 s. Then it decides:
  - **HIDE** when a hidden spot is close (≤ 6 units) and on the far side of its home building from the danger.
  - **FLEE** otherwise.
- **HIDE.** The civilian walks to the spot and then **COWERs**: full crouch, no movement, with fear holding the scared expression. It re-evaluates when the danger point swings round (the spot is no longer shadowed) or when an explosion lands near it, and flees.
- **FLEE.** The civilian runs at 1.2 × soldier speed:
  - Its destination is the map-edge or pre-authored "safe zone" point that most increases the distance from danger. It is chosen from a few fixed candidates and scored with the civilian RNG.
  - The route comes from `Navigation.findPath(x, z, tx, tz, budget)` with a small budget. It is cached in `path`. If no path is found, it falls back to straight steps.
  - If a civilian reaches the map edge in a safe zone, it may **exit**: removed alive and counted as `escaped`. This is optional; see the open questions.
- **COWER.** This is also the fallback when fleeing is blocked for more than about 1 s. A boxed-in civilian freezes; it does not jitter.
- **Calming.** Fear decays at roughly 0.15 per second. Below 0.1 the civilian returns to IDLE, walking home if `home` is not in danger, otherwise staying put.

### Hidden spots

Hiding reuses cover anchors and does not add a new spatial system.

- `terrain.cover.anchors` (src/cover.ts `CoverAnchor`, rebuilt with `buildAnchors`) already lists standing spots beside every cover piece and prop, with outward normals.
- A spot counts as hidden from the danger point when `dot(anchor.n, danger − anchor) < 0`. That means the cover lies between the spot and the danger. A single `collision.static.hasLineOfSight` from the danger point confirms it.
- The per-army shadow map (src/ai/shadow-map.ts) answers "hidden from these enemy guns" and is tuned for soldiers. It is a stronger answer that we could adopt later. We do not need it in the first version, and using it would couple civilians to army state.
- Civilians and soldiers may want the same anchors. Civilians do not reserve anchors in `IntentBuffer`. Soldiers win by collision, because civilians cannot step into a soldier (see §5). A civilian that is blocked picks the next anchor.

### Movement

Movement uses a civilian step query, `collision.checkCivilianStep(c, x, z)`. Each step is like `safeMove` in simulation.ts: clamp to speed and update the grid. When a step is refused, the civilian tries up to four sideways detours using its own fixed detour table, so it does not touch the soldier `detourSide` stream. Civilians do not use flow fields, which are per team and built for armies.

### Soldiers' reaction to civilians (phase 1)

Soldiers do not react to civilians. Soldiers never target civilians; `nearest` and `sniperTarget` only scan the soldier grid, so this needs no code. Whether soldiers hold fire when a civilian is in their lane is a design question (§11). The collision API reports civilians on lanes either way (§5), so turning it on later is one line in `fire()`.

## 5. Collision (src/world-collision.ts)

Following the "Adding a new obstacle type" section of world-collision.md:

1. Add the constant `CIVILIAN = 8`, a `KIND_NAMES` entry `'civilian'`, and the category `'civilian'` in `ObstacleCategory` and `OBSTACLE_CATEGORIES`.
2. Add a row to `POLICY_MATRIX`:

| Policy | Civilian answer | Where |
| --- | --- | --- |
| sight, static-sight, sight-trace, muzzle, rocket-limit, nav-static, foot-static, vehicle-drive, placement, pick-vehicle | `ignored` | (bodies never block sight today) |
| launch-lane | `reported` | `checkFireLane`: after `castBeam`, a capsule pass over the civilian grid along the lane. A nearer civilian overrides. The caller decides (§11). |
| bolt-flight | `blocks` | `traceBolt`: after the soldier loop, a civilian pass with the same swept capsule test against `previousX/Y/Z`. It must be strictly nearer, which keeps the precedence ordering. |
| rocket-flight | `blocks` | `traceRocket`: after soldiers, a `<=` pass the same as soldiers. |
| blast | `reported` | `queryBlast`: civilians are appended after corpses and before hulls. `BlastContacts` order is part of the contract, so the new position is written into world-collision.md. |
| foot-occupy, foot-step | `blocks` for civilians; soldiers ignore civilians | See below. |
| body-sweep | `ignored` (phase 1: civilians are not knocked back) | |
| walker-move, walker-landing | `reported` | Walker feet crush civilians. Reuse `sweepWalkerFoot` style reporting via a civilian pass in `footContacts`. |
| walker-contact | `reported` | |

**The movement asymmetry is deliberate.** Soldiers' `checkStep` and `canOccupy` ignore civilians, so no AI path, cover approach, squeeze rule or truck route can be blocked or deadlocked by a crowd. Civilians' own `checkCivilianStep` and `canOccupyCivilian` block on static ground, hulls, soldiers and other civilians. The civilian yields; when a soldier walks into a civilian, the civilian steps aside on its next update (a separation push in the behaviour step). This also keeps every soldier-movement replay hash unchanged.

**Truck traffic.** Trucks run over civilians. The truck adapter's infantry sweep in `src/truck-controller.ts` (an allowlisted exception) gets a civilian contact pass that reports lethal damage with cause `vehicle`. Trucks do not swerve in phase 1.

3. Contract fixtures go in tests/world-collision.test.ts: bolt hits a civilian, rocket strikes one, blast reports one in the new order, the lane reports one, and soldier `checkStep` ignores one. The matrix completeness test forces the new row.

**Performance guard.** Every civilian pass starts with `if (!sim.civilians.aliveCount && !sim.civilians.corpses) skip`. Battles without civilians do no extra work. `beginBoltFlight` padding also takes civilian motion into account only when civilians are present.

## 6. Damage and consequences

- **Damage path.**
  - Bolts and rockets: new `hit.kind === CIVILIAN` branches next to the `SOLDIER` ones in `advanceProjectiles` and `advanceRockets` (simulation.ts ~lines 956 and 1074).
  - Blasts: a `kind === CIVILIAN` branch in the blast application loop (~line 1312), using the same falloff as `blastBody`.
  - All three call `civilians.queueDamage(c, amount, source, cause)`. The damage is applied in `settleDamage()` alongside soldier damage, so the timing within a tick matches soldiers'.
  - Civilian HP is about 0.5 × `tuning.health`. They are fragile, but rifle-bolt grazes are survivable.
- **Who to blame.** `source` is the shooter's soldier id: `p.owner`, `r.owner`, or `blastOwner`. That id gives the team, so the report can say "your fire killed 3 civilians" and separate it from enemy fire.
- **Events.** `sim.events.emit('civilianDeath' | 'civilianHit', …)` lets audio and renderer react (a scream, a scared pose). `CombatEvents` is a cosmetic ring buffer, so this is safe.
- **Consequences** (to be confirmed, §11). The proposed default is a mission-report line only, "Civilian casualties: N (by you: M)", in src/mission-attempt.ts `AttemptReport`. On top of that, an optional per-level `civilianPenalty` deducts credits per civilian killed by team 0. No pass/fail effect. Casualties never touch `sim.casualties`, so kill credit, `ENEMY_REWARD` and the soldier report stay soldier-only.

## 7. Exclusion from counts and victory

Because civilians are not soldier slots, exclusion is structural. Nothing needs filtering in:

- `sim.alive`, `result`, `endedAt` (the victory test in `step()`).
- `sim.casualties`, `totalDeaths`, `ENEMY_REWARD`, the soldier report and `SoldierReport.kills` (src/mission-attempt.ts).
- `enemyCount(level)` and `missionIssue` (src/content.ts).
- Observation, features, the commander and squads (src/ai/*), and the dev console `teamDead` (src/dev/dev-console.ts).
- `MAX_ARMY`. Civilians get their own cap, `MAX_CIVILIANS = 120`.

The battle ends when one army is gone, even with civilians still running around. Rescue and protect objectives, if added later, would add an `objective` field to the level and a check beside the victory test. They would read `civilians.group`, `escaped` and `aliveCount`; the store already records all three.

## 8. Appearance (src/soldier-model.ts, src/soldier-pose.ts)

The CLAUDE.md rule applies to civilians too. Every piece of civilian geometry, material and colour is defined in soldier-model.ts and placed with `SoldierPose`. Renderers only instance them.

New exports in src/soldier-model.ts:

- `makeCivilianBody(radius, variant)`: a softer, rounder capsule. It reuses `makeSoldierBody` and is scaled to the civilian height, with feet on the ground (the same approach as `stocky` in `makeEnemyBody`). It has no rank armour, visor, gun, jumpjet or claws. Variants add a hood or headwrap, a satchel, or a robe flare, built from merged boxes as the `boxy` shape is. Each variant must still read as a non-combatant from the RTS camera.
- `CIVILIAN_BODY_COLORS`: muted, varied cloth tints (dusty ochre, faded blue, off-white, rust). They must not resemble either team's colours.
- **Eyes.** `civilianEyeGeometry()` is two small white spheres with dark pupils, and `civilianEyeMaterial()`. They are placed by a new `SoldierPose.eyes(target, radius, height)` next to `visor()`.
- **Expressions.** The soldier expression prototype (default / pain / dead) on branch `task/soldier-expressions` is not committed yet. Civilians should use the same API and add one state, **scared**: wide eyes, raised brows and an open mouth. If the prototype exposes something like `soldierExpression(kind)` → instance attribute or UV offset, civilians use `fear` → scared, recent hit → pain, dead → dead. Adapt once that work lands. Do not fork a civilian-only face system.
- **Poses.** `SoldierPose` gains a `cower` stance (deep crouch with a forward hunch) and uses the existing `fall` path for death. Civilians call `gun()` with no gun, so `setGunScale(NO_WEAPON)` → 0 already works if an instance is shared.
- **Size.** Everything takes the civilian `radius` and `height`, the same way guns take `size = radius / CONFIG.soldier.radius`.

Renderers:

- **src/renderer.ts.** A small civilian instanced group (body, eyes, face or expression, shadow) sized to `civilians.capacity`. Instances are written from `civilians.x/y/z/facing/crouch/fear` with the same interpolation as soldiers (`previous*`).
- **src/corpse-renderer.ts.** Dead civilians.
- **The squad hangar** does not draw civilians.

## 9. Level authoring and spawning

The data lives in `src/content.ts`:

```ts
export interface CivilianGroup { id: string; name: string; count: number; position: Position; formation?: GroupFormation; anchor?: number /* cover placement id */ }
export interface Level { …; civilians?: CivilianGroup[]; safeZones?: Position[]; civilianPenalty?: number }
```

- **Validation.** `parseLibrary` validation is extended. Absent means no civilians, so every existing level is unchanged.
- **Placement.** This goes in src/mission.ts, after enemy groups are placed. It reuses `deployFormation`, generalised to take a "place one body" callback.
  - Civilians fill their group's formation around `position`, at civilian radius, avoiding occupied nodes.
  - `home` is the nearest cover piece or prop to the group marker. If `anchor` names a cover placement (a radio outpost, a wall, a future building prefab), they cluster around it.
  - The spawn margin is not applied to civilians. Players may deploy next to them.
- **Level editor.**
  - **editor/views.ts and editor/map.ts.** A "Civilians" list beside the enemy groups, with count, a marker and an optional anchor picked by clicking a cover placement. Safe-zone markers go on the map edge.
  - Keep the dense layout: one grid row per group, with no new panel.
- **Biomes** (`src/biomes.ts`). An optional `civilians` hint (look palette) for the biome's people. The Ancient Earth campaign (imperial architecture in art/campaign-previews-v1/04-ancient-earth*) is the obvious first home.
- **Buildings.** Today the "buildings" are cover props: `radio-outpost`, `wall`, `cargo` and `crashed-ship` in src/cover.ts and src/biome-props.ts. Civilians anchor to any `CoverPlacement`. Real enterable buildings are out of scope; they would arrive with the multi-level terrain work (multilevel-terrain-plan.md).
- **Sandbox and tuning.** A Tuning-panel entry in the Deployment group, "Civilians" (count, 0 by default), scatters civilians around random props for testing. This follows the rule that in-mission settings go in the Tuning panel.

## 10. Determinism, replay and performance

### Determinism

- Civilians use only `civilianRng`, which comes from the battle seed. They are updated in slot order at a fixed point in `step()`, and their damage is applied in `settleDamage()`. Bolt and blast precedence is fixed by §5.
- **`stateHash`** (src/replay.ts). Mix civilian arrays (id, x, y, z, hp, state, fear) only when `civilians.count > 0`. This follows the existing "keep legacy hashes identical" pattern for `waitingForGo`. Every current replay, scenario digest (src/ai/scenario.ts) and the `verify-world-collision` baseline stay bit-identical.
- **Replays** (src/mission-replay.ts, src/replay.ts). These re-simulate from the seed and the commands, so civilians replay for free once the level's civilian groups are part of the recorded mission setup. The replay format needs the placed civilians, or their placement seed, recorded the same way enemy placement is.

### Performance

Target: 100 civilians costs under 5% of a 200-soldier battle's step time.

- Perception is staggered (each civilian about 4 times a second) and uses grid cells only.
- Pathfinding runs only when a civilian enters FLEE, with a small `findPath` budget and at most N new paths per tick (queued).
- Idle civilians walk without paths.
- The collision passes are early-outs when the store is empty.
- Rendering is a single instanced draw per part.
- `scripts/benchmark-cover-cpu.mjs` gets a "with 100 civilians" variant.

## 11. Open questions for the user

1. **Should soldiers hold fire when a civilian is in their lane?** The options are:
   - Never: civilians are pure collateral.
   - Player team only, as with `friendlyBlocking`, with a sidestep.
   - A per-level or tuning toggle.

   My proposal: a tuning toggle, off by default in phase 1.
2. **What do civilian deaths cost?** The options are:
   - A report line only.
   - A credit penalty for deaths caused by the player.
   - A star or score effect.

   Should enemy-caused deaths matter at all?
3. **Can civilians escape off the map edge** (removed alive and counted as "escaped")? Or do they stay and cower until the battle ends?
4. **Should soldiers be blocked by civilians?** The plan has civilians yield and soldiers ignore them, to protect AI behaviour. A visible crowd that soldiers push through might look odd.
5. **Who are the civilians, visually?** Human (Ancient Earth), Plutonian colonists, Sectoid civilians, or per biome? Should children or smaller variants exist, given the violence?
6. **Should civilians react differently to the two armies** (for example, run toward Plutonians and away from Sectoids)? This is a hook for later rescue missions.
7. **Do campaign levels need civilians now**, or just the sandbox toggle until the Ancient Earth campaign is built?
8. **Should the enemy AI deliberately use civilians** (as shields, or by avoiding firing near them)? The plan excludes this; it would mean new model features through the soldier-ai workflow.

## 12. Phased implementation

Each phase is one commit series, tested on its own.

1. **Store and spawn, no behaviour.**
   - Add src/civilians.ts and `sim.civilians`, sized 0 by default.
   - `spawnCivilian`, the civilian-only `canOccupyCivilian`, and `stateHash` gated on count.
   - The Tuning "Civilians" count scatters them near props in the sandbox.
   - Tests: no-civilian hashes are unchanged (verify-world-collision 12 scenes, ai-test digests), and spawned civilians never overlap soldiers or cover.
2. **Appearance.** `makeCivilianBody`, eyes, colours and the `SoldierPose.eyes`/`cower` extensions in soldier-model.ts and soldier-pose.ts. A renderer instanced group and a static idle pose. Hook into the expression system if it has landed; otherwise use neutral eyes and leave a TODO tied to it.
3. **Collision and damage.**
   - Add the `CIVILIAN` kind, the matrix row and the bolt, rocket, blast, lane, truck and walker passes.
   - Damage in `settleDamage`, death pose and corpses, `civilianDeath` events, and the report line.
   - Contract fixtures in tests/world-collision.test.ts.
4. **Behaviour.**
   - Fear perception, the idle, alarmed, hide, flee and cower state machine, anchor-based hiding, flee paths and yielding to soldiers.
   - A scenario-style test: a civilian cluster near a firefight hides or flees, and is never inside cover.
   - A benchmark with 100 civilians.
5. **Authoring.**
   - `Level.civilians`, `safeZones` and `civilianPenalty`, with parsing and validation.
   - Placement in src/mission.ts and editor UI (dense rows).
   - Recording placement in mission replays.
6. **Consequences.** Implement whatever §11 decides: the lane hold-fire toggle, the penalty, escape.
7. **Later.** Rescue and protect objectives, knockback through `body-sweep`, real buildings, enemy-AI awareness of civilians.

## Files touched (summary)

| File | Change |
| --- | --- |
| src/civilians.ts, src/civilian-behaviour.ts (new) | Store, spawn, damage queue, state machine |
| src/simulation.ts | Own `civilians` and `civilianRng`; update call in `step()`; civilian branches in projectile, rocket and blast application; `settleDamage` |
| src/world-collision.ts, world-collision.md, tests/world-collision.test.ts | `CIVILIAN` kind and category, matrix row, query passes, contract fixtures, blast order doc |
| src/truck-controller.ts, src/walker-collision.ts | Civilian contact reports (adapters) |
| src/soldier-model.ts, src/soldier-pose.ts | Civilian body, eyes, colours, scared expression; `eyes()`, cower |
| src/renderer.ts, src/corpse-renderer.ts | Instanced civilian parts |
| src/replay.ts, src/mission-replay.ts | Gated hash mixing, placement recording |
| src/content.ts, src/mission.ts, editor/* | `CivilianGroup`, safe zones, placement, editor rows |
| src/mission-attempt.ts, report UI | Civilian casualty line and optional penalty |
| src/tuning.ts | Sandbox "Civilians" count, optional hold-fire toggle |
