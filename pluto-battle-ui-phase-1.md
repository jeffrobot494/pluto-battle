# Phase 1 — shared navigation and screen lifecycle

Implemented against the current working tree. Phase 2 presentation components and phase 3 screen migrations remain pending. Recruitment, squad editing, reset-on-reload, and Battle Results presentation are preserved.

## Navigation contract

`src/frontend-navigation.ts` is the DOM-free application route/caller stack. `src/navigation.ts` remains battlefield pathfinding.

Supported routes are `home`, `campaign`, `planet { planetId }`, `mission-details { planetId, missionId }`, `armory`, `squads { selectedId? }`, and `simulator { selectedId? }`. Owned session transitions add `deploy`, `battle`, `results` with planet/mission IDs, and `victory { planetId }`. Callers are stack entries, rather than a renderer-supplied string destination.

The current `home` presentation still combines the old title/main menu surface. Planet and Mission Details route context currently projects onto the existing campaign presentation. The later Title/Main, Options/Audio/Controls and Armory child-screen migrations will add their actual screens to this same typed route union; phase 1 does not create blank or misleading placeholder destinations for unimplemented views.

- `FrontendController.open(route)` validates available planet/current mission context and opens a destination. `navigate(destination)` remains the compatibility adapter used by existing buttons.
- `back()` dismisses registered/native modals first, delegates deployment/battle input and menu handling to the scene, blocks results navigation, or restores the actual caller. Root Back does nothing. Victory returns to campaign selection without reapplying rewards.
- `registerModal(dismiss)` returns an unregister callback. `closeModal()` dismisses the top registered/native modal without navigating. Registrations are scoped to the route lifetime and dismissed on teardown.
- `remember({ scrollTop, selectedId })` stores presentation context on the current stack entry without writing the campaign or rerendering. Entries and view context are immutable snapshots. DOM menus restore scroll and the 3D campaign view restores selection; a return from a scene retains its caller's IDs and context.
- `state.navigation.generation` changes on route transitions, not busy/error renders. Session callbacks capture a generation or attempt identity so closed/replaced sessions cannot navigate or publish results. Repeated opening of the same route does not remount it.

Accepted progression resets obsolete attempt history. Abandonment clears obsolete campaign routes. Invalid historical mission contexts are skipped when returning. Continue/New Game/Reset actions remain outside the implemented route/action API.

## Presenter and lifecycle contract

`FrontendPresenter`/`FrontendActions` in `src/frontend-controller.ts` expose state and commands without exposing storage or renderer implementation. Both existing menu presenters and shared menu projections now depend on this interface. Profile state exposed to presenters is a cloned, recursively frozen snapshot cached per save revision; commands continue to commit through the existing controller/store.

`FrontendSessions` remains the small browser integration boundary: asynchronous mission/squad/simulator mounts, `close()`, optional `closeModal()`, and optional `requestBack()` for protected session Back. `frontend.ts` owns the mounted disposer and import-generation checks. Disposal is idempotent; controller listeners and old callbacks stop affecting navigation after disposal.

The existing squad management contract is preserved, including its read/change/duplicate-preview commands. This phase wraps its current session callback and pending writes; it does not independently edit the squad scene or its assets.

### Squad integration follow-up

The squad adapter now passes `SquadSessionContext`: an initial `SquadViewContext` and a generation-guarded `remember` callback. Context stores the focused squad ID, whole-army/squad view, subpage, selected soldier IDs, equipment item and catalog page. Caller entries retain their own context; fresh squad opens reuse the last session context unless an explicit `selectedId` is supplied. Removed squads fall back to Unassigned, and restored selections drop soldiers no longer in that squad.

`SquadScreenState` owns the DOM-free subpage state and Back policy. The hangar mount's callable disposer exposes `back(): boolean`; `true` consumes Back within the screen (including pending writes/errors and draft cancellation), while `false` lets the shared router return to its caller. Both inline Back/Cancel controls and Escape use this policy. Rename-input Escape cancels the edit rather than being ignored. Cancelling a fresh assembly uses the existing delete command; backing out of additions to an existing squad preserves committed additions.

