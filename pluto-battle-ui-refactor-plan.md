# Pluto Battle — Menu Simplification & Navigation Refactor Plan

**Status:** Phases 0 and 1 complete; phases 2–6 pending

**Target:** Upcoming build

**Platform:** Portrait mobile web (also usable on desktop)

**Principle:** Keep game systems authoritative; make menus inexpensive to build and easy to replace with 3D scenes later.

**Scope update:** Keep session-only progression and reset-on-reload. Continue, New Game and Reset Profile remain visible but disabled; durable profile storage and destructive profile actions are deferred. Soldier recruitment is now implemented separately and is a dependency to reuse, not rebuild. A fresh session starts with 100 soldiers; campaign starts never grant soldiers.

## Goals

1. Replace the listed non-gameplay menus with simple 2D illustrated screens and real interactive UI overlays.
2. Consolidate navigation, screen lifecycle, and back-button behavior instead of accumulating special-case transitions.
3. Preserve the established **persistent army across missions and campaigns** and all existing game rules.
4. Integrate the existing 3D **Deploy** scene and the separate-agent 3D **Squad Management** scene using the same navigation interface.
5. Preserve the already-built **Battle Results** screen unchanged.
6. Add a **Campaign Victory** screen and give the existing in-battle menu a visual/usability pass.
7. Keep future 3D replacements presentation-only: screen actions and data must not be embedded in image/scene code.

## Confirmed screens & actions

| Screen | Actions / content | Presentation and status |
|---|---|---|
| Title | **Continue**, **New Game**, **Options** | Continue/New Game disabled; Options active; retain a non-destructive entry to Main Menu |
| Main Menu | **Campaign**, **Squad Management**, **Armory**, **Research** | 2D; Research visible but locked |
| Campaign | **Planet 1**, **Planet 2**, **Planet 3–5** | 2D; planets 3–5 locked |
| Planet X | List its missions | 2D; mission availability follows existing progression rules |
| Mission X | Mission details, current army details, **Deploy**, **Squad Management** | 2D; live army/mission data |
| Squad Management | Load the separate-agent 3D scene | Existing/in-progress external deliverable; do not rebuild here |
| Armory | **Command Abilities**, **Soldiers** | 2D |
| Command Abilities | Unlock each ability **once** | 2D; no quantities or repeat purchases |
| Soldiers | Purchase/recruit new soldiers | 2D; reuse implemented recruitment command, prices, batches and affordability |
| Deploy | Load existing 3D deployment scene | Keep as-is except navigation integration |
| Options | **Audio**, **Controls**, **Reset Profile** | 2D; Reset Profile visible but disabled |
| Audio | Toggle **SFX** and **Music** independently | 2D; persistent preferences |
| Controls | Select supported control scheme (Tap, Tap to Scale, Tap and Hold, etc.) | 2D; derive exact options from current implementation |
| Battle Results | Existing retry/continue result workflow | Already built; preserve without redesign |
| Campaign Victory | Newly unlocked item, campaign kills/casualties, rank-ups for surviving soldiers | New 2D screen |
| In-battle menu | Preserve existing behavior; polish appearance and usability | Existing; second pass needed |

### Global controls

- Provide a visually consistent **persistent Back button** on navigable screens, including a reliable way to return from the 3D scenes. **Title** is the root and has no back destination.
- The Back button returns to the caller/previous screen with selected planet, mission, and scroll position preserved where appropriate. On a modal it dismisses the modal first. Avoid allowing Back to silently discard committed or in-progress game state.
- Locked buttons (Research, planets 3–5) remain visible. On tap, **play a negative UI sound**; do not navigate. Do not add fictional unlock requirements or explanatory requirement text.
- Respect the SFX setting when playing the negative sound.
- Continue, New Game and Reset Profile are disabled placeholders and must not navigate, mutate state or open confirmations. Keep Main Menu reachable without invoking these actions. Destructive profile confirmations are deferred with those actions.

## Navigation flow

