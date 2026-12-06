# crew-helmet state
Status: model round 2 built (user rejected round 1: silhouette and visor wrong), waiting for the user's approval. Not locked.
Piece 1 of 3 of the crew prop (helmet; 2 = crew-upper, 3 = crew-lower). The crew is a PROP, not a gameplay soldier.
Prefix: cchm. Files: helmet.forma (source), helmet.glb (scene export, 512 tris), reference-sheet-v1.png, concept-crop.png.
Frame: origin = centre of the neck base, z 0 = neck base, helmet top z 0.40, faces -Y. Chin bottom z 0.078, visor z 0.137-0.258.
Method (round 2): the shell is the intersection of three extruded silhouettes traced from the sheet with OpenCV
(front, side, top; scale 0.0012 m per sheet px; front and top mirrored for symmetry). The visor is one piece: the skin of the
shell (4 mm proud) inside the traced front visor outline, so it wraps over the front chamfers. Dark frame = same outline
grown 8 mm, 1.5 mm proud. Neck 0.22 x 0.20 x 0.09, charcoal.
Parts: cchm_shell_hull, cchm_pods_hull (ear pods, x +-0.152, y 0.048, z 0.168-0.258), cchm_neck_hull, cchm_frame_dark,
cchm_visor_lime (visor + 3 lime slots per pod).
Known differences from the sheet: the sheet's side view shows the visor reaching y -0.05 (the front view and the side view of the sheet
disagree, the front view wins); the sheet's pods have a dark outline; the sheet's facets are slightly softer.
Round 2b: the centre (outer-face) ear light removed per the user; each pod keeps only its front and back slots.

Round 3 (user: the helmet looked like a square; on the sheet the front angles down anchored by the chin and the face is more concave):
The old shell was the intersection of three straight extrusions with a flat cut at z 0.078, so it was a box with a flat bottom.
Now the shell is a loft of chamfered octagon rows (half-width from the sheet's front view, depth from its side view) intersected with the side
silhouette, retraced with the neck removed below the sloped underside. Result: underside slopes up about 5 cm from the chin toward the back, chin angled
down and back, brow overhangs, face recessed, chamfered corners. Neck is now 0.14 tall so it reaches the sloped underside. 1022 tris.
Still not formally locked.

Round 4 (user: the face and visor were too flat): the face is pushed forward. The shell sections have a centre front panel (half-width 0.055) with angled cheek facets
3 cm behind it, the side silhouette below the brow is moved 2 cm forward, the visor skin is thicker (1.08 scale, about 1.3 cm at the front) and the dark frame 1.045. 1130 tris.
