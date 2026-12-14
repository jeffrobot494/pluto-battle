# Plutonian Tactics | From Pluto to planet capture

**Implementation handoff · Revision 2 · 13 December 2026 · Pluto Battle**

> **For the implementing agent**  
> Orchestrate and implement the complete playtest update in the existing game. Start with §1, then follow the work order in §2. Use parallel agents and isolated branches where available. Own integration, protect existing work, and verify the player experience yourself. Deliver all changes together on a tested local review branch, `codex/pluto-loop-review`. Leave `master` untouched until the user explicitly approves a later merge. Do not publish or deploy.

### Confirmed decisions for this revision

- **Hide Simulate.** Keep its implementation available for a future return. Give players one campaign launch action, **Deploy**, with a clear reminder that losses are permanent.
- **Assume two Epsilon IV missions.** The user will create and add the second. The implementation team owns support for it and must leave mission authoring to the user.
- **Lead with Next Mission** after a win when another mission is available on that planet. **Return to Ship** is the secondary route back to the globe. On the final win, **Return to Ship** becomes primary.
- **Deliver one combined review branch.** The user should be able to play the entire update together, request changes or discard the experiment without affecting `master`.

**The player should be able to answer three questions by looking at the game.** Where is my ship? What can I do here? What changed because I won? The view through the windows establishes location. The hologram lets the player choose where to go. The battlefield stays visible long enough to enjoy the outcome. The captured world keeps contributing to the army.

### The first complete playthrough

1. **Start above Pluto.** The player sees the mothership, a recognizable Pluto, the Sun and a gate. Start carries the camera into Command & Control (C&C), ending just in front of the commander, looking out the windows across the map.
2. **Choose Epsilon IV on the hologram.** A small preview explains the planet. Cancel leaves everything alone. Confirm Attack brings the windows into view, the ship jumps, and Epsilon IV replaces Pluto outside. The map focuses on that same planet.
3. **Explore the globe.** Drag to see the far side from inside the room. Tap a highlighted site, review the mission, then tap **Deploy**. A wipe covers the transition. The complete cockpit fades in from black.
4. **Tap the ground, then Launch.** The X stays attached to the terrain during camera gestures. The first successful launch starts combat. Keep launching while watching the battle. A new player has one selectable mechanical arm.
5. **Keep looking around after the win.** A slim bar shows deaths, remaining credits and promotions. Inspect the field, open the report if desired and promote everyone eligible in one action.
6. **Play the second Epsilon IV mission.** The first win marks a site complete. **Next Mission** is the most prominent button and opens the remaining site’s preview directly. **Return to Ship** is a smaller alternative for inspecting the globe and choosing manually. Other planets stay locked until Epsilon IV is captured.
7. **Capture Epsilon IV and return to the ship.** Winning the last outstanding mission makes **Return to Ship** the main action. See the capture reward, sniper unlock and hourly contributions on the bridge. The next cockpit has a second arm. On a three-site planet, check that Next Mission skips completed sites. Capture the rocket-reward world to see the third arm.

**Scope of the handoff.** This document translates the supplied playtest into implementation work. It includes the desired changes, design defaults and checks. It does not require access to the recording or the planning conversation. All proposed behavior below is future work unless specifically identified as existing.

## 1. Establish the starting build

**Repository** `C:\Users\jeffr\Documents\my-games\mobile-games\pluto-battle`. All code paths below are relative to it. The reviewed checkout was local `master` at `401983a`, 64 commits ahead of its remote tracking branch. Inspect again before branching. The working tree, local branches and screenshots are different snapshots. The exact playtest build is unconfirmed.

- [ ] Read `AGENTS.md`, the platform overview in `README.md`, `CLAUDE.md`, `analytics.md` and the relevant SDK docs. Follow the visual references in §8. Some README gameplay descriptions predate free mission choice and automatic live saves. Trust verified behavior.
- [ ] Record `git status -sb`, `git worktree list`, recent history, branch divergence and relevant diffs. At review, **uncommitted** changes touched `src/cockpit-arms.ts`, `hatch-scene.ts`, `mission-battle.ts`, `renderer.ts`, `ship-camera.ts` and a portrait comparison image. There were also untracked art and prototypes. Keep other sessions' work intact. Never reset, stash, clean, stage or commit their files. A fresh worktree omits uncommitted work. Coordinate a checkpoint with its owner or bring a reviewed copy into an isolated trial build with provenance, keeping it separate from the agent's commits.
- [ ] Compare `task/hatch-deploy` at `7e4f5fa` with the chosen baseline. At review it was one commit beyond `401983a`. It adds a black curtain and waits for the cockpit and arm model loads to settle. Three code files overlap local edits. Reuse the compatible fix once, inspect conflicts by hand, then test §5. A failed import or model can still lift that curtain.
- [ ] Use Node 22.14+ and the lockfile. In an isolated checkout run `npm ci` if needed, `npm test`, `npm run build` and `npm run dev`. Compare the default ship frontend, the dev URL with `?ramp`, and `?frontend=buttons`. Record baseline failures and representative phone frames. Keep local saves, test fixtures and hosted accounts separate.
- [ ] Create a short implementation log with baseline SHA, included patches, owner, branch, dependencies, tests, evidence and blockers per package. Refresh it at each integration checkpoint. Commit only owned changes in reviewable pieces. Keep deployments, real purchases and hosted data changes outside the work.
- [ ] Check Epsilon IV by campaign ID at the start and before final integration. The planning snapshot still had one mission. Pick up the user’s second mission when available and preserve it during content merges. If it is pending, test two sites with existing levels in an isolated test catalog. Never author a substitute, change the real mission list or hard-code a required count. Record which catalog the review build used.

### Existing behavior that changes the plan

