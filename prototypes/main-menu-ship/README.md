# Main menu prototype: ship orbit

A 3D scene of the player's ship in space, with the camera slowly circling it. This is the backdrop idea for the main menu, which will later become a top-down cross-section of rooms on the ship.

The scene has:
- a purple/green nebula drawn by a shader on a large sphere, 3,500 stars, and a faceted purple planet far below;
- the ship hovering gently, lit by a warm key light, a purple fill and a lavender rim; bloom applies only to its lime lights;
- a camera that circles at 0.07 rad/s (about 90 seconds per lap), pulled back far enough that the ship's full length fits a portrait screen.

Portrait only, mobile first. On a phone the scene fills the screen. On a desktop it shows a 390 x 844 phone frame that shrinks to fit shorter windows. The renderer sizes itself to that frame (`#screen`), not to the window.

## Ships

Two ships are kept. The prototype opens on the first; the third top button shows the current ship and toggles between them:

- **Mothership v6 (charcoal), the default and the chosen design:** `art/mothership-v6-model/mothership-v6.glb`, rebuilt from per-piece Forma models (`art/mothership-v6-pieces`, assembled by `art/mothership-v6-model/assemble-v6.mjs`): a wide head, fortress top, jutting bridge, and long snaking arms with afterburners. The model's purple armour is recoloured dark charcoal here (`recolor` in `SHIPS`; the model file is unchanged), and its bronze parts are an amber orange. Its arms sway (`src/mothership-arms.ts`, with `MOTHERSHIP_V6_ARMS` for v6's arm roots) and settle to their rest pose in the top view; the afterburners flare as their arm rises. The button shows it as "Mothership v6". It has four tappable rooms (see below).
- **Assault ship:** `art/assault-ship-model/assault-ship-v1.glb`, the original rectangular battleship. It has the tappable sections below.

The earlier motherships (v2, v3, v4, v5 and v6 in purple) were removed from the prototype; their models are still under `art/`. The code for animated rings (`src/mothership-rings.ts`) and hidden nodes (`hide`) is still in `main.js` for future ships.

The models are not copied here: `ship-files.js` points at the originals under `art/`. The dev server always loads their latest export; `standalone.html` has them embedded, so rebuild it after re-exporting a ship (see below).

Each ship is centred by its bounding box, and the camera framing is worked out from its size and the screen's aspect. The orbit fits the ship's height and its widest horizontal extent; the top view fits its length against the screen height and its beam against the width. Each ship sets `topUp`, the direction its front faces, which points up the screen in the top view: +Z for the mothership (modelled facing -Y in Forma) and +X for the assault ship. Switching ships clears the selection. `?ship=assault` starts on the assault ship.

## Top buttons

A row of buttons sits across the top of the screen, styled with the tokens from `src/mission.css`, with 44 px touch targets that clear the phone's safe area.

- **Top view:** over 1.2 s the camera flies to a fixed overhead view with the nose pointing up the screen. During the move the lens narrows from 40° to 14° and the camera pulls back to keep the ship the same size on screen, so the result looks nearly flat, like a plan. The ship stops hovering, and lavender edge lines fade in so each deck level stands out. This is the starting point for the room cross-section.
- **Orbit:** returns to the circling camera, which carries on from where it paused.

`?view=top` starts the page in the top view.

## Manual camera

With nothing selected in the orbit view, dragging rotates the camera. Left and right spin it around the ship; up and down tilt it, from slightly below the ship to steeply above. It coasts briefly after release. Auto-rotation resumes 10 seconds after the last manual adjustment (`MANUAL_HOLD_SECONDS`), easing back in from where the camera was left, and the tilt drifts back to the default. With a section selected, swipes still move between sections instead (see below), and the top view stays fixed.

## Sweeping spotlights

On top of the fixed lighting, two white spotlights and one green beam sit out around the ship and aim at points that pan back and forth across the hull, so soft-edged pools of light sweep over its surfaces (the white spots have soft 12° cones). The green beam is a narrow 6° cone, and it is a stylised light wash rather than a real spotlight: the purple hull reflects almost no green, so a physically lit green spot only darkens it. Instead the hull's shader adds green light inside the panning cone without multiplying it by the surface colour (`GREEN_BEAM` and `addGreenWash`), on faces turned toward the beam. Its source stays on the camera's side of the ship, swinging up to about 60° either way, so the pool always lands on visible faces. It reads as a green pool on purple, like the concept art's green glows. The sources also drift slowly around the ship. Positions, aim, reach and power scale with the current ship's size (`SPOTS`, `SPOT_POWER` and `updateAccentLights` in `main.js`). `?lights=0` turns them off for comparison.

## Zoom

The mouse wheel and a two-finger pinch zoom the camera in every mode: orbit, top view, and zoomed into a section. Zoom scales the camera's distance from about 3x closer to 2x farther (`ZOOM_MIN`/`ZOOM_MAX`). The wheel eases; a pinch follows the fingers directly. Zooming counts as a manual adjustment, so auto-rotation holds for 10 seconds as after a drag. A second finger cancels whatever the first was doing, so a pinch never also rotates, taps or swipes. Switching ships resets the zoom.

