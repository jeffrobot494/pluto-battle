# Mech Walker implementation plan

Status: implementation added on `codex/mechwalker-plan`, November 23, 2026. See [implementation and validation](mech-walker-implementation.md) for behavior, tuning choices and remaining physical-device acceptance. This plan supersedes the earlier one-pilot, stop-to-fire walker proposal in [combat-expansion-plan.md](combat-expansion-plan.md).

Integration baseline: use the current `master` branch. Its world-collision API and rank-progression changes are already present; extend those implementations rather than rebuilding the older branch's prerequisites.

## Confirmed requirements

| Area | Required behavior |
| --- | --- |
| Role | Slow assault unit that advances with infantry |
| Crew | Exactly two soldiers operate a walker; both independently meet a tunable minimum rank |
| Armament | One heavy cannon initially; accommodate a later rocket weapon without implementing it now |
| Movement | Walks over low cover and damages soldiers it steps on |
| Firing | Can fire while walking |
| Durability | One hull health pool; both crew members exit unharmed when the walker is destroyed |
| Factions | Both armies use the same walker and mechanics initially |
| Equipment | Assignable before battle and during battle, following existing equipment conventions |
| Persistence | Surviving walker equipment and crew assignments carry between missions |
| Scale | Support dozens of walkers, rather than treating one or two as the intended fleet size |
| Squad Management | Do not render walkers there yet. Their assigned crew remain lined up and visible as ordinary soldiers. Full squad vehicle layouts come later. |

The old concept sheet remains a reference for a chunky two-legged silhouette and scale, not an approved two-person cockpit or an exact gameplay specification: [existing concept](art/combat-expansion-v1/05-heavy-mech.png). Refresh its cockpit design for two operators before final modeling; retain the actual game's capsule infantry and restrained geometry.

## Implementation defaults and tunable details

The following fill in behavior needed for implementation. They are proposed defaults, separate from the confirmed requirements above:

- Assign the two crew roles as driver and gunner. Both must be alive, distinct, on the same army, and qualified. Both are required for normal operation; a partially crewed walker does not drive or fire.
- Both soldiers retain their IDs, names, ranks, squad membership, and handheld inventories. While mounted they do not also act as independent infantry, fire handheld weapons, use jumpjets, or occupy the infantry collision grid.
- The walker is one equipment asset associated with a pair of soldiers, not an inventory bit independently given to each soldier. A pair must not accidentally create two walkers.
- Rank gates eligibility initially. Do not invent additional hull/weapon bonuses from combined crew rank. Reuse the game's normal promotion rules, with each crew member counted once.
- A crew member exits at their current pre-destruction health, not at full health. The exit and walker destruction cause no crew injury. Normal enemy attacks can hurt the soldiers after they have exited.
- Step-over does not itself destroy low cover. The cannon can damage destructible cover through normal projectile impacts.
- Foot strikes damage soldiers of either army, consistent with physical trampling and the existing truck-ram convention. Steering should prefer to avoid allies, but a real allied foot strike is not silently harmless. This team-damage policy is a proposed default and should remain explicit in tuning/policy data.
- Use a direct-fire cannon with physical bolts and no initial splash damage. Give it normal finite aim speed and moving spread; walking must not disable firing.
- Use one chassis model, collision definition, weapon definition, and tuning set for both armies. Ownership uses the existing team-marker/selection conventions; do not build separate faction variants or an alien-only advantage.
- Preserve existing between-mission equipment treatment: surviving hulls start the next mission at full health. Do not add a new repair economy in this feature.

## Shared foundations

### World collision

Use the existing public API documented in [world-collision.md](world-collision.md): `staticWorld(terrain)` for static queries and `sim.collision` for battle queries. The original [API plan](world-collision-api-plan.md) records the migration rationale, but that consolidation is already implemented on `master`. Extend its policies, type-driven vehicle handling, and contract tests for walkers. Do not implement a walker-specific collection of raw terrain, cover, soldier, and truck queries in the controller. Art and a noncombat walking prototype can proceed while the walker-specific API extensions are built.

The shared API must support:

- A walker movement profile that distinguishes body clearance, legal foot landing, terrain steps, and crossing low cover.
- Cheap hull/leg/foot contact proxies, derived from the same authoritative pose used to place the model. Include real clearance between legs for projectile queries; do not fill that gap with an invisible solid box.
- Moving-projectile impacts against the walker, attributed to its stable vehicle identity and resolved against its single HP pool.
- Swept foot contacts that can damage infantry through an explicit contact policy. Other vehicles and tall obstacles remain physical blockers.
- Legal placement for both crew after destruction, including support, cover, other actors, and map edges.
- Shared geometry/navigation revision handling when cover is destroyed.

