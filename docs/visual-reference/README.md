# Pluto Battle visual reference library

The campaign loop references were refreshed locally on **2026-12-13 (America/Chicago)**. The title and forward bridge views were refreshed on **December 14** for the new Pluto storm model. The existing battlefield and equipment sets date from December 10. Start here before visual work, then **open the relevant images**. Current source and user direction take precedence when a capture becomes stale.

These are actual game renders and screenshots, not generated concepts. This is a standalone Windows Chromium capture, not evidence of deployment, hosted RUN support, or physical-phone rendering/performance. Capture builds include existing developer tools solely to prepare progression, ranks, loadouts and outcomes; they must never be deployed.

## Find a reference

| Need | Start with | Source of truth |
| --- | --- | --- |
| Ship, title, current UI | [Above Pluto](screens/pluto-loop-title.png), [bridge](screens/pluto-loop-bridge.png), [desktop](screens/pluto-loop-bridge-desktop.png), [Settings](screens/settings.png) | `src/menu-ship-frontend.ts`, `src/menu-ship/`, `src/holo-theme.css` |
| Income workstation | [Two captured planets](screens/income-390.png), [pending time at 320px](screens/income-pending-320.png) | `src/frontend-menu.ts`, `src/income.ts`, `src/menu-ship/station-screens.js` |
| Campaign and missions | [Locked preview](screens/pluto-loop-locked-preview.png), [planet preview](screens/pluto-loop-planet-preview.png), [authored globe](screens/pluto-loop-globe.png), [two-site fixture](screens/pluto-loop-globe-two-sites.png), [320px mission briefing](screens/pluto-loop-briefing-narrow.png) | `src/frontend-menu.ts`, `content/library.json` |
| Deployment and battle | [Live cockpit](screens/pluto-loop-cockpit.png), [alternate placement](screens/deployment-empty.png), [alternate placed state](screens/deployment-placed.png), [battle HUD](screens/battle-hud.png), [menu](screens/battle-menu.png), [live retreat](screens/battle-retreat-warning.png) | `src/mission-deploy.ts`, `src/mission-battle.ts` |
| Squads | [Unassigned](screens/squads-unassigned.png), [assembly](screens/squads-recruit.png), [equipment](screens/squads-equipment.png), [manage](screens/squads-manage.png) | `src/squad-hangar.ts`, `src/squad-hangar-scene.ts` |
| Results | [Next Mission](screens/pluto-loop-next-mission.png), [final victory](screens/pluto-loop-final-results.png), [capture receipt](screens/pluto-loop-receipt.png) | `src/campaign-views.ts`, `src/report.css` |
| Battle Honors | [Before promotion](screens/results-honors-before-390.png), [after](screens/results-honors-after-390.png), [armor reveal](screens/results-honors-reveal-390.png), [desktop](screens/results-honors-after-1280.png), [narrow phone](screens/results-honors-after-320.png) | `src/battle-honors-view.ts`, `src/battle-honors.ts`; actual live-mode results with test-fixture content and seeded casualties, captured by `scripts/promotion-smoke.mjs` |
| Level layouts | [All level captures](catalog.md#battlefieldslevels) (published campaign missions and editor-only playtests) | `content/library.json`; existing `public/level-maps/` images are linked in the asset index |
| Biomes and landforms | [Biome captures](catalog.md#battlefieldsbiomes), [11 terrain archetypes](catalog.md#battlefieldsterrain) | `src/biomes.ts`, `src/terrain-archetypes.ts` |
| Infantry and rank armor | [Unit captures](catalog.md#units), [plain Plutonian](units/plutonian-rank-01.png), [rank 10](units/plutonian-rank-10.png), [default enemy](units/enemy-default.png) | `src/soldier-model.ts`, `src/soldier-pose.ts`, `src/rank-armor.ts` |
| Guns and gear | [Weapon captures](catalog.md#weapons), [sniper](weapons/sniper.png), [jumpjets](weapons/jumpjets.png) | `src/soldier-model.ts`, `src/equipment.ts`, `src/config.ts` |
| Vehicles | [Truck](vehicles/truck-front.png), [walker](vehicles/walker-front.png), [dozer](vehicles/dozer-front.png), [all angles](catalog.md#vehicles) | `src/vehicle-models.ts`, `src/vehicle-types.ts` |
| Cover and structures | [Prop captures](catalog.md#battlefieldsstructures) including both shared cover styles and the mining kit | `src/cover.ts`, `src/biome-props.ts`, `src/cover-renderer.ts` |
| Effects | [Effect captures](catalog.md#effects) | `src/ability-renderer.ts`, `src/renderer.ts`, `src/simulation.ts` |
| Icons | [Canonical glyph sheet](icons/canonical-glyphs.png) and their in-context deployment/Armory/rail captures | `src/ui-icons.ts`, `src/upgrades.ts`; reuse exact SVGs |
| Components and development UI | [Component captures](catalog.md#ui-components), [level editor](screens/editor/level-editor.png), [campaign editor](screens/editor/campaign-editor.png), [game settings](screens/editor/game-settings.png) | `editor/`, `src/tuning-panel.ts` |

The December 10 [title](screens/title.png), [main menu](screens/main-menu.png), [mission actions](screens/mission-details.png) and [campaign victory](screens/campaign-victory.png) document the previous campaign flow.

## Read before using

- [Campaign asset expansion](campaign-expansion.md) records the new tank models, fleet Hangar, recovery summary and authoring controls.
- [Observed style guide](style-guide.md): implemented appearance, including changes from historical references.
- [Full screenshot catalog](catalog.md): every retained image with its purpose and capture conditions.
- [Asset index](asset-index.md): links to existing source assets; no copied GLBs, textures, maps or marketing art.
- [Coverage and gaps](coverage.md): actual scope and limitations, not a claim to capture every possible frame.
- [Capture procedure](capture-procedure.md): repeatable local build, browser capture, review and refresh.
- [Capture manifest](capture-manifest.json), [editor manifest](editor-capture-manifest.json), [verification](verification.json): provenance, dimensions, hashes and recorded failures.

## Evidence classes

**Viewport screenshot:** the actual mounted game/editor UI. Portrait is 390×844, desktop 1280×800 or 1280×900; terrain inspection uses 1000×800. These are browser viewports, not physical-device captures.

**Renderer canvas export:** the same running game's unmodified WebGL canvas rendered at the selected camera. HTML HUD is excluded so models, props and effects remain visible. These staged closeups are not separate player screens. Their manifest entries identify this explicitly.

**Icon sheet:** exact source SVG paths rendered into a labeled documentation layout. It is not a screenshot of an implemented icon-browser screen.

**Historical / concept:** existing material under `skills/pluto-battle-visuals/references/`, `art/`, `images/` and `prototypes/` retains its prior status. Do not present concept art as shipped gameplay or use old UI over the current lime hologram implementation.
