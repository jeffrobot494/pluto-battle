# Crew lower body (piece 3, prefix cclw)

Status: round 1, waiting for review. Not locked.

- Source: leg loft rows traced from `reference-sheet-v1.png` (scale 0.00164 m/px, belt top at -0.395 and feet at world 0 relative to the neck base). Rows are in `../crew-tools/lower-rows.txt`; the Forma code is pasted per eval (octagon `O(xc,yc,hw,hd,k)` loft sections, right leg mirrored).
- Parts: cclw_leg_hull (thigh, knee, shin, boot), cclw_knee_hull, cclw_bands_bronze, cclw_pelvis_hull, cclw_belt_hull, cclw_buckle_hull, cclw_plate_hull, cclw_pouches_bronze.
- Join: belt spans z -0.464..-0.395 (neck-base frame) and covers the upper torso cut at -0.425; pelvis is 0.36 m deep to hide the torso edge.
- `crew-full.glb` = helmet + upper + lower merged; `compare-r1.png` = sheet vs model.
- Known gaps: thigh faceting (inner panel), bigger knee pads, flatter boot toe and sole rim, sloped amber band bottoms, pouch flap detail.