Squad mount/read/change inputs are frozen snapshots derived from the same revision-cached frontend profile snapshot. Hangar army types are read-only, preview results are detached and frozen, and all squad/equipment mutations still go through the existing domain commands and store commits. Scene rendering, assets and game rules are unchanged.

`tests/squad-screen-state.test.ts` and the added controller cases cover snapshot isolation, context restoration, stale callbacks, deleted squads and the Back policy. `npm run test:squad-navigation:browser` exercises the integrated behavior at phone and desktop sizes without generating screenshots.

#### Follow-up checks — domain and lifecycle

Full `npm test`: **346/346 passed**. The focused squad/navigation suite passed **43/43**, and the final five state-policy cases also passed after preserving the original largest-formation default for first visits.

#### Follow-up checks — browser and build

`node scripts/squad-navigation-smoke.mjs` passed at **320×568** and **1280×800**, covering fresh draft cancellation before/after choosing a leader, additions to existing squads, equipment selection and purchase, membership Back, delete/rename cancellation, and restored focus/view mode. TypeScript and the production Vite build passed using installed entrypoints.

Deployment remains a phase of the existing mission mount. The mount's callable disposer now exposes `back()`, reusing the same aiming/diagnostics/menu priority as Escape. The browser delegates Escape through the controller; native modals close before the scene receives it. This is in-app navigation, without URL/browser-history routing.

The mission menu waits for `DeployPhase.flush()` before invoking its existing leave callback. The controller also waits for pending checkpoint/squad writes before changing screens. A failed pending write keeps the current screen mounted with an error. Battle/result Back never accepts a result or silently abandons it. Explicit Return from the existing battle menu retains its established discard-attempt behavior.

## Adding a later 2D or 3D screen

1. Add the typed route and its read-only projection to this controller boundary; put authoritative mutations in a domain command/store commit.
2. For DOM presentation, render from state and call the same actions; save scroll/selection with `remember`. For a 3D screen, add a session adapter with one mount/disposer and a guarded callback to `back()`.
3. Keep current-route identity separate from busy/error publications. Tear down scene frames/listeners/resources through the adapter's disposer. Register modal dismissal with the shared API or use native dialogs in the frontend root.
4. Preserve the caller entry on open and restore it on Back. Do not implement a second return-destination switch in the new renderer.

The visible reusable Back button and new menu shell are phase 2 work. Existing buttons, squad Back and Escape already use the new flow; this phase makes no visual redesign.

## Checks — domain and lifecycle

The isolated commit was additionally checked against the Git index, excluding the concurrent squad feature: TypeScript and **19/19 navigation/controller tests passed**. Squad command adapters and their feature-specific test remain in the working tree with that feature. The broader working-tree results below include that integration.

- Full `npm test`: **328/328 passed** during implementation.
- Final focused navigation/controller suite: **20/20 passed**, covering nested caller restoration, modal priority, root behavior, immutable snapshots, invalid routes, stale scene callbacks, idempotent teardown, pending checkpoint writes/failures, battle/results protection, and existing retry/acceptance/save-reconciliation behavior.
- Follow-up with the latest squad-management tests: **26/26 passed**. Concurrent squad equipment commands were retained in the adapter; their union is narrowed by its equipment payload before invoking the existing domain handler. Final TypeScript check passed after this integration adjustment.

```sh
node --experimental-strip-types --no-warnings --test tests/frontend-controller.test.ts tests/frontend-navigation.test.ts
```

## Checks — browser integration

`node scripts/frontend-navigation-smoke.mjs` passed at **320×568** and **1280×800**. It uses actual deployment taps, exit/reentry, battle menu delegation, modal-first Escape, caller/scroll restoration, protected results and retry. It creates no screenshots. It is also available as `npm run test:navigation:browser`.

## Checks — build

TypeScript and the production Vite build passed using installed entrypoints:

```sh
node node_modules/typescript/bin/tsc --noEmit
node node_modules/vite/bin/vite.js build
```

The environment's npm executable shims did not resolve `tsc` for `npm run build`; the same installed compiler/build tools were run directly. Headless Chromium required the normal sandbox escalation to launch. No dependency installs or changes to build tooling were needed.
