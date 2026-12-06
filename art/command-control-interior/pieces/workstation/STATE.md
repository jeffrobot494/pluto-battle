# workstation state
Status: round 3 done (coordinator fixes: amber as accent, bigger brighter screen, chunkier chair). Usable.
Owner prefix: ccws. Files: workstation.forma (full code), workstation.glb (scene export), preview.png.
Size and place: at origin on z 0; operator on +Y facing -Y. Console x -0.98..0.98 (fins), y -0.56..0.42; main
screen housing x -0.80..1.22 (side ears), top z 2.00. Chair centred (0, 1.0), headrest top z 1.81. ~3.1k tris.
Parts (suffix = material):
- ccws_body_hull: side-profile extrusion, rear housing, screen necks. ccws_fins_hull: side fins (now hull).
- ccws_base_dark: plinth, front vent slats, rear cable box. ccws_finslot_dark: one slot per fin outer face.
- ccws_fins_bronze (accents only): outer-face panel 0.28x0.54 on each fin's operator end, strip on each fin's
  upper operator-end face, two amber front corner panels on the base.
- ccws_deck_hull (12 deg), ccws_keybase_dark, ccws_keys_lime (key blocks + strip under deck edge).
- ccws_screenback_hull, ccws_bezel_dark, ccws_screen_screen, ccws_screengfx_lime. Main screen group built as
  before then scale(1.15) and placed at (0.31,-0.25,1.48), tilt 20; side screen at (-0.72,-0.18,1.20), tilt 25.
- ccws_chair_dark (5-leg star foot via radial(5), hub, column, seat pan), ccws_chair_hull (seat 0.16 thick, back
  0.60x0.18x0.92 with side bolsters, neck + separate headrest block, arms), ccws_chair_bronze (back strips,
  headrest strip, arm tops, seat front edge).
Settled style numbers (reuse for the command station):
- Bevels: big slabs 0.03-0.05, small panels 0.012-0.025. Body profile corners bevel(vertical,0.025).
- Screen: dark bezel 0.08 wide, recess 0.03; field mat "screen" color (0.20,0.46,0.04) emissive (0.17,0.42,0.02)
  (bright lime-tinted CRT); lime graphics (0.72,1.0,0.10) emissive same, 0.012 proud, rings 0.02-0.025 wide.
- Console dark charcoal; amber only as accent panels/strips (bronze emissive (0.08,0.05,0.01)), never whole slabs.
- Lime keys 0.09x0.07x0.03, gap 0.02. Ring segs 12-18 are enough.
Decisions: graphics are geometry. Rings via extrude2d with holes. radial(n, r=0) works for star legs.
Tried and rejected: plain boxes (round 1); bevel(all/sharp) on profile extrusion (non-manifold); solid amber fins
  (read as orange blocks, concept is dark with orange accents).
Open issues (most important first):
1. Main screen side ears overhang the +X fin by ~0.2 m; fine visually, trim to 0.70 if assembly clashes.
2. Lime graphics still ~1.2k tris (largest part); drop ring segs further if budget is tight.
Last preview: preview.png (angle 4.3, elev 0.6, zoom 0.85); front-left check at angle 3.9 looked clean.
