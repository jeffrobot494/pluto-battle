# crew-upper state
Status: round 1b built (wrist bands now wrap fully around the arm), waiting for the user's review. Not approved, not locked.
Piece 2 of 3 of the crew PROP (1 = crew-helmet cchm, 3 = crew-lower cclw). Prefix: ccup.
Files: upper.forma (source), upper.glb (9 nodes, 3380 tris), reference-sheet-v1.png, concept-crop.png.
Frame: origin = neck base centre (the helmet's origin), z 0 = neck base, collar top z 0.045, shoulder top z 0, waist cut z -0.425, hands bottom z -0.69, faces -Y.
Scale: 0.0024 m per sheet px (shoulder width with plates 0.61 m). The sheet is not at the helmet sheet's scale; this makes the torso 0.42 m neck-to-waist-cut (world belt top about 1.0 with the helmet neck base at 1.42).
Method: torso = front outline ∩ side outline ∩ chamfer octagon (outlines read off the sheet by eye with a grid, centre x 191.7, collar-top row 333, side-view centre column 455);
plates = front amber outline ∩ side outline ∩ octagon; arms = octagon lofts built per sheet row from the traced front arm mask (OpenCV, last run per row) and a side-depth table;
amber yoke and forearm bands are skins of the torso/arm; chest/back plate skins and elbow pads are hull skins.
Parts: ccup_torso_hull, ccup_collar_hull (0.23 wide, a bit bigger than the sheet's so the helmet neck 0.22 x 0.20 fits), ccup_plates_bronze, ccup_yoke_bronze, ccup_arms_hull, ccup_bands_bronze, ccup_chestplate_hull, ccup_backplate_hull, ccup_elbowpads_hull.
Known differences from the sheet: torso is a straight slab with no pec/abdomen facets beyond the plate skins; gloves are lofted blocks (no separate fingers or thumb); the belt and pouches belong to piece 3;
the top view of the sheet is perspective, so only the front and side views were measured; arm tilt is carried by the lofted sections.
Gotchas: Forma part names persist, strip by prefix ccup_ with ~/gt/strip-ccup.mjs; upper-raw.glb is the unstripped scene export (untracked, not for use).
