# dropship-ramp state
Status: waiting for user (local visual prototype, dev server only)
Owner prefix: ramp_
Size and place: Forma Z up, metres, front (battlefield) -Y. Floor 6.2 m wide, top z=0, lip edge y=-3.5 (glTF z=3.5);
supports x=±3.0..±5.2, up to z=1.15. Only what the fixed deploy camera sees is modelled.
Parts: ramp_floor_hull (floor slab, hull), ramp_support_hull (two side supports, hull), ramp_lip_trim (beveled lip,
trim), ramp_lime (3 lip strips + 1 diagonal strip per support, lime). ~150 triangles, 18 KB GLB.
Decisions:
- Concept: ramp-mockup-reference.png (Epsilon IV deployment mockup, doubled ramp). Its 1:1 view is the only view the
  game uses, so the comparison is game screenshot vs mockup at the same aspect (no turnaround sheet).
- Game colours (src/deploy-ramp.ts COLORS) are sampled from the mockup: hull #62394a, trim #8d5369; the ramp scene is
  not tone mapped so on-screen values land near them. `trim` is a material name added for this asset.
- Camera-relative: own scene + fixed camera drawn after a depth clear (BattleRenderer.foreground). The lip sits 81.5%
  down at every aspect; it spans 70% of the width at the reference aspect and crops the sides more on narrower screens
  ((refAspect/aspect)^0.4) so phones keep a low ramp instead of a tall stretched one.
- Ground picks on the ramp return null (the ground there is hidden): a tap there gets "Tap open ground to deploy."
Tried and rejected: tone-mapped Lambert (crushed to near-black); constant 70% lip width on phones (supports ballooned
to 65% of the height); sqrt crop (supports reduced to slivers).
Open issues: HUD (soldier-type and Deploy buttons) sits over the ramp on phones; troop formations on the ramp, tap
targets, jump animation and landing cue are out of scope for this pass.
Last preview: deploy-ramp-portrait-placed-390x844.png, deploy-ramp-reference-aspect-537x733.png
Check: `npx vite --port 5173` then `node scripts/deploy-ramp-check.mjs` (writes the screenshots here).
