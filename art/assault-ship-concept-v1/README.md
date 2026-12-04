# Assault ship concept v1

Concept art (not in-game captures) for the Plutonian army assault ship: the home base that carries the whole army between planets. It is the starting point for the main menu, a top-down cross-section where each menu screen is a room on board.

Generator: Pixmith (gpt-image-2). The full prompts are in each image's `.json` sidecar.

References supplied, per `skills/pluto-battle-visuals/SKILL.md`:
- `art/plutonian-tactics-app-icon.png`: the faceted dark purple warship, lime #75ff32 lights and the purple space mood.
- `images/Plutonian Tactics_ Lower Bridge Revealed.png`: dark plum angular architecture only (not the officers or the title).

| File | View |
| --- | --- |
| `01-exterior-three-quarter-1.png`, `-2.png` | Hero three-quarter side view over a purple planet: belly drop bays, side hangars, rear bridge tower |
| `02-top-down-plan-1.png`, `-2.png` | Top-down plan, nose up, portrait. Hull modules read as rooms (bridge, central hangar, barracks, armory, cargo, engines) and are the basis for the menu cross-section |

Notes: these are more saturated purple than the in-game ship interior (`src/mission.css` teal/charcoal), matching the key art instead. No infantry appear, so the capsule-soldier rules aren't tested here.

## Reference sheet

`03-reference-sheet.png`: one ship on one sheet, generated in a single pass with images 01-2 and 02-2 as extra references. It has a top view, a side profile, a front view, a rear view (three engines) and a near-side perspective view. Known mismatches: the nose comes to a point in the top view but is blunt in the side views, and the last view is close to a second side profile rather than a true three-quarter view.

`04-reference-sheet-simple-top.png`: an edit of 03 that redraws only the top view (simpler, with a blunt nose) and keeps the side, front and rear views. The new top view leaves out the command tower and the raised deck modules that the side view shows.
