# First-person bridge: spec

Branch `task/first-person-bridge`, worktree `.worktrees/first-person-bridge`, based on `master` at c571c97.
Status: ready to build. This replaces the camera behaviour in `command-room-ui-plan.md` (planet close-ups, table orbit).

## Goal

After Start, the camera flies into the Command & Control room as it does now. Where it stops, a Plutonian soldier is
standing. The player becomes that soldier: a first-person camera, walked around the room with swipes and pinches. No
on-screen joystick. From then on the map never takes the camera away from the soldier's eyes.

## What the player experiences

1. **Arrival.** Start plays today's dive through the window. The soldier is visible at the stopping point as the camera
   comes in. The camera ends inside his head, his body disappears, and the player has control at once. The camera no
   longer drifts round the table by itself.
2. **Look.** A one-finger swipe turns the head left, right, up and down. It never moves the body.
3. **Walk.** Pinching out (fingers apart) walks forward, pinching in walks backward. Movement is along the floor only.
   Looking at the ceiling and pinching out still walks forward at the normal rate.
4. **Solid room.** The player can't walk through the table, consoles, chairs, dais, walls, windows or other soldiers.
   Hitting something at an angle slides along it.
5. **Tap.** Planets and workstations are tapped as now, from anywhere they can be seen.
6. **Planet.** Tapping a planet opens the same campaign preview card in the same place. The camera stays exactly where it
   is. The player is **locked**: no looking, no walking, no tapping other things in the room, until they choose.
   - **Cancel** (or x, Back, Escape) closes the card and returns control.
   - **Attack** stays locked: the FTL sequence plays from where the player is standing and looking, then the menu becomes
     the mission select. Still locked until they **Deploy** or back all the way out, which returns control.
7. **Workstation.** Tapping one walks the player swiftly to it and turns them to its screen while its menu comes up.
   Locked while the menu is open. Back returns control, standing at that workstation. The Hangar walks over, then fades
   to the hangar screen as now; coming back, the player is standing at the Hangar workstation.

## Numbers measured from the room

Ship model space, metres. Floor y = 22.7. The windows are at +Z; the table centre is (0, 24.41). Heights below are above
the floor unless they say otherwise.

| Thing | Value |
| --- | --- |
| Standing crew scale | 1.4 x the battle soldier (`CONFIG.soldier`): 1.57 tall, radius 0.41 |
| Eye height (visor, 0.88 x 1.4) | **1.23 above whatever he is standing on** |
| Spawn: the camera's stop point today | x 0, z 19.81, facing +Z. This is on top of the command dais, 0.68 up |
| Camera at the end of the dive | eye 1.91 (0.68 + 1.23); today it is 4.5. Same x and z. Look at (0, 2.35, 24.41) |
| Dais steps | three, down toward the table: 0.68, 0.46 (z 19.95), 0.23 (z 20.25), floor (z 20.55). About 0.8 wide clear |
| Projector (table base) | roughly circular, x -2.75..2.75, z 21.66..27.16 |
| Dais | x -1.77..1.77, z 18.17..20.55 |
| Armory / Hangar consoles | x 2.31..5.19 / -5.19..-2.31, z 26.86..29.1, chair included |
| Settings / Income consoles | x 7.71..9.95 / -9.95..-7.71, z 21.56..24.44, chair included |

The lower camera is the one intended change to the arrival: 4.5 m is nearly three soldiers high. From 1.91 every planet
is still visible and well separated on a 390 x 844 screen.

**Workstation standing spots** (feet, on the floor). Stand beside the chair, not behind it: from directly behind, the chair back covers
the lower part of the screen. Use whichever of the two is nearer to the player. Look at the centre of the screen.

| Station | Spots (x, z) | Screen centre (x, height, z) |
| --- | --- | --- |
| Armory | (4.95, 26.54), (2.55, 26.54) | (3.75, 1.57, 28.64) |
| Hangar | (-4.95, 26.54), (-2.55, 26.54) | (-3.75, 1.57, 28.64) |
| Settings | (7.39, 24.2), (7.39, 21.8) | (9.49, 1.57, 23.0) |
| Income | (-7.39, 24.2), (-7.39, 21.8) | (-9.49, 1.57, 23.0) |

## Design

### Player state: new `src/menu-ship/bridge-player.js` (+ `.d.ts`)

