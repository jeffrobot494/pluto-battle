# Command & Control interior concepts

The interior of the cockpit on mothership v6 (`art/mothership-v6-pieces/cockpit`), seen when the player taps the cockpit in the main menu: the roof lifts off and the camera looks down into the room. It holds the campaign map, a solar-system hologram whose planets the player taps to choose missions.

**Chosen concept: `command-control-interior-concept-v3.png`.** Use it for the look, the scale of the map and workstations, and the crew. Build the model to the real room, which the image does not match exactly:
- the room is about 21.4 x 12.4 m at the floor and 3.8 m tall (window band, z 5 to 8.8 in `cockpit.forma`), so nearly twice as wide as it is deep; v3 draws it deeper;
- the window band leans outward (24 x 14 m at the top); v3 draws it upright;
- glazing: 7 panes across the front, 1 on each angled front corner, 4 down each side; the back wall is solid.

Files:
- `command-control-interior-concept-v1.png`: first pass; good look, but an octagonal room with spires inside.
- `command-control-interior-concept-v2.png` and `command-control-interior-prompt-v2.md`: prompt rewritten from the cockpit's real measurements (listed at the top of the prompt file); accurate layout, flatter look.
- `command-control-interior-concept-v3.png` and `command-control-interior-prompt-v3.md`: v1's look on v2's layout. Chosen.

Each `.json` next to an image holds its generation settings and prompt (made with Pixmith).

## Status and where things are (Dec 6)

- The room is built from separate pieces in `pieces/<piece>/` (floor, windows, projector, map, command station, workstation; each with a
  `STATE.md`) and put together by `model/cc-assemble2.mjs`. Read `PLAN-v2.md` (status section first) and `model/README.md` before changing anything.
- The crew are the game's own soldier bodies (`src/rank-armor.ts`), placed by `model/cc-crew.mjs`: one on the command chair, three at
  workstations, one at the map. The earlier hand-modelled crew (`pieces/crew*`) and mesh-generated crew (`pieces/crew-meshgen`) are abandoned.
- Not done yet: the windows piece is in the assembly but not formally locked, the back wall (`ccbw`) is not built, and the final deck-lifted `cc-interior.glb` (deck 17.6) is not rebuilt.
- Preview of the current room with crew: `model/room-crew-preview.png`.
