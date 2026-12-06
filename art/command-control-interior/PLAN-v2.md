# Command & Control room, attempt 2: plan

Written for the coordinating agent (Claude) to pick up after a context compaction. Read this, then
`art/MODELING.md` (especially section 8), then start at "Steps".

## Status and how it runs now (Dec 6; read this first, it overrides older lines below)

- Done: setup (concept crops in every `pieces/<piece>/concept-crop.png`, `pieces/BRIEF.md`). Workstation APPROVED
  and locked (style reference; its settled numbers are at the end of BRIEF.md). Projector APPROVED and locked.
  Map APPROVED and locked (Dec 6; restyled gothic/holographic from concept-gothic-v4, 4 rounds; final pose is face-up for a
  top camera: `pieces/map/map.glb`, made from `map-side.glb` by `faceup.mjs`). Command station APPROVED and locked (Dec 6; wings face the chair, per user). Floor APPROVED and locked (Dec 6). Next (user, Dec 6: crew/soldiers go LAST):
  windows, backwall, then assembly, then crew (placed by the assembly script afterwards).
- Per piece, the coordinator:
  1. Makes a high-res concept crop and a REFERENCE SHEET with pixmith `edit_image` (FRONT/SIDE/BACK/TOP/3-4 on flat
     grey, same style), saved in the piece folder; shows it to the user and waits for a go-ahead. Notes where the
     sheet differs from the concept (the concept wins on those details).
  2. Writes `sheet-panels.json` (each view's box in the sheet and its camera; raise `dir` z if the sheet's views
     are drawn from slightly above) and the piece's STATE.md.
  3. Runs one sub-agent per round (foreground, fresh each round). The prompt names the piece folder, the files to
     read, the compare command (`art/viewer/ortho-compare.py`, MODELING.md section 6), the procedure (one view at
     a time, list discrepancies, fix biggest first, re-check all views), and the coordinator's own numbered list of
     what is wrong. Sub-agents report "matches" too readily: the coordinator always looks at the compare images
     itself and writes the next round's list from what it sees.
  4. Shows the user only when it would approve it: the compare images (sheet left, model right, all views in one
     image) plus a rotatable viewer page (`art/viewer/make-viewer.mjs`, published as an artifact; republish the same
     artifact for later rounds). Says plainly what still differs. Stops after about three rounds of shrinking gains
     and lets the user decide.
  5. Puts user feedback into STATE.md, commits the piece folder after each round (own files only), locks the
     piece in STATE.md when the user approves.
- Lessons: one perspective preview hid proportion errors for four workstation rounds; the user caught them
  ("you are further away from the goal"). Never patch a piece from a guess: compare against the sheet view by view.
  Small fixes (a few parts) are cheaper done directly in Forma by the coordinator than by a sub-agent.
- The old preview recipe below (`/root/ccpv.sh`, `/root/proj`) only existed in the first coordinator's container;
  use the viewer page and ortho-compare instead.

## Why attempt 1 failed

Attempt 1 (`model/`, commit 01c36a7) built everything at once, judged only from far away. The user's verdict:
"this blows". Every object was a few plain boxes; nothing got close-up iteration. Attempt 2 builds the room as
separate pieces, each iterated in close-up against its crop of the concept until it is good enough to show,
then approved by the user one at a time.

## User's requirements (Dec 5-6)

- Pieces: floor; windows; one workstation (copied around the room); the central command workstation; the
  solar-system map; the projector under the map; the back wall with door (the user listed "floor" twice, so
  read the 7th item as the back wall; say so when reporting); a crew member.
- The crew member is a PROP (furniture), not a gameplay soldier. It does not use `src/soldier-model.ts`; say
  so in the room README so no agent thinks it breaks the CLAUDE.md soldier rule. One model, several poses
  (seated, standing, pointing, holding a tablet), placed by the assembly script.
- I (the coordinator) iterate each piece myself, with sub-agents, until I think the user will approve it; the
  user only sees pieces that are ready, as a close-up beside the concept crop. If stuck on a taste call after a
  few rounds, show where it stands instead.
- Token use matters more than speed: short-lived sub-agents, a STATE.md per piece (MODELING.md section 8),
  one small preview per round, only the latest image in any context. Slower is fine.
- End every reply to the user with only a markdown horizontal rule (no closing question or suggestion). Always
  show a preview image when something is created or changed. Commit own files only, with the attribution lines.

## Facts

