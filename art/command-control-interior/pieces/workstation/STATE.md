# workstation state
Status: round 5 done. Console and chair rebuilt view by view against reference-sheet-v1.png with the ortho
compare tool (/root/ortho/compare.py, panels in /root/cc2/pieces/workstation/panels.json). Usable.
Owner prefix: ccws. Files: workstation.forma (full code, = session), workstation.glb (scene export),
compare-<front|side|back|top|threequarter>.png (sheet panel left | model, same ortho camera, right).
Sources: reference-sheet-v1.png now drives silhouette, proportion and placement; concept-crop.png only for the kept
concept details below. Sheet scale used: console 2.88 m wide = ~0.0058 m per sheet px.
Size and place: at origin on z 0; operator on +Y facing -Y. Console x -1.44..1.44, y -0.67..0.62; deck plane
z 1.12 (y -0.21) -> 0.90 (y 0.54), 16.1 deg; main screen top z 1.93; chair centred (0, ~1.0), back top z 1.30. 3.0k tris.
Parts (suffix = material):
- ccws_ends_hull: middle body (YZ profile extruded in X, knee space, big rear chamfer), two dark pedestals
  (x 0.855..1.255, z 0..0.67), screen stand block, -X back block for the side screen, back armour plate.
- ccws_endcap_hulllt: the shoulders (lighter plum), same sloped top as the deck, step 8 cm out over the pedestal front.
- ccws_ends_bronze: thick (0.19) upside-down-L orange plate on each outer face (band z 0.76..0.93 y -0.58..0.38, leg
  y 0.06..0.38 to the floor, chamfered outer corner + small inner chamfer, outer layer inset 5 cm = chamfered edge
  from above) + orange tab on the shoulder's back corner (to z 1.22). Replaces the round-4 round posts.
- ccws_capstrip_lime: lime light strip on each shoulder top (0.12 x 0.48), dark frame in ccws_bezel_dark.
- ccws_deck_hull, ccws_keybase_dark, ccws_keys_lime: deck plate; wide 8x3 key block (+X side, x -0.17..0.69) and
  3x3 keypad (-X), placed like the sheet keyboard/keypad.
- ccws_bezel_dark, ccws_screenback_hull, ccws_screen_screen, ccws_screengfx_lime: main screen 1.74 x 0.86 (2:1),
  centred, leaning back 26.5 deg on the stand behind the deck, 0.2 m housing; small side screen (scale 0.6) on the
  -X back block. Graphics: centred radar rings + sweep + crosshair, 4 corner brackets (sheet), bars at +X and text
  lines at -X (concept).
- ccws_chair_dark / _hull / _bronze: smaller chair (seat ~0.6, arms 0.80, back 0.64 wide to z 1.30, rectangular
  foot), orange frame on the back's rear face as in the sheet FRONT/TOP.
Procedure result (round 5, per view):
- FRONT: matches (screen width ~60 % and height, ends with orange outer edge full height, shoulder over pedestal,
  lime strips, chair back no longer hides the console). Ortho camera is level, the sheet's is slightly from above,
  so the deck/keys read as a thin band in ours.
- TOP: matches (orange chamfered outer edges + back tabs, shoulder lime strips, screen housing at back, key block
  and keypad positions, chair size/position). Orange outer edge stops at y 0.38 (sheet ~0.46).
- 3/4: matches in silhouette and blocks.
- SIDE: matches in layout (rear chamfer, tab, band, leg, front block, deck slope, screen lean). Remaining: our
  screen slab and the chair seat are a little less chunky than the sheet; the sheet's pedestal side has a raised
  inner panel we don't model.
- BACK: matches in main blocks (rear chamfer band, vent panel, screen back, -X block). Sheet shows full-height
  orange bars on the back face inset from the edge; that conflicts with the SIDE view (dark back), side view kept.
Decisions:
- Sheet wins for shape/proportion/placement; concept-driven details kept: chunky lime key blocks (no typewriter
  keyboard), small side screen, radar/bar/line screen graphics.
- Sheet conflicts resolved toward the SIDE view: leg front y 0.38 with a dark pedestal block in front of it.
- Graphics are geometry; rings via extrude2d with holes. Profiles: extrude2d in (y,z) + rot(90,0,0)|rot(0,0,90).
Settled style numbers (reuse for the command station):
- Bevels: big slabs 0.03-0.05, small panels 0.012-0.025.
- Screen: dark bezel 0.08-0.09 wide, recess 0.03; field mat "screen" color (0.20,0.46,0.04) emissive (0.17,0.42,0.02);
  lime graphics (0.72,1.0,0.10) emissive same, 0.012 proud, rings 0.02-0.025 wide.
- Console dark charcoal, shoulders lighter plum (0.24,0.20,0.26); amber = the end L plates + tabs (bronze emissive
  (0.08,0.05,0.01)). Lime keys 0.09x0.07x0.03, gap 0.02. Ring segs 10-18.
Tried and rejected: plain boxes (r1); bevel(all/sharp) on profile extrusion (non-manifold); solid amber fins (r2-3);
  thin side fins (r3); round orange corner posts (r4, not in the sheet); working from one perspective shot (r1-4).
Open issues (most important first):
1. Screen housing and chair seat could be chunkier (sheet SIDE).
2. Optional: chunky deck front lip and raised pedestal side panel from the sheet.
3. Lime screen graphics ~1.3k tris (largest part); drop ring segs if budget is tight.
Last preview: compare-*.png (round 5); preview.png is from round 4 and outdated.