| Evidence in the checkout | Consequence |
| --- | --- |
| `src/mission-battle.ts` selects the hatch only in development with `?ramp`, without an explicit spawn or replay. | The tested cockpit is a prototype. A successful dev demo alone leaves the usual campaign on the old deployment screen. |
| `src/menu-ship/map-life.js` animates a sun and seven decorative planets from the room asset. `frontend-menu.ts` already builds real campaign and mission entries. | Keep the table and its character. Replace the decorative destinations with the actual catalog and make selection direct. |
| `campaign-progress.ts` gates other planets behind Epsilon IV and permits any unwon mission on an open planet. | Use campaign and level IDs together. No linear unlock chain, replay of completed missions or new Pluto campaign is implied. |
| `frontend-controller.ts` saves live outcomes on the finish callback. `afterLive` currently sends the player to Armory or a victory overlay above the battle. | Change the destination and presentation. Preserve the automatic save, loss rules and separate promotions. |
| `result-card.ts` already remembers minimize state. `battle-honors.ts` already identifies tied survivors. | Start compact, improve the restore control and batch the existing award rules. |
| `campaign.ts` already pays a one-time campaign reward, unlocks gear and promotes the army on completion. | Extend this transaction. A capture card or a reload must never pay it again. |

### Defaults for choices left open in the playtest

These are proposed starting decisions. Document changes after prototype review. Do not wait on minor visual choices to start engineering.

| Choice | Working decision |
| --- | --- |
| Gate or faster-than-light travel | Show the gate from both viewpoints. Start with a short gate activation and a light sweep across the windows. Prototype direct FTL if geometry obscures the destination. Extra distant planets are optional scenery. |
| Ship location | Begin each new session above Pluto. Keep physical location and map orientation for the current visit, including trips to Armory and battles. Persist conquests and income across supported saves. |
| Next Mission destination | Open the next ready mission’s preview directly, with **Deploy** as its single launch action. This skips map navigation while keeping the mission briefing and stakes visible. |
| Results layout | Prototype both options in §6. Prefer the top strip if equally legible. Keep Next Mission visually primary while any outstanding honors are resolved in one step. |
| Hourly income | Automatically settle whole hours including time away, subject to trusted time and safe save boundaries. Treat rates, offline cap, full-roster policy and starter payout as tuning proposals in §7. |

## 2. Work order for the orchestrator

Use `codex/pluto-loop-integration` for ongoing integration. Reserve `codex/pluto-loop-review` for the complete playtest build. Create both in isolated worktrees. Neither branch may be merged into `master` during this assignment. Branch each substantial package from a tested checkpoint. If creating Codex worktrees on this machine, use `git worktree add` under `C:\Users\jeffr\.codex\worktrees\<name>\pluto-battle` and attach the checkout to the implementing chat. Leave existing worktrees in place. With limited slots, run the lead plus up to three workers at once. The same sequence works serially.

| Package | Owner and write boundaries | Start when | Deliver to integration |
| --- | --- | --- | --- |
| A · Foundation | Lead owns `frontend-controller.ts`, `frontend-navigation.ts`, `frontend.ts`, shared interfaces, feature switches, journey wiring and final wiring of tests | Baseline safe | Typed contracts, fixtures, disabled-by-default integration path, rollback path |
| B · Bridge | Scene agent owns `src/menu-ship/`, `menu-ship-frontend.ts`, `menu-ship.css`, `frontend-menu.ts` and associated assets | A defines view data | Pluto, forward camera, interactive campaign map, jump, globe, previews, capture presentation |
| C · Cockpit | Battle agent owns `mission-battle.ts`, `mission.css`, hatch files, input, ship camera, renderer, cockpit arms and attempt integration | Reconciled baseline | Tested loading, gestures, first launch, selectable arms, safe spectator mode and campaign path |
| D · Progression | Economy agent owns `campaign.ts`, `campaign-progress.ts`, `campaign-storage.ts`, `content.ts`, campaign data, editor and new pure income code | A defines save and receipt shapes | Migration, capture grant, rates, accrual tests, fixtures, balance report |
| E · Results | Results agent owns `campaign-views.ts`, `result-card.ts`, `report.css`, Battle Honors modules and focused tests | A defines result actions, D confirms reward breakdown | Two layout trials, compact report, promotion reducer and final card content |
| F · Sound and guidance | Audio/UX agent owns `ship-thruster-sound.ts`, `ui-sounds.ts`, audio tuning, hints and focused tests | C defines events | Two mixes, listening notes, event-driven hints. C mounts them. |
| G · End-to-end | Lead with independent tester if available | First integrated path | Full run, regressions, mobile evidence, corrected docs and complete review branch |

**Sequencing**

1. **Foundation.** Reproduce the X problem before editing. Freeze the interfaces in §3 and add tests for current save, input, progression and Back behavior. Assign one owner per shared file and test script. Each worker gets the relevant sections, baseline, allowed files and acceptance checks.
2. **First parallel wave.** B builds a rough Pluto → Epsilon IV journey with simple geometry. C tackles loading, targeting and camera-only results interaction in the existing prototype. D builds the pure economy and save migration against fake time. Lead wires a temporary compact bar and route transitions. Review phone-sized compositions before expensive modeling.
3. **First playable checkpoint.** Integrate A, then B and C one at a time. Play Epsilon IV through two wins using the user’s content or the isolated fixture from §1. Check that the first win offers Next Mission without capture. Verify the second win yields one bridge receipt. Also exercise cancellation, Return to Ship, save failures and absence of Simulate.
4. **Second parallel wave.** Integrate D and its migration tests. E replaces the provisional bar and finishes awards. C finishes the three arms, F handles sound and hints, B finishes assets and capture once a slot opens. Lead wires controller callbacks and reconciles navigation. If constrained to three workers, finish D before starting E, and finish B before assigning F.
5. **Integration checkpoint.** Merge every finished package into `codex/pluto-loop-integration`. Run §9 with normal production-preview settings and an isolated fixture. Enable the entire new path by default on the integration build. No development query parameter should be needed.
6. **Final review branch.** Once every package is integrated, create `codex/pluto-loop-review` from the recorded starting commit in a separate worktree. Merge the tested integration tip into that branch with `git merge --no-ff codex/pluto-loop-integration`. This gives the user one combined branch and keeps the feature history available. If the branch already exists, inspect and preserve its work before updating it. Never reuse an unrelated branch or force-reset it.
7. **Verify and hand off.** Check that every intended package is present, compare the review tree with the tested integration tree and run the build and end-to-end checks at the exact review commit. Launch a local preview there and give the user its URL, branch name, worktree path, commit ID, comparison base and any gaps. Keep further revisions on the review side. Stop before any merge into `master`, push or deployment. Only a separate explicit instruction from the user authorizes promotion to `master`.

