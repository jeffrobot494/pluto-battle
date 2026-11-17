# Plutonian Tactics Start screen plan

Build a fixed-camera Three.js scene on the ship’s lower bridge. In portrait, reserve the top for the title, fill the viewport beyond the railing with the planet and battle, and put the glowing tactical table within thumb reach at the bottom. Two officers frame the table. A capital ship drifts against the horizon while smaller craft fly over the surface. In landscape, widen the view and frame the table separately so every control stays on screen.

[Lower Bridge reference](images/Plutonian%20Tactics_%20Lower%20Bridge%20Revealed.png)

## What runs on the phone

| Element | Implementation |
| --- | --- |
| Bridge and crew | Model the upper platform, railing, table and lower-deck consoles as simple meshes. Bake contact shadows and colored light into the art. Give the two officers readable humanoid silhouettes, angular charcoal armor, neon-lime accents, dark green capes and pale hair. Reuse the same parts for a few distant crew. Use head turns, weight shifts and an occasional hand gesture on short loops. |
| Ships | Build one capital ship with the reference’s wedge-shaped hull and green running lights. Use a small panel texture and emissive accents. Instance one much simpler fighter mesh along several scripted paths. Use short green engine streaks to sell speed. |
| Planet and sky | Bake rust-red dunes, eroded ridges, canyons and craters into a texture on a low-poly sphere. Drift patches of airborne dust over the surface. Add a thin blue rim and a static nebula backdrop. Anchor impacts and smoke to the terrain. |
| Surface battle | Run a timed sequence of fighter passes, brief laser bursts, flashes and drifting smoke. A few fighter passes release a visible bomb that hits a surface anchor and triggers a flash, an expanding explosion sprite and lingering smoke. Stagger events across the visible hemisphere and vary their timing so the loop feels active. Use a shared sprite atlas and fixed pools for effects. |
| Map table | Use a green emissive map with a slow scan sweep, pulsing markers and an occasional moving contact. Place raised 3D button caps along the near edge. Keep the area behind the labels dark and keep the scan sweep behind the controls. |

Drive fighters, bombs and effects from the same elapsed-time clock so flashes match impacts at either frame rate. Use baked lighting and emissive textures for the bridge and map glow.

## Controls and game flow

- Make the Start screen the normal entry point. The proposed table controls are **Campaign**, **Armory** and **Simulator**. Read the save to show **Continue Campaign** when a run is active. Send players to the existing planet picker or their current mission sites, and use the existing Armory and Simulator flows. [App entry point](src/app.ts)
- Render each button’s cap in 3D. Project its anchor into a native HTML button that supplies the readable label, focus ring and touch target. Keep the interactive area at least 48 × 48 CSS pixels and sync hover, focus and press states with the mesh. Check that the officers and table rim never obscure the projected controls within supported layouts.
- Show the title and usable controls over an optimized still while the scene loads. Resolve campaign status through the existing store, with **Campaign** as the initial label. Use the same controls in a readable layout if WebGL is unavailable, the context is lost or an asset fails to load. With reduced motion enabled, present a still composition.
- Hand off with a launch destination and the loaded store if available. Stop and dispose of the title scene before the destination creates its renderer. Pause animation while the app is hidden and resume from the same point. Reuse the existing world-to-screen projection approach. [Ship flow](src/ship.ts) · [Ship scene](src/ship-scene.ts)

## Build order

1. **Prove the composition and input.** Block out the bridge with primitive meshes in Three.js. Set up portrait and landscape framing and make all three table controls work with touch and keyboard. Use the existing planet selection and Armory/Simulator screens as the destinations.
2. **Prove the battle and measure it on a phone.** Add the textured planet placeholder, one fighter pass, one laser volley and one complete bomb-to-impact sequence. Add the table sweep. Profile the busiest frame on a physical phone before adding more art or effects.
3. **Make the final assets in Blender.** Use Blender MCP to model the bridge, officers and ships, preview the camera framing and bake any simple officer keyframes. Keep the editable Blender source and a repeatable export. Export compact GLBs with shared materials and named anchors for table controls. Keep fighter paths, effects and table animation in Three.js so we can tune them in-game.
4. **Integrate and verify.** Swap in the assets, produce the fallback still from the finished composition and tune the battle loop. Verify cold load, save and no-save flows, keyboard and touch, safe areas, rotation, reduced motion and WebGL fallback. Check asset URLs under the RUN host’s versioned path. Update the smoke test to enter through the Start screen and exercise the existing campaign flow. [Campaign smoke test](scripts/campaign-smoke.mjs)

## Mobile targets

These are initial budgets for the prototype. Confirm them on the Pixel 10 in Chrome, the project’s existing reference device, and check the lower tier on an older phone or the hosted mobile WebView.

| Measure | Initial target |
| --- | --- |
| Frame pacing | 60 FPS on Pixel 10, with 95% of frame intervals under 20 ms over a five-minute run. Use a paced 30 FPS tier for slower devices. Capture the busiest explosion and smoke bursts in both orientations. |
| Render workload | At most ~40 draw calls and ~35,000 visible triangles in the busiest frame. Start at a device pixel ratio cap of 1.25 and step down toward 1.0 if frames run long. Reduce smoke overlap and distant craft first on the lower tier. |
| Transfer | Aim for at most 250 KB of first-paint art and 2 MB total of Start-screen art, including GLBs, textures, effects and the fallback still. Load 3D art after the controls can render. |
| Lifecycle | Verify that hidden pages stop drawing, leaving the title frees its GPU resources, and repeated mounts in testing keep texture and geometry counts stable. |

The first milestone is a playable graybox with a tappable table and a complete bomber pass visible on a phone. Confirm the composition and frame pacing there before investing in final models.
