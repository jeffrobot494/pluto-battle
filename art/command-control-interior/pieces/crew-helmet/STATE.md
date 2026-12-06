# crew-helmet state
Status: model built (round 1), waiting for the user's approval. Not locked.
Piece 1 of 3 of the crew prop (helmet; 2 = crew-upper, 3 = crew-lower). The crew is a PROP, not a gameplay soldier.
Prefix: cchm. Files: helmet.forma (source), helmet.glb (scene export, 512 tris), reference-sheet-v1.png, concept-crop.png.
Frame: origin = centre of the neck base, z 0 = neck base, helmet top z 0.40, faces -Y. Chin at z 0.065, visor z 0.14-0.26.
Parts: cchm_shell_hull (8-point lofted shell, front corners 0.034 chamfer so the 0.208 m flat visor face fits; back corners 0.07),
cchm_pods_hull (ear pods x +-0.152, y 0.046, z 0.17-0.27), cchm_neck_hull, cchm_frame_dark (visor frame),
cchm_visor_lime (front panel + side panels wrapping onto the side faces to y -0.05 + ear lights).
Decisions: neck is charcoal like the helmet (sheet), not dark. Visor side panels sit 1.4 mm proud so they do not show as
lime lines in the front view. Assembly joins piece 2 at z 0 (neck base) = shoulder-line + about 0.02 inside the collar.
