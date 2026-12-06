# crew tools (copies of scratch scripts used for the helmet; paths inside them point at the cloud container's /tmp/cr and /mnt/user-data/uploads, edit as needed)
- trace-silhouettes.py: OpenCV. Reads a reference sheet, takes the largest dark blob in each view box, clips pods/necks, mirrors for symmetry,
  simplifies with approxPolyDP and prints polygons in metres (scale 0.0012 m per sheet px, z up from the bottom row). Edit the view boxes per sheet.
- compare-sheet.py <glb> <sheet.png> <views.json> <out.png>: renders the model with ortho-render-charcoal.py and stacks sheet crops (top) over model (bottom).
- ortho-render-charcoal.py: copy of /home/claude/cc2/command/priv/ortho-render.py with the hull preview colour set to 0x2b2a2e (the game's charcoal).
- helmet-views.json: view boxes in reference-sheet-v1.png of crew-helmet (front, side, back, top, 3/4).
- strip-prefix.mjs: gltf-transform script: keeps only nodes whose name starts with `cchm_` (sed the prefix for other pieces). Run from ~/gt on the device.