**Worker return format** — baseline and commit IDs, files touched, contract changes, tests run with results, evidence paths, unresolved risks and the next dependency. Have the lead review diffs against the current integration head. Never merge by blindly replacing a shared file. A failed package can stay disabled while independent work proceeds.


## 3. Agree on the shared behavior before splitting work

Use the existing TypeScript controller, navigation stack and Three.js scenes. The names below describe proposed interfaces. Adapt them to the current checkout. The game controller owns allowed actions, the scene owns animation and picking, and the save owns durable facts.

| Shared state or action | Contract |
| --- | --- |
| Map data | Derive destinations from `campaignMenu` and `playableCampaigns`, sites from `campaignLevels`. Add a distinct home marker for Pluto. Each entry has identity, accessible label, appearance, status, preview and allowed actions. Keep status rules in `campaign-progress.ts`. |
| Ship and map state | Track `location` (Pluto or a campaign ID), `inspectedPlanet`, optional `travelTarget` and focused `MissionRef { campaignId, levelId }` independently. Remember orbit, zoom and selected site in navigation view context. The windows and ship marker always represent actual location. |
| Scene boundary | Extend `ship-scene.d.ts` with typed map update, focus, jump, readiness and selection events. Pass IDs up and immutable view data down. Scope asynchronous work to the navigation generation and an operation token. Cancel stale animation, loads and input on disposal. |
| Mission boundary | Pass an explicit deployment style to `mountMissionBattle`. Expose readiness after a complete frame, a recoverable load failure, first accepted launch, and a finished result independent of report expansion. Keep the existing mission identity, mode, attempt ID and save revision. |
| Result actions | Controller exposes individual and bulk promotions, **Next Mission** for a non-final win and **Return to Ship**. Determine the next eligible site from committed progress. Keep simulation actions internal. The view never writes progress directly. |
| Capture and income | Return a receipt from the accepted live finale with the campaign ID, credits already granted, new and previously owned gear, army-wide promotions, per-planet rates and total rates. Income returns separate actual deltas. The receipt is for display only. |

### Navigation and interruption rules

| From | Player action | Expected result |
| --- | --- | --- |
| Title | Start | Enter C&C with system map active. One Start tap, one arrival. Back from the root reverses the existing entry. |
| System view | Tap a body | Inspect in place. Cancel or Back closes the preview. Locked bodies explain the starter requirement. Pluto offers orientation or Return Home. |
| Preview | Confirm Attack | Revalidate access, lock repeated inputs and show travel. On arrival, update location and open the focused globe together. A failed load restores the prior location with Retry. Same-location selection skips travel. |
| Globe | Select a site, then Back | Open its preview. Back closes the preview first, then returns to system scale without flying home. The occupied planet keeps the ship marker. |
| Mission preview | Deploy | One live launch action with a permanent-loss warning. Wipe to the cockpit. Cancel before the first successful jump returns to that preview without losses. After it, preserve the retreat confirmation and penalties. |
| Non-final win | **Next Mission** (primary) or **Return to Ship** (secondary) | After saving, Next Mission goes straight to the next ready preview on this planet. Return to Ship wipes to the same globe, with the completed site marked and the previous orbit restored. |
| Defeat, draw or confirmed retreat | Return to Ship | Preserve applicable loss and retreat rules. Restore the globe with the failed site available. Do not advance automatically or offer Next Mission. |
| Final win | **Return to Ship** (primary) | Wipe back to C&C above the captured planet. Show the capture receipt there. Dismiss to the map. Back cannot re-enter a settled battle. |
| Other menus | Armory, Squads, Settings or existing secondary routes | Restore the caller, location and map pose on return. Retain modal-first Back/Escape, audio, reset, shop and accessible button navigation. |

Use the ship's existing `home` view for the actionable system map. Avoid duplicate Back stops at visually identical home and campaign routes. Keep `planet` and `mission-details` routes meaningful. Protect mission and result transitions. Use the existing generation counter and modal registration to prevent repeated confirms, callbacks after Back, and old scenes reappearing. Treat travel as one bounded transition. Back before confirmation cancels. Once travel starts, finish it or roll back on error.

**Keep campaign simulation dormant.** Centralize visibility in a reversible presentation setting, off by default in every player-facing campaign frontend. Omit Simulate buttons, mode pickers, trial or retry prompts, related hints, keyboard shortcuts and accessible actions from the ship and plain-button flows. Use the existing live action for Deploy. Preserve the simulation controller, result handling and internal tests for future use. Keep the separate developer sandbox and underlying battle simulation intact. No new player-facing toggle.

## 4. Build the bridge journey · B

### B1 · Establish the location

- Replace the generic purple sphere in `src/menu-ship/ship-scene.js` with a faceted, icy Pluto. Use a recognizable pale heart-shaped region, warm mottling and a clear silhouette. Keep the title logo, mothership and Start legible. Show a small bright Sun and a distinct gate ahead. Frame the scene at the initial angle and through idle motion. Keep extra planets subordinate.
- Follow `enterCommand`, the window dive, the interior swap, `applyCommandPush` and `mapRoomCamera` in `room-view.js`. Define a repeatable pose just ahead of the commander, looking over the hologram at the windows. Check the actual model axes, crew positions, window materials, hull clipping, camera clearance and zoom limits. Verify the gate is visible through the interior geometry.
- Suspend the existing slow auto-orbit on arrival, during interaction and during travel. If the player rotated away, ease the camera back toward the forward view before the jump. Preserve deliberate room orbit and pinch. Reduced motion uses a short dissolve with the same endpoints.

