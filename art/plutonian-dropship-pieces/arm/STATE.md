# Plutonian dropship foreground arm

**Status** Standalone model for review. The V6 concept's large foreground arm is the design source. The cockpit's pilot concept supplies the secondary view of the faceted sleeves, orange collars and inset lime nozzle.

- Forma uses metres, Z up and front −Y. Local origin is the provisional mounting-face center. The first span points toward (−0.40, −0.03, −0.70) in Forma. Convert a point to glTF as (x, z, −y).
- The exported shape is a posed chain of six purple sleeves over a dark spine with ribbed joint gaps. The opening is a bored bronze cuff with a recessed dark throat and inset lime ring.
- Approximate Forma bounds are (−1.88, −1.64, −4.26) to (0.38, 0.46, 0.20) metres. Three.js verified the recessed throat and offline orbit viewer.
- The bend and section widths are inferred from the artwork. Final placement, articulation and clearance depend on the assembled dropship.

## Rebuild

Evaluate [arm.forma](arm.forma) as one Forma transaction. Export the four `droparm_` parts individually into `materials/` using the material name as the filename. Run `node build.mjs` to assemble [arm.glb](arm.glb), repack the [offline viewer](viewer.html) and render the [arm preview](preview.png) and [turnaround comparison](turnaround-comparison.png) in Three.js.

## Turnaround reference

[Reference sheet](reference-sheet.png) generated with the built-in ImageGen tool using the [V6 concept](../../plutonian-dropship-concept-v6/dropship.png) as the visual input. The generated rear and nozzle-facing views are inferred.

> Mechanical 3D modeling reference turnaround on neutral mid gray, clean 2 by 2 contact sheet, four orthographic views of ONE same complete isolated arm from the supplied Plutonian dropship concept. The specific arm is the large foreground one from the orange mounting collar around x=480 y=509 down and left with the elbow by x=250 y=825, then curling forward to the large octagonal nozzle around x=450 y=1025. Extract its design faithfully. Show the full arm intact in all four cells with ample margins: side silhouette, front facing the octagonal nozzle, rear, and three-quarter view. Compact curved tentacle with angular faceted dark purple armor sleeves of varying sizes, exposed recessed dark joints and sparse short lime light strips. Warm orange faceted root collar and nozzle cuff, a thin glowing yellow-green inset octagonal ring inside the nozzle and a deep black recessed opening. Preserve the visibly larger root and nozzle and the bend. No ship, no other arms, no beams or missiles, no plume, no environment. The original concept governs any ambiguity. This is supplement artwork for a low-poly game asset, flat shading and legible seams. No labels, no annotations.
