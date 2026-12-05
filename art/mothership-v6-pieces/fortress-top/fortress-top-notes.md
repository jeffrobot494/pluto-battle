# fortress-top (Forma prefix `fort_`)

Structure-only "crowded fortress" for the mothership's flat top deck (z = 17.6, octagon ~70 x 52 m centred (0,0.6),
front edge y -25.4, back y 26.6, sides x +-35). One plain material (`hull`). Built by `fortress-top.forma`.

## Parts
- `fort_top`: the piece itself (everything below). Exported as `fortress-top-only.glb`. Watertight.
- `fort_preview`: `fort_top` + two PLACEHOLDERS, rendered in the PNGs and exported as `fortress-top.glb`:
  - **PLACEHOLDER deck slab** 70.3 x 52.3 x 0.4 m, top at z 17.65 (5 cm proud so it fuses; slightly oversized so the
    parapet's outer faces are not coplanar with it). Not part of the piece.
  - **PLACEHOLDER cockpit block** x -12..12, y -25..-11.6, z 17.6..35 (the big plain box at the front centre). Not
    part of the piece; it only shows the cockpit's footprint and crown height.

## What is built (priority order from the brief)
1. Levels: two raised side terraces (left 1.8 m, right 2.4 m; x +-15..31, y -15..21) with a deck-level service
   channel on each side of the spine (x +-9..15); six raised tower bastions (3 to 6 m, chamfered, lip, plates,
   slits); 4-step stair blocks linking the channel to the terraces and to the spine plinth.
2. Central spine keep: 2.5 m plinth (18 x 36 m, y -13..23) carrying three stepped tiers, tallest at the cockpit end:
   tier 1 (14 x 12 m, roof ~30.6 m, rows of slots, raised side plates, roof block with a twin turret and two
   masts), tier 2 (12 x 12, roof ~27.2, slots, radiator fins on the roof), tier 3 (10 x 10, roof ~24.4, rear turret).
3. Perimeter battlements: parapet around the whole deck edge, 2 m to 3.2 m high, broken into irregular plates
   (4 per run, 0.5 m gaps, overhanging caps, inner buttresses), with the front-centre gap x -13..13 left open for the
   cockpit. Nine bastions (4 to 5.5 m) with twin gun turrets aimed outward: flanking the cockpit gap, at the four
   diagonal corners, mid-sides and rear centre.
4. Fill: missile-silo hatch grids (4 groups), radiator fin banks (4), domes (3), cylindrical power cores (5), a
   sensor dish, conduit pipe runs along both channels plus elbow pipes into the spine, small point-defence turrets.
5. Towers (round-3 designs and scales) on their bastions: A x1.35 (-22,-10), B x1.3 (23,-11), C x1.3 (-22,15),
   A x1.15 rot 22.5 (23,13), B x1.2 rot 22.5 (-26,2.5), C x1.15 (13,20.5). Two enclosed skybridges with window
   slots: tower A (-22,-10) neck to spine tier 1, tower A' (23,13) neck to spine tier 2.

Massing: parapet ~20 m -> bastions/terraces ~21 to 23.6 m -> mid buildings/cores ~24 to 26 m -> spine 24 to 31 m
-> tower heads 30 to 35 m (spires to ~48 m), with the cockpit crown (35 m) at the front.

## Open issues
- Tower spires exceed the cockpit crown (35 m); towers' heads are at ~30 to 35 m. Shorten spires if the cockpit
  must be the single peak.
- Some terrace areas between towers are still ~6 to 9 m open (top view); more small modules could go there.
- Cockpit placeholder reaches y -11.6 (0.4 m deeper than the brief's -12) to overlap the spine front.
- Front hull overhang/brow of the body and how the parapet meets the body's edge depend on the body piece.