**Check** — Capture the exterior, the first settled interior frame, the room after ten idle seconds and the jump after rotating away. A viewer should be able to point out Pluto and the same gate, then see the destination without manually turning around.

### B2 · Make the hologram the menu

- Inspect the baked `ccmp_*` parts and `map-life.js` group creation before hiding decorative planets. Keep the base, animated sun and holographic treatment where useful. Remove orphaned halos, labels, old location reticles and invisible pick targets. Avoid building two overlapping maps.
- Use real campaign data, the existing `planet ?? name` display fallback and palette, preview image/description, difficulty, mission counts, gear, capture credits and hourly contributions. Distinguish visited, locked, in progress, available and captured states with labels or shapes as well as color. An unmistakable ship marker follows the occupied body. Include an empty-catalog state.
- Place bodies deterministically by ID with enough space for touch. Recheck screen-space overlap as the camera moves. Use enlarged pick areas, visible focus and keyboard or accessible list equivalents driven by the same data. A drag or pinch must never open a card. Keep Armory, Squad Management and Settings in a compact reachable area that leaves the table usable. Retire the old primary Attack list from the ship path.
- Use a short, dismissible preview. A fresh player can inspect all published worlds and attack only Epsilon IV. A captured world offers inspection or travel without another capture. No consumption of credits, attacks or mission launches from inspection alone.

### B3 · Travel and choose a mission

- On confirmation, clear the card, face the windows, activate the gate and show acceleration or an FTL sweep. Swap the exterior at peak cover. Settle on the destination with a matching horizon, palette and name. Keep the bridge visible throughout. Sync the ship marker and map zoom to arrival. Avoid loading a second WebGL scene solely for the jump.
- Enlarge the selected holographic planet over the same table. Reuse the room's drag and zoom feel. Keep the globe centered during orbit. Use stable site coordinates keyed by mission identity, with deterministic spacing for missing data. Keep the first ready site on the visible side and make far-side sites discoverable. Hide occluded labels and prevent picking through the sphere. Offer focus cycling if a site is hard to reach.
- Give each mission a glowing small structure or glyph. Show completed sites distinctly. Keep them inspectable without launching them. Use existing mission overview art, text, enemy count, victory payout and a concise permanent-loss warning in the site preview. Remove the ship frontend's automatic first-mission card opening. The globe should be visible until a site is selected.
- Revalidate using `playableMission` and `missionToPlay` on launch. For **Next Mission**, scan forward from the completed site in authored campaign order, wrap once, and skip won or unavailable sites. Recheck after saving. If the candidate disappears, refresh the globe with an explanation. Never silently change planets. Hide Next Mission after defeat or when no ready site remains.

**Check** — Change campaign order, omit optional art, hide an unpublished campaign and reuse a level ID in two fixture campaigns. The right worlds and sites still resolve. On a three-site world win the middle site first, return at the same orbit and select either remaining site. The exterior remains correct through Armory and Back.

## 5. Make the cockpit the campaign experience · C and F

### C1 · Own the transition and first frame

1. Use a single wipe owner across `menu-ship-frontend.ts`, `frontend.ts` and the battle mount. Cover the screen before replacing the bridge. Hold opaque black across dynamic imports, world setup, cockpit and visible arm loads, camera fitting, hit regions and the first complete rendered frame. Then fade in together. Avoid a second independent fade or an arbitrary sleep.
2. Adapt the existing branch patch. A settled promise can represent missing geometry. Validate the expected model nodes, prevent input behind the curtain, handle cancellation and guard late callbacks. Bound the wait and show **Retry** and **Back to map** on essential failure. Optional audio cannot hold the player on black. No attempt spend or retreat on load failure.
3. Make hatch deployment the default for the single live campaign path. Remove the development-only dependency for normal play once validated. Keep explicit spawns, replays, editor playtests, sandbox and the button fallback working. Maintain development-only diagnostics behind the existing gates.
4. Construct the battle once with troops in reserve. Keep its clock stopped until a successful launch. Allow deployment throughout combat. Do not insert the old planning step into the standard flow. Keep valid legacy deployment saves readable.
5. Audit feature parity before switching defaults. The prototype hides the purchase rail, leaves vehicles carried and has no squad orders. Inventory every currently available squad, vehicle, ability and purchase interaction. Preserve owned assets and crew assignments. Make supported actions reachable during play through a compact secondary control, or retain an explicit compatible alternate path for functions awaiting adaptation. Record and resolve any lost gameplay before release. Never silently spend, strip gear or strand an unlocked feature.

**Check** — Test uncached, cached, slow, missing and malformed models, rejected import, Back during load, retry, resize and background/resume. Record the first visible frame. No bare terrain, popping arms, invisible active controls, stuck black or clock drift.

### C2 · Fix the moving X before adding touch targets

The X should move **across the screen with the terrain** and stay over the same world point. Two possible faults need separate measurements. The touch sequence may create an unintended tap, or the correct point may be drawn with an outdated camera.

- Instrument a repeatable pinch, twist and two-finger pan. Log pointer IDs, accepted tap count, stored world coordinates, visible marker center and independent projection of a terrain reference using the final drawn camera. Capture intermediate frames during motion and release. Include one-finger drags as a control.
- Inspect `battle-input.ts`, `camera-twist.ts`, `ship-camera.ts`, `renderer.ts` and `HatchDeploy.tap/frame/place`. The current frame calls `hatch.frame` before `renderer.update` updates controls and flies the camera. Existing input already cancels some multi-touch taps. Verify the failure before choosing the fix.
- Keep one immutable world anchor per intentional ground tap. Multi-touch owns the entire gesture until all pointers lift or cancel. Never turn the final finger into a tap. Reset cleanly on lost capture, blur, menu, pause and resize. Separate arm, Launch and ground hit handling so taps never fall through.
- Split simulation and field-of-view preparation from screen placement. Project the X and cockpit controls after the actual camera pose and cockpit fit for that frame, or render a world-anchored mark with correct occlusion. Use CSS pixel coordinates consistently. Check picking against the last drawn pose during inertial motion. Hide the X when occluded or offscreen and restore it at the same point.
- Preserve `hatch-targeting.ts` and shared collision rules. A free landing spot near the X can differ from the anchor. Already airborne soldiers keep their assigned spots after retargeting.

