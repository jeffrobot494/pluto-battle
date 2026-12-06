# map state
Status: waiting for user (concept v4 (concept-gothic-v4.png: 3D bearded sun) + reference-sheet-v3.png shown, awaiting go-ahead; v3/v2 sheets obsolete; v1 REJECTED; old reference-sheet-v1.png is obsolete). Owner prefix: ccmp.
Size and place: centred on (0,0), sits on the projector: projector emitter field top is z ~1.2, holo cone 1.18->1.78.
Proposed: holo disc ~radius 3.2 m (wider than the 2.45 m projector wall, as in the concept) at z ~1.8; planets float
0.2-0.6 m above the disc; sun r ~0.55 m; gas giant r ~0.5 + ring; small planets r 0.18-0.32. Final numbers come from the
sheet compare.
Parts (planned, each separate so it becomes its own glTF node): ccmp_sun, ccmp_p1..p7 (blue-green, rust red, sandy brown,
purple, teal, grey, banded orange gas giant) + ccmp_ring_gas, ccmp_orbit1..5_lime/teal (flat rings via extrude2d with
holes), ccmp_disc_holo, ccmp_reticle_lime (dashed ring on the blue-green planet), ccmp_marker_lime (shield + diamond,
floating above it).
Decisions: USER (Dec 6) wants a religious/gothic map, not the plain one. From his reference (religious-style-reference.png) he likes the gilded sun (face medallion + long pointed rays) and the lettering ring around the edge; planets must NOT look like jewellery (no gems/bezels/frames). Concept: concept-gothic-v1.png (sun with face + gothic tracery behind it, gold filigree rim with pinnacles, gold orbit rings with 4-point stars, Latin inscription band in glowing green blackletter, plain faceted planets). Awaiting his verdict; then new reference sheet from it. orientation follows the concept/projector: sheet FRONT = seen from +Y (concept viewpoint), TOP has -Y up
(Forma +X on screen-left). sheet-panels.json uses the projector's cameras.
Sheet vs concept: sheet adds rim tick marks on the disc and has fewer orbit rings than the concept (concept ~5 elliptical
rings plus a faint concentric grid); sheet has no projector glow. Concept wins on rings and glow; sheet wins on planet
placement/sizes/heights. Sheet close-up of the blue-green planet shows the reticle as 6 dashes and the shield marker
with a diamond cut-out on a thin stalk.
Planet layout (TOP view, screen coords from sheet): tan upper-left, teal upper-right, purple right, grey just right of
sun, gas giant lower-right, rust red lower-centre, blue-green lower-left with reticle and marker.
Tried and rejected: none yet.
Open issues: user go-ahead on the sheet; then round 1 (disc, rings, sun, planets at sheet positions).
Last preview: reference-sheet-v3.png

USER feedback on v1 (Dec 6): rejected. Remove the solid metal mantle behind the sun and ALL gold filigree/metal at the
disc edge (not physical; must read as pure hologram). Add a subtle thin gilded circle (halo) around each planet. Text
must be transparent, subtle, flat, part symbols (second reference: religious-style-reference-2.png); put it along THREE
orbit rings. Concept v2 = concept-gothic-v2.png does this (face sun kept, 3 text rings: outer 'SOL SYSTEMA / ORBES SEPTEM /
HARMONIA MUNDI', middle 'LUX VITA ORDO', outer-lower 'TERRA DOMUS CUSTODIA', with planetary/alchemical glyphs).
User (Dec 6): sun rays shorter, eyes open -> concept-gothic-v3.png.

Sheet v2 notes: the FRONT panel is drawn from ~33 deg above (disc 810x440), so sheet-panels.json uses dir z 0.65 (name
front-high); SIDE is a thin edge-on slice with overlapping planets (useless for compare; omitted); CLOSE-UP is the sun
face + short rays (use for the sun's detail, not compared). Compare views: front-high, top, threequarter. Panels in
sheet-panels.json are for v2 (v1 panels are gone). Planet positions = TOP panel of v2 (same as concept v3).
Sun face is a faceted medallion with open eyes, nose, mouth, 16-ish short rays; halos = thin flat gold rings (holo mat).

USER (Dec 6 08:23): sun must be 3D, not flat, with a masculine face and a beard. v4 = faceted golden sphere-head with
relief face (brow, nose, moustache, flowing faceted beard, glowing eyes) and short 3D pyramid-spike rays all round.
Sheet v3 panels (sheet-panels.json, replaces v2's): front = true side elevation (shows float heights: planets on thin
vertical stems above the flat disc; sun lowest-centre; tan/teal/purple/grey highest), high = oblique ~51 deg
(dir z 1.25, NOT a top view; the sheet's 'TOP' is this), threequarter = ~30 deg (dir [0,1,0.6]; NOT rotated, same side as
front). CLOSE-UP = sun face from the front (detail guide, not compared). Take planet float heights from the front panel.
