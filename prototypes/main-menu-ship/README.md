# Main menu prototype: assault ship orbit

A 3D scene of the assault ship (`art/assault-ship-model/assault-ship-v1.glb`, copied here) in space, with the camera slowly circling it. This is the backdrop idea for the main menu, which will later become a top-down cross-section of rooms on the ship.

The scene has:
- a purple/green nebula drawn by a shader on a large sphere, 3,500 stars, and a faceted purple planet far below;
- the ship hovering gently, lit by a warm key light, a purple fill and a lavender rim; bloom applies only to its lime lights;
- a camera that circles at 0.07 rad/s (about 90 seconds per lap), pulled back far enough that the ship's full length fits a portrait screen.

Portrait only, mobile first. On a phone the scene fills the screen. On a desktop it shows a 390 x 844 phone frame that shrinks to fit shorter windows. The renderer sizes itself to that frame (`#screen`), not to the window.

## Run it

- **Standalone:** open `standalone.html` in a browser. Everything (three.js 0.170 and the model) is bundled into that one file, so it also works sent to a phone.
- **Dev server:** run `npm run dev` from the repo root and open `/prototypes/main-menu-ship/`. This loads `main.js` and the `.glb` file directly, so edits show up immediately.

URL options: `?still` stops the orbit, and `?angle=<radians>` sets the camera's starting angle. `preview-phone.png` (390 x 844 viewport) and `preview-desktop-frame.png` (1280 x 900 window) are screenshots taken with these options.

`standalone.html` is generated from `main.js`, so re-bundle it after editing (esbuild `--bundle --format=esm`, with the `.glb` inlined as `window.SHIP_URL`).
