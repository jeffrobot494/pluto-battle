# Pluto Battle — combat expansion, first-pass plan

Draft for discussion • November 21, 2026 • Planning and concept art only

## Direction

Make battles about movement, exposure, and useful equipment choices. Soldiers should miss believable shots, seek protection, expose themselves to attack, and react when cover is flanked or destroyed. Heavy machines should change those decisions rather than simply add health. Buildings should create strong positions that opponents can breach. Aircraft should open an aerial threat that guided rockets can answer.

Everything below is a proposed first pass, including numbers, pilot rules, and destruction rules. Values are starting points for implementation and playtesting, not accepted balance. Concept art explores shape and behavior; decorative details in an image do not silently add requirements.

Keep the game's existing faceted low-poly style, small readable soldiers, faction colors, high battlefield camera, automatic combat, and tap/area upgrade controls. New equipment should work through the existing deployment and purchase flow. No manual flying, cockpit controls, or per-soldier micromanagement is required.

## What exists today

The current project uses a deterministic 60 Hz TypeScript simulation with Three.js rendering. Infantry, trucks, spatial queries, explosions, replays, campaigns, upgrades, and a separate editor are already present.

- Rifle, sniper, shotgun, and truck turret shots currently aim directly at a target and resolve immediate ray hits. Terrain, units, and hulls already intercept shots. They can be blocked, but do not have ordinary aiming error or projectile travel time.
- Rockets already exist as single-use, straight-flying projectiles with a bounded pool. Static terrain impact is cached at launch. Seeking trajectories and changing structure geometry invalidate that optimization.
- The soldier AI already proposes cover and reposition actions by sampling nearby reachable points. Its exposure features largely measure whether terrain blocks enemy firing lanes. Improve this system and its models rather than starting another competing infantry AI.
- Ground navigation uses terrain height as a single support surface at each horizontal position. The current infantry move intent contains x/z, and its aim intent names a soldier ID. Two overlapping walkable floors and targets such as aircraft or wall panels require explicit extensions.
- Truck vehicles already have stable identities, crew assignments, hull collision, tactics, and recovery. Their definitions and campaign records have truck-specific assumptions that must be separated before adding other chassis.
- The existing performance target is 60 FPS with 500 soldiers per side on a physical Pixel 10. That target remains a validation requirement; this plan makes no new performance claim.

Primary integration points: `src/simulation.ts`, `src/collision.ts`, `src/rockets.ts`, `src/terrain.ts`, `src/navigation.ts`, `src/spatial-grid.ts`, `src/ai/observation.ts`, `src/ai/features.ts`, `src/ai/intent.ts`, `src/vehicles.ts`, `src/vehicle-types.ts`, `src/truck-navigation.ts`, `src/renderer.ts`, `src/soldier-pose.ts`, campaign/mission/replay modules, content schemas, and `editor/`.

## Implementation order

| Order | Deliverable | Why here | Reviewable milestone |
| --- | --- | --- | --- |
| 0 | Shared combat and world contracts | Settle target identities, collision, support surfaces, and replay versioning before new systems diverge. Implement only the contracts needed by the next feature. | Written rules plus a small repeatable combat test scene. |
| 1 | Aimed shots that can miss | Defines how exposure, movement, windows, and large targets matter. | Rifle, sniper, shotgun, and truck turret can visibly miss; geometry decides hits. |
| 2 | Terrain cover kit | Supplies deliberate, readable places to hide and advance. | Six prop families placed by seed and editor, with matching collision. |
| 3 | Better soldier cover behavior | Uses the preceding shooting and cover rules. Establishes window-slot behavior later. | Soldiers reserve cover, peek, relocate, and still finish fights. |
| 4 | Guided rocket weapon | Builds on projectile collision and typed targets; provides a counter before new heavy units arrive. | A rocket visibly curves toward a moving truck but can overshoot or strike a rock. |
| 5 | Heavy walking mech | Extends existing ground-vehicle systems without needing multi-floor navigation. | A piloted walker routes around terrain, fires, takes damage, and persists through a mission result. |
| 6 | Two-story destructible building | Largest geometry/navigation change. Uses cover slots, aimed shots, blasts, and heavy weapons already tested. | Soldiers enter, climb stairs, fire through windows, evacuate, and survive or die consistently in collapse. |
| 7 | Attack aircraft | Uses the new vehicle contracts, 3D targets, guided rockets, and completed building geometry. | A vulnerable gunship navigates above a mixed battlefield and remains targetable. |
| 8 | Mixed battles and campaign rollout | Tune interactions after each isolated feature works. | A complete mission combining all seven additions, with deterministic replay and device acceptance. |