Register the walker centrally as a vehicle type and collider provider. The soldier AI and every existing weapon should not need a separate "also check walkers" branch. Query policies still distinguish walking, shots, physical foot contact, and static route planning.

### Vehicle and crew model

The current implementation in [vehicle-types.ts](src/vehicle-types.ts) and [vehicles.ts](src/vehicles.ts) is truck-specific in several places. Generalize type-driven definitions and dispatch while retaining truck behavior:

- Keep truck driver/gunner/passenger seats. Add exactly two walker seats, driver/gunner; loops use the selected type's seat count rather than assuming three seats for every vehicle.
- Share stable IDs, crew links, placement reservations, selection, reports, persistence, and destruction lifecycle.
- Dispatch to separate truck and walker locomotion/tactics implementations through the vehicle type. Do not force trucks to adopt walker motion or safe-exit rules.
- Keep storage bounded and iterate active vehicles densely. A fixed storage stride can remain if useful, but eligibility, rendering, boarding, and serialization must respect type-specific seat counts.
- Provide authoritative canonical rank data to the simulation and validate it there, not only in UI code. Production soldier ranks use configured level ordering; the squad prototype has a different display-index convention. Do not compare unnormalized UI indexes to a rank threshold.

## Crew eligibility and equipment assignment

### Minimum rank

Add one shared `walkerMinCrewRank` setting for both armies, bounded by the configured ranks. The exact default rank remains a balance choice, as requested. Test fixtures set a threshold explicitly.

Check both crew members independently. One highly ranked soldier cannot compensate for an unqualified partner. Use the same predicate for equipment previews, assignment commands, enemy/editor setup, deployment, loading saved assignments, and crew replacement.

Snapshot this requirement with battle-start tuning. Changing the configured requirement applies on the next battle/restart rather than unexpectedly ejecting crew during combat. Current-battle assignments use that battle's requirement. Revalidate carried assignments against the next mission's configuration before deployment and explain any invalid assignment without losing equipment or soldiers.

### Pairing and ownership

Represent an owned chassis with a persistent ID, vehicle type, owning army, two crew IDs/roles, and optional squad association. Crew references point to the existing soldier records; do not duplicate soldiers into a second roster.

For direct assignment, select two eligible soldiers and one available walker. When squad ownership exists, pair within the selected squad and do not silently move soldiers between squads. An explicit army-level/unassigned group can also supply a pair. Both factions follow the same rules.

For area/bulk assignment, form stable pairs from eligible selected soldiers, preserving explicit selection order and then stable ID as a tie-break. Report the actual number of walkers and crew assigned. For an odd number, leave the extra soldier unchanged; do not charge for an incomplete pair or recruit an unselected soldier to finish it.

Reserve both soldiers and the chassis together. Prevent competing equipment commands from claiming a soldier who is already mounted or reserved for another vehicle.

### Before battle

- Add walker assignment to the existing equipment/armory path, with a preview of the two selected crew and their eligibility.
- Store the crew assignment before battle. Unassigning returns that same chassis to available equipment and releases both soldiers.
- At deployment, place the walker only when a legal starting footprint, foot supports, route into the fight, and crew deployment are available. Avoid briefly spawning the crew as independently active combatants and then converting them after the clock starts.
- Partial roster deployment must handle the pair as a unit: select both for that walker or leave the chassis unfielded. Do not silently replace a reserved/nondeployed pilot with a different soldier.

### During battle

- Add Walker to the existing battlefield equipment action flow for both armies. Selection/paint identifies eligible pairs; legal placement still uses the shared collision API.
- Validate eligibility and availability when the command is issued and again when it commits. Death, extraction, another vehicle assignment, or placement failure can invalidate a pending pair.
- Keep waiting soldiers as infantry until both can board/commit. Commit both seat links, chassis creation, equipment consumption, and any charge atomically. Do not field a one-person walker while waiting for the second operator.
- If placement cannot succeed, release both reservations and return stock/refund reserved funds through the existing transaction rules. Bounded retries must not steal equipment, immobilize soldiers indefinitely, or duplicate a chassis.
- Keep the existing distinction between campaign ownership/pricing and sandbox free upgrades. Do not invent a permanent purchase price or campaign unlock tier in this planning change.

