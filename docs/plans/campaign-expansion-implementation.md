# Campaign expansion implementation plan

Based on the [revised design](campaign-expansion-revised.md). The first playable milestone is a single test battle where either side can claim a rack or crew a tank. The release milestone is winning that battle, reloading the save and deploying the recovered tank empty in the next mission without visiting a menu.

Keep campaign and mission selection, descriptions, previews, objectives, progression and soldier deployment controls unchanged. Use the existing live result transaction. No new service, currency, capture command or crew elimination mechanic.

## Proposed starting balance

Implement three distinct capture-only ground vehicles. Keep the model and stats when ownership changes. All three need **five soldiers** before they can drive or fire. Use enclosed crew, the ground controller and one independently aimed cannon attack per firing cycle. No extra inventory items for mounted guns.

| Tank and source in `art/` | HP | Speed forward / reverse (u/s) | Turn (rad/s) | Range (u) | Direct damage per cycle | Cycle (s) | Splash damage / radius (u) |
|---|---:|---:|---:|---:|---:|---:|---:|
| Zenobian light · `zenobian-tank-model.glb` | 900 | 6 / 3 | 1.1 | 26 | 80 | 1.0 | 12 / 1.2 |
| Sectoid assault · `sectoid-tank-model.glb` | 1,200 | 4.5 / 2 | 0.85 | 28 | 120 | 1.4 | 18 / 1.6 |
| Ancient Terran siege · `ancient-terran-tank-model.glb` | 1,500 | 3 / 1.5 | 0.6 | 32 | 200 | 2.2 | 25 / 2.0 |

Start with a shared incoming damage multiplier of 0.20 laser, 0.15 ballistic, 0.75 cannon, 1.0 explosive and 0.5 impact. At the current 150 vehicle damage per full rocket hit, that takes **6, 8 or 10 hits** from full health. For comparison the walker has 600 HP and the dozer 800. Reuse dozer acceleration, braking and contact behavior initially. Use cannon damage and walker-style splash falloff, excluding allies and the direct target from splash. Alternate the Sectoid's two barrels to keep the listed damage per cycle. Expose these values through the existing tuning system. Playtest the siege tank against infantry-only forces before placing it in early missions.

## Confirmed campaign rules

- **Weapon ownership** — Reuse the existing player weapon totals and distribution rules. On victory, add unequipped recoveries to `CampaignSave.equipmentStock` and keep equipped weapons on survivors. Moving a friendly weapon between soldiers or back into stock leaves the total owned unchanged. Keep pickup tracking local to the battle. No new persistent weapon inventory is needed.
- **Vehicle damage** — Damage lasts only for the current battle. Every surviving or recovered vehicle starts its next mission at full health. Destroyed vehicles are lost. Omit hull HP from campaign saves.

## Decisions to review before shipping

These are proposed defaults where the brief leaves a choice or differs from the current code. They can be tested independently.

