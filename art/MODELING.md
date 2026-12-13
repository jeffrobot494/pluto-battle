# Modeling 3D objects for Plutonian Tactics

How any agent builds a game model (ship, vehicle, structure, prop) from concept art to a GLB the game loads.
It is distilled from the mothership v6 work (`art/mothership-v6-pieces/`, `art/mothership-v6-model/`) and the
Command & Control interior (`art/command-control-interior/model/`, the smaller, cleaner example to copy from). Soldiers are the exception: they are defined only in `src/soldier-model.ts`
(see CLAUDE.md), never modelled this way.

Before any visual work, read `skills/pluto-battle-visuals/SKILL.md` for the game's look and references.

## 1. The loop

1. **Concept first.** Work from a concept image in `art/` (or ask for one). Write down the 3–6 things that make
   it read as itself (silhouette, big masses, colour blocking, signature details). Every preview is judged against
   that list and the concept, not against the previous attempt.
2. **Split into pieces.** One folder per piece under `art/<object>-pieces/<piece>/` (body, underbody, cockpit,
   arms…). Each piece has its `.forma` source, its exported GLBs and short `*-notes.md`. Pieces are built and
   checked separately, then assembled. This keeps each Sculta eval small and lets you rebuild one piece.
3. **Reference sheet before any modelling (required).** Make a turnaround sheet of the piece from its concept
   crop (FRONT, SIDE, BACK, TOP, 3/4 on flat grey) with the image tool, show it to the user, and model against it
   view by view with `art/viewer/ortho-compare.py` (section 6). Judging from one perspective shot drifts; this
   was the lesson of the C&C workstation.
4. **Block out, then detail.** Get proportions and silhouette right with coarse shapes and a preview. Only then add
   panel lines, hatches, greebles.
5. **Materials pass.** Split each piece into one part per material (below) and export one GLB per material.
6. **Assemble** the per-material GLBs into one model GLB (one mesh per material per group, for few draw calls).
7. **Preview in the real renderer** (the game or a prototype page), not only in Sculta. Send the user an image
   every time you create or change something, plus a rotatable viewer page (`art/viewer/make-viewer.mjs`, section 6); side-by-side before/after when it is a change.
8. **Commit** your own files only (see section 7).

For objects big enough to split across sub-agents, see section 8 (one state file per piece).

The Sculta session is shared by every chat on this computer: only one agent models in it at a time, and each
starts by deleting the parts it finds (their code is saved in their `.forma` files).

For the C&C room pieces, also read `art/command-control-interior/pieces/BRIEF.md` (room facts, materials, the
settled style numbers) and the piece's `STATE.md`; approved pieces (e.g. the workstation) are the style reference.

Iterate by changing the smallest thing that answers the feedback, re-exporting only the pieces it touches.

## 2. Sculta (the `sculta__eval` / `sculta__export` tools)

Sculta was called Forma until December 2026 (npm `sculta-3d`, formerly `forma-3d`); the language is unchanged.
Model sources keep the `.forma` extension.

- Z is up, units are metres. Pick a front direction and keep it (mothership: front is -Y, right is +X). Say it in
  the notes.
- The Sculta session is **shared with other agents and sessions**. Never `sculta__tx` reset. Prefix every part name
  with your piece (`bodym_m_hull`, `armm_a3_s2_lime`). Names starting with `_` and `def`s do **not** persist
  between evals, so an eval that uses a def must define it again (keep defs at the top of each `.forma` file and
  paste the file whole). Parts can disappear from the session; rebuild them from the `.forma` file, which is the
  source of truth, so always save the code you evaluate to the file.
- Sculta cannot load a `.forma` file from disk (`import()` is disabled in the sandbox), so code is always sent
  inline. Keep that small: put the big, rarely changing geometry (a shell with window cuts) in its own parts, and
  things you will iterate on (fittings, props, hologram) in separate parts with short lines, so a tweak re-sends
  a few lines, not the shell. Build one copy of each repeated object (a console, a chair) at the origin and
  place the copies in the assembly script, not in Sculta.
- One eval is limited to about 2,048 function calls. Split big generated files into several evals (defs repeated).
- Export with Windows paths into the repo, e.g.
  `C:\Users\jeffr\Documents\my-games\mobile-games\pluto-battle\art\...\x.glb`. A `~` path resolves into
  `C:\Windows\System32`. Don't pass `out=[...]` to eval without full file paths.
