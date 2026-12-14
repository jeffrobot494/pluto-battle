# Lower mouth cockpit

**Status** Open-backed interior split into three editable pilot-view segments. Hull attachment dimensions remain provisional pending the dropship assembly.

**Forma parts** `dropmouth_` prefix. `shell.forma` builds the brow, cheeks, jaw, panes, rails, glazing frame and console. `details.forma` builds the teeth, bronze fangs, chin details, separate roof and chin lights, the LAUNCH keycap and the three command ability keys (`key_plasma`, `key_smoke`, `key_teleport`, with `key_sockets`, `key_plates` and `key_rivets` around them). Each file can be evaluated as written in a shared Forma session.

| Interior segment | Geometry |
| --- | --- |
| [Roof](segments/roof.glb) | Brow, ceiling header and lights, upper window rail, top teeth and bronze fangs |
| [Glazing](segments/glazing.glb) | Three transparent panes, slim mullions and outer window edges |
| [Bottom](segments/bottom.glb) | Sill, jaw, lower teeth, console, and four independent keys (nodes `launch`, `plasma`, `smoke`, `teleport`, each with its own pivot and material). Also carries the chin housings and lights visible at the lower side edges. |
| Sides (`dropmouth_sides`) | Desktop side bays from `sides.forma`: a wide side pane each side past the outer posts, wrapping back to x ±6.5, with purple `hull` armor above and below and dark strips on the pane edges. Only seen on screens wider than 9:16 (`node render-wide.mjs` → `previews/pilot-wide-*.png`). |

The section GLBs share the assembled model's coordinates and can be loaded at the same origin. The cheeks and keel stay in a separate assembly group for exterior fit checks. Hiding that group leaves the fixed pilot render pixel-identical.

## Coordinates and fit

Metres. Forma uses Z up, front −Y and right +X for an exterior front view. GLB is Y up, front +Z. Convert Forma `(x, y, z)` to glTF `(x, z, −y)`. The pilot sees −X at screen right.

| Datum | Forma | glTF |
| --- | --- | --- |
| Pilot eye | (0, 0.850, 1.200) | (0, 1.200, −0.850) |
| Look target | (0, 0.248185, 0.401365) | (0, 0.401365, −0.248185) |
| Camera up | (0, 0, 1) | (0, 1, 0) |
| Nominal brow mating plane | z = 1.550 | y = 1.550 |
| Brow seam reference pair | (±1.150, 1.690, 1.550) | (±1.150, 1.550, −1.690) |
| Hub reference center at top | (0, 1.650, −1.000) | (0, −1.000, −1.650) |
| Export bounds min | (−2.250, −2.934, −2.056) | (−2.250, −2.056, −1.690) |
| Export bounds max | (2.250, 1.690, 1.545) | (2.250, 1.545, 2.934) |

Pilot camera uses a 66° vertical FOV, 9:16 aspect, 0.03 m near and 160 m far, with 53° downward pitch and zero roll. Preview is 540 × 960. Preserve the eye-to-pane view when siting the upper hull.

The provisional hub clearance box spans Forma x ±0.65, y 1.00–2.30 and z ≤ −1.00. In glTF it spans x ±0.65, z −2.30 to −1.00 and y ≤ −1.00. Clipping export triangles to that footprint finds the lowest cockpit surface at +1.28 m, leaving **2.28 m** above the box. The hub dimensions are inferred from the concept. Clearance through an articulated arm sweep requires the assembled ship.

## Visual decisions

- The upper window rail, layered plum header plates, inset light sockets, four central upper teeth and faceted copper fangs follow the primary concept from the pilot eye. The side lamps slope inward by about 22°. Roof profiles use source-image pixels and model-space depth to keep the fit repeatable. The brow still carries the provisional hull seam.
- A stepped sill carries six faceted lower teeth in alternating large and small pairs. Twin short housings and the bevelled keel form the chin.
- Three lightly tinted panes sit inside the lip with two slim mullions and one uninterrupted center pane. The pilot reference drove the deep rake. In exterior views the glazing therefore appears taller than in the V6 painting.
- The rear is open for interior use. The rear closure, liner, rear light strip and their mounting points were removed. The nominal brow seam, side profile behind the fangs and hub envelope remain inferred. The reference sheet records the earlier closed-back concept.
- The lower panel follows the concept's angled side rails, stepped center bridge, lower gasket and recessed button bays at the fixed pilot camera. LAUNCH's chamfered footprint is traced from the concept and sits on the tilted carrier (0.672 rad; `key-layout.json`).
- The three right-hand keys are the command abilities (approved mockups: `art/command-ability-buttons-mockup/cockpit-console-3buttons.png`, `-selected-purple.png`). They replaced the old machine gun, sniper and rocket keys (the cannon arms choose soldier type). Each is a chunky faceted plum keycap (octagon loft, top face 0.054 above the carrier) in its own bevelled `dark` socket on a dark bronze `key_plate` base plate with four copper `bronze` rivets. The plates' lower edge falls below the 9:16 frame, so the bronze shows as a rim and the rivets sit in the socket's chamfered corners. Faces carry the `src/upgrades.ts` icon as a glowing stroke inlay in the ability's colour on a plum face (`key-faces.mjs`), with no text. Nothing is painted selected: the game sinks the selected key and turns its emissive purple (`src/hatch-scene.ts`), which lights the whole plum face and turns the icon white-lavender. The game also hides a keycap until its ability is bought in the Armory; the socket, plate and rivets stay. [Console close-up](previews/ability-keys-console.png).

## Rebuild and verify

1. Evaluate `shell.forma`, `details.forma` and `sides.forma`. If a stale part must be removed, remove it by its exact `dropmouth_` name.
2. Use Forma MCP to export each named part into `forma-exports/` as a GLB with the `dropmouth_` prefix omitted from the filename. Export parts individually in the shared session.
3. Run `node assemble.mjs` from this directory. It reads the named part list, applies keycap legends and pivots, batches static geometry by segment and material, and writes the assembled GLB, three segment GLBs and per-material files. Scripts use the repo's Node dependencies plus `sharp`.
4. Run `node render.mjs` for the Three.js previews, pilot segment sheet and comparisons. Run `node make-viewer.mjs` to rebuild the offline viewer. It opens at the fixed portrait pilot camera with options for All, Roof, Glazing and Bottom. Orbit uses its own camera.

Glass uses glTF BLEND at 0.105 opacity. The canyon stand-in is used in the full portrait preview. The segment sheet uses a neutral backdrop. Assess the roof against the close crop from the fixed pilot camera.

[Control panel comparison](previews/control-panel-comparison.png) · [Control panel before and after](previews/control-panel-before-after.png) · [Roof comparison](previews/roof-comparison.png) · [Pilot segment sheet](previews/pilot-segments.png) · [Portrait](previews/pilot.png) · [Offline viewer](viewer.html) · [Open-back comparison from the previous pass](previews/open-back-comparison.png) · [Reference sheet](reference-sheet.png) · [Turnaround comparison](previews/turnaround-comparison.png)
