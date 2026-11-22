# Pluto Battle scene editor prototype

Open `index.html` directly in a browser. No build, server, dependencies, or game integration is required.

Use **File** at the top:

- **New scene:** name a level, ship, or UI scene.
- **Save scene:** save the scene and camera view in this browser.
- **Load scene:** switch between levels, the ship bridge, and UI examples.

The level names and IDs come from the current project library. Rendered maps, ship geometry, and UI screens are placeholders built with a small standalone WebGL renderer. Drag to orbit and scroll to zoom. Ctrl/Cmd+S opens Save scene.

The prototype stores scenes under `pluto-scene-prototype-v1`. It leaves previous prototype data and real game content untouched.

The [scene editor plan](../../studio-editor-plan.md) describes this narrowed scope and the next integration step.
