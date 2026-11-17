# Pluto Battle soldier orders plan

Give the player three orders for a selected group of friendly infantry. An order describes what the group should do. Soldiers use their current AI profile and weapon skills to carry it out. Attack and Fall Back each take a single input after selection and carry no destination or target in the command.

## Order behavior

| Order | Movement | Engagement |
| --- | --- | --- |
| **Attack** | Seek the nearest reachable enemy or enemy group. Advance until a weapon has an effective firing position. Reacquire as enemies move or die. | Use each soldier’s weapon range and nearby cover. A sniper can stop farther out than a rifleman attacking the same group. |
| **Hold Position** | Capture each soldier’s position when the order takes effect. Keep voluntary moves within a small radius of that anchor. If displaced, seek a reachable way back. | Fire from the anchor or nearby cover. The radius bounds any movement to acquire a shot. |
| **Fall Back** | Choose a route that reduces exposure to current threats. Re-evaluate as enemies move, firing lanes change, or paths close. | Fire when the movement and normal weapon rules permit. Once safe, hold there and resume withdrawing if the position becomes exposed again. |

These are standing orders. The latest order applies to each recipient until replaced or the battle ends. Soldiers without an order follow their usual AI. Start with soldiers fighting on foot. A soldier entering a truck leaves the order, and reinforcements can receive a new order after landing.

## How orders fit the AI

The [battlefield observer](src/ai/observation.ts) proposes concrete moves and firing options. The [model controller](src/ai/model-controller.ts) scores those options, and the [simulation](src/simulation.ts) executes the selected intent. v5 and v6 already use an automatic [commander](src/ai/commander.ts) for squad lines. Those lines are measured relative to the enemy front and affect scoring. v4 has individual tactics, including a retreat option weighted toward wounded soldiers.

Store the active order in the simulation for each recipient’s stable soldier ID. Keep a shared record for soldiers who received the same input so they can share a focus and route work. As recipients die or receive a different order, update that record’s active membership. Use the selected IDs at issue time so orders survive changes in the AI’s squad membership and work across ranks.

At each decision, resolve the player’s movement goal first. Generate any missing order-specific waypoints alongside existing cover, reposition, and shooting options. Prioritize candidates by how they fulfill the order, then apply the existing model’s danger and kill scoring among candidates with comparable order progress. Enforce Hold Position’s radius and Fall Back’s safety rules before model scoring. Check continued waypoints against the same rules.

Use the player’s goal in place of the automatic squad line for ordered soldiers. Omit automatic line candidates and zero the related scoring inputs wherever they would still score against the autonomous line. Keep the model’s local threat, cover, ally, and weapon inputs. Apply the same order goals in the Built-in AI’s movement path, using its existing weapon handling. The first implementation can use the bundled weights directly.

## Attack targeting and routes

1. Find the nearest living enemy contact to the group’s current center. A contact can start with the nearest enemy and include enemies close to that soldier. Measure distance to the nearest member of the contact. Choose a contact the group can engage from reachable ground, including enemies across a gap if there is a shot from this side.
2. Share the contact across the group. Each soldier picks a target and a firing position against that contact using its weapon reach, line of sight, and friendly blocking checks. Keep other nearby enemies in threat calculations. Recheck the focus when it dies, becomes unreachable, or another contact is clearly closer. Use a stable ID for ties and a small margin to avoid flipping between equally close enemies.
3. When a soldier has no usable shot, give a legal step along the approach route priority over waiting. Use route progress so a detour around a cliff can start sideways or away from the enemy. Soldiers with a shot can fire or reposition for a better angle. When no approach is available, use local defensive actions and retry.

Start with the existing [infantry navigation](src/navigation.ts) field when it leads toward the chosen contact. It serves the whole team and can route toward a different enemy or seed positions at rifle range. Use a bounded route toward a firing position for the chosen contact when the shared field is unsuitable. Cache the shared portion of the approach and validate each soldier’s short step with the existing terrain and clearance checks.

## Dynamic Fall Back

