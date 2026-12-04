# Main menu prototype: assault ship orbit

A 3D scene of the assault ship (`art/assault-ship-model/assault-ship-v1.glb`, copied here) in space, with the camera slowly circling it. This is the backdrop idea for the main menu, which will later become a top-down cross-section of rooms on the ship.

The scene has:
- a purple/green nebula drawn by a shader on a large sphere, 3,500 stars, and a faceted purple planet far below;
- the ship hovering gently, lit by a warm key light, a purple fill and a lavender rim; bloom applies only to its lime lights;
- a camera that circles at 0.07 rad/s (about 90 seconds per lap), pulled back far enough that the ship's full length fits a portrait screen.

Portrait only, mobile first. On a phone the scene fills the screen. On a desktop it shows a 390 x 844 phone frame that shrinks to fit shorter windows. The renderer sizes itself to that frame (`#screen`), not to the window.

## Top buttons

A row of buttons sits across the top of the screen, styled with the tokens from `src/mission.css`, with 44 px touch targets that clear the phone's safe area.

- **Top view:** over 1.2 s the camera flies to a fixed overhead view with the nose pointing up the screen. During the move the lens narrows from 40° to 14° and the camera pulls back to keep the ship the same size on screen, so the result looks nearly flat, like a plan. The ship stops hovering, and lavender edge lines fade in so each deck level stands out. This is the starting point for the room cross-section.
- **Orbit:** returns to the circling camera, which carries on from where it paused.

`?view=top` starts the page in the top view.

## Command module (first tappable room)

The tower's blocks (command module) have a faint teal outline (`#a1ddd7`) that pulses slowly, so it reads as a button. `OutlinePass` draws it from invisible boxes that match the tower's blocks (`commandModule` in `main.js`). The outline traces their on-screen shape, so it follows the module's silhouette at any camera angle and in both views. It brightens while pressed. The same boxes are used for tap hit-testing.

- Tapping inside the outline zooms the camera to the module over 1 s and keeps the current view mode. Orbit keeps circling, tighter, around the module. The top view stays fixed overhead, closer. In both cases about 9 m of ship fits across the screen.
- Tapping empty space zooms back out. Switching views keeps the zoom.

`?focus=command` starts zoomed in. `window.__menu` is a small test hook used by the screenshot script.

## Run it

- **Standalone:** open `standalone.html` in a browser. Everything (three.js 0.170 and the model) is bundled into that one file, so it also works sent to a phone.
- **Dev server:** run `npm run dev` from the repo root and open `/prototypes/main-menu-ship/`. This loads `main.js` and the `.glb` file directly, so edits show up immediately.

URL options: `?still` stops the orbit, and `?angle=<radians>` sets the camera's starting angle. `preview-phone*.png` (390 x 844 viewport: orbit, orbit zoomed to the command module, top view, top view zoomed) and `preview-desktop-frame.png` (1280 x 900 window) are screenshots taken with these options.

`standalone.html` is generated from `main.js`, so re-bundle it after editing (esbuild `--bundle --format=esm`, with the `.glb` inlined as base64 in `window.SHIP_GLB_BASE64`). The standalone page parses that directly with `GLTFLoader.parse` instead of fetching a `data:` URL. Sandboxed previews such as the Claude chat preview can't proxy `fetch(Request)` and fail with `DataCloneError`.
