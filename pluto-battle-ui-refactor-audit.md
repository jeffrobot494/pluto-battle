# Pluto Battle UI refactor — Phase 0 repository audit

Date: 2026-11-23. Phase 0 complete. This document audits the current working tree, including the uncommitted squad-hangar integration. No runtime implementation or visual changes were made for this audit. Phases 1–6 remain unimplemented by this task.

Plan: [Menu simplification and navigation refactor](pluto-battle-ui-refactor-plan.md).

## Follow-up — recruitment completed and profile scope deferred

The original audit below records the phase-0 snapshot. This follow-up supersedes its missing-recruitment finding, campaign top-up rules, durable-profile recommendation and corresponding implementation prerequisites. The plan is the current source for scope.

- Keep `memoryCampaignStorage()` and reset-on-reload. Continue, New Game and Reset Profile are visible disabled placeholders; do not implement durable progression, save slots or destructive confirmations. Preserve existing settings persistence and a non-destructive entry to Main Menu.
- Verified `initialCampaign(settings)` now grants 100 level-1 rifle soldiers and 100 starting credits. `beginCampaign` never tops up the army and rejects an empty army.
- `src/armory.ts` supplies `RECRUIT_PRICE = 10`, batches `[1, 10]`, and the `GameSettings.recruitPrice` override. `recruitPrice` validates positive integral count, army limit and affordability; `recruitSoldiers` adds fresh IDs, deducts credits, leaves recruits unassigned and tracks spending during an active campaign.
- `FrontendController.recruit(count)` commits purchases from Armory. `frontend-menu.ts` projects recruitment data; both `placeholder-frontend.ts` and `ship.ts` dispatch to the same command. Later Soldiers-screen migration must reuse this path.
- Squad work has also advanced since the original snapshot: `src/squad-management.ts` now provides a read/change/duplicate-preview contract, and controller tests cover closed/stale squad commands. Recheck the latest contract with its owner before integrating; the old viewer-only description below is historical.

### Checks — recruitment integration

Passed 35/35 tests: `node --experimental-strip-types --no-warnings --test tests/campaign.test.ts tests/frontend-controller.test.ts tests/game-settings.test.ts tests/squad-management.test.ts`. This includes the initial grant, no campaign gifts, empty-army rejection, recruitment prices/limits, carrying recruits into another campaign and Armory command restrictions. No runtime or visual changes were made in this follow-up.

## Findings that determine the implementation

1. **Reuse the existing frontend separation.** `FrontendController` already owns flow and campaign writes; both menu presentations use it. Extend this controller and its browser session adapters instead of adding a second router or another campaign service.
2. **Campaign persistence currently ends at reload.** `mountFrontend` explicitly opens `memoryCampaignStorage()`. The army persists between missions and planets within that frontend instance, not between visits. README and browser tests confirm this is intentional existing behavior. Continue/New Game/Reset cannot be implemented honestly as button changes alone.
3. **Navigation is centralized only in part.** Current screen IDs conflate planet selection and mission lists, and deployment and battle. There is no history stack, typed planet/mission route context, saved scroll state, or shared Back/modal policy.
4. **Deployment and Battle Results already have working boundaries.** Preserve `mountMissionBattle`, `DeployPhase`, `MissionAttempt`, and `reportView`. Adapt navigation at existing callbacks rather than rebuilding them.
5. **Campaign Victory already exists.** Extend the existing view and accepted-result summary; do not introduce a competing completion flow. It lacks campaign kill totals and individual rank changes, and lists all campaign rewards rather than only newly unlocked rewards.
6. **The squad scene is already connected in this working tree.** Its current interface is a roster viewer with Back and view-mode controls. Squad mutation helpers exist, but the scene does not expose editing actions. Treat it as the separate deliverable and agree extensions with its owner.
7. **Paid soldier recruitment is missing.** Campaign start automatically tops the army up to the campaign minimum with rifle-equipped level-1 soldiers. There is no campaign recruitment command or recruit price to reuse. Do not borrow the sandbox roster or invent a price.

## Source and responsibility map

