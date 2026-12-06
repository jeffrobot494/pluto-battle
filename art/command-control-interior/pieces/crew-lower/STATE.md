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

## Round 3 (overlay-driven)
- Tool: `crew-tools/overlay.py` registers the sheet and model at 0.00164 m/px (front/side/back) and reports silhouette and amber IoU. Latest: front 0.96 / side 0.90 / back 0.95 silhouette; amber 0.71 / 0.72 / 0.70. Image: `overlay-r3.png`.
- Fixed the pelvis/belt/pouch widths and depth to the sheet (hip depth no longer padded). To keep the join clean the UPPER torso is now tapered at the bottom (ring hw 0.145, hd 0.13 at the cut) and trimmed to end at z -0.395 where the belt starts. This changed `pieces/crew-upper/upper.glb` and `helmet-on-upper.glb`; the Forma torso edit is not in `upper.forma` yet (it is an `intersect` of ccup_torso_hull with a tapered loft, then a z >= -0.395 box).
- Added: V pelvis plate, back plate, pouch flaps, boot toe cap, tilted shin bands (front lower than back), knee pads pulled back.
- Still missing vs the sheet: thigh inner/outer panel lines, heel step, pouch tilt/rounding, sloped outer band bottoms, belt colour contrast.

## Round 4 (zoomed reading of the sheet)
- Read the sheet at 2.6x and rebuilt features rather than tuning silhouettes: belt ring back to the sheet's width (hw 0.204, hd 0.142, big chamfers; the torso waist is only 0.14 wide so the belt is a visible ledge), thigh plate top sloped (inner z -0.607 to outer -0.514), inner thigh chamfer strip, octagonal knee pads on a dark knee joint, shin band with trapezoid bottom plus V notch under the pad plus front-to-back tilt, ankle guard with V bottom, boot with toe cap and a 0.045 m sole (hull, not dark), pouches restored to the side-view position (yc 0.039).
- Metrics (overlay-r4.png): silhouette front 0.95 / side 0.90 / back 0.94; amber 0.59 / 0.67 / 0.60. Amber IoU is noisy (shading drops pixels), silhouette is stable.
- Known gaps: dark hip recess and codpiece shape, knee pad barely proud (reads weakly without outlines), thigh hem, pouch tilt, back plate shape, belt reads weakly in the same-colour hull.
- Tools added: crew-tools/tqcmp.py (3/4 sheet vs model).

## Round 5 (belt and feature hunt)
- User feedback: the waist belt was not really modelled. Read belt crops at 3x (front, side, back, top): the belt is a strap ring (outer hw 0.168, hd 0.133, hole hw 0.14 hd 0.105) standing off a narrower dark waist body, with a raised chamfered buckle plate (0.118 x 0.08, 0.025 proud), a raised lighter trapezoid inset on the back, and amber pouches hung on the ring sides with a charcoal base trim. Upper torso bottom now tapers to hw 0.134 / hd 0.10 at z -0.395 so it sits inside the ring (upper.glb and helmet-on-upper.glb re-exported).
- New material usage: `hulllt` (lighter charcoal 0.25,0.245,0.265) for belt, buckle, back inset, knee pads, ankle guard so they separate from the body the way the sheet's lighter plates do. The preview renderer shows hulllt with its own colour.
- Removed the glitchy toe cap, ankle guard is now a front-only shield, dark knee joint wraps the back.
- Metrics: silhouette front 0.95 / side 0.90 / back 0.94, amber 0.72 / 0.60 / 0.65 (overlay-r5.png).
- Still wrong: top view ring squarer than the sheet's oval; pouch tilt; knee pads still blocky; back view hip yoke; pelvis side stubs. forma source for the legs is not saved as a file (code was evaluated inline), the GLB is the source of truth.
