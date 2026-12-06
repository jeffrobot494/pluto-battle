# workstation state
Status: round 4 done (console body rebuilt from the reference sheet with heavy L-shaped ends). Usable.
Owner prefix: ccws. Files: workstation.forma (full code), workstation.glb (scene export), preview.png.
Sources: concept-crop.png (wins on conflicts), reference-sheet-v1.png (AI front/side/back/top/3-4 sheet made
from the concept; used for body proportions, ends, deck slope, screen stand, back panel).
Size and place: at origin on z 0; operator on +Y facing -Y. Console x -1.44..1.44 (cap overhang), body
y -0.66..0.55; ends top z 1.12; main screen top z 2.14. Chair centred (0, 1.0), in front of knee space. ~3.2k tris.
Parts (suffix = material):
- ccws_ends_hull: two full-height end pedestals (0.40 x 1.12 x 1.00, x +-0.92..1.32), rear body, desk apron,
  rear shelf behind deck, main + side screen stands, back armour plate.
- ccws_endcap_hulllt: lighter plum caps (0.30,0.26,0.32) overhanging the ends outward.
- ccws_ends_bronze: orange L panels on each end's outer front corner (operator face: outer strip + top band;
  outer side face: front strip + top band along full depth).
- ccws_base_dark: recessed knee-space front panel, kick plinth, back vent slats, end-face recess lines.
- ccws_capstrip_lime: indicator strip on each cap's inner edge.
- ccws_deck_hull (12 deg, slopes down to operator), ccws_keybase_dark, ccws_keys_lime (chunky key blocks +
  strip on apron front).
- ccws_screenback_hull, ccws_bezel_dark, ccws_screen_screen, ccws_screengfx_lime: main screen (scale 1.15,
  tilt 20) at (0.25,-0.40,1.62) on its own stand behind the deck; side screen (tilt 25) at (-0.82,-0.32,1.36).
- ccws_chair_dark / _hull / _bronze: unchanged from round 3.
Settled style numbers (reuse for the command station):
- Bevels: big slabs 0.03-0.05, small panels 0.012-0.025.
- Screen: dark bezel 0.08 wide, recess 0.03; field mat "screen" color (0.20,0.46,0.04) emissive (0.17,0.42,0.02);
  lime graphics (0.72,1.0,0.10) emissive same, 0.012 proud, rings 0.02-0.025 wide.
- Console dark charcoal; amber as accent panels (bronze emissive (0.08,0.05,0.01)); the ends' L panels are the
  one big amber shape. Lime keys 0.09x0.07x0.03, gap 0.02. Ring segs 12-18.
Decisions:
- User (round 4): the orange end pieces must be visible from above, as in the sheet's TOP view: chunky chamfered
  orange corner posts at each end's outer front and back corners, rising to the cap top; cap sits between them.
- USER-SETTLED: long blocky L-shaped ends (full-height pedestals deeper than the desk, orange L corner panels,
  overhanging lighter caps) frame the desk; they give the chunky silhouette. Do not slim them.
- Kept over the sheet (concept wins): chunky lime key pads (no typewriter keyboard), small side screen, radar
  rings/sweep and bar graphics, round-3 chair.
- Graphics are geometry; rings via extrude2d with holes.
Tried and rejected: plain boxes (r1); bevel(all/sharp) on profile extrusion (non-manifold); solid amber fins
  (r2-3); thin side fins on a profile body (r3, too light vs concept; replaced by pedestal ends in r4).
Open issues (most important first):
1. Lime apron strip is long and very bright; shorten/dim if it competes with the screen in the room.
2. Main screen ears reach x ~1.16, close to the +X end cap; fine visually.
3. Lime screen graphics ~1.2k tris (largest part); drop ring segs if budget is tight.
Last preview: preview.png (angle 4.3, elev 0.6, zoom 0.85); front-left check at angle 3.9 looked clean.
