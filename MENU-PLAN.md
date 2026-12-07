# Main menu for today's build (Mon Dec 7)

**Goal:** Move the 3D ship scenes from `prototypes/main-menu-ship` into the game as the menu. Put flat 2D buttons on top of them. Drop the in-world holographic menus for this build.

**Timebox:** Aim to finish by 10:00. If it isn't running in the game by 10:30, ship the old menu and leave this work on a branch. Gameplay work starts at 10:15 no matter what.

## Step 0: save this plan

- This plan was pasted into your chat. First, save it to the repo as `MENU-PLAN.md` at the root of the repo, exactly as written, and commit it (stage only that file).
- Then work from the saved copy.

## Flow

1. **Title screen (new)**
   - Use the prototype's opening scene: the Plutonian mothership floating in space over the planet.
   - Overlay a "Plutonian Tactics" title graphic and a Start button.

2. **Start → Command & Control**
   - Use the existing camera zoom from the ship's exterior into the C&C room.
   - Change: the camera goes in through the glowing green windows instead of through the roof. Reuse the green-window transition the hangar already uses.
   - When the window fills the screen, hold the green and load the C&C interior behind it. Fade the green out once loading finishes, so the loading freeze is hidden.

3. **Main menu (in C&C)**
   - Show the room for about 0.5–1 s, then fade in a flat 2D menu with four buttons: Campaigns, Armory, Squad Management, Settings.

4. **Campaigns**
   - Use 2D buttons over the scene. The 3D scene doesn't change.
   - The flow is: choose a campaign, then choose a mission, then start the mission.

5. **Armory**
   - Show the existing armory screen as a 2D overlay. The 3D scene doesn't change.

6. **Squad Management**
   - The camera zooms to the hangar using the existing code and the existing green-window transition.
   - The squad UI appears over the hangar scene.

7. **Start mission → level**
   - Leave the ship scene and load the level's deployment screen.
   - Cover the loading with a simple wipe or fade.

## Integration

- **Start with a quick read, not an audit.** Spend no more than about 10 minutes reading both codebases: the prototype (`prototypes/main-menu-ship`) and the game's current menu code. Write a short note (a few lines) saying where each piece of prototype code will live in the game and which old menu code gets replaced. Then start building. Don't run a separate full audit or planning pass; make decisions as you go.
- Port the code from `prototypes/main-menu-ship` into the game. A light refactor while porting is fine, but don't let it block shipping.
- Leave the prototype as it is.
- Every screen needs a working Back button.

## Button style

- Style every 2D menu button and panel like the 3D solar-system map's hologram: the same flickering holographic look (glow, scanlines, flicker).
- Reuse the map's hologram effect code and colours where possible, rather than designing a new style.
- **Keep the 3D scene visible behind the menu.** The old 2D menu has a solid dark/black background. Remove it. While the player is in the C&C room (and in the hangar), the menu and its overlays have transparent backgrounds, so the 3D room shows through behind the buttons. Use at most a light translucent tint behind text for readability, never an opaque backdrop.

## Not in this build

- In-world holographic menus
- Solar-map planet taps
- Armory projector art
- Any further polish of the 3D scenes

## Done when

- The full flow above runs inside the game on a phone.
- No loading freeze is visible.
- The game can start a mission and get back out to the menu.
