# map state
Status: waiting for user (reference sheet v1 shown; no model yet). Owner prefix: ccmp.
Size and place: centred on (0,0), sits on the projector: projector emitter field top is z ~1.2, holo cone 1.18->1.78.
Proposed: holo disc ~radius 3.2 m (wider than the 2.45 m projector wall, as in the concept) at z ~1.8; planets float
0.2-0.6 m above the disc; sun r ~0.55 m; gas giant r ~0.5 + ring; small planets r 0.18-0.32. Final numbers come from the
sheet compare.
Parts (planned, each separate so it becomes its own glTF node): ccmp_sun, ccmp_p1..p7 (blue-green, rust red, sandy brown,
purple, teal, grey, banded orange gas giant) + ccmp_ring_gas, ccmp_orbit1..5_lime/teal (flat rings via extrude2d with
holes), ccmp_disc_holo, ccmp_reticle_lime (dashed ring on the blue-green planet), ccmp_marker_lime (shield + diamond,
floating above it).
Decisions: orientation follows the concept/projector: sheet FRONT = seen from +Y (concept viewpoint), TOP has -Y up
(Forma +X on screen-left). sheet-panels.json uses the projector's cameras.
Sheet vs concept: sheet adds rim tick marks on the disc and has fewer orbit rings than the concept (concept ~5 elliptical
rings plus a faint concentric grid); sheet has no projector glow. Concept wins on rings and glow; sheet wins on planet
placement/sizes/heights. Sheet close-up of the blue-green planet shows the reticle as 6 dashes and the shield marker
with a diamond cut-out on a thin stalk.
Planet layout (TOP view, screen coords from sheet): tan upper-left, teal upper-right, purple right, grey just right of
sun, gas giant lower-right, rust red lower-centre, blue-green lower-left with reticle and marker.
Tried and rejected: none yet.
Open issues: user go-ahead on the sheet; then round 1 (disc, rings, sun, planets at sheet positions).
Last preview: reference-sheet-v1.png