## Squad Management boundary

The first implementation must retain assignment data without adding walker rendering to Squad Management:

- Both assigned crew continue to appear once, at their normal formation positions, following the existing soldier sorting and selection rules.
- Do not remove the two crew from the screen, combine them into a mech icon, replace them with a vehicle footprint, or add a rendered walker beside the squad.
- The assignment/equipment controls can identify the paired crew and owned walker, but the formation layout itself remains the ordinary soldier layout.
- Keep walker ownership and crew pairing independent of presentation. A later full-squad layout can render a vehicle by reading the same data, without migrating away from a temporary fake-soldier/equipment representation.
- Reassignment, squad changes, removal, and duplication must preserve valid pairs or explicitly release the assignment. Never duplicate the same persistent chassis ID or create free walker equipment by copying a squad. Reuse existing affordability rules if a squad-copy operation includes equipment.
- This checkout contains the squad UI prototype in [prototypes/squad-hangar-bottom](prototypes/squad-hangar-bottom/README.md). Do not treat that prototype as proof that the entire production squad feature is integrated, or expand this task into shipping its full vehicle layout.

## Walking, cover, and trampling

### Movement and tactical role

Use a walker-specific controller and shared route fields for its footprint/capabilities. Follow the squad/army advance objective, moving with the infantry attack rather than racing ahead to melee range. Seek a legal cannon lane and keep firing while moving when the target is within the mount's limits. Do not add a mandatory stop-to-shoot state.

The torso can aim independently within a tunable arc. Turn the chassis when the target leaves that arc, while respecting turn rate, footprint, and foot support. If the route becomes blocked, reuse shared recovery concepts: replan, yield, back up, and retry under a bounded work budget. Do not copy truck-only driving assumptions or wheel/slide physics into the walker.

### Stepping over low cover

Separate these two capabilities:

1. **Terrain step/climb:** a supported change in ground height.
2. **Cover step-over:** lift a foot past a low solid obstacle and land on valid ground beyond it.

A cover object under the body does not become a walkable support surface. Validate torso clearance, leg/foot trajectories, obstacle height relative to local ground, obstacle depth versus stride, and legal landing support. Walking over a low barrier does not mean a foot clips through it or plants inside it.

Use a walker-specific navigation profile that admits only validated step-over edges. Merely lowering the normal cover collision radius or globally ignoring low-cover objects is insufficient. Infantry and truck policies remain unchanged.

Low barricades and low boulders should be crossable within the tuned height/stride limits. Tall shards, high walls, stacked cargo, vehicles, cliffs, unsupported gaps, and too-narrow openings remain blockers. Retain cover collision for shots while a walker crosses above it. Cover remains intact unless damaged by an actual weapon impact.

### Authoritative gait and damage

Maintain foot positions, gait phase, and step IDs at the fixed simulation tick. Advance gait from actual movement/turning, not requested speed or rendered frame count; a blocked or stationary walker must not produce repeated walking strikes.

For a descending foot, sweep its contact volume against soldier capsules over the part of the step actually traveled. Queue one damage event per foot-step/soldier pair. Use relative motion or the shared collision service's equivalent moving-contact handling so a soldier crossing between ticks is not missed. Multiple contact iterations, higher FPS, a pause/resume, or a held foot must not multiply damage.

Permit these contact events through the movement policy: a walker that always treats every infantry capsule as an absolute no-contact obstacle could never step on anyone. Distinguish damaging foot contact from a solid torso collision; do not broadly disable infantry collision. Resolve surviving soldiers out of penetrating foot contacts without repeatedly charging damage or automatically killing them just to make room.

Mounted crew are not independent stomp targets. A walker cannot step on its own seated crew. Nearby allies are avoidance priorities; the proposed physical-contact policy still damages them if an actual strike occurs. Keep this rule visible and tested.

Render the legs from the authoritative gait using a lightweight procedural pose with interpolation. Extra visual bounce, sound, and dust do not decide damage. Use a small set of hull/leg/foot proxies rather than animated mesh-triangle collision or full rigid-body walking balance.

## Cannon and target integration

