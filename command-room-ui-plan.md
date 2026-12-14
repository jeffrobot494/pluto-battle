# Command room UI plan: planet focus, vortex jump, workstation menus

Base: `codex/pluto-loop-review` (5793e4d). Work branch: `task/command-room-ui` in a new worktree
(`pluto-battle-wt/command-room-ui`). Status: implemented on `task/command-room-ui` (547b8ce, e8814cc), not merged.

## What changes, as the player sees it

1. **Planet hint.** On the solar-system table, an L-cornered reticle (four corner brackets) flickers onto a random
   planet every few seconds, holds about a second with a line of tiny unreadable "label" squiggles above it, then
   flickers off. It says "these are tappable" without labels.
2. **Planet focus.** Tapping a planet quickly zooms the camera in (~0.6 s) so that planet sits in the top half of the
   screen. The campaign preview card (unchanged content) sits in the bottom half. Close/Back zooms back out to the table.
3. **Attack = jump without moving the camera.** Attack starts the jump while the player keeps looking at the planet.
4. **New jump effect.** A black / deep-blue / purple vortex swirls into existence in front of the ship, spreads over the
   whole view, green lightning bolts crackle through it, then it blows open ("pow") onto the new planet. Same total
   length as today (normal 2.75 s, quick 1.1 s); reduced motion keeps a short dark fade.
5. **Arrival.** While the vortex covers the screen, the table switches to the planet's globe and the camera to the same
   framing, so when it clears the planet is still top-half, now as the globe with its mission nubbins. The bottom pane
   changes from the campaign preview to the mission pane for the first ready mission. Tapping nubbins and dragging the
   globe work as now; the mission pane is unchanged except for its position.
