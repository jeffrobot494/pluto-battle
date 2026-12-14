# Coverage and remaining gaps

December 13 adds portrait and desktop bridge evidence, the authored globe and narrow briefing, plus a two-site fixture through cockpit, compact victory and capture receipt. The original title, campaign list, two-action briefing and victory overlay are December 10 historical checkpoints. Battle outcomes in the new results images were seeded in Chromium. Physical-phone safe areas, sustained performance and Run-host rendering remain unverified.

December 14 refreshes the portrait title and both forward bridge views with the procedural storm-world exterior. The [manifest](capture-manifest.json) records the viewport and local Chromium setup for each frame.

This library captures implemented state on the local working tree, including pre-existing uncommitted `content/library.json` and `analytics/builds.json` changes. Those files were not edited for this task. [Verification](verification.json) records the capture commit, source hashes, image count and level coverage. The working-tree content is the visual baseline, not necessarily the deployed game.

## Covered

| Area | Retained evidence |
| --- | --- |
| Primary frontend | Ship title, Command & Control, historical Settings/audio, reset confirmation and fresh/scrolled Armory, locked/completed/reopened progression, mission selection/details |
| Income | Side-right Command & Control workstation, staggered income at 390×844, and pending trusted time at 320×568. Standalone browser fixture with seeded conquests. |
| Deployment and battle | Empty/placed troops, soldier-type controls, enemy labels, running HUD, battle menu, live retreat warning, simulated victory/defeat, live victory and accepted campaign victory |
| Squads | Unassigned and selected formations, new leader/assembly, equipment selection and equipped recipient, manage, add/remove/leader/duplicate, rename and delete confirmation |
| Simulator | Player-facing ready/running states, unrestricted development sandbox, tuning groups, equipment/roster/AI pages where exposed, audio panel, diagnostics, soldier list/card, standalone replay controls |
| Levels | All 14 saved levels: 8 published campaign missions through the real frontend and 6 saved levels through editor playtests. See per-ID filenames and `verification.json` |
| Environment | All 11 terrain archetypes at seed 74319; all 5 configured biomes; countryside and mining dressing in authored mission context |
| Infantry | Plain Plutonian and all 10 rank appearances, default opposing capsule and all 5 biome enemy appearances |
| Loadouts | Laser rifle, developer heavy laser, sniper rifle, shotgun, rocket launcher, jumpjet attachment |
| Vehicles | Truck, walker, dozer; front and rear oblique views with actual models and crew |
| Cover/structures | Every shared human cover kind, shared Sectoid variants, all 24 biome/mining prop kinds, each isolated in the real renderer |
| Effects | Pending/resolved ability frames, explosion/impulse aftermath, hit and corpse frame, laser and rocket encounter frames; exact frames are documented in the manifest |
| Icons | All 11 upgrade glyphs, credits/soldier glyphs, 3 deployment soldier-type glyphs; in-context UI screenshots as well as a source-derived sheet |
| Authoring app | Actual level/campaign editors and game settings, plus unpublished-level overviews/playtests; development-only, not player menu screens |

## Deliberate limits and blockers

- **Hosted Run states:** real-money purchase flow, SDK overlays, install-to-home-screen action, host safe-area differences, host persistence and failure states require a real supported Run host/session. Standalone correctly disables credit-pack purchases and omits the install action. No hosted save or purchase was touched.
- **Physical devices and animation:** no physical-phone screenshots, thermal/performance claims, audio verification, video or full frame-by-frame effect/ship-flight/boot animation coverage. Portrait browser emulation establishes layout only. Reduced-motion was requested to make UI captures readable.
- **State combinations:** representative alternates are captured, not the Cartesian product of every rank, specialty, loadout, squad size, camera angle, quality level, biome seed, damage state, affordability state, tutorial hint, victory composition and viewport. Read current code for states not individually pictured.
- **Transient effects:** laser/rocket/hit/death and ability references are selected simulation frames. They do not exhaust jumpjet flight, visor fear/pain/death closeups, rocket trails, vehicle fire/wreck chains, cover destruction stages, teleport success/failure, pod descent and every plasma phase. Do not infer animation from a single frame or assume every named sample contains its strongest moment; inspect it.
- **Battle Honors update:** `screens/results-honors-*` captures the implemented live-mode results card before, during and after an individual promotion, with two tied survivors and a higher-killing fallen soldier excluded. The browser test uses an isolated campaign fixture and injected casualties, rather than a published campaign's natural outcome. Portrait/narrow/desktop layouts fit the collapsed overview without scrolling; touch/mouse orbit, one bottom Promote/Continue action, stat interpolation, indefinitely looping hop/firework celebration, loop cleanup on soldier navigation, rank armor reveal and Web Audio fanfare sources are checked locally. The reveal screenshot samples the hop; it is not full animation coverage. Expanded report details can scroll. Hosted RUN and physical-device audio remain unverified. Simulated-result captures retain their existing role and show no promotion controls.
- **Development diagnostics:** the old FPS/diagnostics badge is hidden by current layout; clicking it timed out, but the supported D shortcut opened it successfully and that panel is captured. Equipment is now inside Tuning rather than the historical separate toggle.
- **Alternate presentation:** the default player-facing ship UI and the plain `?frontend=buttons` main/campaign/Armory screens are captured. The plain frontend shares sessions with the ship frontend, so every duplicated battle flow is not repeated. Old bridge presentation and prototypes are not reachable current player screens.
- **Asset names and implementation status:** `src/assets/scout-jeep.json` supplies the implemented Truck geometry; `walker-concept-parts.json` supplies the implemented Walker despite its filename. Their names do not establish extra vehicle types. The scout-jeep GLB is a linked source/export asset; the live truck loads its JSON geometry. The Dozer is the current simple yellow four-wheel placeholder, not a finished tracked model. Old concept art, marketing compositions and aspirational screenshots are not recaptured as game screens.
- **Local networking:** Playwright could not reach the local Vite server (`ERR_CONNECTION_TIMED_OUT`). Disk routing ran the actual local game and editor successfully. This workaround does not test hosted networking or SDK behavior.

## Updating scope

The capture helpers intentionally fail or report gaps when selectors/content no longer match; update them after inspecting the implementation. Re-run the [capture procedure](capture-procedure.md), review new images, update this matrix and keep the original files linked in [asset-index.md](asset-index.md). A source hash change is a prompt to inspect relevant references, not proof that every image is stale.
