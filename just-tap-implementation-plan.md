# Pluto Battle — Just Tap Control Scheme Implementation Plan

**Status:** Approved for implementation. **No code changes have been made as part of this plan.**

## Objective

Add a third selectable control scheme named **Just Tap**. It replaces adjustable-size zones/circles and multi-step placement with fixed-quantity, single-tap actions. The two existing control schemes must remain functional and retain their current behavior. Implement with minimal changes, shared gameplay logic, and no additional per-frame work.

## Required behavior

| Action | Just Tap behavior |
|---|---|
| Deploy soldiers | One tap deploys **up to 5** currently unassigned soldiers centered on the tapped legal deployment position. |
| Equip upgrades | Select an upgrade, then tap the battlefield to apply/purchase it for **up to 3 nearest eligible soldiers**, ordered by distance from the tap. |
| Activated area abilities | Select the ability and tap once: activate **immediately** at the tapped world position with a **fixed radius of 5 world units**. No resizing or second confirmation. |
| Reinforcements | One tap deploys **min(25, available reserve soldiers)** using existing spawn/deployment rules. |

The fixed values are specific to Just Tap, **not global gameplay limits**. Other schemes retain their adjustable zones/circles and existing quantities.

### Deployment rules

- Tap must resolve to a world-space point in a legal deployment area.
- Take the next up-to-five available/unassigned soldiers according to existing ordering rules.
- Place them in an existing compact formation centered near the tap, using the game's current collision, map boundary, and placement validation.
- Do not consume/assign soldiers if the position cannot legally fit them; follow existing partial-placement rules if present rather than creating inconsistent state.
- Subsequent taps deploy subsequent groups until all are assigned.
- Keep the remaining/assigned soldier counts accurate.

### Upgrade and equipment rules

- Selecting an upgrade arms the next tap according to existing UI selection conventions.
- On tap, find the three *closest eligible* soldiers to the tap position, using squared world-space distance.
- Exclude dead, incompatible, unavailable, or otherwise ineligible soldiers; observe existing ownership, duplicate-equipment and replacement rules.
- Use existing transaction logic for prices, inventory, upgrade equip behavior, failure messaging, and state updates. Never overspend or leave purchases partially committed.
- Honor the current game's affordability semantics for partial groups; inspect them first and reuse them rather than inventing a new policy.
- Truck/vehicle use case: tapping near a group with Truck selected assigns/loads the three nearest **eligible** soldiers, subject to existing capacity and vehicle rules. Inspect the actual vehicle purchase/occupancy behavior before changing it: do not assume the exact existing API.
- A tap with fewer than three eligible soldiers affects only the eligible subset.

### Ability rules

- Fixed `radius = 5` for area abilities in Just Tap; preserve existing ability-specific semantics for non-area or specially targeted abilities.
- Use current cost, charge, cooldown, targeting, effect, animation, and replication/simulation mechanics.
- Invalid activation does not consume resources.
- The activation is a single tap transaction, not a drag or preview-confirm sequence.
- Reinforcements uses the same tap-to-center idea but requests at most 25 reserve soldiers. Keep any existing legal spawn location constraints; remaining reserves stay available.

## Required architecture

**Before editing, inspect actual repository structure and trace control inputs to gameplay commands.** Avoid an unnecessary rewrite.

Preferred conceptual flow:

```text
Existing control scheme A ──┐
Existing control scheme B ──┼──> Shared action commands ──> Existing gameplay systems
Just Tap scheme ────────────┘         (deploy, equip, activate)    (cost, eligibility,
                                                                   placement, effects)
```

If there is already a scheme-handler or input-policy abstraction, extend it. If not, create the smallest practical adapter so only the gesture interpretation and action parameters differ. Do not duplicate the game systems for the new scheme.

Illustrative commands (not mandated function signatures):

```ts
deploySoldiers({ position, count: 5 });
purchaseUpgrade({ upgradeId, position, maxTargets: 3 });
activateAbility({ abilityId, position, radius: 5 });
deployReinforcements({ position, maxCount: 25 });
```

Centralize Just Tap constants following existing config style:

```ts
const JUST_TAP = {
  deploymentCount: 5,
  upgradeTargetCount: 3,
  abilityRadius: 5,
  reinforcementCount: 25,
};
```

Do not modify shared ability radius definitions or the other schemes' default quantities.

## Implementation sequence

### 1. Architecture audit

- Locate scheme selection/persistence, mouse/touch pointer handling, gesture state, hit/raycast conversion from screen-to-world, and UI targeting preview components.
- Locate soldier deployment, upgrade purchasing/eligibility/selection, vehicle and truck loading, area ability effects, reinforcement spawning, and state/simulation update code.
- Note which functions are shared versus duplicated. Identify current handling of partial affordability, invalid positions, and selecting fewer troops than requested.
- Make a targeted file/function change list before modifying code.

### 2. Scheme registration and input dispatch

- Add a third selectable control scheme labeled **Just Tap**; preserve existing default and persistence compatibility.
- Route one completed tap to one action, with no duplicate processing from pointer/mouse/touch event overlaps.
- Cancel incomplete gestures when switching schemes; preserve underlying game state.
- Keep inactive scheme handlers dormant; do not attach new perpetual update loops.

