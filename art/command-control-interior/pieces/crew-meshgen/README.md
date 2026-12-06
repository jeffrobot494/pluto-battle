# Crew mesh-generation inputs (ABANDONED, Dec 6)

The mesh generator had its own problems, so the room crew now use the game's soldier model instead (`../../model/cc-crew.mjs`,
see `../../model/README.md`). This folder is kept only as a record; do not build on it. The notes below describe the abandoned
attempt, which treated the crew as a separate prop that did not use `src/soldier-model.ts`.

Six rigid pieces; arms and legs are generated once (right side) and mirrored for the left:
1 helmet, 2 torso + pelvis, 3 upper arm, 4 forearm + glove, 5 thigh, 6 shin + boot.

- `pieces-sheet-v1.png`: approved split sheet (front row / side row).
- `views-N-*.png`: 3x2 multi-view sheets per piece (front, back, left / right, top, bottom). Torso uses `views-2-torso-v2.png`.
- `N-piece/{front,back,left,right,top,bottom}.png`: single-view crops (496 px) for `rundot game generate-3d`.
- `generate-all.ps1`: runs the Hunyuan multi-view generation for all six into `out/`.

Generated images are AI-made and only approximately orthographic; check the GLBs before use.