## Mothership v6 rooms

v6 has four tappable rooms, built from the model's own geometry rather than proxy boxes:

- **Command & Control** (`command-control`): the cockpit on the top deck.
- **Front-left block** (`front-left`), **Front block** (`front`) and **Front-right block** (`front-right`): three rim blocks on the front of the saucer, R7, R9 and R11 on the numbered sheet (210-242, 258-282 and 300-336 degrees in `body.forma`; the front block holds the front hangar). Their screens are still to be named.

`art/mothership-v6-model/split-rooms-v6.mjs` moves these out of the assembled hull and command meshes into `ship/rooms/<key>` groups in `mothership-v6.glb` (one mesh per material). A rim block is every triangle, of any material, that lies on that block's own loft (its `RB(...)` in `body.forma`, copied into the script), so the cut follows the block's real outline, end panels included. Triangles that cross a block's border (the model's triangles don't line up with the seams between pieces) are cut in two at the border, so the edges are clean. If the blocks change in `body.forma`, update `RIM_BLOCKS` in the script. Run it again after re-assembling v6. In `main.js`, the v6 entry's `rooms` list turns each group's meshes into that section's hit-and-outline shape, at its exact place, so taps, outlines and the zoom framing follow the real silhouettes. Later, a room's shell can be hidden on zoom to show an interior. A room missing from the model logs a warning.

Taps test the rest of the ship as well, and only the nearest hit counts, so tapping something in front of a section (such as a swaying arm) doesn't select the section behind it. This applies to the assault ship too.

## Tappable sections

Seven sections of the assault ship can be tapped: the **command module** (the tower's upper three blocks), the **tower base** (its large bottom block), **deck modules 1-3** (the three boxes on top), the **upper deck** they all rest on, and the **forward hangar** (a slice of the main hull around the forward side hangars). Each is a set of invisible proxy shapes that match that part of the model (`ASSAULT_SECTIONS` in `main.js`). If the ship model changes, these proxies need updating.

- **Outlines:** every section has a faint teal outline, and the selected one gets a stronger, thicker, slowly pulsing outline. A section flashes bright while pressed. The outlines come from a section-ID buffer. Each frame the proxies are drawn in flat ID colours, with the real ship drawn black in front so hidden parts stay hidden. One screen pass then draws a line wherever the ID changes, with a strength per section. This means touching sections, such as the boxes on the deck, keep separate outlines, and the outlines follow the silhouettes from any angle. It costs one extra render, not one outline pass per section.
- **Tap a section:** selects it and zooms in close. The section's bounding sphere is 0.8 times the screen width (`FOCUS_FRAME`), so larger sections overflow the screen. This is deliberate: the exterior will later be cut away to show interiors with tappable consoles. The zoom keeps the current view (orbit keeps circling, the top view stays overhead). Tapping another section glides there. Tapping empty space deselects and zooms out.
- **Swipe, with a section selected:** moves to the nearest section in that direction on screen, carousel style (swipe left to bring in the section on the right). Directions are measured from each section's current position on screen, so they follow the camera. In the top view the sections run up and down the ship; in orbit their directions change as the camera turns. The deck, hangar and tower base use swipe anchors where they are actually exposed: the deck's open forward end, the hangar on the hull's flank, and the tower base's aft edge.

`?focus=<key>` (`command`, `tower-base`, `module-1`..`module-3`, `deck`, `hangar`) starts zoomed in on a section. `window.__menu` is a test hook used by the screenshot scripts.

## Run it

- **Standalone:** open `standalone.html` in a browser. Everything (three.js 0.170 and the ship models) is bundled into that one file, so it also works sent to a phone.
- **Dev server:** run `npm run dev` from the repo root and open `/prototypes/main-menu-ship/`. This loads `main.js` and the ship models from `art/` directly, so edits and re-exports show up on reload.

URL options: `?still` stops the orbit, and `?angle=<radians>` sets the camera's starting angle. `preview-phone*.png` (390 x 844 viewport: overview, top view, mothership, and zoomed-in sections) and `preview-desktop-frame.png` (1280 x 900 window) are screenshots taken with these options.

**Rebuilding `standalone.html`:** it is a snapshot. It bundles `main.js` with three.js and embeds every ship model as base64, so it must be rebuilt after changing `main.js` or re-exporting a ship. From the repo root, run:

```
node prototypes/main-menu-ship/build-standalone.mjs
```

The script uses the esbuild that comes with vite and prints each model's path and save time, so you can confirm it picked up your latest export. The page parses the embedded models with `GLTFLoader.parse` instead of fetching them, because sandboxed previews such as the Claude chat preview can't proxy `fetch(Request)` and fail with `DataCloneError`.