This order keeps guided rockets available before aircraft and lets the building reuse established cover behavior. Introduce each feature in a focused editor scenario before adding it to campaign progression. Do not turn every existing mission into a combined-arms battle at once.

## Shared rules to establish first

**Targets.** Use a tagged stable reference for soldier, vehicle, and destructible world part; never use a recycled storage slot as a missile lock. Preserve soldier-ID intent compatibility through an adapter. Projectiles remember shooter, team, weapon, and owner even after the shooter dies. Empty buildings and scenery are not enemy combatants. A blocking wall can be attacked as a breach objective without awarding a soldier kill.

**Collision and visibility.** Provide common nearest-impact queries across terrain, world props, building parts, soldier capsules, and vehicle hulls. Rendering uses the same physical dimensions. Separate sight/lock occlusion from physical projectile collision. Proposed explicit change to today's behavior: smoke blocks sight and seeker lock but is not solid; projectiles already in flight continue through it. Test and review this change with the existing smokescreen ability. Walls and roofs stop projectiles; windows and doors are actual openings. No general bullet penetration in the first pass.

**Friendly lanes.** Retain the current configurable friendly-blocking policy. With blocking enabled, the shooter holds fire if an ally occupies the initial safe launch lane. If an ally later intercepts an ordinary projectile, it absorbs it without direct friendly damage. With blocking disabled, ordinary shots pass through allies. Rocket impacts and explosions retain their existing ability to hurt allies, including their launcher. Do not silently turn accidental rifle friendly fire on.

**Tick resolution.** Read a consistent state, update decisions/movement, launch and advance projectiles, collect nearest contacts and damage, then commit damage/destruction in a defined stable order. Projectiles in the same tick see the pre-destruction wall geometry; a breach opens on the next tick. Queue explosions and secondary collapse work rather than mutating collections during a collision query. Use stable tie-breaking for equal impact distances.

**Determinism.** Derive aim error from battle seed, stable shooter ID, weapon, and per-shooter shot ordinal. Use a separate stream from formation, terrain, and AI sampling. Cosmetic quality never changes trajectory, damage, reservations, or collapse. Version the simulation/replay format and content defaults; retain or clearly reject unsupported old simulation replays rather than silently replaying different rules.

**Equipment and persistence.** A mech or aircraft is one chassis plus one existing soldier as pilot. The pilot retains rank and infantry inventory, is counted once, and cannot fire handheld weapons while piloting. Each chassis has a unique persistent ID and a vehicle type. Generalize truck-only save/report/deployment assumptions with migrations; existing trucks and saves must still load. Empty chassis do not keep a side alive. Retry restores pilot, chassis, ammo, money, and pre-mission state; Continue commits casualties, spent consumables, and retained vehicles through the existing rules.

## 1. Aimed shots and projectiles that can miss

**Player-visible result.** A soldier aims at an estimated position, fires a bolt with finite speed, and may miss because the estimate or direction is imperfect or the target moves. Damage occurs only when the projectile intersects something. The visible tracer follows that same path and ends at the actual impact.

**First-pass mechanics.** Track aim direction with bounded turning and an aim-settle timer. Estimate a target's intercept using its observed position and velocity, then apply a seeded angular error. Better ranks may reduce error and improve velocity estimates. Acceleration or changing direction after launch can still defeat the shot. Do not reroll whether a geometric hit counts.

| Weapon | Flight speed | Settled cone half-angle | Moving cone half-angle | Initial behavior |
| --- | ---: | ---: | ---: | --- |
| Laser rifle | 48 u/s | 2 degrees | 4.5 degrees | One straight energy bolt, existing damage and cooldown. |
| Sniper rifle | 90 u/s | 0.45 degrees | 3 degrees | 0.6 s to fully settle after stopping; existing damage/cooldown. |
| Shotgun | 36 u/s | 7.5 degrees | 10 degrees | Five independent pellets at 9 damage each; total nominal damage remains 45. |
| Truck turret | 55 u/s | 2.5 degrees | 4 degrees | Hull movement affects spread; keep current turret damage/range initially. |