**Proposed regression threshold** — No target writes during any camera gesture, and no more than 2 CSS pixels between the visible X center and the independently projected reference during motion. Test both lift orders, cancellation, two successive pinches, twist plus zoom, moving offscreen and a deliberate new tap. Confirm on a real phone.


### C3 · Teach the first launch

Use `hints.ts` and `hint-overlay.ts` with cockpit-specific events. Replace stale placement hints and selectors on this path.

| Moment | Suggested copy | Dismiss when |
| --- | --- | --- |
| First usable view | “Tap the ground to mark a landing spot.” | A valid X is set |
| X set | “Tap Launch to send one. Hold to send more.” | First successful launch |
| First extra arm | “Tap the new arm to switch troops.” | Player selects that arm |

Keep the target and Launch clear. Let touches pass through. Explain invalid taps, a full landing area, insufficient credits and empty reserves in place. Reoffer unfinished guidance after leaving, suppress completed steps on later missions and respect existing hint settings. Confirm a new player can launch without verbal coaching.

### C4 · Replace type buttons with selectable arms

- Start from `cockpit-arms.ts`, `hatch-scene.ts`, `hatch-deploy.ts`, `hatch-deploy.css`, `deploy-categories.ts` and `MissionAttempt.hatchCandidate`. Replace the prototype's four interchangeable corner arms and separate selector rack. Keep Launch as the deliberate action.
- Show one regular infantry arm initially, add a visibly different sniper arm on its unlock, and a third rocket arm on its unlock. Use distinctive low-poly silhouettes and the existing class glyphs. Place the active parts near the edges, keeping the central viewing area and Launch clear. Test reach and separation while the ship sways. Key the arms by actual inventory categories, independent of array order.
- Tapping an arm selects it, lights it up and shows its class with available count or next purchase price. Include shape or motion feedback beyond color. No target change, launch or charge on selection. Use aligned, accessible hit regions and keyboard activation without restoring a permanent row of buttons.
- Route the next jump from the selected arm. Capture the chosen type at launch. Stop an active stream before switching. Keep tap-for-one and accelerating hold behavior. Stop on release, cancellation, insufficient resources, pause or battle end. Preserve the existing reserve, purchase, spacing, airborne and landing rules. Surface costs before a paid launch. Prevent an unexpected paid stream when free carriers run out, for example by requiring a new press at the price change.
- Check saves with a pre-equipped carrier before a matching unlock, mixed inventories and no affordable soldiers. Keep any legitimately deployable carrier reachable under existing rules without granting a permanent unlock. Ensure `canJump()` agrees with the visible choices. Offer a way back to recruitment when the starting army cannot deploy.

**Check** — Capture one, two and three arms on the same phone viewport. Alternate types at one fixed X. Assert active glow, actual deployed category, reserve IDs, balance change, animation origin and existing flights. Locked/hidden controls cannot select anything. No incidental deployment during camera gestures.

### F · Ship and launch sound

Bring the ship forward in the mix and give the recent effects a listening pass. Record a baseline of hover, thrust, selection, first jump, held stream, landing, active combat, jump between planets and results. Isolate the existing buzzer and jump cues from battle sounds to identify which parts feel weak.

- Trial two short mixes using the same encounter and device volume. In one, emphasize the engine's movement and a short mechanical Launch cue. In the other, use a softer confirmation and a clearer departure sound. Keep sustained launches varied and limit overlapping peaks. Check that the engine remains audible on small speakers without overwhelming combat.
- Tune `ship-thruster-sound.ts`, `ui-sounds.ts`, `audio-runtime.ts` and `battle-acoustics.ts` where the recordings point. Use `audioBus().effects`, existing mute, slider, unlock and cleanup. Keep music independent. Stop spent sources on exit. No settings overrides.
- Compare phone speaker and headphones, quiet and crowded battles, held Launch and rapid scene changes. Save matched A/B clips or listening notes with the decision. Automated playback can verify routing and source cleanup. A human listening check settles quality.

## 6. Let the player enjoy the battlefield · E and lead

### E1 · Compact results by default

Build two working mockups over the **same** finished battle. Include non-final victory, final victory, defeat, a very large balance and 14 eligible honorees. Examples below use fictional test numbers.

| Option | First view | Trade-off to test |
| --- | --- | --- |
| A · Top strip | **Victory**　2 dead　236 cr　0/14 promoted　⌄ | Leaves most space for the field. Check safe-area and audio-button overlap at 320px. |
| B · Two-line tab | **Victory　·　View report** above **2 dead　·　236 cr　·　14 ready** | More room for larger numerals and status text. Check whether it hides the action at the top. |

Choose the smallest layout where a first-time tester can read all three values, pan immediately and find the detailed report without a hint. Use the same layout for loss, with no award prompt. Keep a visible expand affordance and a concise save failure or retry indicator.

**Navigation must be visible without expanding the report.** In both mockups, pair the compact summary with a slim action area. Give **Next Mission** the largest filled button and first position after a non-final win. Place a smaller outlined **Return to Ship** beside or below it. Do not add a third Planet Map button. Keep the battlefield interactive outside the controls. At the final win, replace the pair with one primary **Return to Ship** action. Check both layouts at 320px with and without pending promotions.