- Concept: `art/command-control-interior/command-control-interior-concept-v3.png` (1024 x 1536; chosen),
  prompt `command-control-interior-prompt-v3.md`. Look: chunky stylised low-poly, charcoal/plum armour, amber
  trim and panels, bright lime emissive, purple ambient.
- The room is the v6 cockpit's window band (`art/mothership-v6-pieces/cockpit/cockpit.forma`). Forma coords,
  Z up, front -Y, z relative to the body deck (the deck is at z 17.6; the assembly adds it):
  - floor z 5.0, wall top z 8.8 (3.8 m); walls lean outward;
  - outer band at floor: (-8.3,-30) (8.3,-30) (10.7,-27.6) (10.7,-18.4) (9.9,-17.6) (-9.9,-17.6) (-10.7,-18.4)
    (-10.7,-27.6); at the top: (-9.2,-31.4) (9.2,-31.4) (12,-28.6) (12,-18.2) (11.2,-17.4) ... mirrored;
  - attempt-1 inner faces (0.6 m walls): floor (-8.55,-29.4) (8.55,-29.4) (10.1,-27.85) (10.1,-18.2) mirrored;
    top (-9.45,-30.8) (9.45,-30.8) (11.4,-28.85) (11.4,-18) mirrored;
  - glazing: 7 panes across the front, 1 per front chamfer, 4 per side; back wall solid. The pane lofts are
    line 18 of cockpit.forma; `_win` in `model/cc-interior.forma` is them deepened to cut through 0.6 m walls.