Cone sampling must be uniform in solid angle, with no hidden pull toward the target. Blend from moving to settled accuracy over about 0.35 s except the sniper. Spawn from a collision-checked muzzle, including a body-to-muzzle check so a gun cannot poke through a wall. Aim at visible capsule points, including an exposed head/torso at a window. A projectile continues past its intended target until first contact, maximum range, lifetime, or field exit; never shorten a miss to the original target distance. No gravity for these energy bolts.

Use swept segments between old and new positions, inflated by a small fixed projectile radius, to prevent tunneling. Fast targets need relative-motion sweeps rather than only testing the target's final position. Launch and advance through the same damage queue as existing weapons. A bolt in flight survives its shooter's death; determine whether a battle has a winner only after combat-affecting projectiles/queued damage have settled, preserving current special final-level mutual-wipe rules.

**AI and implementation.** Replace guaranteed-DPS assumptions in weapon choice, threat estimates, and commander strength with expected damage using range, motion, aim state, and visible target area. Add new feature names instead of changing the meaning of inputs used by accepted weight files. Re-evaluate candidate models against the changed combat rules. Keep perception/AI approximations separate from exact impact collision.

**Rendering and performance.** Extend bounded, dense projectile storage with instanced bolts and short cosmetic trails. Start profiling with 2,048 ordinary projectile slots, separate from the existing 512 rocket slots. If a pool is full, keep ammo and cooldown unchanged and retry in stable scheduled order; record saturation. Ship only after expected workloads have no sustained gameplay pool saturation. Reducing cosmetic trails is allowed; discarding damaging shots is not.

**Acceptance.** A target that changes direction after launch can dodge. A seeded miss can hit another enemy, terrain, or cover. Stationary close shots remain satisfying; sniper hits reward settling; shotgun damage falls with distance and exposure. Crossing allies obey the selected friendly policy. Repeat runs match impact events and outcome. Compare average hit rate, battle duration, and first-shot delays across matched seeds before accepting balance.