| Files | Current responsibility | Minimal later change |
| --- | --- | --- |
| `index.html`, `src/app.ts` | Entrypoint; initializes settings/audio; default button frontend, `?frontend=3d` alternate; development/browser-test sandbox routes | Keep one entrypoint and existing developer routes; mount the expanded frontend here indirectly |
| `src/frontend-controller.ts` | Screen state, subscriptions, busy/error handling, navigation, campaign selection, deployment checkpoint callbacks, retry/acceptance, unlock/abandon actions | Extend screen IDs/context, caller stack, shared Back policy and domain commands; keep save writes here |
| `src/frontend.ts` | Opens store; chooses presentation; lazy-loads mission/simulator/hangar sessions; owns their disposal and generation checks; renders results/victory | Inject a durable storage adapter; extend route visibility and session adapters; retain result overlay integration |
| `src/frontend-menu.ts` | Read-only campaign menu projection, ability HTML, abandon confirmation | Split screen data from generated HTML as screens migrate; reuse availability and prices |
| `src/placeholder-frontend.ts`, `.css` | Default DOM menus, action delegation, busy/error/focus rendering | Evolve into reusable 2D shell and the requested screens |
| `src/ship.ts`, `src/ship-scene.ts`, `src/ship-holograms.ts`, `src/ship-bridge.ts`, `src/ship.css` | Alternate 3D menu presentation; local focus/selection, scene suspend/resume/dispose | Retain until migration verifies replacement; avoid moving domain logic into scenes |
| `src/start-screen.ts`, `src/start-scene.ts`, `src/start-table.ts`, `src/start-battle.ts`, `src/start-screen.css` | Alternate frontend's animated 3D start scene and live destination buttons | Replace only in the planned presentation migration; these are not separate profile/navigation services |
| `src/campaign.ts` | Authoritative campaign save, initial credits, minimum-army top-up, availability, placement, ability unlocks, accepted-result progression, squads | Reuse pure transitions; add explicit profile/recruitment operations only when their rules are settled |
| `src/campaign-storage.ts` | Storage interface, memory adapter, decoding/content validation, compare-and-swap commits and uncertain-write reconciliation | Add durable single-profile adapter; preserve revision/operation/conflict guarantees |
| `src/settings-store.ts`, `src/rundot-storage.ts` | Synchronous preference cache; standalone localStorage and RUN appStorage adapters | Keep separate from progression; register any new audio preference keys |
| `src/content-library.ts`, `content/library.json`, `content/game-settings.json`, `content/tuning-defaults.json` | Bundled authored missions/campaigns, ranks, AI, prices, controls, tuning | Derive menu facts from these; do not hard-code missions or new game rules in views |
| `src/mission-battle.ts` | Deployment-to-battle session, renderer/input/audio ownership, pause/menu, result overlay and finish callback | Navigation adapter and deliberate Back delegation; preserve simulation and result presentation |
| `src/mission-deploy.ts` | Existing deployment preview, plan editing, ordered asynchronous saves, launch | Keep existing placement/launch behavior; coordinate exit with pending plan saves |
| `src/mission.ts`, `src/mission-attempt.ts` | Army/result types, mission preparation/deployment, isolated battle accounting and result construction | Preserve; route/UI work must not mutate committed army records |
| `src/campaign-views.ts`, `src/mission.css` | Existing Battle Results HTML and Campaign Victory HTML/styles | Keep `reportView` unchanged; extend `victoryView` separately |
| `src/squad-hangar.ts`, `src/squad-hangar-scene.ts`, `src/squad-hangar-layout.ts`, `src/squad-hangar.css` | Lazy 3D roster viewer and teardown; receives actual campaign soldiers and squads | Coordinate interface extensions with owner; wrap existing mount rather than rebuilding |
| `src/squads.ts` | Squad validation, membership commands, casualty reconciliation | Route future edit commands through `changeSquads` and store commits |
| `src/audio-runtime.ts`, `src/audio-controls.ts`, `src/audio-preferences.ts`, `src/audio.ts`, `src/audio-synthesis.ts`, `src/music.ts` | App audio lifecycle, global mute/per-channel volumes, battle cues, music contexts | Add independent SFX/Music preference semantics and a reusable negative menu cue |
| `src/game-settings.ts`, `src/platform.ts`, `src/battle-input.ts` | Supported control styles, platform detection and gestures | Reuse exact enumeration and per-platform preference keys |
| `src/progression.ts`, `src/soldiers.ts`, `src/soldiers-panel.ts`, `src/main.ts` | Rank rules; separate sandbox roster/preferences and sandbox UI | Reuse rank/name utilities where appropriate; never substitute sandbox roster for campaign army |

`src/navigation.ts` is terrain pathfinding, not application navigation. Do not replace or overload it with screen routing.

## Current routes, transitions and presentation

Current controller screens are `home | campaign | armory | squads | simulator | mission | results | victory`. Destinations exposed in both frontends are Campaign, Armory, Squads and Simulator.

