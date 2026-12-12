# dropship-ramp state
Status: waiting for user (local visual prototype, dev server only)
Owner prefix: ramp_
Size and place: Forma Z up, metres, front (battlefield) -Y. Floor and lip 10.4 m wide (flat, no side
supports; removed at the user's request 2026-12-12), top z=0, lip edge y=-3.5 (glTF z=3.5). The camera still frames
the central 6.2 m as the reference lip span, so the ramp runs past the frame edges. Only what the fixed deploy camera sees is modelled.
Parts: ramp_floor_hull (floor slab, hull), ramp_lip_trim (beveled lip, trim), ramp_wall (wall on the lip, 0.58 m, material
`wall`) + ramp_wall_cap (trim, top at 0.64 m), ramp_lime (5 strips along the wall's inner face near its top, lime),
ramp_seam + ramp_seam_cross (faint floor panel lines 1.3 m apart lengthwise, 1.4 m across; material `seam`, a shade
darker than hull; two parts so the grid is not boolean-unioned). ~160 triangles, 16 KB GLB.
Decisions:
- Concept: ramp-mockup-reference.png (Epsilon IV deployment mockup, doubled ramp). Its 1:1 view is the only view the
  game uses, so the comparison is game screenshot vs mockup at the same aspect (no turnaround sheet).
- Game colours (src/deploy-ramp.ts COLORS) are sampled from the mockup: hull #62394a, trim #8d5369; the ramp scene is
  not tone mapped so on-screen values land near them. `trim` is a material name added for this asset.
- Camera-relative: own scene + fixed camera drawn after a depth clear (BattleRenderer.foreground). The lip sits 81.5%
  down at every aspect; it spans 70% of the width at the reference aspect and crops the sides more on narrower screens
  ((refAspect/aspect)^0.4) so phones keep a low ramp instead of a tall stretched one.
- Troops (2026-12-12, user: "50 plutonian soldiers standing on the ramp, 10x5"; then "facing the battlefield"; then
  "fit as many as you can, packed as tight as the squad management screen"): level-1 riflemen built from
  soldier-model.ts in deploy-ramp.ts (addTroops), facing the battlefield (+z), in the squad screen's square grid
  (HANGAR_SOLDIER_SPACING from squad-hangar-layout.ts, 0.94 at battle size) filling the whole floor, except that
  columns are closer ("reduce the spacing between columns by 75%": the gap between neighbours, 0.94 - 0.58 soldier
  width, cut by 75%, so columns 0.67 apart): 25 x 8 = 200, of which a phone sees the front ~6 rows. Drawn at 0.6 of battle size (grid 0.56 m). A level fill light from the
  camera side lights them without touching the floor tone. They are not part of covers(), so taps between/over them
  still reach the ground behind.
- Camera distance (2026-12-12): eye 5.2 m up, 9.2 m back from the lip (was 2.6/4.6; same downward angle). The lip
  framing fixes the view's width and a tall phone multiplies that into its height, so the close camera needed a ~150
  degree vertical view on a 390x844 phone and drew the squad near the screen bottom ~2x tall. From twice as far: ~80
  degrees on that phone, ~63 at the reference aspect. Tried first and replaced at the user's request: a per-soldier
  world-space counter-squash (scale by cos(angle off axis) along the screen radial) under the close camera.
- Ground picks on the ramp return null (the ground there is hidden): a tap there gets "Tap open ground to deploy."
- Deck layout (2026-12-12, user): at most 50 soldiers (more will walk on as others jump), drawn at 0.45 (25% smaller),
  8 columns gathered against the screen's left edge and re-laid per aspect; a wall on the lip ends just above their
  heads, and its top is to be the border between panning the ship (above) and box-selecting troops (below, not built
  yet). Three weapon racks (dropship-rack.forma/.glb, prefix rack_, 1.0 x 0.24 x 0.56 m, open front toward the camera)
  stand against the wall at the screen's right edge: rifle, sniper, rocket. Their guns are soldier-model.ts guns placed
  by deploy-ramp.ts at the troops' scale; the counts are decoration, not stock.
Tried and rejected: tone-mapped Lambert (crushed to near-black); constant 70% lip width on phones (supports ballooned
to 65% of the height); sqrt crop (supports reduced to slivers).
Open issues: HUD (soldier-type and Deploy buttons) sits over the ramp on phones; the squad is decorative (not tied to
the player's roster or soldiers remaining);
tap targets, jump animation and landing cue are out of scope.
Last preview: deploy-ramp-portrait-placed-390x844.png, deploy-ramp-reference-aspect-537x733.png
Check: `npx vite --port 5173` then `node scripts/deploy-ramp-check.mjs` (writes the screenshots here).