- At outcome, snapshot once and disable all game-changing inputs. Preserve celebration, camera pan, zoom and rotation. Inspect `endBattle`, `showResults` and `options.finish`. There is a delay between the outcome and the finish callback. Start live settlement independently of player interaction and avoid widening that gap. If moving settlement earlier, ensure only one finish/save path fires.
- Initialize each new result minimized. Replace the small restore button with the summary. No full scrim, invisible overlay blocking touches or full report flash. Keep state across busy/error publications. Expanded details can scroll and collapse again. Back restores a minimized report before any exit. Stop hidden 3D Honors rendering and sounds, release resources on route change.
- Use `report.deaths` for actual deaths. Show left-behind and total casualties separately in details. Display the saved balance including any capture credit, with pending status until confirmed. Reconcile it against report closing credits and itemize the one-time bonus.
- Count **people actually promoted**. Show eligible or outstanding honors separately. If a finale also grants an army-wide rank increase, give its distinct count in the receipt. Deduplicate soldiers who received both when presenting an overall people count. Keep full kill, gear, casualty, credit and roster reports accessible on demand.

### E2 · Promote All

Use `battleHonors`, `promoteHonoree`, `battle-honors-view.ts` and the controller's existing `promoteSoldier` as the policy baseline. The current award goes to deployed surviving or evacuated soldiers tied at the highest positive kill count. Fallen soldiers and reserves do not qualify. Capped honorees can still be recognized.

1. After `saveLive` succeeds, derive the remaining eligible IDs from the updated army, including any campaign-wide rank increment. Keep individual Promote. Offer **Promote All (N)** in one tap from the compact or expanded report when multiple awards remain. Do not force a tour of every card.
2. Share the same pure award logic for one and many. Freeze a unique sorted set, check attempt, revision, soldier identity, displayed rank and cap. Apply the batch in one `CampaignStore.commit` with a stable operation ID per attempt and set. Disable competing navigation and award actions while writing. Reject stale state and reconcile without partial updates.
3. Only after confirmed persistence update the honor flags, ranks, count and available actions together. Celebrate once for the batch. Keep individual animations and inspection available. On failure preserve the pending choice and show Retry. Do not duplicate ranks after retries or repeated taps.
4. Keep the navigation hierarchy from §6 E1. If the player chooses a destination with pending honors, offer **Promote All & Continue** or individual review inline. Remember their chosen destination and proceed there once after successful resolution. Do not silently grant or forfeit awards. No honors on loss or draw. Keep the current behavior for pending honors if the page is closed, and document it. Never delay saving the battle outcome or capture until an award button is pressed.

**Check** — Zero, one and 14 eligible soldiers, individual then bulk, all at cap, tied fallen leader, no kills, campaign bonus reaching cap, rapid repeat, lost save response and competing revision. In a 14-way tie one batch should cause one award write and one celebration. Reopening the report grants nothing.

## 7. Make a captured planet contribute · D, B and lead

### D1 · Capture and the new victory screen

A planet is captured when a **live win completes every mission for the first time**. Preserve `isFinale`, `recordWin`, `completed` and `acceptMission` as the authority. Treat the existing `creditReward` as the immediate capture grant. Mission payout and earnings from kills remain separate. Start the planet's income record in the **same successful save** as completion. A victory animation cannot be the trigger.

After the player finishes inspecting results, wipe back to the bridge, dispose the battle once, and show the changed globe with a captured marker. Mount the redesigned victory card over C&C. Lead with **Planet captured**, its name, the immediate credit grant, new equipment and that planet's **credits/hour** and **Plutonians/hour**. Show total empire rates underneath. Keep already-owned gear, missions won, survivors, deaths, spending, campaign-wide promotions and remaining balance in details. Let the player inspect captured worlds and their contribution later. Acknowledge or revisit without another grant.

**Target campaign content** — Epsilon IV includes the user’s planned second mission. Other counts and existing payouts reflect the planning snapshot.

| Display planet | Missions | Existing unlock | Existing capture credits |
| --- | ---: | --- | ---: |
| Epsilon IV | 2 planned, second by user | Sniper | Unset, currently 0 |
| Zenovia IV | 3 | Rocket | 329 |
| Sectoid Prime | 3 | Truck | 232 |
| Ancient Terra | 1 | Walker | 2,000 |

**Epsilon IV progression.** On a fresh two-site campaign, the first win gives only the normal mission outcome and applicable honors. It must not award the sniper, unlock other worlds, pay capture credits or start income. The second distinct win triggers those effects once. Test both mission orders. For earlier saves that already completed the one-site version, preserve earned unlocks, completed status and income. A later content addition cannot pay a second capture reward or re-lock other planets.

The campaign titled “Last Stand At Zenobia IV” has the planet field “Zenovia IV”. Follow the current display fallback and use IDs for logic. Flag the spelling difference for editorial review. Epsilon IV needs an explicit positive reward to fulfill the first-capture experience. **Proposed test value** is 30 cr, enough for the current first sniper purchase. Keep the other authored payouts unless balancing shows a reason to change them.

### D2 · Content and save design

- Add validated optional integer campaign fields such as `creditsPerHour` and `recruitsPerHour` in `src/content.ts`, `editor/views.ts` and `editor/app.ts`. Support editor create, duplicate, save, import and round-trip. Give all four current campaigns positive values in `content/library.json`. Define positive defaults for older missing fields and show those resolved numbers in the editor. Keep preview, map, receipt and settlement on one resolver.
- Start with **test values only** of 10 cr and 1 recruit per captured planet per hour. Measure 1, 8, 24 and 72 hours away with one and four captures against recruitment, launch prices, normal losses and time to the 500-soldier cap. At four planets this trial yields 40 cr and 4 recruits per hour before limits. Tune per planet and record the decision before public release. No prices or rates were specified in the playtest.
- Extend the existing save additively. Example shape is `incomeByCampaign[campaignId] = { throughMs, creditsPerHour, recruitsPerHour }`, with a nullable time for uninitialized records. Store rates at capture so edits do not retroactively reprice elapsed hours. Use the stored rates in owned-world views. Define any later rate migration explicitly. A missing or hidden campaign keeps its earned record and contribution.
- Preserve the existing storage key and version 2 data. Validate safe bounds, completed-ID membership and uniqueness. Keep the decoder deterministic without wall-clock reads. On first trusted sync initialize previously completed worlds without backpay or duplicate capture grants. Preserve army, next IDs, gear, vehicles, squads, progress, deployments, victories, revision, operation and pending purchased-credit claim. Keep the existing version 1 handling isolated. Reset clears income with campaign progress, respecting purchase safeguards. Test old and new readers before rollback.
- Use the installed Run SDK integration. The reviewed package pins `@series-inc/rundot-game-sdk` 5.36.0. See its bundled `docs/rundot-developer-platform/api/TIME.md` and `STORAGE.md`, plus `src/campaign-storage.ts`. The packaged API exposes `requestTimeAsync().then(t => t.serverTime)` in epoch milliseconds and single-key `appStorage.compareAndSwap`. Verify both in a supported host before claiming hosted behavior. Use an injected clock and in-memory store for tests. Standalone defaults to session memory, with optional dev persistence. Do not rely on arbitrary servers or browser storage in the host.