### 3. Fixed-count soldier deployment and equipment

- Wire tap deploy to max 5 and reuse current placement logic.
- Wire tap equip to nearest 3 eligible targets, reusing existing purchase logic.
- Avoid full-array sorting of all soldiers: use an existing spatial index if available or maintain the closest three in a single scan (O(n) per tap), with deterministic tie-breaking if needed.
- Do not introduce per-soldier allocations or repeated scans unless justified by current architecture.
- Verify truck/vehicle interactions rather than creating special-case behavior that bypasses existing rules.

### 4. Ability taps and reinforcements

- Supply radius 5 to existing area ability activation paths, without permanently changing ability definitions for other schemes.
- Use one tap to activate immediately, subject to legality/cooldowns/cost.
- Set reinforcement request count to `Math.min(25, availableReserves)` and reuse existing placement/spawn checks.

### 5. UI changes scoped to Just Tap

- Hide/remove radius resizing controls, custom-zone drag handles, and adjustable targeting instructions **only under Just Tap**.
- Preserve existing UI layout and behaviors under the other two schemes.
- Prefer no persistent radius indicator. If a small fixed-size feedback/reticle indicator is useful, reuse existing visuals without an always-running preview computation.
- Provide compact feedback for rejected actions, including insufficient credits, invalid position or no eligible targets.

### 6. Tests, performance review, cleanup, commit

- Add/update focused tests around actions and input dispatch.
- Validate mouse and mobile touch interactions, rapid consecutive taps, and scheme switching.
- Capture representative baseline and post-change frame-time/memory measurements where practical, including battles with large soldier counts. Ensure no new per-frame work.
- Test all three schemes end-to-end for regressions.
- Remove dead code created by the change, but avoid unrelated cleanup/refactoring.
- Commit working changes according to the project's conventions; summarize touched files and tests.

## Performance constraints

1. **No new simulation-loop work**. Selection and activation happen in response to input events only.
2. **Reuse existing spatial/placement queries** rather than inventing a parallel lookup system.
3. **Nearest 3 in O(n) at worst per tap**, not O(n log n) via full-list sort; squared distances where possible.
4. **Do not create new physics bodies/meshes merely for selection**. Reuse visual assets or avoid persistent preview visuals.
5. **Batch each tap into a single coherent transaction**, not independent pointer events that purchase or deploy the same group multiple times.
6. **Do not change soldier AI or core battle update loops** for this feature.
7. Preserve determinism/ordering if required by the current replay/synchronization architecture.

## Edge cases

| Case | Expected handling |
|---|---|
| 3 soldiers left to deploy | Deploy 3. |
| 2 eligible soldiers near upgrade tap | Upgrade at most those 2. |
| Closest soldiers are ineligible | Skip them; choose the closest eligible soldiers. |
| Insufficient credits for 3 | Use existing partial-affordability/transaction rules; never overspend. |
| 17 reserves | Reinforce with 17. |
| 40 reserves | Reinforce with 25, leaving 15. |
| Tap outside legal area | Reject without consuming soldiers/resources. |
| Ability on cooldown | Reject without charging. |
| Rapid tap / overlapping touch & click | Exactly one action per actual tap. |
| Switch scheme mid-gesture | Cancel gesture and preserve game state. |
| Area ability with special targeting logic | Preserve its existing validity/effect semantics. |

## Acceptance criteria

- [ ] Third **Just Tap** selection appears and is persisted without changing existing user defaults.
- [ ] Both original schemes behave exactly as before.
- [ ] Each deployment tap assigns/places no more than five available soldiers and respects placement legality.
- [ ] Each upgrade tap acts on the nearest three eligible soldiers and respects purchase/compatibility rules.
- [ ] Truck handling supports the three-soldier tap workflow without violating capacity rules.
- [ ] Area abilities trigger immediately with radius 5 in Just Tap only.
- [ ] Reinforcements deploy no more than 25 and no more than available reserves.
- [ ] Invalid taps don't spend money, charges, or reserve soldiers.
- [ ] Works on desktop and mobile, including rapid taps and scheme switching.
- [ ] No new per-frame work and no measurable performance regression on representative battles.
- [ ] Tests pass; changes committed and summarized.

## Non-goals

- No changes to combat AI, enemy behavior, pathfinding, campaign progression, progression/economy rules, inventory semantics, core simulation, or save formats beyond control-scheme preference compatibility.
- No redesign of the existing two control schemes.
- No broad refactor unless the architecture audit finds one strictly necessary for safe shared behavior.

## Instructions for a new coding chat

> Implement the Pluto Battle **Just Tap** control scheme as specified in this file. First audit the repository's existing control schemes and gameplay action paths. Preserve both current schemes, reuse shared game logic, avoid adding per-frame work, implement and test the four actions, verify truck targeting and mobile touch input, then commit the results. Do not treat the illustrative API names in this document as actual repository APIs. Report the files changed, behavior delivered, tests run, and any remaining limitations.
