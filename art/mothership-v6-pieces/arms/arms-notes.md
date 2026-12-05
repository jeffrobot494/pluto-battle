# Arms piece (v6), structure only (round 2)

Forma prefix `arm_`. `arms.forma` holds the kit (defs) and builds `arm_preview`: four example arms laid out in a
row along X, each reaching toward +X (heading 0) with its real v5 segment lengths and pitches:
a1 cannon arm (x=0), a4 claw arm (x=56), a5 thick front thruster arm (x=102), a3 cargo arm (x=124).
`gen-arms-preview.py` wrote the defs and preview lines. It chains segments the same way as
`mothership-v5-model/gen-arms.py`: P += L*(sin ph, 0, -cos ph), and each segment is placed with `rot(0,-ph,0) | move(P)`.

## Segment frame (unchanged from v5, so pivots/animation still fit)
Hinge at the origin on local Y, segment hangs along -Z, outward / top of the arm is +X.
Root width = v5 root width x 1.7 (a5 10.2 m, a1 8.5 m, a3/a4 7.8 m), gentle linear taper to 0.8 of that at
the tip. Section is square-ish (depth 0.94 w) with big chamfers (0.24 w).

## Kit (parameterised by L = length, w = width at hinge, w2 = width at end)
- `arm_seg(L,w,w2)` = `arm_sleeve` (one long chamfered box loft with a chamfered shoulder at the hinge)
  + `arm_knuckle(w)` (pin barrel on Y, end caps, two cheek brackets)
  + two shallow panel-line grooves (`arm_pline`, cut as rings) + a vertical seam on each side face
  + one recessed light slot on the +X face + one chunky cuff band `arm_cuff` at the joint end.
- `arm_thruster(L,w)`: a boxy nozzle housing 1.4x the segment width with a wider band, side blocks and a lower lip.
  Under it sits a large flared, hollow, eight-sided bell (mouth radius 1.1 w) with an outer band, inner ring,
  throat disc and plug cone.
- `arm_claw(L,w)`: heavy wrist, wide palm (1.65 w), three thick two-joint hooked fingers (`arm_finger(f)`,
  f = w/3.1, so each finger is about 1.5 w long) at 120 deg.
- `arm_turret(p,w,ph)`: twin-cannon turret on top (+X) of a segment, p below the hinge. It is built level by
  `arm_turret_lvl(s)` with s = w/3.7, so the housing is about 2x the segment width, then pre-rotated by the
  pitch (same convention as v5 `turh`). Pedestal, turntable, stepped two-tier housing with hatch, side armour,
  mantlet, two long thick barrels with collars and muzzle blocks.
- `arm_cargo(p,w,ph)`: clamp under (-X) a segment, built level (s = w/3.2) and shifted inward so the lower arm
  clears it. It has a rail and hangers, a spreader frame, two end jaws with lips, and a 3x2x2 stack of banded
  crates (`arm_crate`).

To use in gen-arms.py: replace segh/tiph/clawh/turh/cargoh with arm_seg / arm_thruster / arm_claw /
arm_turret / arm_cargo (same argument meanings; widths as above). Lime and bronze sub-parts are not split out
(structure only). The light slot on each sleeve and the bell interior are where the glow parts would go.

## Round 2 changes (from review)
Removed the stacked plates, straps and stepped panels: each segment is now one smooth sleeve with panel lines,
one slot and one cuff. Width raised to 1.7x. All tips scaled up. Cargo moved inward to clear the arm.

## Open issues
- At 1.7x width the roots of neighbouring arms on the ship (a1/a3 and a5/a6 sockets are 4-6 m apart) will overlap
  near the sockets. The underbody socket layout may need to spread them.
- The cargo clamp's top rail only lightly meets the a3 sleeve at rest pitch; check it when animated.
- The a1 turret barrels reach about 30 m past the mount, so check clearance against the body and the a3 arm on the ship.
- Bevel-width clamp warnings in Forma are harmless.