### D3 · Accrual and failure rules

**Proposed settlement policy** — Pay automatically at safe checkpoints on load, resume, bridge return and an hourly boundary while idle on the bridge. Settle before taking a new live attempt snapshot if due. Queue behind purchases, recruitment, profile changes and other writes. Never mutate the campaign revision from a timer during an active attempt, promotion or results flow. The controller checks that revision and can reject the battle result. Defer until the attempt closes. Time spent fighting still counts. No per-frame save writes.

1. Obtain one trusted timestamp outside the pure save reducer. At capture use that timestamp as the new world's starting point. On timeout keep the win and immediate reward, mark the start as pending and initialize on the next trusted sync. Do not fall back to the device clock for hosted grants. Leave other unsettled timestamps intact and explain delayed income if necessary.
2. For each world independently, compute `whole = floor(max(0, nowMs - throughMs) / 3_600_000)`. Pay for completed hours only. Advance the stored timestamp by `whole × 3_600_000` so partial hours survive. A backward clock cannot move the timestamp back. Never apply a newly captured world's rate to time before capture.
3. For the first balance pass, trial a **24-hour catch-up cap per absence**. Limit paid hours to 24 but consume all completed hours through the calculated boundary. Display the limit and any clipped amount. Do not allow repeated reopening to collect the clipped hours. Keep the cap configurable until tested.
4. Sum safe integer grants. Create unassigned starting-rank recruits with the existing `freshRecruits` logic and monotonically increasing `nextSoldier`. No recruitment charge. Respect `MAX_ARMY` (500 at review). Proposed full-roster policy is to skip excess recruits, continue credits, show “Army full” and report actual grants. No hidden backlog. Reject unsafe arithmetic and do not advance a failed settlement.
5. Write the new timestamps, recruits, IDs and balance atomically through `CampaignStore.commit`. Use a stable operation identity for retries. Skip no-op writes. On uncertain response reconcile the stored outcome first. On conflict reload and recompute what remains due. Never reapply a stale delta. Show the actual amount granted once in a small bridge notice. Keep income separate from battle statistics and purchase claims.

**Worked test** — Use fixture rates of 10 cr + 1 recruit for A and 20 cr + 2 recruits for B. Capture A at 12:10 and B at 13:40. At 14:15, A owes two hours and B owes zero. Pay 20 cr + 2 and retain A's five-minute remainder. At 14:40 only B pays 20 cr + 2. Reopen immediately for zero. With 499 soldiers at 14:15, grant only one recruit and all 20 credits. These examples exclude immediate capture rewards.

**Additional cases** — 59:59 versus 60:00, rolling partial hours, duplicate completion, multi-day gap, no server time, backward time, changed rates, two clients racing, save rejected before write, response lost after write, reset, old completed save, renamed/removed world and a mission spanning an income boundary. Assert a single capture grant, no duplicate soldier IDs and no lost live outcome.

## 8. Art and review briefs

Use the project copy of `skills/pluto-battle-visuals/SKILL.md`. Read `docs/visual-reference/README.md`, `style-guide.md` and `coverage.md`. Open the images below, then capture the reconciled working build. The December 10 library predates parts of the cockpit prototype. The older teal and plum screenshots in the skill are historical.

| Review set | References to open | Deliverable for review |
| --- | --- | --- |
| Title and forward C&C | `docs/visual-reference/screens/title.png`, `main-menu.png`, current room model | Matched portrait frames above Pluto, on the bridge facing the gate, mid-jump and above Epsilon IV. Keep the windows readable behind the table. |
| System and sites | `campaigns-locked.png`, `mission-details.png` in that screens folder, current hologram | Initial map with ship and locks, planet preview, Epsilon IV with two sites, one- and three-site variants, rear-site selection, captured marker. Show tap regions in a separate review overlay. |
| Cockpit | `art/hatch-deploy/arms/arms-target-390x844.png`, `arms-stream-390x844.png`, current cockpit and arm assets | One-, two- and three-arm studies at the same camera pose, active/inactive, empty and unaffordable states. Review visibility at the extremes of camera motion. |
| Results and capture | `docs/visual-reference/screens/results-honors-before-390.png`, `campaign-victory.png` | Both compact mockups with primary Next Mission and secondary Return to Ship, detailed report with bulk action, bridge capture receipt and the same map after dismissal. |

Use actual rendered prototypes to settle framing, picking and interaction. Generate concept art where a new asset needs a design decision, especially Pluto and the gate, the three arm silhouettes or a new site structure. Supply the inspected images as references and label their roles. Follow `art/MODELING.md` for new 3D pieces, including the concept, turnaround, source, export and in-game checks. Save prompts, source paths and alternatives separately. Identify concepts and test fixtures clearly.

Preserve faceted geometry, dark plum spacecraft, lime holograms, gold currency and ranks, compact charcoal Plutonians with slit visors, and current biome variants. Use `src/holo-theme.css`, `ui-icons.ts`, `soldier-model.ts` and `soldier-pose.ts`. Avoid generic human redesigns and new parallel model factories. Inspect phone layouts with real safe areas. Keep touch targets comfortably sized, use text or symbols alongside color, preserve focus order and support reduced motion.

## 9. Verification and release checklist

### Regression runs