Pure logic, no DOM and no rendering, so Node tests can drive it. Holds `x, z, yaw, pitch`, the ground height, and an
optional scripted walk. This state, not `roomView.azimuth/radius/lookHeight`, places the camera whenever the player is in the room.

- **Look:** one full-width swipe = 180 degrees of yaw (today's table-orbit rate); one full-height swipe = 100 degrees of
  pitch, clamped to +/-80. The room follows the finger: drag left to turn right, drag up to look down. Put the
  direction in one named constant so it can be flipped after a playtest.
- **Walk:** use the change in finger spread since the last event: `distance = ln(spread / lastSpread) / ln 2 * 3` metres
  (doubling the spread walks 3 m). Direction is the horizontal forward vector from **yaw alone**; pitch never affects it. Ease over about 0.1 s so it feels smooth, and move in substeps of at most
  0.1 m so a fast pinch can't tunnel through anything.
- **Height** is never set by a gesture. It is the ground height at (x, z) plus 1.23, and the ground is 0 except on the
  dais and its steps, where it eases between the step heights. No gravity, jumping or head bob.

### Room collision: new `src/menu-ship/bridge-collision.js`

A circle of radius 0.41 against hand-authored 2D footprints (boxes, polygons, circles) in one data table, with sliding.
Build the table from the numbers above and the room GLB; trace the walls from the floor's outline.

- Don't collide against raw triangles with a step-height rule. I tried that on this room: the 0.41 m body is trapped on the
  dais at spawn, because the steps are narrow and shallow. Model the dais as a solid footprint with a **walkable
  corridor** down the steps (body centre within about |x| <= 0.3), funnelled slightly at the bottom so it's easy to walk
  back up.
- Operators are inside their console and chair footprints. The commander and the map-watcher (at (2.65, 21.9), radius 0.41) need
  their own. The four patrols are moving circles: they block the player, and a patrol **waits** when the player is in its
  way instead of walking through him.
- If the player ever ends up inside a footprint, push him out to the nearest free point.
- CLAUDE.md's `src/world-collision.ts` rule covers the battle world's terrain, cover and vehicles. This room has none of
  those, so it gets its own module; don't add the room to `world-collision.ts`, and don't call battle backends here.

### The soldier's body (`room-crew.js`)

Add one player soldier the way patrols are made: a clone of `mapwatcher` (scale 1.4, standing straight) with a crew body
mesh; use `operator4`'s rank armour. Define no new soldier geometry, materials or colours.

- Visible at spawn during the dive in. Hidden once the camera is within about 0.7 m of his head, and for the whole time the player
  controls him. Never let the camera render the inside of the body.
- He moves with the player state, so he's in the right place when the camera leaves his head.

### Scene (`ship-scene.js`, `ship-scene.d.ts`)

- **Dive in.** `buildCommandPath` ends at the spawn eye position and look. Keep the rest of the path, timing and window
  crossing as they are; in particular leave the `alongside` control point at its current height (4.5 m), so the lower
  ending doesn't drag the path through the consoles or crew.
- **Input.** While the player is in control: one finger looks, two fingers walk, a short still touch taps (keep today's tap limits: under
  10 px, under 0.8 s). When a pinch ends with one finger still down, that finger does nothing until every finger has
  lifted; a pinch never taps. A `pointercancel` ends the gesture cleanly. Desktop: WASD (or the arrow keys) walks and strafes relative to the facing at 3 m/s while the player has control; the mouse drags to look and clicks to pick; the wheel does nothing in the room. Keys go by position (`KeyboardEvent.code`), are ignored while typing in a field or with Ctrl/Alt/Meta, and are dropped when control is lost or the window loses focus.
- **`setControl(on)`** replaces `idleOrbit(on)`. When off, the canvas ignores look, walk, and taps on planets and stations, and any gesture or easing
  in progress stops. Taking control back must not apply movement from a finger that was already down.
- **`walkToStation(id)`** replaces `focusStation`. Walks to the spot in 0.4 to 0.9 s depending on distance, turning the short way
  round to face the screen, and resolves true on arrival, false if interrupted. The route goes **around** the table and consoles (a small path search over the
  collision footprints is enough), never through them. Reduced motion: cut there with the existing `dissolve()`.
- **Jump.** Always plays in place, from the player's current view, for every destination including Return Home and Retry.
  `jump` loses its `stay` option. The vortex already opens ahead of wherever the camera faces. Keep the FOV kick and
  shake; both must be exactly zero afterwards.
- **Leaving.** Back on the clear room walks the player to spawn (same routine as a workstation walk), then plays the dive
  in reverse. The soldier reappears as the camera pulls out of his head. The next Start begins at spawn again.
- **Remove** what this replaces: the lens (`setLens`, `stepLens`, `focusBody`, `focusGlobe`, `setLensArea`, the view offset), the
  table orbit, map zoom, `settleTo` / `faceForward`, `maxCameraRadius` and its obstacle list. Leave no dead code paths.
  Keep the title-screen camera and everything outside this room unchanged.
- **Picking.** Planet touch areas are at least 30 px, so from across the room they can cover a workstation behind the
  table. If the tap ray hits a station's box and the tap is outside the planet's *drawn* disc, the station wins.

### Menus (`menu-ship-frontend.ts`, `menu-ship.css`)

- The presenter already computes the unlocked state: `table` in `render()` (clear map, no card, no jump, no planet route,
  no station, no error pane). Call `scene.setControl(table)` from it; also lock from the moment a station is tapped, and while a dialog is open. One source of truth for the lock: don't
  add a second flag.
- While locked by a card, taps on the room no longer switch to another planet or close the card.
- Cards and panels keep their current look, size and position. `lensFor` / `data-split` may remain only as layout
  state, renamed to suit; they no longer mean a camera move. Remove `syncLens` and the lens-area measuring.
- **Mission select.** The planet on the table still turns into its globe, and it stays planet-sized since the camera doesn't approach. `Next site` is
  therefore the main way to switch missions. Site markers that are on screen can still be tapped, and dragging the globe
  still turns the globe (never the camera). These two are the only room input allowed while locked.
- Tapping the planet the ship is already at goes straight to mission select, as now, and locks the same way.
- A failed jump shows the existing Retry / Cancel pane and stays locked until one is chosen.
- The income notice and receipts behave as they do now. The planet reticle hint stays, on the clear room only.
- Keyboard and screen-reader buttons for planets and stations must keep working wherever the player is looking.

## Out of scope

New art, sounds or hints, WASD controls, a joystick, talking to crew, changes to the title screen, hangar screen, jump
effect, campaign rules or battles.

## Tests

New Node tests for the two new modules:
- look clamps and direction; walking at pitch +80, 0 and -80 covers the same distance and never changes height on flat floor;
- from spawn, walking forward goes down the steps to the floor, and the player can walk back up;
- every workstation spot is free and reachable from spawn, and every route stays out of all footprints;
- a huge single pinch can't cross the table or a wall; sliding works; no random walk ever ends inside a footprint;
- a pinch followed by one remaining finger neither looks, walks nor taps;
- locked input does nothing, and unlocking with a finger down causes no jump in position or view.

Also check the footprint table against `cc-room.glb`, so a future room model that moves a console fails a test.

Update for the new flow: `scripts/menu-ship-smoke.mjs`, `menu-ship-mission-smoke.mjs`, `income-smoke.mjs` (it aims the
camera with `__menu.setRoomView({ azimuth })`), `bridge-review.mjs`, `campaign-smoke.mjs`, `pluto-loop-smoke.mjs`. Replace
`setRoomView` with `__menu.setPlayer({ x, z, yaw, pitch })` and add a `__menu.player` getter.

## Done when

- `npm test`, `npx tsc --noEmit` and the updated smoke scripts pass.
- You have played it at 390 x 844 with touch, and looked at screenshots of: the dive's last frames (soldier visible, then gone, never clipped);
  the arrival view; looking up and down; standing against the table, a wall and a patrol; all four workstations; the preview
  card; mid-jump; mission select; and control returning after Cancel. Also check 320 x 568, one landscape size, and reduced motion.
- Open the preview card, Cancel, then Attack and back out: the camera position and rotation are identical before and after
  each (except the jump's own shake while it plays).
- The menu's frame rate is no worse than on `master`.
- The bridge screenshots in `docs/visual-reference/` are refreshed following its capture procedure.

## Working notes

- Read `CLAUDE.md` and `AGENTS.md` first. Run `npm ci` in this worktree. Commit your own changes on this branch; don't merge.
- `ship-scene.js` is one long closure. Line numbers move, so search for the function names given here.
- If something here turns out to be wrong or unworkable, stop and report it rather than quietly building something else.