```text
Title
  ├─ Continue → disabled (deferred)
  ├─ New Game → disabled (deferred)
  ├─ Non-destructive entry → Main Menu (existing session)
  └─ Options

Main Menu
  ├─ Campaign
  │   ├─ Planet 1 / Planet 2
  │   │   └─ Planet X: Mission list
  │   │       └─ Mission X: mission + army details
  │   │           ├─ Deploy → existing 3D deployment → battle
  │   │           │   └─ existing Battle Results
  │   │           │       ├─ Retry → existing retry flow
  │   │           │       └─ Continue → next mission, or Campaign Victory after final mission
  │   │           └─ Squad Management → separate 3D scene → return to Mission X
  │   └─ Planets 3–5 → locked feedback sound, no navigation
  ├─ Squad Management → separate 3D scene → return to Main Menu
  ├─ Armory
  │   ├─ Command Abilities → one-time unlocks
  │   └─ Soldiers → recruit new soldiers
  └─ Research → locked feedback sound, no navigation

Options
  ├─ Audio → SFX, Music
  ├─ Controls → supported control schemes
  └─ Reset Profile → disabled (deferred)
```

The **Options** screen is reachable from Title and should return to its caller. The existing in-battle menu should remain capable of reaching whichever settings/actions it already supports, subject to current game rules.

## Progression and data rules

- **One army follows the player across missions and across planetary campaigns within the session.** Reload resets progression. Squad Management and the Armory must operate on the same underlying roster, currency, equipment, and progression data—not copied per-screen state.
- A fresh session grants 100 level-1 rifle soldiers and the existing starting credits. Campaign starts never grant or top up soldiers. Reuse `recruitSoldiers`, `recruitPrice`, `FrontendController.recruit`, and the configured recruitment price/batches for additional soldiers; preserve current validation and empty-army campaign-start rejection.
- Preserve the previous design: a mission can be retried repeatedly; **only accepting a result commits** the survivors, losses, purchases, and resources for progression. Never accidentally mutate the committed profile while previewing a retry.
- Preserve existing level ordering and availability rules. Do not accidentally make completed missions replayable after their results were accepted unless the game already explicitly supports this.
- On accepting the **final mission** result, carry the committed army forward, apply the existing rank-up and unlock rules exactly once, show Campaign Victory, then return to the campaign/planet flow.
- Campaign Victory summarizes campaign totals for kills and casualties, the new item unlocked (when one exists), and each surviving soldier's rank increase. The exact existing soldier progression field (rank / AI version) must be verified in code; do not invent another progression track.
- Command Abilities are **permanent one-time unlocks** (not consumable inventory). Show unlocked/locked and affordability state; disable repeat purchase.
- Keep `memoryCampaignStorage()` and current reset-on-reload behavior. Do not add durable progression storage or save slots in this refactor.
- Preserve existing audio/control preference persistence separately. Reset Profile behavior is deferred.

## Architecture refactor

### Phase 0 — Repository audit (mandatory first step)

Inspect the current source, routes/screens, navigation transitions, rendering stack, game-state services, save/profile lifecycle, audio system, control-scheme enumeration, squad management handoff, deploy integration, and Battle Results / campaign completion flow. Determine which prior UI/frontend separation already exists and reuse it. Record concrete files, current responsibilities, and minimal changes needed. **Do not assume the separation is complete based on design documents.**

**Completed:** See [Phase 0 repository audit and file-level refactor map](pluto-battle-ui-refactor-audit.md) for source findings, existing integration boundaries, follow-up scope changes, and baseline checks.

### Phase 1 — Single navigation and screen lifecycle

**Completed:** See [Phase 1 implementation and checks](pluto-battle-ui-phase-1.md). Typed route context, caller history, modal-first Back, guarded session callbacks, presenter state/actions and teardown are implemented beneath the existing presentations. New layouts and visible shared Back controls remain in phases 2–3.

- Define a small set of stable screen identifiers and typed navigation parameters (e.g. `planetId`, `missionId`, `returnTo`).
- Provide consistent `open`, `back`, `close/modal`, mount/unmount, and return-to-caller behavior.
- Centralize Back handling across 2D views and 3D scene adapters; do not duplicate Back behavior in every screen.
- Define a presenter-independent screen state/actions interface: renderers read data and dispatch domain actions; they do not write profile state directly.
- Keep the system simple; avoid creating a generic plugin system or speculative 3D rendering abstraction.

### Phase 2 — Reusable 2D presentation layer

- Use image backgrounds/illustrations as *visual assets*; real HTML/CSS buttons, text, labels, status, and dynamic data sit above them.
- Add reusable menu shell, button, locked-option feedback, scrollable selection, confirmation modal, screen heading, and Back control.
- Support safe areas, touch targets, portrait layout, small screens, and desktop testing. Avoid loading expensive 3D content for static menus.
- Keep the screen-specific visual assets replaceable without changing domain logic.