Run from the integrated checkout. Read the script headers first. Some existing tests assume old Attack buttons, automatic mission selection, four rotating arms, a visible selector rack or a full-size report at first paint. Record their baseline, then replace obsolete assertions with the new behavioral checks. Retain coverage of the legacy path where it remains supported. Redirect capture output to an isolated artifacts folder so the checks do not overwrite reference art.

| Layer | Run or extend |
| --- | --- |
| Pure rules | `npm test` with `tests/campaign.test.ts`, `frontend-controller.test.ts`, `frontend-navigation.test.ts`, `battle-honors.test.ts`, `hatch-deploy.test.ts`, new fake-time and pointer-sequence tests |
| Ship and flow | `node scripts/menu-ship-smoke.mjs`, `node scripts/menu-ship-mission-smoke.mjs`, `npm run test:frontend:browser`, `npm run test:campaign:browser`, `npm run test:navigation:browser`, `npm run test:squad-navigation:browser` |
| Cockpit | With a local Vite server at the scripts' expected port 5287 or matching `HATCH_ORIGIN`, run `node scripts/hatch-deploy-check.mjs` and `node scripts/hatch-arms-check.mjs`. Add true multi-pointer sequences and per-frame marker assertions. Repeat the actual user flow without `?ramp`. |
| Rewards and sound | `npm run test:promotions:browser`, `npm run test:audio:browser`, `npm run test:music:browser`, `npm run test:journey:browser`, plus amount and retry assertions from §§6–7 |
| Build | `npm run build:browser-fixture` for isolated tests. Finish with `npm run build` and `npm run preview` using real local content. Confirm relative assets, release guard and no debug dependencies. Never deploy a fixture. |

**Observation and analytics** — Inspect `journey.ts`, `analytics.ts` and `analytics.md`. The old `starter_campaign_v2` sequence assumes a Campaign button, placement and a separate Deploy click. The hatch currently sends several callbacks at the first jump. Define a versioned sequence for actual map ready, destination confirmed, globe arrived, site selected, Deploy tapped, cockpit ready, X set, first accepted launch, results visible and capture shown. Preserve campaign, mission, attempt and mode attribution, historical event meaning and Epsilon IV filtering. Record live mode as context. Do not emit a mode-choice event or synthesize a click that no longer exists. Skip false capture events on simulation, view restoration and re-renders. Update tests and documentation with the change. Use the existing Run integration only.

### End-to-end acceptance runs

| Run | Required evidence |
| --- | --- |
| 1 · Fresh profile | Uncut title → C&C → inspect locked world → cancel → Epsilon IV → jump → two sites → preview → Deploy → cockpit → first Launch. The location, objective and next action are legible without narration. |
| 2 · Phone gestures | Slow and rapid pinch, pan and twist over a distinctive ground feature, both before and after Launch. Attached projection trace and phone recording. No accidental tap, wrong arm or extra spend. |
| 3 · First Epsilon IV win | Inspect the field, expand, collapse, promote one and batch the rest. Confirm the save, no capture and one arm. Next Mission is the dominant visible action. Choose it and check the remaining preview opens with one Deploy action. |
| 4 · Return and capture | In a separate run take the secondary Return to Ship after one win. Check globe orientation, the completed site and remaining mission. Win the second mission. Verify one primary Return to Ship, one receipt and the sniper arm on the next planet. Complete a three-site campaign out of order and verify skipping, wrapping and the rocket unlock. |
| 5 · Adverse paths | Exit before launch, confirmed retreat, loss, draw, no reserves, missing asset, failed save, rapid Back/confirm, suspended app. Verify army, credits, caller stack and no duplicate callbacks. |
| 6 · Returning profile | Older save with pending purchase, full roster, multiple worlds, offline settlement and racing clients. Confirm reset behavior on disposable data only. Capture totals reconcile to the ledger. |
| 7 · Compatibility | Armory purchases with test doubles, squad and vehicle ownership, abilities, explicit spawns, replay and plain buttons. Verify no Simulate action, hint or focus target in either campaign frontend. Confirm retained simulation logic with internal tests. Repeat ten bridge/battle cycles and compare frame times, draw calls, memory, active audio sources and input listeners with baseline. |

Review at **320×568**, **390×844**, a taller portrait phone and **1280×800**. Check normal and reduced motion, touch, mouse and keyboard. Verify the moving X, gesture cancellation, tap reach, audio balance, loading and thermal performance on actual phones where available. Emulation is layout evidence. Report untested devices, Run time, hosted persistence, safe areas and lifecycle as unverified until exercised in an authorized host. An unavailable device or host should not delay independent local implementation.

### Definition of done

- [ ] A fresh player can complete the new loop on the normal ship frontend without a query flag, debugging tools or the old placement screen.
- [ ] The two-mission Epsilon IV flow passes. The user owns the second mission. Identify any fixture-only evidence. Next Mission leads after a non-final win, Return to Ship leads after capture and Simulate stays hidden.
- [ ] Every request in the opening playthrough has a corresponding implementation, test or reviewed visual. Both results variants and audio alternatives have a recorded choice. No lost access to progression, equipment or purchases.
- [ ] Unit, browser, production-preview and available device checks have recorded outcomes. Correct any new regressions and identify pre-existing failures separately. Update gameplay docs, hints, analytics notes and the visual reference library using its capture procedure.
- [ ] Keep a tested rollback for navigation and cockpit presentation. Disabling presentation must preserve saves and earned rewards. For economy faults pause new settlement, preserve timestamps and balances, and test compatibility before rolling back code. Never wipe a profile to fix a migration.
- [ ] All packages are merged and playable together on `codex/pluto-loop-review`. Provide the preview URL, worktree path, tested commit, baseline comparison, worker/branch summary, commands and results, before/after media, balance table and verification gaps. Confirm no integration work was merged into `master`. Leave the decision to merge with the user.

**Final playtest question** — Starting with no instructions, can someone work out where they are, take a planet, enjoy the winning battlefield, and explain what that planet gives them on their next visit?

