# Task: generate the Pluto Battle crew meshes with rundot

You are working in the pluto-battle repo, folder `art/command-control-interior/pieces/crew-meshgen/`. Read `README.md` there first, and `art/MODELING.md` for the project's model conventions.

## Context
The Command & Control room contains a crew of armoured figures. The crew is a PROP (room furniture), not a gameplay soldier. Do not use `src/soldier-model.ts`. We replaced hand-modelling with AI mesh generation: each crew member is built from 6 rigid pieces (the arm and leg pieces are one right-side mesh, mirrored for the left), so they can be posed seated, pointing and holding a tablet.

Pieces: 1 helmet, 2 torso + pelvis (open shoulder sockets and hip sockets), 3 upper arm, 4 forearm + glove, 5 thigh, 6 shin + boot.

## Reference images (already in this folder)
- `pieces-sheet-v1.png`: the approved split. Front row and side row of all 6 pieces at one common scale. Use it for relative proportions.
- `views-N-*.png`: one 3x2 multi-view sheet per piece (front, back, left / right, top, bottom).
- `N-piece/{front,back,left,right,top,bottom}.png`: the single-view crops used as generator input.
- Design to match: charcoal armour, orange trim, lime visor (helmet only).

## Steps
1. `rundot login` if needed. Check the exact flags with `rundot game generate-3d --help` (`generate-all.ps1` was written from the SDK docs and is untested; fix it if a flag differs).
2. Run the generation for piece `2-torso` FIRST (hardest piece). Provider `hunyuan3d-v3.1-pro`, multi-view: front as `--image-url`, plus back, left, right, top, bottom. Quality `standard`. Output `out/2-torso.glb`.
3. Inspect it (render front/back/side/top, or open in a viewer). Check: matches the sheet, shoulder sockets and hip sockets are open holes, nothing fused or floating, back is plain charcoal (no orange chest panel). If it is bad, try again with a different `--seed`, then `quality high`, then another provider (`rodin-v2.5` supports multi-view too). Report what you tried.
4. Once the torso is acceptable, generate the other five the same way (`generate-all.ps1` loops them).
5. Post-process each GLB:
   - Remesh to about 3000-5000 triangles (helmet, torso) and 1500-2500 (limbs), using `rundot game remesh-3d` or generate-time polycount options.
   - Orient Z up, metres, front toward -Y. Put the origin at the piece's joint pivot: helmet at the neck, torso at the pelvis centre, upper arm at the shoulder, forearm at the elbow, thigh at the hip, shin at the knee.
   - Scale so a standing assembled crew is 1.8 m tall. Approximate heights from the sheet: helmet 0.30, torso + pelvis 0.58, thigh 0.45, shin + boot 0.47, upper arm 0.30, forearm + glove 0.50. Derive the final numbers from the sheet's pixel proportions.
   - Cap or hide the open joint ends so that a neighbouring piece covers them. Do not leave visible holes in a bent pose.
6. Build `crew-assembled.glb`: the pieces placed in a neutral standing pose, arms and legs mirrored for the left side. Also render a seated test pose (hips and knees at 90 degrees) to confirm the joints do not gap.
7. Put final GLBs in `out/` and previews in `out/preview/`. Do not overwrite the existing hand-modelled files in `pieces/crew*`. Commit only your own files.

## Report back
For each piece: which provider/seed/quality finally worked, triangle count, and anything that still looks wrong. Show the assembled preview and the seated test.

## Rules
- Do not invent new design: match the sheets.
- Do not spend credits on more than 3 attempts per piece without reporting first (`rundot credits` shows balance).