| Question | Proposed behavior |
|---|---|
| Which vehicles stay active? | Use the entire living roster including reserves. Count one driver for a truck (the game's jeep equivalent), one for a dozer, two for a walker and five per tank. A truck needs a gunner to fire. Preserve existing active vehicles first. Deactivate newest active IDs first on losses. Try new acquisitions in stable ID order, skipping ones that don't fit. Leave manual inactive choices alone. |
| How do squad vehicle controls coexist with automatic deployment? | Keep squad formation, duplication, equipment and vehicle commands working. Treat saved crew lists as squad preferences only. Never bind soldiers at spawn, auto-board them or count them twice. Make Hangar activity authoritative. Explicitly test this change to the meaning of squad assignments. |
| Where can players buy vehicles? | The current Armory covers abilities and recruits. Squad commands can buy vehicles and battle supplies have purchase paths. Add unlocked purchasable chassis to Armory at existing prices, reuse one purchase operation and preserve existing purchase shortcuts pending design review. No buying in Hangar. Keep captured tank types out of all shops. Confirm whether to retire any shortcuts before changing existing flows. |
| Can enemies steal a player's unattended vehicle? | Treat all empty operational hulls as contestable. Keep ownership separate from control. An enemy-operated hull still held at battle end is unavailable for recovery. Verify this edge case against mission end conditions. |

## Build sequence

### 1. Establish data contracts and regression fixtures

- In `src/content.ts` extend Level with optional `vehicleSpawn` (x, z), `emptyVehicles` (stable local ID, kind, x, z, yaw) and `weaponRacks` (ID, x, z, sniper or rocket, positive integer count). Use existing map units. Validate finite coordinates, bounds, unique IDs, known keys and counts on import. Missing arrays mean empty. Use the same deterministic spawn finder for old content and editor defaults.
- Extend `OwnedVehicle` with saved activity. Normalize legacy crews, trucks and typed v2 records through `ownedVehicles` exactly once. Preserve IDs, squad links and the monotonic `nextTruck` allocator. Prioritize previously crewed vehicles when filling the initial active roster, then other stock. Update validation, cloning, squad reconciliation and save round trips so explicit false survives.
- Centralize operating crew requirements in `vehicle-types.ts` and `vehicle-crew.ts`. Separate minimum operators, total seats, existing rank predicates and purchase eligibility. Audit all `VEHICLE_KEYS` consumers including prices, upgrades, unlocks, reports and squad duplication. Registration must never imply a free purchase.
- Add a small seeded fixture with both teams, one rack, a neutral chassis, an owned active vehicle and one inactive vehicle. Save baseline results for a mission without assets. Include legacy profiles and repeated load/save tests.

### 2. Make tanks and unoccupied vehicles work without AI

- Append kinds after truck, walker and dozer. Raise the three-seat storage stride to the registry maximum. Audit reservations, slot compaction, seat replacement, destruction, ejection, rider visibility, inspection and replay. Replace assumptions that full crew always means two walkers' seats or that seat 2 is the last rider. Keep the walker controller specific to walkers.
- Wire `tuning.ts`, `damage-types.ts`, `vehicles.ts`, ground navigation, turret targeting, projectiles, kill attribution and `vehicle-models.ts`. Verify that type-specific range, aim height, armor and footprint actually reach ground combat. Route clearance, shots and blast queries through `world-collision.ts`.
- The three GLBs are present locally and currently untracked. Include them in the implementation change. Before visual work follow the project's visual-reference skill, inspect current captures and read `art/MODELING.md`. Adapt the GLBs to the renderer's body and turret geometry factories at build time. Check transforms, materials, +Z forward, pivot and barrel origins per file. The Terran file has a named cannon but no named turret. Verify grouping manually. Share geometry between battle and Hangar, test instancing and picking, and bundle all resources locally.
- Split chassis creation from boarding in `VehicleFleet`. Today creation reads the first soldier's team. Add an explicit empty spawn operation, independent of purchases. Track battle ID, origin, optional owned ID, controller and occupancy separately. Keep neutral hulls solid and damageable, idle and excluded from hostile targeting, team totals and victory checks. Guard two-team indexing and driverless controller ticks. Size fleet storage for placed assets as well as soldier-derived vehicles.
- Reuse seat reservations and boarding checks. For full crews, collect eligible same-side soldiers within boarding reach and commit all seats atomically. Before commitment both sides can compete. Break simultaneous ties deterministically by arrival and stable IDs. Expire abandoned claims. For trucks allow a driver first, then recruit as today. Preserve existing occupant and destruction rules.

**Exit test** — Script explicit board attempts from both armies. Four soldiers cannot operate a tank. The fifth enables movement and fire. A contested vehicle never mixes teams. Destroying it releases every reservation and processes all five occupants once. Existing crewed enemy formations still work.

### 3. Implement weapons and drops before changing decisions

- Add a battle-local asset collection for rack stock and loose weapons. Give each transferable weapon a stable identity and origin (owned, bought, enemy or map). Keep the combat inventory bitmask. Track the corresponding token by soldier ID and slot across pickups, purchases, evacuation and death. Use stable IDs across simulation slot reuse.
- Implement one atomic pickup operation for either army. Recheck reach, availability and missing inventory bit, decrement once, update combat weapon selection and skills, and remove exhausted pickups. Show remaining rack stock and loose items in battle using existing weapon assets.
- At lethal damage in `simulation.ts`, before inventory cleanup, drop each remaining campaign weapon except the standard rifle. Include shotguns even though racks only offer sniper rifles and launchers. Exclude jumpjets, mounted guns and the developer-only heavy laser. Place drops on reachable ground near the death, including vehicle casualties. Evacuation and reserve removal never produce drops.
- At rocket expenditure retire the token when the inventory bit clears. A soldier may pick up another launcher later. Keep battle receipts and consumption totals separate from acquisition.

**Exit test** — Without autonomous seeking, force two soldiers to contest the last rack item. Transfer it through two deaths and a pickup by the opposing team. Fire a rocket then kill the shooter. Exactly one token changes hands per pickup and no spent rocket returns.

### 4. Author and deploy assets

- Implement one deterministic placement helper shared by editor validation and mission setup. Find a friendly anchor in connected navigable terrain near legal deployment areas, favoring distance from enemy starts. Check the actual hull, slope, obstacles, infantry access and drive-out clearance. Support free, fixed and choice deployment.
- Add placement, drag, edit, duplicate and delete support in `editor/app.ts`, `views.ts`, `map.ts` and `scenes.ts`. Show anchor, footprint, facing, rack kind and count in editor only. Warn about overlaps and inaccessible positions. Round-trip through editor storage, export, reimport and test play.
- In `mission.ts` place authored assets and reserve their space during setup. Share active fleet placement between the live cockpit path (currently reserves all vehicles) and the planning path (currently deploys assigned crews). Place active vehicles empty before soldier placement, starting at the anchor and searching outward in deterministic rings, larger footprints first then ID. Keep all soldiers available through existing controls. Remove obsolete crew-required warnings and cockpit fallback triggers for these vehicles.
- Record deployed IDs before returning reserve inventory. Do not charge for spawned or captured hulls via `MissionAttempt.onDeploy`. Inactive hulls remain aboard. If the whole reachable area cannot fit an active hull, preserve it in reserve and surface a placement warning. Treat any such failure for representative fleets on shipped maps as a content defect.
- Generate and review editable anchors for all **15** current levels in `content/library.json`. Keep changes to authored encounters separate. Start with a contested rack and one empty tank on a candidate map, then tune distances with both sides before rolling out more placements. Avoid editing campaign rewards or mission previews.

**Exit test** — Run all maps with zero, one and mixed active fleets. Verify deterministic positions, reachable boarding approaches, no overlap or double spawning, unchanged soldier controls and no loss of stock under placement failure.

### 5. Add modest autonomous seeking to both armies

- Inspect `ai/game-controllers.ts`, `ai/model-controller.ts`, `ai/intent.ts` and the built-in infantry path in `simulation.ts`. Both learned and legacy profiles need the same opportunity checks. Evaluate nearby reachable pickups and boarding points at existing decision intervals using spatial queries. Avoid a per-frame scan of every asset by every soldier.
- Score an approach using missing weapon usefulness or vehicle value, distance, danger and plausible nearby crew. For model profiles evaluate movement using existing features and apply a bounded utility bonus within the existing risk rules. Compare against ordinary actions in legacy behavior too. Keep trained model inputs unchanged. Respect Go orders, cover commitments, current rides and pending deployments.
- Limit reservations to remaining stock or seats per side. Recheck at arrival, cancel on death, danger, timeout or target loss and retry normal actions. Avoid repeated pursuit of a tank that cannot get five operators. Do not switch vehicles.

**Exit test** — Mirror seeded encounters for both teams. Nearby upgrades attract eligible soldiers, distant ones lose to urgent combat, competing crews can each win, and an exhausted rack cannot stall a squad. Compare no-asset results and simulation cost to baseline.

### 6. Settle each battle once

Use a pure settlement function in `mission-attempt.ts` shared with other result builders in `mission.ts`. Resolve final locations before constructing gear losses. A dead soldier's inventory snapshot alone no longer establishes a loss.

| Final state | Live victory | Live defeat or retreat |
|---|---|---|
| Friendly survivor or evacuee | Keep remaining weapons equipped, count new captures once | Keep eligible original or purchased gear under existing rules. Strip newly captured items |
| Unused rack or loose weapon | Add to shared stock, including friendly drops | No recovery |
| Spent rocket or destroyed vehicle | Remove | Remove |
| Empty or friendly-operated surviving chassis | Retain owned ID or allocate one new ID | No captures. Preserve existing loss rules for deployed owned vehicles, including loss on retreat |
| Inactive, never placed or held in reserve | Preserve unchanged | Preserve unchanged |

- Count new acquisitions by origin and final state. A friendly drop returned to stock is recovered but does not count as newly acquired. A captured weapon carried home counts once and adds zero to stock. Exclude purchases from capture totals. Reconcile bought, retained, consumed and lost rows without negative losses.
- Apply the army, stock delta, next ID, progress and crew reconciliation together in `campaign.ts` through existing `acceptMission` / `acceptDefeat` and `frontend-controller.ts` acceptance handling. Keep the existing single-save Run `appStorage.compareAndSwap` path in `campaign-storage.ts`. Retry the same immutable result on save failure. Never grant again on refresh, retry, simulation, replay or reopening results.
- In the live results view mounted by `frontend.ts`, add one compact icon and quantity per newly acquired type. Reuse available icons. Hide empty summaries. Keep the finale, unlocks and credit payments separate.

**Exit test** — Win with six untouched neutral hulls, one damaged owned hull, one destroyed hull, a friendly shotgun drop, a carried enemy sniper and three unused rack rockets. Expect six new IDs and seven surviving deployed hulls. Verify the damaged vehicle starts the next mission at full HP after a reload. Owned shotgun totals stay unchanged, sniper ownership increases by one and rocket ownership increases by three. Repeat with save failure and retry, then defeat, evacuation, retreat and simulation. Verify no duplicate gains and existing casualty and credit rules.

### 7. Connect Hangar and verify the campaign loop

- Reconcile activity after migration, purchases, recovery and roster changes, then validate before launch. Reject over-budget activation with required and available counts. Never discard overflow or impose a storage cap. Example with seven soldiers, one tank and one walker fill the budget. Losing one soldier benches the newer chassis.
- Wire distinct Squads and Hangar workstation actions through `menu-ship-frontend.ts`, navigation, `frontend-controller.ts` and `frontend.ts`. Keep the existing squads route and session. Share the mothership environment from `squad-hangar-scene.ts` with a vehicle-only session. Group by type under Active and Inactive. Tap to move one chassis, persist using the current save revision, and handle failed writes without a false state change. Support Back, touch, keyboard and large inventories.
- Test a purchase with insufficient crew, recovery without visiting Hangar, manual deactivation across reload, squad edits and duplication, and losses between missions. Confirm no route bypasses crew limits or buys a capture-only type.

## Release checks

1. Run `npm test`, `npm run test:walkers` and `npm run build`. Add deterministic coverage for all exit tests above, including old-save migration, crew contention and result conservation.
2. Run the campaign, frontend, navigation, squad-navigation and simulate-live browser suites. Exercise the default cockpit and `VITE_PLAN_DEPLOYMENT=1`. Check editor round trips and portrait layouts. Refresh relevant visual references following the project capture procedure once implemented.
3. Run `npm run test:balance` and `npm run benchmark:vehicles` with matched seeds and mixed tank encounters. Compare casualties, capture rates, time to first boarding, rockets spent, stalled crews and frame cost. Adjust tuning and placement before broadening encounters.
4. Verify bundled model loading, save size for large inventories, failed saves and reloads on a supported Run test surface. Standalone success does not establish hosted behavior. Keep deployment separate.