- Reuse the aimed physical-projectile system: finite travel, moving-target leading, seeded spread, shared nearest-impact queries, normal cover/reflection handling, and existing friendly launch-lane rules.
- Give the mounted cannon its own weapon/effect definition, outside handheld infantry inventory slots. Keep the definition extensible to an additional weapon mount later; do not implement rockets, guidance, ammo, or a second targeting loop now.
- Derive the muzzle, torso aim, and collision proxies from consistent simulation pose data. The rendered cannon must agree with the shot origin while the chassis walks and turns.
- Walking can widen spread; it cannot block firing solely because the walker is moving. Range, turn/aim arc, cooldown, safety, or physical obstruction can still prevent a shot.
- Select reachable enemy vehicles/walkers and worthwhile infantry targets without abandoning the infantry advance. Defer elaborate faction tactics and limb targeting.
- Generalize combat target references to tagged soldier/vehicle identities instead of placing a vehicle slot in a field that means soldier ID. Adapt the existing intent/aim interfaces and preserve legacy soldier-target behavior; collision registration alone does not teach the AI to select a walker as a target.
- Existing infantry weapons, turrets, rockets, and blasts must discover walkers through shared vehicle/world-target queries. Several existing targeting loops are soldier-oriented; audit them explicitly so an enemy walker does not become untargetable or require a special check in every weapon.
- Include walker weapons and hull strength in shared threat/commander observations. Represent their combat contribution once, rather than counting the hull and its two seated crew as three independent shooters. Keep any new model-feature meanings explicit/versioned and preserve current rank-profile behavior for soldiers on foot.
- Attribute damage/kills consistently to the vehicle and gunner/crew records without counting one kill for each operator. Future guided rockets can lock the same stable vehicle target identity.

## Hull health and unharmed crew exits

All hits against torso, legs, or feet reduce one hull HP pool. There is no separate cockpit, limb health, crew-health bar, directional armor model, or hidden direct crew damage while mounted in this first version. Keep each soldier's existing HP unchanged while aboard; do not heal a wounded soldier merely by boarding/exiting.

On destruction:

1. Disable movement/weapons and mark the chassis destroyed once. Queue no damaging walker-death explosion in the first version.
2. Resolve the incoming damage batch against the pre-destruction world. A projectile/blast that destroys the hull must not also hit newly emerged crew from that same event.
3. Remove the wreck's blocking footprint and release both seat links in the same deterministic destruction/exit phase.
4. Find two distinct legal supported infantry positions, preferring the former planted-foot/cleared chassis area. Use shared clearance checks and deterministic ordering. Expand the search when necessary; harmless crowd yielding can make room.
5. Return both soldiers at exactly their preserved HP with their original identities, inventories, ranks, and squad links. Reinsert them once into the infantry grid and resume normal infantry behavior. The destroyed chassis is lost; the crew remain soldiers in the battle and campaign roster.

No-safe-exit must not inherit the old draft's "pilot dies" rule. Temporarily pending exits keep both soldiers alive and protected from placement-related damage while a bounded search makes progress; they do not shoot while unplaced. Define and validate an emergency-placement fallback using the removed chassis space and nondamaging crowd relocation. If terrain cannot guarantee two exit positions, reject the walker placement/move beforehand. Test crowded passages and low cover beneath the hull; do not accept indefinite pending exits as an implementation of unharmed escape.

After exit commits, ordinary enemy fire and later independent explosions can damage the soldiers normally. This is protection from the destruction/exit process, not permanent combat immunity. Extraction/dismount or invalid-crew handling must also release links safely; a remaining single operator cannot continue normal operation. Replacements, if recruited, must pass the same two-person rank rule.

Keep victory checks and reports consistent: two crew count as two soldiers throughout; the chassis is not a third soldier. Destroying the last opposing walker does not end the fight before its surviving operators emerge. An empty chassis cannot keep an army alive.

## Persistence, saves, content, and replay

Generalize the current truck-only mission/campaign records into typed persistent vehicle records instead of adding an unrelated walker-only save path. Preserve existing truck IDs, crews, inventory, and behavior during migration. Introduce a shared next-vehicle identity allocator or an equivalently collision-safe typed-ID scheme; never reuse one chassis record for two squads or battles.

Carry surviving chassis, both crew IDs, equipment ownership, and squad association through mission results. On a destroyed walker, retain both living soldiers but remove the chassis. Restore normal full-health hull initialization between missions according to current retained-vehicle treatment.

Version the save migration and validate complete records. Older saves/content have zero walkers by default; do not infer walker ownership from two soldiers merely having the same gear. Migrate existing truck-only records once, without duplicating legacy `crews` and `trucks` entries. Invalid carried pairings leave the owned chassis unassigned with a clear explanation rather than silently consuming it.