**Concept:** [aimed shots](art/combat-expansion-v1/01-aimed-shots.png). Exact reusable prompt: [prompt set](art/combat-expansion-v1/prompts.md#01-aimed-shots--aimed-shots-that-can-miss).

## 2. More terrain cover

Implementation status: the first pass is implemented for both human and Sectoid kits. Current rules, authoring controls and verification are recorded in [cover-validation.md](cover-validation.md). Deliberate cover selection and peeking remain step 3.

**Player-visible result.** Maps offer distinct low cover, full-height cover, and safe routes between positions. Prop silhouettes make their protection clear at the normal camera distance.

**Initial kit.** Low boulder, tall rock shard, armored barricade, cargo crates, broken wall, wrecked truck hull. Reuse planet palettes and shape variations. Low cover is roughly 0.65–0.75 u tall; full cover is at least 1.35 u, relative to the current 1.12 u standing soldier. Define dimensions, rotation, collision primitives, material, optional HP, and authored/generated cover anchors for every family. Protection comes from obstruction, never a global damage-reduction aura.

Each anchor has a protected position, usable facing/normal, allowed stance, and separate peek position(s). Slots must have capsule clearance, an exit, and a legal route. A tall rock offers edge peeks; a low barrier offers crouch/stand peeks. Existing terrain rocks can generate compatible anchors. Wrecks placed as scenery start static; persistent wrecks from destroyed vehicles can be a later extension.

Start with 24–40 deliberately spaced cover groups on a standard-size map, with density scaled by playable area. Keep deployment pads clear. Provide intermediate cover separated by approximately 3–7 u, two infantry approaches where the map permits, and at least one route with clearance for the widest intended ground vehicle. Use seeded placement and connectivity validation; mirror or validate protection quality on symmetric maps. Avoid random prop carpets and tightly sealed rings. Editor overrides take precedence over procedural scatter.

Rocks and the first wreck scenery remain indestructible. Crates, barricades, and wall fragments have intact/damaged/destroyed states; begin around 60/150/180 HP respectively. Ordinary shots chip them and rockets remove larger chunks. Changing a state replaces its collision, anchors, and navigation occupancy together at the tick boundary. Rubble has explicitly authored low-cover or nonblocking collision, never arbitrary visual debris collision.

**Editor.** Add place/rotate/delete, snap-to-support, low/full-cover visualization, density controls, and route/slot validation. Save explicit placements and prefab versions with the level; old levels default to no added authored props. Generated cover uses its own seed stream.

**Acceptance.** Every object blocks movement and shots according to its geometry. A protected slot works only from the appropriate threat direction. Generated maps remain traversable for infantry, trucks, and the mech. A destroyed barrier immediately invalidates stale reservations and exposes the soldier. Restart reproduces placements and damage states.

**Concept:** [cover kit](art/combat-expansion-v1/02-terrain-cover.png). Exact prompt is in [the prompt set](art/combat-expansion-v1/prompts.md).

## 3. Soldiers use cover deliberately

**Player-visible result.** Soldiers choose the protected side of objects, avoid crowding one point, expose themselves to shoot, and abandon compromised protection. Experienced soldiers should make better timing and route choices without obtaining immunity or perfect awareness.

**Behavior loop.** Seek → reserve → approach → hide → peek/fire → hide or relocate. A cover plan names object/slot, stance, protected point, peek point, target, and expiration. Extend the existing intent rather than building a separate movement system. Stance affects actual capsule height and muzzle location; crouched height starts at 0.65 u, with a short 0.15 s stance transition. Physics and animation agree throughout the transition.

Generate at most six nearby cover-slot candidates per decision, alongside existing hold/shoot/advance/fallback choices. Query a local spatial index. Score threat-weighted exposure at the destination and along the route, attainable outgoing damage, travel time, crowding, flank risk, blast risk, slot durability, and commander intent. Consider more than the current aim target; a slot safe from one enemy may be exposed to another.

Reserve one soldier per slot for about 1.5 s, refresh while making progress, release on death/boarding/knockback/destruction, and use stable arbitration. A blocked route releases its reservation. Hold a useful plan at least 0.8 s unless an urgent threat invalidates it; require a meaningful score improvement before swapping slots. Cover is optional: do not cross a lethal firing lane for negligible protection.

When the weapon is ready and a legal firing lane exists, move or stand into the authored peek pose, allow the aim to settle, fire a short burst or one sniper/shotgun shot, then hide during the cooldown. Start with a maximum exposed interval around 0.6–0.9 s, adjusted for weapon readiness. Soldiers can shoot while exposed and be shot back. No firing through the barrier from the hidden pose. Burst patterns respect each weapon's existing cooldown.

Relocate after a flank, repeated incoming damage, a nearby rocket impact warning, cover destruction, a blocked firing lane, or a commander advance. If a side has made no damage or positional progress for roughly 3 s, bounded flank/reposition/breach candidates become more attractive. Do not solve stalemates by deleting cover protection. Unarmed soldiers prioritize safety but remain targetable; ensure fixtures include opponents capable of reaching them.

Implement geometry, candidates, reservations, and stance first with a scripted/reference controller. Then update model features and weights and compare against existing profiles. Basic ranks use the same legal mechanics with simpler timing; better ranks estimate routes and flanks more effectively. Version profiles so existing campaigns do not silently receive an unintended difficulty jump.

**Acceptance.** Wounded outranged soldier seeks useful cover; two soldiers choose separate slots; a flanker forces relocation; cooldown hiding reduces exposure; soldiers still take safe shots and advance. Measure damage taken, exposure time, time to first effective shot, idle duration, slot churn, and completion rate. A behavior is not accepted solely because its soldiers survive by refusing to fight.

**Concept:** [cover behavior](art/combat-expansion-v1/03-cover-behavior.png). Exact prompt is in [the prompt set](art/combat-expansion-v1/prompts.md).

## 4. Seeking rocket launcher

**Role.** A separate guided-launcher upgrade rather than a silent replacement for the existing cheap straight rocket. It is particularly useful against trucks, mechs, and aircraft, with limited usefulness against individual infantry.

**First-pass stats.** Single use; launch range 18 u; speed 12 u/s accelerating to 18 u/s over 0.3 s; maximum turn rate 100 degrees/s; lock time 0.45 s; seeker half-angle 40 degrees; lifetime 2.5 s; blast radius 3 u; damage 50. Retain existing impulse rules. These values deliberately leave room for overshoot and interception. The shape and exact numbers are review points.

**Lock and fire.** A visible target must remain within range and the launcher's aim cone while the soldier settles the lock. Fire only when initial lane and nearby blast safety are acceptable. Prefer armor/air targets and worthwhile clusters; do not automatically spend a guided rocket on the first infantry target. Keep inventory unchanged if launch fails or the pool is full. A player can see lock progress on the selected soldier card; do not add a new manual targeting requirement.

**Flight.** Store a stable typed target reference and velocity heading. Every simulation tick steer toward a short predicted intercept with bounded angular change, then move. Sweep the resulting path segment through the common collision system. Subdivide when turn or travel exceeds the collision tolerance. It cannot bend around a corner by pathfinding, turn instantly, clip walls, or transfer to a new enemy automatically.

If target visibility/seeker angle is lost, retain last velocity guidance for 0.25 s, then fly straight. Reacquire the original live target only while still inside the seeker cone and lifetime. A dead/removed target clears the lock permanently. Detonate on physical contact or fuse expiry; leaving map bounds removes it without an explosion, matching today's boundary behavior. Smoke breaks sight/lock under the proposed shared rule; a physical wall causes an impact. Show curved exhaust and a clear impact, with bounded cosmetic trails.

**Implementation.** Extend rocket storage by variant, target kind/ID, age, heading, speed, lock state, and lost-lock timer. Existing straight rockets keep their behavior, but both rocket types must query dynamic cover/building changes along their traveled segments. A launch-time terrain cache is usable only for immutable straight-path geometry; do not use it for seeking flight or dynamic parts. Add the new weapon to inventory validation, loadouts, prices, unlocks, weapon selection, reports, audio, tuning, and replay data.

**Acceptance.** Curves toward a crossing truck, sometimes overshoots a close fast target, hits intervening cover, loses lock in smoke, handles target death without ID reuse bugs, and obeys friendly launch/blast rules. Test finite seeker cone, field exit, launcher death, paused launch, and simultaneous impacts. Ship the launcher before offering campaign aircraft.

**Concept:** [guided launcher](art/combat-expansion-v1/04-guided-rockets.png). Exact prompt is in [the prompt set](art/combat-expansion-v1/prompts.md).

## 5. Walking heavy mech

**Role and silhouette.** A slow, durable one-pilot assault walker, about three infantry heights tall. Broad torso, clear cockpit, articulated legs, and a heavy pulse cannon. It pressures cover and draws guided fire, while infantry can spread out, flank, or break line of sight. No jump, flight, transport seats, or limb damage in the first version.

**First-pass stats.** Height 3.2 u; footprint radius about 0.85 u; 600 hull HP; speed 1.5 u/s; body turn rate 65 degrees/s. Cannon: 24 direct damage, range 13 u, 0.65 s interval, 42 u/s bolt, 2-degree settled cone with extra walking spread. It fires the same physical projectile system. No initial blanket damage resistance, stomping damage, or explosive cannon splash. Heavy cannon damage can breach destructible cover through repeated hits.

**Movement.** Add a walker controller using a clearance field sized for its footprint, reusing terrain reachability and truck recovery concepts where useful. It can negotiate somewhat rougher slopes and small steps than a truck, but cannot cross cliffs, wide gaps, buildings, or objects just because it has legs. Start with a maximum designed step around 0.45 u and validate supports under its hull/feet. Ground movement and collision are authoritative; procedural leg placement and footfall animation follow that motion. Do not require full rigid-body walking balance.

**Combat.** Approach a position with cannon range and a legal firing lane, stop briefly for accurate fire, rotate the torso within an approximately 100-degree left/right arc, then turn the body if needed. Prioritize nearby armored threats and exposed infantry; attack a wall segment when it is the meaningful blocker. Yield to infantry rather than randomly crushing allies. Low cover can obstruct legs but will not necessarily hide the tall cockpit; full 3D hull collision determines exposure.

**Pilot and destruction.** Buying/deploying one assigns an eligible selected soldier to a one-seat chassis after legal placement. Refund/release reserved money if no valid placement succeeds. On hull destruction, attempt the existing style of survivor ejection onto a reachable free ground position, apply a proposed fixed 40 HP ejection injury, then let the existing blast rules resolve any additional injury. No safe exit means pilot death. Record each loss and kill once. Surviving pilot and chassis carry forward; proposed between-mission hull repair mirrors existing retained-vehicle treatment and must be settled with economy tuning.

**Implementation and art.** Generalize vehicle type/controller dispatch and seat counts without forcing trucks onto new tactics. Add type-specific collision proxies, placement clearance, turret mount, animation instances, selectable hull card, footstep audio, and damage/destruction effects. Terrain and cover navigation invalidations are shared. Damage uses simple hull volumes, not per-frame collision against animated leg triangles.

**Acceptance.** Routes through a mech-sized gap, refuses a soldier-sized doorway, steps over only legal small obstacles, cannot shoot through cover, uses torso arc limits, yields without deadlocking, and has reproducible pilot casualties. Test one mech versus rifles, guided rockets, a truck, and another mech; then stress mixed fleets without changing truck behavior.

**Concept:** [heavy mech](art/combat-expansion-v1/05-heavy-mech.png). Exact prompt is in [the prompt set](art/combat-expansion-v1/prompts.md).

## 6. Two-story occupiable, destructible structure

**Role.** One reusable outpost prefab gives infantry a strong but vulnerable firing position. Two real floors, a solid roof, actual doors/windows, and a connected interior. It begins as neutral scenery; soldiers occupy useful slots automatically. No building ownership economy or construction system is required.

**Layout.** Start near 6 × 4.5 u, scaled after checking movement/camera readability. Ground floor, upper floor approximately 1.8 u above it, and flat roof around 3.6 u. Two ground exits on different sides, each at least 1 u clear width; one interior staircase at least 1.1 u wide. Place six practical firing slots on each floor with different facing arcs, for an initial capacity of 12. Doors stay open in this version. Roof has thickness and collision and blocks shots/blasts. A hatch in concept art is optional decoration; accessible rooftop combat is deferred so the first building has two playable floors.

**Navigation and occupancy.** Introduce support-surface identity plus height into unit movement, placement, spatial queries, and intent waypoints. Ground and upper floor can share x/z without being the same location. A small authored interior graph connects doors, circulation nodes, stairs, and firing slots, then connects to the terrain navigation graph at entrances/breaches. Move continuously up the stairs; do not teleport soldiers to floor slots. The selected support surface controls standing height, collision, knockback landing, and exit routing.

Enemy units may enter the same building: collision and short-range fighting decide occupancy; there is no invisible owner barrier. Queue narrow door/stair use, keep circulation clear, expire abandoned reservations, and let frightened soldiers exit instead of stacking in a doorway. Trucks and mechs stay outside. Unoccupied floor area remains traversable, but slot reservations and legal circulation set usable capacity.

**Shooting and blast.** Firing slots are the same reserve/hide/peek concept as outdoor cover. Shooter and target must have a real line through a window, door, or breach; muzzle points remain physically valid. Soldiers can fire on either floor and can be hit through the same openings. Roof and slabs prevent shots from crossing floors arbitrarily. For all explosion targets, query blast visibility to a small fixed set of hull/capsule sample points; solid walls/slabs shield them, openings transmit exposure. Start with damage scaled by exposed sample fraction, while impulse remains distance-based and is also reduced by that exposure. This deliberately changes current unoccluded blast behavior and needs dedicated validation. Structural panels facing the blast take damage before any shielding changes on the next tick.

**Modular destruction.** Use a limited set of wall bays, support piers, floor bays, stair module, and roof bays. Each has stable part ID, HP, collision, render state, support dependencies, and optional cover slots. Initial tuning: wall bay 180 HP, pier 300 HP, floor/roof bay 220 HP. Cosmetic damage starts below half HP; zero HP removes that part's structural collision. A breached wall opens the actual passage and invalidates affected paths/slots.

Define an authored acyclic support graph anchored to the foundation. Each upper floor/roof bay requires a specified minimum set of supporting piers/bays; removing all paths to foundation makes that bay unsupported. Unsupported dependent bays collapse at the next deterministic structural pass. Do not use real-time structural engineering or unconstrained fracture physics. Part removal, dependent collapse, and rubble replacement happen once per part in stable order. A whole outpost can be destroyed by removing its supports.

**Occupant consequences.** On losing a firing slot, release it and choose escape/reposition. On losing the slab underneath, clear the support ID and use the existing airborne physics to fall onto the next surviving support or ground. Proposed falling injury: no damage for the first 1 u, then 25 HP per additional unit; collapsing material can add one 40 HP contact injury per affected soldier per collapse event. Check ceilings, remaining floors, and safe exits. Surviving occupants resume AI after landing. A visually falling debris piece is cosmetic; authoritative collapse volumes determine injury once, preventing repeated fragment damage.

**Visibility and interaction.** A selected occupant stays selectable through the inspection UI. Cut away the near wall/roof visually when inspecting the interior and offer Floor 1/Floor 2 inspection controls. Hidden geometry remains physically solid. At normal zoom, retain the roof silhouette and show subtle occupancy/team markers rather than making the building permanently transparent. An enemy inside still counts toward the battle objective; empty ruins do not. Make hidden last enemies discoverable through inspection and legal entry/breach behavior.

**Editor and rollout.** Author prefab placement, rotation, support height, initial damage, and optional garrison. Require a stable foundation, reachable exits, and full staircase clearance. Start with one manually placed building on a flat fixture; add exterior navigation; add intact interior floors/slots; then add local panel damage; finally add support collapse and procedural placement. Rebuild only dirty navigation/cover regions, version cached visibility, and pause affected route use until the new graph is valid.

**Acceptance.** Soldiers enter and leave via actual doors; climb and fight on both floors; bullets go through openings and stop on slabs; attackers can enter or breach; explosions do not damage everyone through intact walls; one bay can fail without the entire structure vanishing. Collapse never leaves occupants floating, falling forever, stuck in rubble, or counted twice. Test a rocket entering a window, simultaneous support losses, a destroyed stair, a blocked exit, opposing occupants, and the last enemy hidden upstairs.

**Concept:** [outpost exterior, cutaway, and damage](art/combat-expansion-v1/06-destructible-building.png). Exact prompt is in [the prompt set](art/combat-expansion-v1/prompts.md).

## 7. Aircraft

**First aircraft.** A one-pilot VTOL attack gunship with short wings, two tilting engine nacelles, and a belly pulse cannon. It can hover or make broad passes. It is not a troop transport. No landing, fuel, bombing, airfield, manual altitude control, or air-to-air dogfighting in the first version.

**First-pass stats.** 240 hull HP; 5 u/s cruise, 7 u/s during reposition; desired flight height approximately 3.5–5.5 u above nearby support; 75 degrees/s turn rate; 2 u/s maximum climb/descent. Cannon range 12 u measured in 3D, three 9-damage bolts spaced 0.12 s apart, followed by a 1 s recovery after the third shot. Bolts travel at 55 u/s with a 3-degree cone; movement/turning can increase error. No initial rockets or bombs. Start playtests with at most two aircraft per side, then establish a supported fleet count from profiling rather than an arbitrary campaign promise.

**Movement.** A dedicated air controller uses 3D clearance, a bounded local height ceiling, and lookahead for terrain, spires, roofs, and other aircraft. It cannot use the terrain's one-height ground path directly. Plan a clear approach and exit, climb early enough to respect the climb limit, and turn away or hold if a safe route cannot be found. Spawn only where the initial hull and escape route are clear. The gunship never tunnels through a roof while following terrain height and never flies beyond weapon reach indefinitely.

**Combat.** Choose an exposed hostile cluster, approach until the cannon has a legal downward firing lane, fire a short burst while hovering or passing, then reposition. Belly weapon has a downward arc and bounded traverse; the airframe turns to bring targets into it. Keep a projected ground marker, altitude stem when selected, and shadow to make selection/depth understandable on a phone. Draw it with normal world depth so tall geometry can occlude it.

**Counterplay.** Infantry with visible targets can aim upward if within 3D range; their imperfect leading makes fast lateral flight harder to hit. Guided rockets are the strong answer, not the only possible answer. Snipers, truck turrets, and mech cannons can fire upward within their mount limits. Define those limits in data. Roofs and tall rocks protect ground units. Every aircraft mission must be validated as winnable with its prescribed/available army and budget; do not place an unreachable airborne last enemy against an army with no viable attack. If no useful air attack route exists, the controller chooses a reachable engagement lane rather than orbiting forever.

**Destruction and campaign.** When HP reaches zero, stop weapons and mark the hull destroyed immediately. Resolve a deterministic short crash trajectory to a valid impact point, with a small shared-rule blast at impact (initially radius 2 u, damage 25). The pilot is killed in this first pass; do not promise an unimplemented parachute rescue. Crash animation remains bounded and cannot stall mission completion. A destroyed aircraft produces one reward/loss event. Surviving gunships and pilots persist; Retry restores both. General vehicle results must account for pilot survival rather than treating the aircraft as a second soldier.

**Acceptance.** Navigates over flat terrain and around spires/roofs; correct 3D range and upward firing; guided lock and curved interception; no free invulnerability from altitude; visible selection at mobile zoom; deterministic crash without duplicate kills; and a battle against the last airborne enemy finishes.

**Concept:** [VTOL aircraft](art/combat-expansion-v1/07-aircraft.png). Exact prompt is in [the prompt set](art/combat-expansion-v1/prompts.md).

## Integration, performance, and release gates

Use one small hand-authored scenario per mechanic, then matched seeds and swapped factions, then representative 100/500/1,000-soldier battles. Retain existing truck, physics, abilities, friendly-lane, mission retry, campaign save, selection, editor, and replay checks. Add only scenario checks that prove behavior rather than mirroring implementation.

Create a mixed test mission with an open shooting lane, a covered flank, one garrisoned building, one mech, and one gunship on each side, with guided-launcher infantry. Check a second asymmetric mission where attackers must breach a defended building and a third where an air threat can be beaten with the intended starting loadout. Expose these as editor fixtures before campaign release.

Instrument projectile high-water counts and saturation, nearest-contact costs, cover decisions/reservation churn, seeker work, geometry-query counts, dirty navigation rebuilds, collapse events, air-path replans, draw calls, CPU time, frame p95/p99, simulation Hz, and dropped simulation time. Fixed pools and shared spatial indexing bound hot-path work. Stagger cover/threat planning at roughly five decisions per second; flight guidance and contact checks remain every tick. Cosmetic debris, smoke, and trails may scale down independently of simulation.

Run current baseline and mixed workloads on the same physical acceptance phone using the existing five-minute warmup/ten-minute capture procedure. Investigate regressions before adding more concurrent aircraft, buildings, or debris. A desktop screenshot or emulated viewport proves neither physical-phone frame rate nor thermal stability.

For every new content field, define an old-content default and validation failure message. Save enough prefab/version/seed data to reproduce a map. Version campaign vehicles and support-surface records. Replay checksums must cover projectile state, target references, cover reservations, building state, occupants/support IDs, and air vehicles, not just infantry HP.

Campaign rollout should introduce inaccurate fire and cover in early missions, guided rockets before heavy threats, then a mech, then a garrison/breach encounter, then aircraft. Choose prices and unlock rewards after matchup tests. Sandbox/editor tuning can expose draft values earlier. No new permanent costs or reward tiers are approved by this document.

## Decisions for the next art/detail iteration

1. Aircraft identity: keep the proposed compact VTOL gunship, or prefer a faster aircraft that cannot hover?
2. Mech identity: one heavy direct-fire cannon is the smallest first version; rocket pods, stomp attacks, and limb damage are separate expansions.
3. Guided weapon: proposed separate single-use upgrade with limited lock, versus adding guidance to all existing rockets.
4. Building ambition: proposed modular localized collapse, with two playable floors and a solid inaccessible roof; roof combat and free-form destruction increase scope.
5. Accuracy feel: proposed visible energy bolts with useful leading and moderate error; tune against current battle pace before adjusting damage.
6. Cover feel: proposed visible crouch/peek cycles and geometry-driven protection. Suppression/morale, leaning animation, and manual cover orders are deferred.
7. Vehicle survivability: proposed mech ejection versus lethal aircraft destruction; campaign repair cost and final purchase prices remain open.

## Art deliverables

Seven first-pass concept sheets live in `art/combat-expansion-v1/`, numbered in implementation order. [Exact image-generation prompts](art/combat-expansion-v1/prompts.md) are saved alongside them. These are concept references, not production meshes, sprite sheets, UI screens, or asset import instructions. The low-poly treatment is intentionally consistent with the current battlefield; character detail and annotations in the sheets may need simplification for gameplay.

No game code, content values, or existing art was changed as part of this planning pass.
