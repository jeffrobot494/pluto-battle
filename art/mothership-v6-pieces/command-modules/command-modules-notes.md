# command-modules (Forma prefix `cmd_`)

Structure-only satellite command towers and deck modules for the citadel deck (z = 22.5). The main bridge is not
part of this piece. One plain material (`hull`). Revision 2 (after coordinator review): towers rebuilt top-heavy.

## Parts (all in the shared Forma session, built by `command-modules.forma`)
Library parts at the origin (base at z = 0, front faces -Y):
- `cmd_tower_a` (tallest, 18.6 m incl. spires): small two-step base (4.2 m), slim 3.0 m armoured octagonal neck with
  raised diagonal plates, vent slits and a mid collar, sloped underside flaring out to a 5.8 m head housing that
  overhangs the neck, head band with one big framed pane per face (frame recess + deeper pane; 3 visible per side),
  sloped roof, stepped cap, 4 bold spires (5 to 8 m, blocky stepped bases, two block collars each, tip).
- `cmd_tower_b` (squat, 12.1 m): same top-heavy logic, short 2.6 m neck, 5.2 m head, low cap, 2 spires (5, 6 m).
- `cmd_tower_c` (mid, 16.1 m): chamfered rectangular base block, stepped two-part neck (3.2 m then 2.6 m) with a
  collar between, 5.4 m head, stepped cap, 3 spires (5 to 7 m).
- `cmd_deck_a`: angled armour wedge (4.4 x 2.9 x 1.55 m): sloped front face, faceted (chamfered) plan ends, two
  raised plates with a gap on the slope, flat rear step and a top plate.
- `cmd_deck_b`: low faceted armour slab (3.8 x 2.6 x 1.1 m) lofted with an off-centre top so the front slopes, a
  tilted chamfered plate on top and two side fins.

Preview part `cmd_preview` (round 3, rendered + .glb), laid out on the rebuilt body's flat top deck (z = 17.6,
~70 x 52 m octagonal plan centred at (0,0.6)), keeping clear of the cockpit zone x -13..13, y -32..-10:
- Towers (6), all scaled up for the bigger deck: tower A x1.35 at (-26,-12) (tallest, ~25 m); tower B x1.3 at
  (27,-14); tower C x1.3 at (-22,15); tower A x1.15 rotated 22.5 deg at (24,13); extra tower B x1.2 rotated
  22.5 deg at (-30,2); extra tower C x1.15 at (8,18).
- Deck modules (20), deck_a and deck_b scaled x1.5: front flanks beside the cockpit zone (+-20,-21), (+-17,-15),
  (+-16,-5), one just behind the cockpit zone (0,-6); edge modules on both sides (x +-32.5) and at (26,-1);
  centre field (-6,2), (7,0), (0,10), (-15,10); rear row (-12,23.5), (-2,24), (18,23.5), (26,22).
- Everything lies inside the deck outline (preview bbox = the deck, 70 x 52).
**The 70 x 52 x 0.4 m chamfered slab is a PLACEHOLDER deck for spacing only; drop it when assembling.**
Library parts are unchanged from round 2 (unit scale at the origin); the preview scales them.

## Mapping to the concept
- Slim lighthouse/mushroom towers: narrow neck from a small stepped base, wide overhanging head with a sloped
  underside, window band in the head just under the cap, stepped cap, cluster of tall spires.
- Varied heights: A clearly tallest, C and scaled A mid, B squat.
- Deck: angled faceted armour wedges and plates rather than rounded bumps.

## Open issues
- Use the round-3 positions and scales above when assembling.
- Panes are plain recesses (no separate glass inset).
- Only front and iso were re-rendered this round (render cap); the stale left/top renders were moved to `_stale/` (safe to delete).
- Deck module clearance assumes the cockpit stays within x -13..13, y -32..-10; re-check once the cockpit exists.