Update campaign purchases/unlocks, enemy groups, editor test armies, deployment previews, reports, and rank plumbing. Both teams' authored walkers need actual qualified crew records; do not bypass the minimum rank because an enemy group previously lacked per-soldier rank data.

Retry restores the pre-battle checkpoint, including in-battle walker assignments/purchases; Continue commits results once. Queued/failed transactions, repeat result acceptance, reloads, and reserves must not duplicate chassis or crew. Follow the current campaign revision/conflict protections.

Increment combat/replay compatibility when the walker simulation is introduced. Replay state/checksums must cover vehicle type and persistent/runtime identity mapping, both crew links, qualification settings, hull HP, pose/heading/torso aim, gait/foot positions and step IDs, stomp-event deduplication, cannon cooldown/shot randomness, pending deployment/exit state, and relevant commands. Recording a low-FPS battle and replaying at a different render rate must produce the same damage and outcome.

## Proposed starting tuning

These values start from the earlier draft where useful. They are balance placeholders, not additional user-approved requirements. Put them in shared walker definitions/tuning rather than scattered constants.

| Setting | Initial proposal / handling |
| --- | --- |
| Minimum crew rank | Tunable configured rank; exact default remains open |
| Crew size | Exactly 2; a type rule, not an adjustable passenger count |
| Height / approximate body footprint | 3.2 world units / about 0.85-unit radius, refined against two-seat model and actual foot/hull proxies |
| Hull health | 600 HP |
| Travel speed / chassis turn rate | 1.5 units/s / 65 degrees/s |
| Torso traverse | Approximately 100 degrees left/right before the chassis must turn |
| Cannon | 24 direct damage, range 13, interval 0.65 s, bolt speed 42 units/s |
| Cannon spread | Start around 2 degrees settled, 4 degrees walking; tune without preventing moving fire |
| Maximum low-cover step-over height | Start around 0.85 units, enough for current low cover; also require legal stride/landing geometry |
| Maximum terrain step | Start around 0.45 units; independent of cover step-over height |
| Foot-strike damage | Start at 25 HP per foot-step/contacted soldier; never per rendered frame |
| Crew exit injury | Exactly 0; do not expose the old injury proposal as the default |
| Purchase price / unlock rank or mission | Open balance/content decisions; reuse existing ownership/transaction conventions |

Keep the two armies identical under these settings. Movement dimensions or capability changes trigger the same kind of footprint/navigation refresh required by other vehicle tuning. Rank/capability settings must be captured for deterministic restart/replay; classify restart versus live changes explicitly.

## Performance and rendering for dozens

- Use shared low-poly geometry/materials and instanced batches for repeated torso, leg, foot, and cannon parts. Batch count should scale with part/material families, not one complete mesh tree and draw-call set per walker.
- Avoid a heavyweight scene graph, unbounded IK solver, skeleton/mesh cloning, per-triangle physical contacts, or a separate path search for every foot every tick.
- Share route fields by walker movement profile and army. Stagger/budget tactical decisions and recovery work; keep movement, firing deadlines, and authoritative foot contacts at the fixed simulation tick.
- Use broad-phase hull bounds before testing articulated proxies. Keep candidate buffers reusable and pool capacities explicit. Saturation must retry/report instead of silently dropping damaging shots or losing equipment.
- Bound/cull dust, footsteps, debris, and audio independently of simulation. Cosmetic quality changes must not change stepping or damage.
- Validate 1, 12, 24, and 48 walkers per side. These are test workloads, not an approved hard cap. Include mixed fleets with trucks and representative 500-soldier-per-side rosters, explicitly reporting how many soldiers are mounted versus on foot.
- Measure sustained firefights, crowded low-cover crossings, simultaneous stomps, and mass destruction/exits separately. Record FPS/p95/p99, actual simulation rate, dropped simulation time, route work, collision/contact counts, projectile saturation, draw calls, and pool usage.
- Use immutable matched builds and alternating runs; do not mistake fewer on-foot infantry after mounting for a pure implementation speedup. Test the physical target phone before claiming mobile acceptance for dozens.

## Implementation order

