# Crew mesh-generation inputs

The crew is a PROP (room furniture), not a gameplay soldier: it does not use `src/soldier-model.ts`.

Six rigid pieces; arms and legs are generated once (right side) and mirrored for the left:
1 helmet, 2 torso + pelvis, 3 upper arm, 4 forearm + glove, 5 thigh, 6 shin + boot.

- `pieces-sheet-v1.png`: approved split sheet (front row / side row).
- `views-N-*.png`: 3x2 multi-view sheets per piece (front, back, left / right, top, bottom). Torso uses `views-2-torso-v2.png`.
- `N-piece/{front,back,left,right,top,bottom}.png`: single-view crops (496 px) for `rundot game generate-3d`.
- `generate-all.ps1`: runs the Hunyuan multi-view generation for all six into `out/`.

Generated images are AI-made and only approximately orthographic; check the GLBs before use.
