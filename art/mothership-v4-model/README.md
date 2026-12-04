# Mothership v4 (assault base)

Forma blockout of `art/assault-base-concept-v2/01-assault-base-octopus-2.png`.

- `mothership-v4.forma`: full source. `gen-arms.py` regenerates the arm section
  (`python3 gen-arms.py arms.forma pivots.json`) if arm lengths or angles change.
- Head: wide faceted saucer topped by a smaller armoured citadel (raked, blade buttresses); the command
  deck (bridge, window band, satellite towers) sits on the citadel.
- `mothership-v4.glb`: export. Node tree: `ship/hull`, `ship/command`,
  `ship/arms/aN/s1/s2/...`. Each arm segment group holds hull, lime (`_l`) and bronze (`_b`)
  meshes, and children nest so rotating a segment carries the rest of the arm.
- `mothership-v4-arm-pivots.json`: per segment group, the world-space hinge pivot and axis
  plus rest pitch, for animating the arms. Mesh vertices are baked in world space, so
  set each group's pivot from this file before rotating.
- Arms: a1/a2 side cannon arms, a3 cargo arm, a4 claw arm, a5 thick front arm, a6 front,
  a7/a8 rear. All but a4 end in thrusters.
- `wip-front.png`, `wip-iso.png`, `wip-back.png`: preview renders.