```text
home → campaign (planet choices when no active run; mission list otherwise)
     → armory (activated abilities)
     → squads (existing 3D roster viewer)
     → simulator (paused sandbox with campaign unlocks)
campaign → selectCampaign → beginCampaign commit → campaign mission list
campaign → ready mission → mission (3D deployment, then battle)
mission → results → Retry → new attempt from saved checkpoint
                  → Continue [winning non-final result] → commit → armory
                  → Accept victory [winning final result] → commit → victory
victory → campaign
```

- Only the current mission is Ready. Earlier accepted missions are Completed, later missions Locked; both are disabled. Completed campaigns cannot be selected again. Starting another campaign while one is active is rejected.
- Shipped content has two published campaigns: Zenovia IV (4 missions, minimum 100 soldiers, sniper reward) and Sectoid Prime (3 missions, minimum 200 soldiers, rocket reward). Neither requires the other to be completed. Planets 3–5 and Research have no current entries or unlock rules.
- There is no distinct Title/Continue/New Game screen, Main Menu route, Planet route, Mission Details route, Soldiers screen, or Options/Audio/Controls menu hierarchy.
- The default frontend uses DOM/CSS menus without mounting a Three.js scene. The alternate frontend uses Three.js plus live DOM buttons. Domain imports still include mission preparation/rendering dependencies, so scene-free menus do not establish a fully lightweight dependency graph.
- `FrontendView.render/dispose` and `FrontendSessions.close` already form a useful small lifecycle boundary. Use those instead of a generic renderer/plugin framework.
- Squad Back captures a coarse caller (`home`, `armory`, or `campaign`); simulator Back captures `armory` or `campaign`. Mission leave always goes to `campaign`. These are callbacks, not a stack of caller routes.
- No browser history integration, modal registry, or shared Escape/Back dispatcher exists in these frontend files. Native dialogs supply their own dismissal behavior. Menu rerenders replace markup; focus preservation is partial and scroll/selection restoration is not a shared contract.

## Profile, army and transaction rules verified in source

- There is one `CampaignSave` per frontend instance, version 1: army/credits, squads, equipment unlocks, ability unlocks, completed campaigns, active run, counters, revision/operation, and optional victory summaries. There are no save slots or durable campaign adapter in the current app path.
- Fresh state has **100 credits and an empty army**. `beginCampaign` preserves existing soldiers, equipment and credits, and adds only enough level-1 rifle soldiers to meet the chosen campaign minimum. Authored opening credits/equipment do not replace the player's carried army.
- Placement is saved before a result is accepted. `DeployPhase` queues the latest plan, serializes saves and waits before launching. These placement commits are distinct from accepting battle losses/purchases/resources.
- `MissionAttempt` tracks charges/refunds, kills, losses, reserves, evacuated soldiers, trucks and remaining inventory in the attempt. `finish()` produces a result without committing it to the profile. It does not promote campaign soldiers each mission.
- `retryMission` rebuilds an attempt from the committed army and a cloned placement plan. Revision checks reject stale plan writes and stale result acceptance. The controller ignores stale finish callbacks using attempt identity.
- `acceptMission` requires a Plutonian win and the matching active run/index. It copies result army/resources, reconciles squads and advances the mission. Non-final acceptance currently opens Armory, not the next mission automatically.
- Final acceptance records completion, unions equipment rewards, promotes **every surviving carried soldier** by one `level` up to `rankCap(settings)`, records aggregate promotion count, and clears the active run. The same army, credits, abilities, equipment and squads remain for the next campaign.
- `MissionSoldier.level` is the existing progression field; it maps through `settings.ranks` to a named rank, AI profile and stat grants. There is no separate saved AI-version progression track. The older `missionResult` helper in `mission.ts` does promote battle survivors, but live campaign sessions use `MissionAttempt.finish`; do not wire the older helper into the refactor.
- Store commits use revision/operation metadata and compare-and-swap. The acceptance operation ID is stable across an uncertain-write retry. Keep that path intact; do not perform rewards or rank-ups as a separate navigation side effect.
- `abandonCampaign` clears only the active run; army, credits, squads, unlocks and completed campaigns remain. Its confirmation is not a New Game/Reset confirmation and should not be repurposed without changing its text and action.
- `CampaignStore.save` and session army inputs are mutable references despite the intended read-only presentation boundary. Existing views do not need to write them; future interfaces should make that boundary explicit and dispatch commands to the controller.

### Continue, New Game and Reset implications

Reuse `CampaignStorage`/`CampaignStore` for a durable **single profile**. Do not use the sandbox's saved soldier pool and do not invent slots. Standalone and hosted storage adapters must keep commit/conflict handling, report unavailable/corrupt/content-incompatible saves, and distinguish absent progress from a default initialized profile. RUN settings' fire-and-forget writer alone is not an equivalent transactional campaign adapter.