- glTF is Y-up: Forma (x,y,z) -> glTF (x, z, -y). In glTF the room floor is y 22.6, the front is +Z, and
  seen from behind (the concept's view) Forma +X is on screen-LEFT.
- Room centre about (0,-23.6); projector/map centre used in attempt 1: (0,-23.0); dais at the front wall.
- Palette in the renderer (main-menu prototype, charcoal ship): hull 0x2b2a2e, dark 0x120b16, lime 0xb8ff1a
  (emissive, scaled by the ship's limeGlow 0.5), bronze/amber 0xb07a2e. Unknown material names keep their
  exported colour (planets, sun). Material `holo` needs additive rendering (see Integration).

## Pieces

Folder `art/command-control-interior/pieces/<piece>/` each with `<piece>.forma`, `STATE.md`, exported GLBs,
latest `preview.png`. Forma part prefix in brackets; parts are `<prefix>_<thing>_<mat>`.

1. workstation [ccws]: CALIBRATION PIECE, built first and alone. Chunky console: heavy base, amber side
   panels, large glowing lime radar/data screens (two or three, angled), keyboard deck, cable/vent detail; plus
   its chair. Built at the origin, operator faces -Y. Sets style numbers, scale, and reusable sub-parts
   (screen bezel, amber panel, chair) for the command station.
2. projector [ccpr]: heavy octagonal holo-projector base (~5 m across), amber panels with lime light slots,
   stepped top, emitter ring; the light cone as material `holo`.
3. map [ccmp]: sun (faceted, bright), 7 chunky faceted planets (blue-green, rust red, sandy brown, purple,
   teal, grey, banded orange gas giant with ring), lime/teal orbit rings, faint holo disc, lime targeting
   reticle on the blue-green planet and a floating shield-shaped mission marker. Every planet, the sun, the
   reticle and the marker are separate parts (become separate glTF nodes). Sized to sit on the projector.
4. command [cccm]: raised dais with steps at the front windows, flanking consoles (reuse workstation
   sub-parts), heavy commander's chair facing into the room.
5. crew [cccr]: one chunky crew prop: charcoal armour, amber shoulder plates, lime visor; poses seated,
   standing, pointing, holding a glowing tablet (separate part sets per pose, or a few posed limbs).
6. floor [ccfl], windows [ccwn], backwall [ccbw]: done together by one agent or in sequence (shared edges).
   Floor: plum/charcoal deck plates, amber inlay paths and ring around the projector, lime floor light strips.
   Windows: leaning band, thick charcoal mullions, sills, amber trim along the cut top, glass panes (material
   `glass`, faintly tinted, see Integration). Back wall: solid armour, doorway with amber frame and lime light
   above, lime vent slots.

## Steps

1. Setup (coordinator):
   - Make concept crops per piece from concept-v3 into `pieces/<piece>/concept-crop.png` (Pillow, cloud).
   - Write `art/command-control-interior/pieces/BRIEF.md`: everything shared from "Facts" above, the style
     notes, MODELING.md pointers, the preview recipe below, the Forma gotchas, "stay inside your folder and
     prefix", "update STATE.md and stop after one or two rounds; report in a few lines".
   - Create each piece's STATE.md from the template in MODELING.md section 8.
   - Device: set up the standalone build (below) if previews will use the main-menu renderer.
2. Workstation (calibration): fresh sub-agent per round or two; I review each preview against the crop; when
   good, show the user. On approval: lock it, write the settled style numbers and reusable parts into BRIEF.md.
3. Batch A in parallel: projector + map (map sized to the projector; same agent or the map agent reads the
   projector's STATE.md). Batch B: command + crew. Then floor/windows/backwall. Review, then show each.
4. Assembly: generalise `model/cc-assemble.mjs` to read every piece's GLB, place workstation and crew copies
   (positions: four workstations along the front chamfers and the sides, as in attempt 1's PLACE; crew per the
   concept: seated at consoles, 4-5 standing around the map, one at the door), lift by the deck, write
   `model/cc-interior.glb` with `interior/room_<mat>` merged and `interior/map/*` separate. Render the full room
   from the concept's view; show the user beside the concept.
5. Commit after each approved piece (own files only). Update the room README.

## Preview recipe

- Cloud container (has headless Chrome): `/root/shot.py <out.png> "<query>"` screenshots
  `/root/proj/prototypes/main-menu-ship/standalone.html?<query>` at 390x844 @2x. `/root/proj` is a working copy
  of the repo's prototype; its `main.js` has two LOCAL, uncommitted additions: a SHIPS entry `cc-preview`
  (charcoal recolour, limeGlow 0.5, topUp (0,0,1)) loading `/root/proj/art/cc-preview.glb` via ship-files.js,
  and material `holo` drawn additive (opacity 0.1). Rebuild with `node build-standalone.mjs` in that folder. If
  `/root/proj` is gone, recreate it: stage `prototypes/main-menu-ship/*`, `src/` and `package.json` into
  `/root/proj`, `npm install` there, re-apply the two local additions; or render with a small three.js page.
- For a piece close-up, write just that piece's GLB to `/root/proj/art/cc-preview.glb`; the page frames the
  model's bounding box. Useful query: `ship=cc-preview&still&angle=4.712&elev=0.95&zoom=0.36&lights=0`
  (the concept's view from behind; zoom smaller = closer); vary `angle` (radians) and `elev` for other sides.
- For the room in context, `model/cc-preview-merge.mjs out.glb room.glb cockpit-m-*.glb` adds the cockpit below
  the floor (cockpit material GLBs: `art/mothership-v6-pieces/cockpit/materials/`; cloud copies were in /root/asm).
- Downscale every preview to ~600 px before looking at it or handing it to an agent.
- Device build (optional): once per session `mkdir -p ~/tools && cd ~/tools && npm i --no-save
  @esbuild/linux-x64@0.25.12`, then in the prototype folder
  `ESBUILD_BINARY_PATH=~/tools/node_modules/@esbuild/linux-x64/bin/esbuild node build-standalone.mjs`.
  Don't try to download a browser on the device (blocked; an attempt was refused as bypassing the allowlist).

## Forma reminders (details in MODELING.md section 2)

- No file import (sandboxed): code goes inline. Small parts per piece so fixes re-send a few lines.
- A single error discards the whole eval; check syntax (comprehensions only over `range()`; no tuples).
- `cyl`/`cone` are centred on z unless `z0=` is given. `sphere(r, segs=8)` for faceted planets; avoid `torus`
  (raising segs makes it heavier); make rings with `extrude2d(circle, holes=[smaller circle])`.
- The session is shared and gets reset by others (attempt 1 found it emptied once): rebuild from the .forma file.
- Export: `forma__export` with `scene=true` to a Windows path in the piece folder (create the folder first via
  device_bash), then `device_stage_files` to bring it to the cloud.

## Integration (later, for whoever wires the room into the menu)

- Hide the cockpit's solid window band and roof (cockpit geometry above glTF y 22.6) while the room shows.
- Render `holo` additive and transparent, `glass` transparent (low opacity, no depth write); leave planet and sun
  materials as exported.
- The room GLB uses mothership-v6.glb's coordinates, so it can be parented to the ship as is.

## Attempt-1 files kept for reference

`model/`: cc-interior.forma (shell with through window cuts `_win`, kit console/chair, map), cci-scene.glb,
cc-assemble.mjs (kit placement `PLACE`, map nodes), cc-preview-merge.mjs, cc-interior.glb, preview-v1.png,
README.md. Reuse the window-cut and placement code; don't reuse the box-level detailing.

## Crew (revised Dec 6, supersedes item 5 and the "one model, several poses" note above)
The first single-model crew (cccr_, files crew-stand/tablet/point/gesture/seated.glb in pieces/crew, untracked) was rejected by the user
("isn't good enough"). The crew is now THREE pieces, each with its own concept crop, pixmith reference sheet (charcoal, approved by the user),
model, compare and approval, in this order:
1. crew-helmet [cchm]: helmet + ear pods + visor + neck. Round 2 built and committed (e42d618). The user said "good enough for now" but has
   NOT formally approved or locked it. Origin = neck base centre, helmet top z 0.40, faces -Y. See pieces/crew-helmet/STATE.md.
2. crew-upper [prefix to choose, e.g. ccup]: neck-to-belt torso, chest yoke, shoulder plates, both full arms in a slight A-pose with forearm bands and gloves.
   Sheet: pieces/crew-upper/reference-sheet-v1.png (approved). NEXT. The belt belongs to piece 3: cut piece 2 at the waist.
3. crew-lower [e.g. cclw]: belt with pouches, pelvis, legs, knee pads, shin bands, boots. Sheet: pieces/crew-lower/reference-sheet-v1.png (approved).
Join heights (full crew 1.8 m, feet at z 0): helmet neck base about z 1.42 (inside the torso collar), shoulder line about z 1.46, belt about z 0.9-1.0, hip about z 0.80.
Poses (seated, pointing, holding a tablet) come after all three exist, by posing arms/legs in the assembly script. The crew is a PROP, not a
gameplay soldier: it does not use src/soldier-model.ts; say so in the room README (CLAUDE.md soldier rule).
Method that worked for the helmet (the user rejected eyeballed shapes): trace silhouettes from the sheet (pieces/crew-tools/trace-silhouettes.py),
build the solid as an intersection of extruded front/side/top outlines in Forma, add details as skins (scale-about-centre minus the shell). Use
pieces/crew-tools/compare-sheet.py to show sheet over model. Keep each piece's parts one per material (hull/dark/bronze/lime); a union of overlapping
limbs can fail as non-manifold, so keep arms in a separate hull part (cccr_arms_hull style). In Forma, defs cannot take functions as arguments,
rot() is about the origin, and the session still holds old cccr_* and cchm_* parts (never reset it; export with scene=true and strip by prefix).
Open items: lock helmet when approved; update the room README about the crew prop; assembly places crew last (concept: seated at consoles,
4-5 standing around the map, one at the door).

### Crew status (Dec 6, after the upper body)
- Piece 1 crew-helmet [cchm]: round 4 committed (862c6e3). The user said "a tiny bit better"; NOT formally approved or locked. See pieces/crew-helmet/STATE.md.
- Piece 2 crew-upper [ccup]: round 1b committed (65ace87, bands wrap fully). Not formally approved or locked. See pieces/crew-upper/STATE.md. Scale 0.0024 m per sheet px, origin = neck base, waist cut z -0.425.
  pieces/crew-upper/helmet-on-upper.glb is the merged helmet + upper preview (rebuilt with ~/gt/merge2.mjs after any change to either piece).
- Piece 3 crew-lower [cclw]: NEXT. Sheet pieces/crew-lower/reference-sheet-v1.png (approved). Join: the upper torso ends at z -0.425 relative to the neck base (world about 1.0 with the neck base at 1.42);
  the belt and pouches belong to this piece and must cover the torso's bottom edge (start the belt about 0.03 above the cut).
- Lessons: three straight silhouette extrusions intersected give a boxy, flat-bottomed shape; use lofts of chamfered sections for body parts and use the silhouettes only to trim them.
  Skins (visor, bands) must not be clipped to a hull of the sheet's amber outline, because that trims the sides; use a full ring cut by planes.

### Crew: final approach (Dec 6, supersedes everything above about the crew)
The hand-modelled pieces (`pieces/crew*`) and the mesh-generation attempt (`pieces/crew-meshgen`) are abandoned. The user's call: use the
game's soldier model. `model/cc-crew.mjs` builds five soldiers from `src/rank-armor.ts` and places them (commander on the command chair,
operators at workstations 1, 3, 4, one watching the map); `cc-assemble2.mjs` calls it. See model/README.md.