1. **Shared collision and vehicle contracts.** Extend the existing `master` world-collision API, add type-driven controllers and seat counts, reuse canonical rank/progression data, and generalize vehicle target/identity handling. Freeze truck/infantry baselines and keep truck regressions covered; do not repeat the completed collision-boundary migration.
2. **Persistent walker and two-person equipment assignment.** Add chassis/crew records, the shared eligibility predicate, pre-battle and live assignment transactions, reserve/rollback handling, and old-save/content migration. Keep the Squad Management soldier-only formation contract throughout.
3. **Two-seat model and walking prototype.** Refresh the concept for two operators and one identical chassis for both armies. Build a scale-correct greybox, simple articulated rig, instanced part rendering, and an authoritative gait in an isolated test scene. This can start before full gameplay integration; it must use the agreed contracts when connected.
4. **Navigation and low-cover step-over.** Implement the walker profile, body/foot support checks, height/stride limits, turning, route following, and bounded recovery. Prove it can cross low cover while infantry/trucks still obey their own clearance rules.
5. **Fire while moving and shared targetability.** Add the cannon mount, torso aiming, physical bolts, walking accuracy, and existing weapon/AI discovery of walker hulls. Test walker-versus-walker, rifles, snipers, existing rockets, and truck turrets; future guided rockets are not a prerequisite for this prototype.
6. **Foot-strike damage.** Connect swept authoritative foot contacts, per-step deduplication, ally/enemy policy, and separation of surviving contacted soldiers. Test at multiple render rates and while blocked/paused.
7. **Unharmed exits and mission integration.** Finish guaranteed two-person exit placement, destruction ordering, counts/reports, reserve handling, retries, Continue, extraction edge cases, and replay versioning. Do not accept the feature with the old truck destruction blast or fatal failed-ejection behavior applied to walkers.
8. **Dozens-scale validation and tuning.** Stress mixed fleets and simultaneous events, profile CPU/render costs, tune the gameplay values and rank requirement, then expose authored enemy/test-army setups and campaign rollout. Full Squad Management vehicle rendering and the rocket weapon remain separate work.

Keep each stage reviewable and verify the previous stages after integration. Do not combine the walker with new guided-rockets, building interiors, or an unrelated squad-screen rewrite in the same implementation step.

## Acceptance checks

- Two qualifying soldiers can receive one walker before battle and during battle. An unqualified partner, one selected soldier, duplicate ID, other-team soldier, mounted soldier, or stale reservation cannot produce an operational chassis.
- The rank threshold is tunable and enforced in simulation, previews, editor/enemy setup, loading, and replacement. Changing it between battles revalidates carried assignments without destroying owned equipment.
- Both crew are displayed as ordinary individual soldiers in Squad Management. The walker itself is absent from that formation view, while ownership and pairings remain available to a future vehicle-layout renderer.
- Low barricades/boulders can be crossed within limits without disappearing or becoming support platforms. Tall walls, unsupported gaps, illegal landings, and narrow passages are refused. Infantry and truck clearance behavior is unchanged.
- A moving walker visibly fires from the correct muzzle and can hit or miss through the same physical projectile system as other weapons. Leg gaps, hull contacts, cover interception, and ally launch checks work through shared queries.
- A real foot strike damages an eligible soldier once per foot-step/contact. Standing still, animation updates, collision iterations, pause/resume, and replay/render-rate differences do not add damage. Both enemy and proposed allied-contact cases are tested.
- Mounted crew take no separate injury, cannot be counted or targeted as extra infantry, and do not simultaneously fire handheld weapons.
- Destruction removes one chassis and returns two soldiers with unchanged HP, including for a wounded pair. The destroying event cannot also injure newly emerged crew. Crowded, edge-of-map, low-cover-underfoot, and simultaneous multi-walker exit cases cannot kill crew, duplicate them, or leave indefinite pending exits.
- Walker losses and soldier casualties are distinct. The battle continues when the last destroyed hull has surviving crew. Empty/pending chassis do not keep an otherwise defeated army alive.
- Surviving hulls/crew persist, destroyed hulls do not, Retry restores checkpoints, and Continue commits once. Old truck-only saves still load; rank/squad/equipment links and reserve soldiers survive round trips.
- Both factions use identical walker capabilities. Dozens can be assigned and simulated with bounded work; measured device/fleet performance and remaining limitations are recorded rather than assumed.
- Existing truck, infantry AI, campaign, equipment, editor, collision, projectile, blast, and replay regression checks pass. New tests target these behaviors rather than simply mirroring the new implementation's internal structure.

## Deferred work

The later rocket mount/weapon, faction-specific walkers, limb/cockpit damage, jumping/flight, deliberate stomp-in-place attacks, cover-crushing mechanics, passenger seats, full rigid-body walking balance, new repair economics, and the full Squad Management vehicle layout are outside this first walker implementation. None should block a correct two-person assault walker with moving fire, low-cover stepping, contact damage, and unharmed crew exits.