1. Start with nearby cover and existing retreat moves. Sample short walkable routes in multiple directions, including sideways and around obstacles. Use a bounded search of nearby navigation links when a direct step cannot reach lower exposure. The best route may lead toward cover closer to one enemy while breaking the firing lanes of the others.
2. Compare staying put and each reachable route over the same short time horizon. Estimate damage during movement and after arrival using enemy weapon reach, line of sight, and cover. Reuse the observer’s local firing-lane checks and its shared threat map for enemies beyond the local set. Favor less exposed routes even when they give up a shot. Among similarly safe options, prefer the current direction or a route shared with nearby group members when space allows, then let the model pick the tactical action.
3. Recheck exposure while following the selected waypoint. Allow a new direction as soon as the current one becomes blocked or materially more dangerous. Each soldier holds once screened or out of effective range while the order stays active. If an exposed soldier has no reachable move that improves its situation, it can fire from available cover and retry as conditions change.

Use temporary waypoints for execution. Recompute them from current threats and terrain throughout the withdrawal. Tune the safety threshold and direction-switch margin in crossfire and pursuit scenarios.

## Build sequence

1. **Command and Hold Position.** Add an infantry-order variant to the existing [simulation command queue](src/simulation.ts). Its data is the order kind and a copied list of stable soldier IDs. Validate and deduplicate living friendly infantry when applying it at the tick boundary. Capture Hold Position anchors there. Invalidate incompatible waypoints immediately and request fresh decisions within the existing staggered budget. Verify rapid replacements, overlapping selections, and deaths before application.
2. **Attack and Fall Back.** Implement Attack contact selection and approach before adding Fall Back’s safety comparison. Start with the existing candidate and navigation helpers and cap extra lookups and sight checks. Add the active order, chosen focus or route, and candidate rejection reasons to the AI decision trace. Use the headless [AI scenarios](src/ai/scenario.ts) to inspect decisions before connecting the battle controls.
3. **Mission controls and replays.** Add group selection and three buttons to the [mission battle screen](src/mission-battle.ts). The selected soldiers and their active order should be visible. Keep selection gestures distinct from camera movement and upgrade targeting. The [replay recorder](src/replay.ts) already captures queued commands. Replay the order with the same IDs and issue tick, and derive its focus, anchors, and waypoints from simulation state. Use stable iteration and tick-based work budgets for repeatability. Check active orders as well as the usual replay position and health hashes.
4. **Validation and tuning.** Exercise the orders in mixed-rank and mixed-weapon groups, including Built-in AI. Tune Hold radius, contact switching, and retreat safety as gameplay settings before considering any changes to model weights. Compare no-order scenario digests with a baseline. Benchmark decision cost and tick latency when large groups receive or switch orders on the same tick.

## Acceptance scenarios

| Setup | Expected result |
| --- | --- |
| Attack with rifles and snipers, two enemy contacts, and a blocked straight route | The group approaches the nearest reachable contact using the detour. Soldiers reach firing positions appropriate to their weapons and acquire a new contact when the first falls. |
| Hold Position while enemies retreat, circle, or approach | Soldiers stay near their original ground and shoot when they have a lane. A soldier knocked outside the radius can return when the path is clear. |
| Fall Back under crossfire with open ground straight behind and cover to the side | Soldiers choose the lower-exposure route. When a new threat makes it unsafe, they redirect. Once screened, they stop moving and resume the withdrawal if threatened again. |
| Fall Back with all exits blocked | Soldiers use their current position and can return fire. They retry as soon as a safer route opens. |
| Attack followed immediately by Hold Position for a subset of the group | The new order cancels incompatible approach waypoints for that subset. Its former group continues attacking with the remaining members. A replay reproduces both orders. |
| Deaths, reinforcements, and large mixed-rank selections | Orders affect the intended living soldiers, including after squad merges or slot reuse. Newly arrived soldiers receive only orders addressed to them. A large order fits the existing tick budget without a spike in simultaneous decisions. |
