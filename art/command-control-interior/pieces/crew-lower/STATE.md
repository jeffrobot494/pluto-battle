# Crew lower body (piece 3, prefix cclw)

Status: round 2 (after an independent QA agent compared model vs sheet twice and the findings were fixed). Ready for user review. Not locked.

- Source: leg loft rows traced from `reference-sheet-v1.png` (scale 0.00164 m/px, belt top at -0.395 and feet at world 0 relative to the neck base). Rows are in `../crew-tools/lower-rows.txt`; the Forma code is pasted per eval (octagon `O(xc,yc,hw,hd,k)` loft sections, right leg mirrored).
- Parts: cclw_leg_hull (thigh, knee, shin, boot), cclw_knee_hull, cclw_bands_bronze, cclw_pelvis_hull, cclw_belt_hull, cclw_buckle_hull, cclw_plate_hull, cclw_pouches_bronze.
- Join: belt spans z -0.464..-0.395 (neck-base frame) and covers the upper torso cut at -0.425; pelvis is 0.36 m deep to hide the torso edge.
- `crew-full.glb` = helmet + upper + lower merged; `compare-r1.png` = sheet vs model.
- Known gaps: thigh faceting (inner panel), bigger knee pads, flatter boot toe and sole rim, sloped amber band bottoms, pouch flap detail.

## Round 2 (QA-agent loop)
- Smoothed the leg into big plates (keypoint sections instead of per-row), separate boot block with a step at z -1.30 and a dark sole slab, bigger chamfered forward knee pads, belt/buckle proud of the pelvis, pouch deeper, band depth tuned.
- Deliberately kept: hip depth 0.36-0.40 m (wider than the sheet) so the belt and pelvis cover the 0.35 m deep upper torso edge.
- Remaining small gaps: separate toe-cap block, sloped band bottoms, pouch tilt, oval (vs squarish) top-view ring.
- Compare images: compare-r1.png (before), compare-r2.png (after).
