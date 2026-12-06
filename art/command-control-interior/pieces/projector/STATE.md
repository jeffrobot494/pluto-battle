# projector state
Status: round 3 done (body rebuilt: near-vertical wall + 45 deg shoulder band, chunky bevelled corner blocks, height
raised and re-matched to the sheet in the compare images). Code: projector.forma (14 parts). Owner prefix: ccpr.
Size and place: origin, on z 0. Octagon, flats on the axes. Wall base 2.45 across-flats radius; blocks reach 2.75
(overall ~5.5 m). Heights (final, after the _zs=0.80 factor every part applies): wall 0-0.61 (8 deg lean), shoulder
band 0.62-0.86 (~47 deg), corner blocks 0.90, vent block 0.82, step1 1.00, step2 1.11, rim 1.23, field 1.18,
holo cone 1.18 -> 1.78 (r 1.0 -> 1.6). Map piece should sit above z ~1.2 centred on (0,0). Triangles: 3076.
Parts: ccpr_wall_hull (revolve octagon, bevelled), ccpr_shoulder_hull (separate revolve band, inset 2 cm so the
wall/shoulder seam reads), ccpr_blocks_hull (8 wedge blocks: footprint prism 0.8 -> 1.2 wide intersect side-profile
prism (vertical foot, 20 deg upper face, flat top), bevel 0.05, flat shaded), ccpr_vblock_hull (+Y vent block,
extrude2d profile, bevel 0.04), ccpr_ventbox_dark + ccpr_vent_lime (5 bars), ccpr_plates_bronze (8 square tabs on
the blocks' upper faces, 7 long plates on the shoulder band, 1 plate on the vent block's sloped top),
ccpr_step_hulllt / ccpr_step2_hulllt (8 bevelled segment plates each, 4 cm seams), ccpr_rimseg_hulllt (16 rim
plates + overhanging lip), ccpr_ring_lime (emitter ring + lime line tucked under the rim lip), ccpr_field_screen
(darker green disc) + ccpr_fieldc_screen (brighter centre disc, mat "screenc"), ccpr_cone_holo.
Per-view result (compare-*.png, panels.json):
- FRONT: proportion now matches (rim top/width ~0.25 in both images); vertical lower wall, shoulder plates, tall
  blocks with tilted tabs, vent block with plate on its top slope, tiers and lime line all line up. Differs: sheet
  blocks show lighter chamfer highlights (our hull colour is darker; renderer recolours anyway).
- SIDE: matches outline and tiers; sheet SIDE draws a tabbed block at the centre (inconsistent with its TOP); we
  follow TOP.
- TOP: octagon, 8 blocks, plates now near the outer edge like the sheet, segmented step ring, emitter ~45%. Differs:
  blocks still jut out a little like teeth (sheet outline is a cleaner octagon); thin tab strips visible on block
  faces (sheet shows none); holo cone tints the step ring.
- 3/4: tiers, segmented rim, plates, blocks read right. Differs: sheet renders the model bigger in that panel (sheet
  scale differs between views); sheet ring is brighter/thicker and its field glows more evenly.
Decisions: height chosen from the compare images (coordinator asked ~0.29 of width; the images matched at ~0.25,
0.29 made the blocks 25% taller than the sheet's); emitter field brighter in the centre, darker toward the ring,
following the sheet TOP/3-4 (coordinator suggested a darker centre; the sheet shows the opposite).
Tried and rejected: round 1 near-vertical drum; round 2 single conical skirt + lofted blocks (no bevel possible);
_zs 0.88 (too tall vs sheet).
Open issues: 1) blocks could jut out less in TOP / get a pitched top ridge; 2) tab strips visible from above;
3) holo cone tints the step ring in TOP.
Last preview: compare-front/side/top/threequarter.png in this folder.
