# Underbody (arm attachment area): piece `underbody`, Forma prefix `under_`

Structure-only build, one plain material. Source: `underbody.forma` (reproduces `under_preview` exactly;
verified by re-running it in the shared session: all parts unchanged). Preview = `under_preview`
(V 7334, F 14796, watertight, vol 6179 m3). Renders: front, left, iso (from above, mostly shows the top
plate) and `underbody-below-iso.png` (the piece flipped 180 deg about Y so the iso camera looks at the
underside; best view of the cluster).

## What was built (all parts `under_*`)
- `under_top`: mounting plate, top face exactly z = -6.5, 32 x 25 m chamfered octagon, with a stepped
  29 x 22 under-layer and a ring of separate raised armour plates around its underside rim.
- `under_core1..5`: stacked chunky core modules, each smaller than the one above
  (24x18, 18x14, 13x11, 9x8, 5.5x5 m), bottom at z = -25. Each has a band of raised armour
  plates on all four sides with gaps between, and recessed light slots in some of them.
- `under_mod_back`, `under_mod_l`, `under_mod_r`, `under_mod_bot`: off-centre blocky modules to break up
  the wedding-cake symmetry (back hump with a recessed slot, side boxes with face plates, bottom block).
- `under_pillar1..16`: vertical armoured pillars/housings (chamfered square columns hanging from the plate,
  with a collar band, a wider foot cap and a slot cut through), in three rings: outer short ones,
  mid-height ones, and four long ones down to z = -24.3 around the core bottom.
- `under_sock_a1..a8`: the eight arm root shoulder housings, one at each brief hinge point and heading
  (a1 (-9.2,-2.5,-14) 195 deg ... a8 (4.5,7.2,-16) 58 deg). The local frame matches the arm segment frame
  (hinge at the origin, hinge axis along local Y, outward +X, the segment hangs along -Z). Each one has:
  a main housing above and behind the hinge; an armoured shroud column that runs up into the plate (so the
  roots read as the tall vertical housings in the concept); a collar band; a top cap; a lower block on the
  inward side; two cheek plates (clevis) with a gap sized to the arm's first-segment width from
  gen-arms.py (w0 + 0.7 m: a1/a2 5.7, a3/a4/a7 5.3, a5 6.7, a6 4.9, a8 5.1 m); a hinge pin through
  the gap (r 0.75 m) on the hinge axis; octagonal hub caps outside the cheeks; and a brow over the socket
  mouth with a recessed slot. The socket mouth opens downward and outward, so the segment can swing
  outward freely.
- `under_launcher`: front drop-pod launcher hung from the plate at the front (centre (0,-11.9), z -18.0
  to -8.7): an armoured box with side cheek plates, a front armour face with four recessed vertical
  slots, a top mount and hanger, a tube shelf, and three downward launch tubes (bored octagonal barrels
  with rim collars) tilted 25 deg forward, at x = -2.6, 0, 2.6.
- `under_stub` (NOT in the preview): a 6 x 6 x 7 m first-segment stand-in at socket a5, pitched 14 deg
  outward, to show scale.

## How it maps to the concept
Dense cluster of blocky machinery under the head, stepping inward as it goes down; vertical armoured
housings at the arm roots; raised plates and slots everywhere; the 3-tube launcher box at the front
centre above the arms.

## Open issues
- The hinge points from the brief are close together at the front: a5 (6 m segment) and a6 (4.2 m) are
  only about 4.1 m apart, so their housings merge and their segments would overlap near the root
  (the v5 arms overlap there too). If that matters, move a5/a6 apart or make a6 narrower.
- The sockets mostly face down, so they are hidden in the front view; check them in below-iso.
- Some numbers are deliberately off-round (socket z offsets x.x31, cap radius 1.25, shroud top -7.93)
  to avoid coplanar faces with the core and plate, which made the boolean union non-manifold. Keep that
  in mind when editing: coincident faces break `under_preview`.
- The top plate is a plain flat slab on top (it sits inside the body's opening, so it is hidden there).
