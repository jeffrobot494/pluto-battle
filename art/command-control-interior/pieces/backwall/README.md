# Command & Control back wall

Built in Forma MCP from the concept crop and reference sheet. Source: backwall.forma. Model: backwall.glb.
Four named material meshes (hull, dark, bronze, lime), 584 triangles. Closed door leaves are included in the hull mesh.

Coordinates match the windows piece: Forma Z-up, room origin (0,-23.8), slab bottom 4.95 becomes local z=0.
To assemble, apply Forma translation (0,-23.8,4.95+deck), converted to glTF (0,4.95+deck,23.8).
The wall owns y >= -18.2 in room space, including the rear corners. The shell and amber cap follow windows.forma.
Door opening: 2.4 m maximum width, 2.7 m height above floor 5.1, with clipped upper corners.

The reference image's dimension labels do not calibrate its illustrated proportions. Actual room coordinates govern
wall width, outward lean, corner returns and cap thickness. Rear detail is inferred and kept plain.

Review:
- viewer.html is a self-contained offline rotatable viewer.
- compare.png pairs all five reference views and model views; compare-*.png retains full-size pairs.
- room-fit-preview.png places the wall in the existing room-crew review GLB temporarily; it does not replace that model.

From the repo root:

```text
node art/command-control-interior/pieces/backwall/render-review.mjs
python art/command-control-interior/pieces/backwall/make-compare.py
node art/command-control-interior/pieces/backwall/build-viewer.mjs
```

render-review.mjs follows art/viewer/ortho-render.py using local Three.js and the repo's Playwright launcher.
The cloud-oriented Python renderer requires Unix paths; this local equivalent uses the same camera conversion,
bounding-box framing, grey background and material palette.

No assembly or gameplay files were changed. To add this approved piece later, load backwall/backwall.glb in
cc-assemble2.mjs and place it with the same transform as floor and windows.