- `scene=true` export writes every part, with node names equal to part names (useful for assembly by name).
- GLB export is **Y-up**: Sculta (x, y, z) becomes glTF (x, z, -y). Any pivot or position you hand to game code
  must be converted this way.
- Gotchas: `mat()` takes `metallic=`, not `metalness=`. Chamfer `c` must be under half of min(width, depth).
  `revolve` fills to the axis (a hollow nozzle needs a ring profile, not a closed one). Booleans (`add`/`cut`)
  merge faces, so a detail unioned onto a part cannot be pulled off later by name; keep things you may want to
  move as separate parts.
- Keep triangle counts phone-friendly: `segs=6–8` on small cylinders, `decimate()` large lofted hulls, check the
  `F=` count in eval results. Mothership v6 is ~78k triangles total; treat that as a ceiling for a hero object.

## 3. Materials and colours

The game recolours by **material name**, so export one part per material with exactly these names:

| name | use | game colour |
|---|---|---|
| `hull` | main armour | purple `0x7a3aaa` (per-ship recolour possible, e.g. charcoal `0x2b2a2e`) |
| `dark` | recesses, frames, hangar walls | near-black `0x120b16` |
| `lime` | windows, running lights (emissive) | `0xb8ff1a`, glow scaled per ship (`limeGlow`) |
| `bronze` | amber/orange trim, cuffs | recoloured per ship (`recolor.bronze`) |
| `plume`, `plumecore` | additive translucent flames | made additive and unlit by the prototype |

The Sculta colours are placeholders; the renderer sets the real ones (`prototypes/main-menu-ship/main.js`,
`onShipLoaded`). New effect materials need matching handling there.

## 4. Assembly

`art/mothership-v6-model/assemble-v6.mjs` (gltf-transform):
`node assemble-v6.mjs out.glb hull:<glbs,...> command:<glbs,...> arms:<scene.glb>`. Each group's meshes are
merged into one mesh per material. Animated parts keep a node hierarchy instead (arms: `ship/arms/aN/s1/s2/...`,
vertices baked in world space, identity node transforms; the animation rotates each node about a pivot). Copy and
adapt it for a new object; keep groups that animate separate from static ones.

Post-processing that is easier on the mesh than in Sculta (cloning, re-posing, moving attachments, generated
effect meshes) is done by a script on the GLB, like `extend-arms.mjs`. When such a script exists it is the
source of truth for what it owns; say so at its top and in the notes, since the `.forma` file no longer matches.

## 5. Animation data

If parts move, record their rest pivots and axes in the game code in **glTF space** (see
`src/mothership-arms.ts`, `MOTHERSHIP_V6_ARMS`), and regenerate them whenever the geometry moves. Derive them
from the script or `.forma` placement, never by eye.

## 6. Previewing

- Cloud container: a headless Chrome + Playwright screenshot of the prototype page
  (`prototypes/main-menu-ship`, `node build-standalone.mjs`, then load `standalone.html?ship=<key>&still&...`).
  The device shell (a Linux VM) can run the build if esbuild's Linux binary is installed outside the repo, once
  per session: `mkdir -p ~/tools && cd ~/tools && npm i --no-save @esbuild/linux-x64@<repo's esbuild version>`,
  then `ESBUILD_BINARY_PATH=~/tools/node_modules/@esbuild/linux-x64/bin/esbuild node build-standalone.mjs`
  (under 1 s). Screenshots still need the cloud container's headless Chrome; the VM has none.
- Register the model in `prototypes/main-menu-ship/ship-files.js` and the `SHIPS` list in `main.js`. A variant
  that only recolours reuses the GLB with `file: '<other key>'`.
- One preview sheet per change, phone-sized (390×844). Crop close for small details. Note anything the shot
  doesn't show (e.g. the front, or a second copy of a part) instead of implying it was checked.
- Keep token use down: no batch of agents for one model, few renders, don't paste big files back into the chat.

- **Interactive 3D viewer for the user:** `node art/viewer/make-viewer.mjs <model.glb> <out.html> "Title"` makes one
  small HTML page (the GLB embedded, three.js from the jsDelivr CDN) that orbits, zooms and pans, shows the triangle
  count and applies the game's material colours. Publish it as an artifact so the user can rotate the model on any
  device; republish the same artifact when the model changes. (The cloud container can't reach the CDN; to
  screenshot the page there, route jsdelivr requests to a local `node_modules/three`.)

