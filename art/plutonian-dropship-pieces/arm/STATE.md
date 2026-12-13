# Plutonian dropship cannon arm

**Status** Articulated and in use: four copies (two mirrored) are mounted around the mouth cockpit in the hatch deployment prototype (`?ramp`, `src/cockpit-arms.ts`), where they float, track the landing X and fire the jumpers. The V6 concept's large foreground arm is the design source. The cockpit's pilot concept supplies the secondary view of the faceted sleeves, orange collars and inset lime nozzle.

- Forma uses metres, Z up and front −Y. The local origin is the provisional mounting-face center. Convert a point to glTF as (x, z, −y).
- Six segments (`s0` root sleeve and collar … `s5` nozzle). Each is one part per material (`droparm_s<i>_<hull|dark|bronze|lime>`), baked in the rest pose. Each part carries its share of the spine, its own joint ribs at its pivot, and its light strips.
- The rest pose is unchanged from the single posed model (the preview is pixel-identical). It curls out to −X and fires back toward +X, so it is the pilot's right-hand arm. The game mirrors it for the left.
- The bend and section widths are inferred from the artwork.

## Articulation (arm.glb, glTF metres, Y up, front +Z)

`droparm > s0 > s1 > s2 > s3 > s4 > s5 > muzzle`. Each `s<i>` node sits at its joint center, with identity rotation at rest. Its meshes (`s<i>_<material>`) hold vertices relative to that joint, so rotating the node bends the arm there. The joint centers are written to the root's `extras.pivots`.

| Joint | glTF |
| --- | --- |
| s0 | (0, −0.025, 0) |
| s1 | (−0.40, −0.70, 0.03) |
| s2 | (−1.07, −1.45, 0.11) |
| s3 | (−1.52, −2.22, 0.23) |
| s4 | (−1.52, −2.89, 0.40) |
| s5 | (−1.06, −3.41, 0.67) |
| **muzzle** | (−0.2625, −3.7683, 1.1554). This is the bore's opening-plane center. Its local +Z fires along (0.7975, −0.3583, 0.4854). |

`build.mjs` derives the muzzle from two marker parts in arm.forma (`droparm_muzzle` at the opening, `droparm_muzzle_ahead` 1 m out along the bore). The markers are not in the model.

## Mounting and clearance (provisional)

The game mounts four arms in cockpit model space (`ARM_MOUNTS` in `src/cockpit-arms.ts`), one per corner of the view. The exterior is never seen, so the roots float free of the hull: top (∓2.15, −0.45, 5.05) turned (−0.2, ∓0.2, ±0.4) rad, bottom (∓2.0, −5.0, −1.0) turned (−1.2, ±0.35, ±0.4) rad. Each arm comes in along the edge of the view near the eye, bows outward (concave as the pilot sees it) and hooks back to a nozzle about 10 m out, pointing in toward the middle. The mounts were found by a search that ran the game's own aiming from the 66° portrait pilot camera. It requires every visible part of an arm to lie beyond the cockpit's first surface along the line of sight, the joints to get farther from the eye toward the tip, the arm's visible middle to lie outward of the line from root to nozzle, and the nozzles to sit at about half the half-width. The cockpit's lower side pods, which filled the bottom corners, are cut out at load (`src/hatch-scene.ts`).

`scripts/hatch-arms-check.mjs` verifies the following at 390×844, 450×800 and 1280×800:
- No arm is inside the cockpit, across a sweep of the X over the view and while the ship flies.
- The middle of the view (|ndc x| < 0.25) stays clear, except that with the X in a far bottom corner the opposite top nozzle reaches toward it.


## Rebuild

1. Evaluate [arm.forma](arm.forma) as one Sculta eval.
2. Export the whole scene (`scene=true`) to `segments.glb` in this folder.
3. Run `node build.mjs` from the repo root. It assembles [arm.glb](arm.glb), repacks the [offline viewer](viewer.html), and renders the [arm preview](preview.png) and [turnaround comparison](turnaround-comparison.png) in Three.js.

## Turnaround reference

The [reference sheet](reference-sheet.png) was generated with the built-in ImageGen tool, using the [V6 concept](../../plutonian-dropship-concept-v6/dropship.png) as the visual input. The generated rear and nozzle-facing views are inferred.

> Mechanical 3D modeling reference turnaround on neutral mid gray, clean 2 by 2 contact sheet, four orthographic views of ONE same complete isolated arm from the supplied Plutonian dropship concept. The specific arm is the large foreground one from the orange mounting collar around x=480 y=509 down and left with the elbow by x=250 y=825, then curling forward to the large octagonal nozzle around x=450 y=1025. Extract its design faithfully. Show the full arm intact in all four cells with ample margins: side silhouette, front facing the octagonal nozzle, rear, and three-quarter view. Compact curved tentacle with angular faceted dark purple armor sleeves of varying sizes, exposed recessed dark joints and sparse short lime light strips. Warm orange faceted root collar and nozzle cuff, a thin glowing yellow-green inset octagonal ring inside the nozzle and a deep black recessed opening. Preserve the visibly larger root and nozzle and the bend. No ship, no other arms, no beams or missiles, no plume, no environment. The original concept governs any ambiguity. This is supplement artwork for a low-poly game asset, flat shading and legible seams. No labels, no annotations.
