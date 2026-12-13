# Lower mouth cockpit

**Status** Open-backed interior with Three.js verification. Hull attachment dimensions remain provisional pending the dropship assembly.

**Forma parts** `dropmouth_` prefix. `shell.forma` builds the brow, cheeks, lower jaw, glass, frame and console. `details.forma` builds the teeth, bronze fangs, chin keel and housings, lights and four individual keycaps. Each transaction can be rebuilt in a shared Forma session by evaluating the file as written.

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
| Export bounds min | (−2.250, −2.948, −2.056) | (−2.250, −2.056, −1.690) |
| Export bounds max | (2.250, 1.690, 1.545) | (2.250, 1.545, 2.948) |

Pilot camera uses a 66° vertical FOV, 9:16 aspect, 0.03 m near and 160 m far, with 53° downward pitch and zero roll. Preview is 540 × 960. Preserve the eye-to-pane view when siting the upper hull.

The provisional hub clearance box spans Forma x ±0.65, y 1.00–2.30 and z ≤ −1.00. In glTF it spans x ±0.65, z −2.30 to −1.00 and y ≤ −1.00. Clipping export triangles to that footprint finds the lowest cockpit surface at +1.28 m, leaving **2.28 m** above the box. The hub dimensions are inferred from the concept. Clearance through an articulated arm sweep requires the assembled ship.

## Visual decisions

- A polygonal purple brow and stepped jaw carry opposed teeth. Bronze fangs sit at the top corners. Twin short housings and the bevelled keel form the chin.
- Three lightly tinted panes sit inside the lip with two slim mullions and one uninterrupted center pane. The pilot reference drove the deep rake. In exterior views the glazing therefore appears taller than in the V6 painting.
- The rear is open for interior use. The rear closure, liner, rear light strip and their mounting points were removed. The nominal brow seam, side profile behind the fangs and hub envelope remain inferred. The reference sheet records the earlier closed-back concept.
- The selected machine-gun cap uses a concept-derived rifle silhouette. The sniper and rocket caps use the exact stroke paths and colors from `src/upgrades.ts`. The four cap nodes have local face pivots and embedded legends.

## Rebuild and verify

1. Evaluate `shell.forma` then `details.forma`. If a stale part must be removed, remove it by its exact `dropmouth_` name.
2. Use Forma MCP to export each named part into `forma-exports/` as a GLB with the `dropmouth_` prefix omitted from the filename. Export parts individually in the shared session.
3. Run `node assemble.mjs` from this directory. It applies the cap legends and local pivots, batches static geometry by material, and writes the assembled GLB and nine per-material files. Scripts use the repo's Node dependencies plus `sharp` (install locally with `npm install --no-save --package-lock=false sharp` if needed).
4. Run `node render.mjs` for the two Three.js previews and three comparison sheets. It uses the comparison camera/crop contract from `art/viewer/ortho-compare.py` with local Three.js and Playwright. Run `node make-viewer.mjs` to rebuild the offline orbit page from the project viewer template.

Three.js loaded the assembled GLB with 4,154 triangles and nine render meshes. Glass uses standard glTF BLEND at 0.105 opacity. The revised pilot render is pixel-identical to the previous render. The canyon framing stand-in exists only in the preview scene. The orbit viewer passed a drag check with browser networking disabled.

[Portrait](previews/pilot.png) · [Open-back comparison](previews/open-back-comparison.png) · [Reference sheet](reference-sheet.png) · [Turnaround comparison](previews/turnaround-comparison.png)