Continue can derive the appropriate menu from `save.run`/completion state; unaccepted battle attempts are currently not saved. New Game and Reset need explicit atomic profile replacement and clear confirmations describing army, credits, squads, campaign progress, equipment and ability unlocks. Existing source has no profile reset policy. Retaining audio/control preferences is consistent with their separate store and remains the plan's default proposal, not a discovered reset behavior. Guard reset/navigation against active writes and attempts.

## Audio and controls

- Audio preferences already persist a global mute boolean and volumes for weapon firing, both hit/death pairs, fireworks and music. Global mute affects music and effects. Music can independently be silenced by volume zero, but there is no independent SFX-enabled preference.
- Global audio controls mount once on the document body and also inside the battle modal. Reuse their preference source and subscription lifecycle. Add independent toggles without overwriting individual effect volumes or duplicating music state.
- No negative UI sound ID or menu-feedback player exists. `BattleAudio.cue` is a battle-instance API; static menus should not need a battle session to play locked feedback. Add a small shared cue facility respecting SFX mute, browser audio unlock and disposal. Locked entries need tap handling; a natively disabled button cannot deliver the required sound.
- Exact supported controls from `CONTROL_STYLE_OPTIONS`: **Tap to Hold** (`tap-to-hold`), **Tap to Scale** (`tap-to-scale`), **Just Tap** (`just-tap`). Preferences are separate for mobile and desktop using `CONTROL_STYLE_KEYS`; effective defaults come from bundled `GAME_SETTINGS` (factory defaults are mobile Scale, desktop Hold).
- `frontend.ts` reads the platform preference when mounting a mission and persists battle-menu changes. The new Controls screen should use the same keys, validator and labels.

## 3D handoff and lifecycle contract

The current squad contract is `mountSquadHangar(host, army: HangarArmy, back) → dispose`, where `HangarArmy` contains the actual `MissionSoldier[]` and `SquadRecord[]`. The controller provides its current store arrays. Scene loading has abort/dispose handling, and reopening receives current roster/ranks/inventories. Its only live actions are Back and squad/whole-army view selection. `makeHangarPreview` is a helper, not the live campaign input.

Proposed integration contract for later agreement with the scene owner:

- Keep the mount/dispose shape; provide read-only authoritative army/squad data and route-selected squad context separately from the return destination.
- Supply a shared Back callback resolving the exact calling Main Menu or Mission Details route, including mission/planet/selection/scroll state.
- If editing is delivered, dispatch typed `SquadChange` commands through the controller → `changeSquads` → store commit; publish fresh state only after success. Do not copy inventories, assign new soldier identities, or let scene code write saves.
- Dispose pending asset work, listeners, frames and GPU resources on exit; reject callbacks from replaced sessions. Existing mission generation checks and hangar abort handling are reusable, but coarse return callbacks need route/session validity guards.

This is a proposed contract, not an agreement with another agent. This audit did not modify or independently rebuild the squad deliverable.

Deployment is an internal phase of `mountMissionBattle`, not a separate mountable frontend screen. The existing adapter already supplies army, level/settings/tuning, plan, rules, savePlan/start/failure/leave/finish callbacks. Keep that combined session and expose deploy/battle lifecycle state to the shared Back policy only as necessary.

### Battle menu and exit semantics

`mission-battle.ts` owns a native dialog with Resume, supported control styles, audio controls, and Return to menu/ship. Opening it resets aiming and pauses combat; closing resumes. The pause button alone toggles pause. Escape clears aiming or diagnostics before opening the menu. Deployment has no visible persistent Back control; Escape opens its menu. Leaving invokes the existing callback immediately, discarding the unaccepted attempt and keeping the committed checkpoint. There is no withdraw/accept-loss command or leave confirmation in this path. Preserve these facts when defining deliberate battle Back behavior; generic navigation must not silently exit a running attempt. Coordinate deployment exit with pending plan writes rather than adding another competing save queue.

## Completion and Battle Results

`reportView` provides the existing credits/soldiers accordions, equipment and soldier reports, Retry, and winning Continue/Accept victory actions. `frontend.ts` binds those to the controller on the overlay returned by the mission session. Keep that HTML/CSS/behavior unchanged except required exit integration.

`victoryView` already shows rewards, levels won, survivors, casualties, promotion count, earnings/spending and carried credits. To meet the plan, minimally extend the **accepted completion payload** with:

- Campaign kills, derived from `accepted[].defeated` (casualties already derive from `accepted[].casualties`).
- Newly unlocked rewards, computed against pre-acceptance `save.equipment`, rather than displaying every campaign reward as new.
- Each survivor's ID/name and before/after `level`, using the actual capped promotion and rank names. Rank-capped soldiers must not be reported as increased.

Calculate this as part of the same acceptance transition; never apply promotion again when rendering or entering the victory route. Existing stored victory records contain aggregates only, so durable resume of individual promotion details would need an explicit summary-schema decision.

## Missing rules to resolve before dependent implementation

| Question | Repository evidence | Safe next step |
| --- | --- | --- |
| Recruitment price, limits and availability | No paid campaign recruitment API or price; campaign-start top-up is free | Obtain the intended economy rule before implementing Soldiers purchases; keep existing top-up unchanged |
| Reset preference policy | No profile reset implementation; settings are separate | Use the plan's retain-settings proposal when confirmed; do not clear all app storage |
| Continue destination and interrupted victory | Only active run/progress saved by the model; report/victory route state is transient | Define resume mapping and whether completion summaries must reopen; never recommit results |
| Squadron editing scope/selected context | Viewer mount exists; domain edit helpers exist without frontend actions | Agree scene contract before adding controls or merging edits |
| Simulator destination | Existing exposed screen; omitted from new confirmed menu table | Preserve developer access; decide its player-facing placement during menu migration |

These do not block phase 1 route/lifecycle work; they block only the dependent purchase/profile/completion behavior.

## Minimal sequence from this audit

1. Extend `FrontendController` with stable screen IDs, typed route context and caller history; keep campaign/store authorities. Separate Title/Main, Campaign/Planet/Mission Details, and Deploy/Battle policy without rewriting the battle session. Add centralized modal-first Back dispatch, state restoration, and stale-session callback guards.
2. Keep the existing view/session interfaces, add read-only screen projections and controller commands, and define the squad adapter extension with its owner. Add route/Back tests alongside these changes.
3. Build reusable DOM menu shell, live buttons, heading, persistent Back, confirmation dialog and scroll restoration on the placeholder frontend. Preserve safe-area behavior in standalone/RUN hosts. Audit imports separately if reducing static-menu bundle cost.
4. Implement durable single-profile storage and lifecycle actions before wiring Continue/New Game/Reset. Retain settings separately and preserve compare-and-swap/uncertain-write semantics.
5. Migrate requested menus in the plan's order. Reuse existing availability, content, unlock prices and rank data; add the missing recruitment rule only after resolution. Add negative feedback and independent audio settings through shared audio services.
6. Integrate existing 3D sessions, extend the existing completion summary/view and polish the battle menu in their scoped phases. Remove legacy routes/assets only after migrated behavior passes checks.

## Checks — domain and controller baseline

Passed **46/46 tests** on 2026-11-23:

```sh
node --experimental-strip-types --no-warnings --test tests/frontend-controller.test.ts tests/campaign.test.ts tests/game-settings.test.ts tests/audio-preferences.test.ts tests/squads.test.ts tests/squad-hangar.test.ts tests/progression.test.ts
```

Coverage includes session return callbacks, campaign army identity, retry checkpoints, duplicate acceptance, uncertain-save recovery, stale writes, unlock prices, cross-campaign squad persistence, rank caps, audio settings and exact control settings. These are baseline checks of the current tree, not proof of the future acceptance tests.

## Checks — build baseline

`npm run build` passed (TypeScript plus production Vite build) on 2026-11-23.

## Checks — browser coverage inventory

Inspected existing `scripts/frontend-smoke.mjs`, `scripts/campaign-smoke.mjs`, and `scripts/planet-selection-smoke.mjs`. They cover default DOM menus, responsive/keyboard paths, alternate 3D selection, deployment/results/retry, carried unlocks, session-only reload behavior and hosted layout/storage assumptions. `scripts/squad-hangar-smoke.mjs`, audio/music browser scripts and their tests provide further integration checks for later phases.

No browser scripts or new screenshots were run for this source-only audit; no visual appearance, live touch behavior, GPU cleanup or leak-free repeated navigation claim is made. Future persistence changes must deliberately update existing tests that assert reset-on-reload rather than treating those assertions as accidental failures.

## Working tree scope

Existing modifications to campaign/controller/frontend/ship/start files and tests, plus untracked squad code/assets/prototypes, were present before the audit and left untouched. This task adds this audit and updates the plan's phase-0 status only. Future art/UI/screenshot work must follow `AGENTS.md` and the visual-reference skill, including opening the relevant references before changing visuals.