### Phase 3 — Migrate 2D screens

Suggested order: Title → Main Menu → Campaign → Planet → Mission → Armory → Command Abilities → Soldiers → Options → Audio → Controls. Preserve deep links/return destinations when appropriate. Have navigation and screen state tests accompany migrations.

### Phase 4 — Existing 3D integration

- Wrap **Deploy** with the shared navigation/lifecycle interface; do not rewrite gameplay deployment.
- Integrate **Squad Management** when the other agent's scene is ready. Define and agree on input (`roster`, selected/return context, callbacks) and exit behavior before merging.
- Ensure the in-game Back control works with or deliberately delegates to the existing in-battle menu; don't make battle progress disappear on a generic Back press.

### Phase 5 — Completion + menu polish

- Create 2D **Campaign Victory**, triggered only after the final mission result is accepted. Display unlocked item, kills/casualties, surviving soldier rank-ups, and a clear Continue/Return action.
- Second-pass visual/usability polish of the **existing in-battle menu**; preserve its working actions and confirm pause/withdraw semantics before editing.
- Preserve **Battle Results** unchanged, except any absolutely necessary integration at its existing exit callback; avoid UI redesign.

### Phase 6 — Clean up and verify

- Remove dead routes, duplicate wrappers, unused old menu assets, stale game-state adapters, and redundant event handlers **after** migrating and testing.
- Verify that 2D screens and future 3D screens could use the same state/actions without touching domain logic.
- Document how to replace any specific 2D screen with a 3D scene, including data inputs, commands, navigation, and teardown.

## Acceptance tests

1. Continue, New Game and Reset Profile remain visible but disabled; Main Menu remains reachable without invoking them.
2. Reload resets campaign/army/economy to a fresh session with 100 soldiers and existing starting credits; audio/control preferences retain their existing persistence behavior. Starting or abandoning another campaign grants no additional soldiers.
3. Research and Planets 3–5 → negative SFX (when SFX enabled) and no navigation/state mutation.
4. Back works throughout 2D menus and returns correctly from Squad Management and Deploy; options return to caller.
5. Campaign/Planet/Mission displays correct availability, live mission details, and current army data.
6. Soldier recruitment updates persistent army; Command Ability purchase unlocks once, persists, and cannot be purchased again.
7. Music and SFX toggles persist; control scheme selection matches actual implemented schemes and persists.
8. Mission retry does not commit attempt changes; accepted results do commit exactly once.
9. Existing Battle Results is visually/behaviorally unchanged.
10. Final mission acceptance displays Campaign Victory with correct totals, newly unlocked item, and surviving-soldier rank-ups applied once.
11. After campaign victory, the same persistent army and funds remain available for the next campaign.
12. Repeated navigation does not leak Three.js scenes, event listeners, sound instances, or stale selection state.

## Dependencies / implementation cautions

- **Squad Management 3D** is being built by another agent; coordinate an integration contract, do not modify that implementation independently.
- **Deploy 3D** and **Battle Results** already exist; treat them as stable dependencies.
- **Soldier recruitment** is implemented separately. Reuse its domain/controller command and settings; migrate only its presentation/navigation. Current defaults are 10 credits per soldier and batches of 1 or 10, with `GameSettings.recruitPrice` able to override the price.
- **In-battle menu** exists; preserve working behavior and polish in a scoped pass.
- Verify source-of-truth campaign completion/unlock and soldier progression logic before wiring Campaign Victory.
- Verify the exact control scheme names and behaviors from the game; examples in the request may not be exhaustive.

## Out of scope

- Building 3D replacements for menus.
- Reimplementing Battle Results, Deploy, or Squad Management.
- Adding a Research screen or Research mechanics.
- Adding unlock requirements for locked planets or Research.
- Changing battle simulation, campaign economy, or soldier progression rules.
- Durable campaign saves, save slots, Continue/New Game/Reset Profile actions and their confirmation flows.

## Delivery sequence

1. Produce repository audit and file-level refactor map.
2. Agree screen/action interfaces with the Squad Management agent.
3. Implement navigation shell and reusable 2D elements.
4. Migrate menus incrementally, preserving state and validating each screen.
5. Integrate 3D scenes, Campaign Victory, and polish in-battle menu.
6. Test end-to-end, delete obsolete code, and document future 3D replacement.

**No implementation work is authorized by this plan itself.**
