# Main menu prototype: ship orbit

A 3D scene of the player's ship in space, with the camera slowly circling it. This is the backdrop idea for the main menu, which will later become a top-down cross-section of rooms on the ship.

The scene has:
- a purple/green nebula drawn by a shader on a large sphere, 3,500 stars, and a faceted purple planet far below;
- the ship hovering gently, lit by a warm key light, a purple fill and a lavender rim; bloom applies only to its lime lights;
- a camera that circles at 0.07 rad/s (about 90 seconds per lap), pulled back far enough that the ship's full length fits a portrait screen.

Portrait only, mobile first. On a phone the scene fills the screen. On a desktop it shows a 390 x 844 phone frame that shrinks to fit shorter windows. The renderer sizes itself to that frame (`#screen`), not to the window.

## Ships

The third top button shows the current ship and cycles through them in order:

- **Assault ship:** `art/assault-ship-model/assault-ship-v1.glb`. It has the tappable sections below.
- **Mothership v2:** `art/mothership-model/mothership-v2.glb` (a portrait ship from another session).
- **Mothership v3:** `art/mothership-model/mothership-v3.glb` (the fancier portrait assault base from the same session).
- **Mothership v5:** `art/mothership-v5-model/mothership-v5.glb` (the octopus-style base from the other session: v4 with its armoured citadel, plus a flat ring orbiting under the head, a smaller front hangar with one more on each side, and a frowning brow bar). It replaced v4 in the cycle. Its arms sway (`src/mothership-arms.ts`) and settle to their rest pose in the top view. Its ring spins (`src/mothership-rings.ts`), driven by its own clock, which slows to a stop in the top view so it freezes in place. Its bronze parts are recoloured a bright amber orange matched to the concept art (`art/assault-base-concept-v2`), base `#e8902e` with a faint orange emissive so they read as orange rather than brown under the dark lighting. This is in the prototype only (`recolor` in `SHIPS`); the model file is unchanged. The section-ID occluders follow the moving arms and rings.

The models are not copied here: `ship-files.js` points at the originals under `art/`. The dev server always loads their latest export; `standalone.html` has them embedded, so rebuild it after re-exporting a ship (see below).

None of the motherships have tappable sections yet.

Each ship is centred by its bounding box, and the camera framing is worked out from its size and the screen's aspect. The orbit fits the ship's height and its widest horizontal extent; the top view fits its length against the screen height and its beam against the width. Each ship sets `topUp`, the direction its front faces, which points up the screen in the top view: +X for the assault ship and v2, +Z for v3 and v5 (modelled facing -Y in Forma). Switching ships clears the selection. `?ship=mothership`, `?ship=mothership-v3` or `?ship=mothership-v5` starts on that ship.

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