- **Reference sheet + view-by-view comparison (the main way to judge a piece).** A single perspective shot hides
  proportion and silhouette errors, and rounds judged that way drift. So, for any piece with real 3D shape:
  1. Make a reference sheet from the concept crop with the image tool (pixmith `edit_image`): orthographic FRONT,
     SIDE, BACK, TOP and a 3/4 view on a flat grey background, same style and colours. Note where it differs from
     the concept; the concept wins on those details.
  2. Write `panels.json` with each view's box in the sheet and its camera (`dir` from the model toward the camera
     and `up`, both in Sculta coordinates).
  3. After every change: `python3 art/viewer/ortho-compare.py model.glb sheet.png panels.json compare.png`
     (cloud container; needs playwright and Chrome/Chromium; three.js is installed on first use). It writes
     `compare-<view>.png`: the sheet's panel beside the model rendered with the same orthographic camera at the
     same size. If the sheet's views are drawn from slightly above, raise the camera `dir` z until the cameras agree.
  4. Go one view at a time: list the discrepancies (silhouette and proportion first, then placement, then
     colour and detail), fix the biggest one, re-render, check the other views didn't break, repeat.
  Show the user the compare images and the 3D viewer page, not a lone perspective shot.

## 7. Files, other sessions and git

- Other sessions edit this repo at the same time, especially `main.js` and `standalone.html`. Before writing a
  file you didn't just create, re-read its current version; merge (e.g. `git merge-file`) rather than overwrite.
  Rebuild `standalone.html` from the current sources rather than committing a stale build.
- Commit only your own files and hunks: `git add -- <files>` then `git commit -- <files>`.
- Deleting in the repo may be blocked; git then leaves `.lock` files under `.git`. Move stale ones aside
  (`mv .git/HEAD.lock .git/stale-HEAD-lock`), never one a running git holds. Put files you'd delete in `_to_delete/`.
- Commit the sources (`.forma`, scripts), the exported GLBs, the assembled model and a preview PNG together.

## 8. Working with agents: one piece, one state file

Big objects are split into pieces (section 1), and pieces are good units of work for sub-agents. Token cost
grows with an agent's context (every step re-reads everything it has seen, preview images most of all), so
agents are kept **short-lived** and a piece's memory lives in a **state file**, not in any agent.

**The state file.** Each piece folder has `STATE.md`, the single source of truth for that piece. Every agent
reads it first and updates it before it stops. Keep it short (well under a page); rewrite it, don't append a log.

```
# <piece> state
Status: building | self-review | waiting for user | approved (locked)
Owner prefix: <forma part prefix>
Size and place: <bounding box, anchor points other pieces depend on>
Parts: <part name -> what it is, material>
Decisions: <settled choices, including the user's, with the reason in a few words>
Tried and rejected: <what didn't work, so nobody repeats it>
Open issues: <what the next round should fix, most important first>
Last preview: <path of the current close-up>
```

**Rounds.** An agent does one or two rounds (build or fix -> export -> render one close-up -> compare with the
concept crop -> update STATE.md) and stops with a few-line report. The next round is a fresh agent that reads
only: the brief, STATE.md, the piece's `.forma` file and the latest preview. Never hand it earlier previews,
transcripts or logs. Restart every round or two; restarting after every step costs more than it saves.

**The brief** (written once per object, reused for every agent) holds what all pieces share: the concept image
and its crop for this piece, coordinates and units, the room or ship measurements, the palette and material
names, the calibrated style numbers (bevel sizes, cylinder sides, glow levels), the preview command, the
Sculta gotchas, and the rule to stay inside the piece's own folder and part prefix.

**Order.** Build one calibration piece first, alone, and get it approved: it settles style, scale, materials
and shared sub-parts. Write what it settled into the brief. Then run independent pieces in small parallel
batches; pieces that share edges or measurements are done by one agent or in sequence.

**Review.** The coordinating agent checks every piece's preview against its concept crop (and reads STATE.md)
before showing the user; a sub-agent's own "looks good" is not the bar. User feedback goes into STATE.md as
Decisions or Open issues, and the next fresh agent picks it up from there.

**Images.** One downscaled close-up per round (about 600 px), only the latest one in any context.
