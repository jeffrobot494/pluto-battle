# C&C room pieces: shared brief

You model ONE piece of the mothership's Command & Control room (the bridge inside the v6 cockpit's window band).
Read this, then your piece's `STATE.md`, then its `<piece>.forma` (if it exists) and `concept-crop.png`, and the
latest `preview.png`. Do one or two rounds, update `STATE.md`, then stop and report in a few lines.

## Paths

- Repo on the device shell: `~/mnt/pluto-battle`; Windows path `C:\Users\jeffr\Documents\my-games\mobile-games\pluto-battle`.
- Your folder: `art/command-control-interior/pieces/<piece>/`. Stay inside it and inside your Forma part prefix
  (`<prefix>_...`). Never edit other pieces, other repo files, or commit (the coordinator commits).
- Concept (whole room, view from behind/above): `art/command-control-interior/command-control-interior-concept-v3.png`.
  Your crop: `pieces/<piece>/concept-crop.png` (cloud copy: `/root/cc2/pieces/<piece>/concept-crop.png`).
- General modelling guide: `art/MODELING.md` (sections 2 and 8 matter most).

## Look

Chunky, stylised, low-poly game art: thick bevelled armour slabs, big readable shapes, few small details but
each one bold. Charcoal/plum armour, amber trim and panels, bright lime emissive screens and light strips,
purple space outside. Read the concept for silhouette and proportion first, detail second. Facets are fine
(flat shaded); avoid thin spindly parts that vanish at game distance.

## Units and axes

Metres. Forma is Z up, the front of the ship is -Y. Build your piece at the origin, standing on z 0, unless
STATE.md says otherwise; the assembly script places it. The room floor is 3.8 m below the window top; a crew
member is about 1.8 m tall. Room footprint about 20 x 13 m (x -10..10, front wall near y -29.4, back y -17.6
in room coordinates).

## Materials (names the renderer knows)

- `hull`: armour, recoloured charcoal 0x2b2a2e. `dark`: near-black recesses, bezels, gaps (0x120b16).
- `bronze`: amber trim/panels (0xb07a2e, slight self glow). `lime`: emissive lime 0xb8ff1a (glows, blooms).
- `holo`: additive translucent lime (light cones, holo discs). `glass`: window panes.
- Any other name keeps its exported colour (planets, screen backgrounds, e.g. `screen` dark green ~(0.04,0.12,0.02)
  with small emissive). Name parts `<prefix>_<thing>_<mat>`; the suffix is the material.

## Forma gotchas

- `import()` is sandboxed: put all code inline in `forma__eval`. Keep parts small so a fix re-sends a few lines.
  The full model code also lives in `<piece>.forma` (write it via device_bash heredoc after each round).
- One error discards the whole eval. Comprehensions only over `range()`. No tuples in loops.
- `cyl`/`cone` are centred on z unless `z0=` is given. `sphere(r, segs=8)` for faceted shapes. Avoid `torus`;
  make rings with `extrude2d(circle_pts, z0, z1, holes=[smaller_circle])`.
- The Forma session is shared and can be reset by others: if your parts vanish, re-eval the `.forma` file.
- Before your first eval, `del` any stale parts with your prefix (forma__inspect lists parts).
- Only one piece agent uses Forma at a time, so: at the start, `del` every existing part (names from the eval
  result / inspect), then eval your `.forma`. Export with `forma__export(path="C:\\Users\\jeffr\\Documents\\my-games\\mobile-games\\pluto-battle\\art\\command-control-interior\\pieces\\<piece>\\<piece>.glb", scene=true)`.
  Helper meshes start with `_` so they don't export. Use `inst(...)` for repeated identical parts.

## Preview (cloud container, Bash tool)

1. Bring the GLB to the cloud: `device_stage_files` with the Windows path; it lands under
   `/mnt/user-data/uploads/pluto-battle/art/command-control-interior/pieces/<piece>/`.
2. `/root/ccpv.sh <glb> /root/cc2/pieces/<piece>/preview.png [angle] [elev] [zoom]` (about 10 s). Defaults:
   angle 4.712 (from behind, like the concept), elev 0.6, zoom 0.9 (smaller = closer). Gives a 600 px square.
   Note: seen from behind, Forma +X appears on screen-LEFT.
3. Look at that one image (Read tool) next to `concept-crop.png`. Look at only the latest preview, never old ones.
4. Copy the final preview to the device folder: write it to `/mnt/user-data/outputs/cc/pieces/<piece>/preview.png`
   and `device_commit_files` it to `...\pieces\<piece>\preview.png`.

5. The coordinator shows the user each piece as a rotatable viewer page made with `art/viewer/make-viewer.mjs`.

6. Pieces with a reference sheet are judged view by view with `art/viewer/ortho-compare.py` (MODELING.md section 6).

## STATE.md

Rewrite it (don't append) before you stop: Status, Size and place, Parts, Decisions, Tried and rejected, Open
issues (most important first), Last preview. Under a page.

## Settled style numbers (from the approved workstation, `workstation/STATE.md`)

- Process that worked: reference sheet (pixmith edit_image from the concept crop: FRONT/SIDE/BACK/TOP/3-4 on grey)
  -> `panels.json` -> `ortho-compare` after every change, one view at a time. Sheet wins on shape, proportion and
  placement; the concept wins on details the sheet drops or simplifies.
- Chunky: heavy blocks with stepped shoulders and thick (~0.19 m) orange plates, not thin trim.
- Bevels: big slabs 0.03-0.05, small panels 0.012-0.025. Ring segments 10-18.
- Screens: dark bezel 0.08-0.09 wide, recess 0.03; field mat `screen` colour (0.20,0.46,0.04) emissive
  (0.17,0.42,0.02); lime graphics (0.72,1.0,0.10) emissive the same, 0.012 proud, line width 0.02-0.025.
- Colours: hull dark charcoal; lighter plum `hulllt` (0.24,0.20,0.26) for caps/shoulders; amber = big accent plates
  (bronze emissive (0.08,0.05,0.01)); lime keys 0.09 x 0.07 x 0.03, gap 0.02.
- Scale: console 2.9 m wide, deck ~0.9-1.1 m high, main screen top 1.93 m; chair back top 1.30 m.
- Reusable parts in `workstation/workstation.forma`: screen + bezel + graphics, key blocks, end L plates, chair.