6. **Workstations are the menus.** Three of the four room workstations show a big label on their main screen:
   ARMORY, HANGAR, SETTINGS (the fourth keeps its current screen and isn't tappable). Tapping one flies the camera to
   it and opens that menu; Back closes it and flies back to the table. Hangar flies toward the station, then fades into
   the existing hangar screen; Back from the hangar returns to the table. "Squads" is renamed "Hangar" in the UI.

## Where things live today (for agent briefs)

- `src/menu-ship-frontend.ts` (563 lines): the bridge presenter. `select()` ~239, `openCard()` ~229, `travelTo()` ~260
  (calls `scene.jump`), `bridgePanel` HTML ~412-461 (preview card, mission card, dock with Armory/Squads/Settings ~455),
  `data-go` handlers ~369, `squads()` ~190, `settings` flag (local settings panel), `renderLabels` ~336.
- `src/menu-ship/ship-scene.js` (1458 lines) + `ship-scene.d.ts`: camera, room view, `roomView` state ~659,
  `MAP_CAMERA` (in room-view.js), jump timeline `JUMP` stages ~1121-1151 (`startJump`, `stepJump`, `exterior.setWarp`,
  `setCharge`, `jumpFov`), `faceForward` ~1438, `flash` overlay ~725, events `select` / `targets` / `pose`.
- `src/menu-ship/holo-map.js` (338): table map; `system` group, `globeHolder` (grows at table centre, blend ~250),
  `focus` of sites, picks.
- `src/menu-ship/exterior.js` (188): gate, charge, warp visuals (the current bright white look).
- `src/menu-ship/room-view.js`: `MAP_CAMERA`, `mapRoomCamera`, `createRoomOverlay`, holo shader patch.
- `src/menu-ship/room-buttons.js`: canvas-texture holo label look (Zen Dots, lime) to reuse for workstation screens.
- Workstation art: `art/command-control-interior/pieces/workstation/STATE.md` — main screen meshes `ccws_screen_screen`
  / `ccws_screengfx_lime`, 1.74 x 0.86 m; copies placed by `model/cc-assemble.mjs` `PLACE`; workstations at |x| > 7.4.
- Sound: `src/audio-bus.ts` only (CLAUDE.md rule). Gate sound is `playGateSound` in the presenter.

## Tasks

Each task is one fresh agent with a short brief: this file's task section, the exact files and line anchors above,
"read ranges, don't read whole large files", "run `npm test` and `npx tsc --noEmit`, commit only your own hunks".
Model per task: **S** = Sonnet (well-scoped), **O** = Opus (shader / camera choreography).

### Phase 0 — setup (me, no agent)
- 0.1 Create worktree + branch from `codex/pluto-loop-review`; confirm unit tests and tsc pass there.
- 0.2 Add Linux rollup/esbuild binaries to the worktree (`--no-save`) only if a browser build is needed here; otherwise
  visual checks use your dev server through Chrome.

### Phase A — planet reticle hint (independent; can run in parallel with D and F1)
- A1 (S) New `src/menu-ship/planet-reticle.ts`: screen-space overlay fed by the scene's `targets` event (x, y, radius,
  visible). Every 2.5-4.5 s pick a random visible planet body (not the same twice in a row, not the home marker),
  draw four L-brackets sized ~1.5x the body radius, stepped-opacity flicker in (~150 ms), hold ~1.2 s, flicker out;
  a squiggle "label" (random SVG path of tiny glyph strokes, seeded per planet so it's stable) above it. Lime holo
  colour, `pointer-events: none`. Hidden while a card is open, focused, jumping, or in a menu. Reduced motion: plain fade.
- A2 (S) Mount it from the presenter; unit test for the scheduler (no repeats, pauses when hidden).

### Phase B — planet focus camera + split layout (B1 before B2)
- B1 (O) Scene API `focusBody(id | null, { seconds })` and `focusGlobe({ seconds })` in ship-scene + d.ts: holo-map
  exposes a body's world position and radius; the camera eases (~0.6 s) from the table orbit to a pose close to the
  body, and a projection lens shift (`camera.setViewOffset`) puts the focus point at the centre of the top half in
  portrait (centre of the left half in landscape). Orbit/zoom drags are disabled while focused on a system body.
  `null` eases back to the table pose. Picking and `targets` must stay correct under the lens shift.
- B2 (S) Presenter + CSS: selecting a body calls `focusBody`; the bridge card docks to the bottom half (portrait) /
  right half (landscape), max 50 % height, scrolls inside. Closing the card / Back calls `focusBody(null)`. Tapping the
  planet the ship is already at focuses it and goes straight to the globe + mission pane (no jump).

### Phase C — jump in place (after B1)
- C1 (S) `scene.jump(world, { inPlace: true })`: skip `faceForward` and the gate-facing camera move; keep the stage
  timings so the total length is unchanged. `travelTo` uses it from the focused view.

### Phase D — vortex effect (D1 can start in parallel with A/B; D2 after C1)
- D1 (O) New `src/menu-ship/jump-vortex.js`: one full-screen pass drawn over the scene (camera-space, so it works
  wherever the camera looks). Shader: polar swirl with fbm noise, black -> deep blue -> purple, an opening radius that
  grows from a point ahead (top-half centre, where the planet is) to past the screen corners ("engulfs the cockpit");
  green lightning as 2-4 procedural jagged bolts re-seeded every 80-200 ms with bright additive cores and short
  flashes; exit "pow": the vortex snaps outward with a brief green-white shock ring and clears. Driven by the existing
  stage values (charge, warpIn, hold, warpOut), so timing doesn't change. Reduced motion: dark fade, no bolts.
- D2 (S) Wire it into `stepJump`; remove/dim the white warp and gate-charge glow in `exterior.js` and the white spots
  during the jump. Sound (optional, via audio-bus): low swirl whoosh + crackles on bolt flashes + a thump at "pow".

### Phase E — arrival onto the globe (after B, C, D)
- E1 (O) In `onPeak` (screen fully covered): switch the map to globe mode instantly (no shrink/grow), place the globe
  and call `focusGlobe` with a framing that puts the globe where the focused planet was, at a similar-or-larger size,
  so nothing seems to move when the vortex clears.
- E2 (S) Presenter: on arrival open `mission-details` for the first ready site (or the first site if none are ready),
  `focusSite` it. The mission pane stays as it is, in the bottom half. Nubbin taps / Next site / globe drag unchanged.
  Back or the pane's × leaves the planet: globe -> table, camera eases out to the table pose.

### Phase F — workstation menus (F1/F2 can start any time; F3+ after B1 for the camera helper)
- F1 (S) Inspect the interior GLB (node script, no edits to art): list the four workstation main-screen meshes, their
  world positions/normals and which is front-left, front-right, port, starboard. Output a small table in this file.
- F2 (S) New `src/menu-ship/station-screens.js`: replace three main-screen materials with canvas-texture holo labels
  (room-buttons.js look: lime frame, Zen Dots, scanline/flicker) reading ARMORY, HANGAR, SETTINGS; hover/press glow.
  Fourth screen untouched.
- F3 (S) Picking + access: raycast the workstation blocks (enlarged boxes) on tap in the room; new scene event
  `on('station', id)`; matching hidden HTML buttons positioned each frame for keyboard/screen readers.
- F4 (O-lite, S ok) Scene `focusStation(id | null)`: camera eases to a pose facing that console's screen, screen in the
  top part of the view; `null` returns to the table pose. Reuses B1's easing.
- F5 (S) Presenter: station taps -> Armory (existing armory route content) and Settings (existing settings panel) open
  in the bottom pane after the camera arrives; Back closes and calls `focusStation(null)`. Hangar: camera move, then
  the existing green-cover fade into `squads()`; returning from the hangar lands on the table pose. Remove the dock's
  Armory/Squads/Settings buttons (keep Next site on globes); rename user-facing "Squads" to "Hangar".

### F1 result: workstation screens
Inspected `art/command-control-interior/model/cc-room.glb` (ship coordinates, floor y 22.7). Hierarchy: `interior > workstationN > ccws_*`
(N = 1..4, each a node with position y 22.7 and a yaw; children `ccws_screen_screen`, `ccws_screengfx_lime`, `ccws_screenback_hull`,
`ccws_bezel_dark`, ...). Each station has ONE `ccws_screen_screen` mesh holding both the main field and the small side screen
(quads), and ONE `ccws_screengfx_lime` mesh holding both screens' graphics, so they cannot be hidden separately by name; the
screen-station code lays an opaque quad 3 cm proud of the main field instead. Viewer = default camera (az pi, z 19.8, looking +Z),
whose left is +X.

| node | station origin (x, z) | main field centre (world) | normal toward operator | as seen from default camera |
|---|---|---|---|---|
| `workstation1` | -8.75, 27.95 | -8.942, 24.254, 28.142 | (0.63, 0.45, -0.63) | front-right (window chamfer) |
| `workstation2` | 8.75, 27.95 | 8.942, 24.254, 28.142 | (-0.63, 0.45, -0.63) | front-left (window chamfer) |
| `workstation3` | -9.25, 23.0 | -9.521, 24.254, 23.0 | (0.89, 0.45, 0) | side-right (starboard) |
| `workstation4` | 9.25, 23.0 | 9.521, 24.254, 23.0 | (-0.89, 0.45, 0) | side-left (port) |

Main field (mesh `ccws_screen_screen`, material `screen`): 1.56 x 0.70 m glowing field inside a 1.74 x 0.86 m bezel
(`ccws_bezel_dark`), leaning back 26.5 deg. In the workstation node's own space: centre (0, 1.5543, 0.2714), normal
(0, 0.4462, -0.8949), screen-up (0, 0.8949, 0.4462), operator on local -Z. The graphics (`ccws_screengfx_lime`, material `lime`)
sit 1.2 cm proud. Side screen: 0.264 x 0.204 m (scale 0.6), centre local (-0.985, 1.454, 0.485), same lean, on the console's
local -X back block. Side-screen graphics are in the same `ccws_screengfx_lime` mesh. Default mapping: front-left (`workstation2`)
= ARMORY, front-right (`workstation1`) = HANGAR, side-left (`workstation4`) = SETTINGS, side-right (`workstation3`) untouched.

### Phase G — checks (after each phase, me)
- `npm test`, `npx tsc --noEmit`; update `tests/cockpit-input.test.ts`, `tests/frontend-controller.test.ts`,
  `tests/pluto-loop.test.ts` where flows changed.
- Visual check at phase ends on a phone-sized and a desktop window via your dev server in Chrome (screens in portrait
  and landscape, reduced motion once). Browser smoke scripts (`test:frontend:browser`, `test:navigation:browser`,
  `test:campaign:browser`) updated for the new flow and run on your machine.

## Order and parallelism
0 -> (A, D1, F1, F2 in parallel) -> B1 -> (B2, C1, F3, F4) -> D2 -> E1 -> E2 -> F5 -> G.
`ship-scene.js` and `menu-ship-frontend.ts` are touched by several tasks: those tasks run one at a time; new-file tasks
run in parallel. Roughly 17 agent runs, most Sonnet-sized.

## Defaults I'll use unless you say otherwise
- Station mapping: front-left = ARMORY, front-right = HANGAR, port side = SETTINGS, starboard = blank (to confirm
  after F1 shows which is which).
- Pluto (home) on the table gets the same focus + card; it has no globe.
- Landscape/desktop: planet in the left half, pane in the right half.
- Back from a planet's mission pane goes straight to the table (no "globe with no pane" state).
