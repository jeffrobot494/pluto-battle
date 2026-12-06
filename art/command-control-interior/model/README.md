# Command & Control interior model

The room inside the mothership v6 cockpit (concept: `../command-control-interior-concept-v3.png`), built to the
cockpit's real window band (21.4 x 12.4 m floor, 3.8 m walls leaning out, 7 + 2 + 4 + 4 panes, solid back wall
with a door).

- `cc-interior.forma`: the Forma source (parts `cci_*`, one per material; see its header).
- `cci-scene.glb`: Forma's scene export of those parts.
- `cc-assemble.mjs`: places the console and chair copies (`PLACE`), lifts the room onto the deck and writes
  `cc-interior.glb`: `interior/room_<mat>` (merged, 4 meshes) and `interior/map/<piece>` (holo, rings, sun,
  planet1..7, marker as separate nodes, for spinning orbits, tapping planets and moving the marker).
  `node cc-assemble.mjs cci-scene.glb cc-interior.glb` (needs @gltf-transform/core).
- `cc-interior.glb`: about 8,000 triangles, 15 meshes. Same coordinates as `mothership-v6.glb`, so it drops into
  the ship as is.
- `cc-preview-merge.mjs`: preview helper; adds the v6 cockpit below the room floor (band and roof clipped).
- `preview-v1.png`: concept beside two views in the main-menu renderer.

To show it in the game the renderer needs to:
- hide the cockpit's solid window band and roof (everything of the cockpit above deck z 5 / glTF y 22.6) while
  the interior is shown;
- draw material `holo` additive and transparent (opacity about 0.1, no depth write), like the afterburner plumes;
- leave `sun` and `planet*` materials with their exported colours (they carry their own emissive).

- `cc-crew.mjs`: the crew. Dec 6 decision: the hand-modelled and mesh-generated crew attempts were dropped; the crew are the
  game's own soldier bodies (`makeRankBody` in `src/rank-armor.ts` plus the visor box), so they match the battle soldiers
  and CLAUDE.md's soldier rule holds. Five soldiers (`CREW` list): commander seated on the command chair (rank 14, cape and
  crown), operators at workstations 1, 3 and 4 (workstation 2 left empty), one standing at the system map looking at it.
  Poses are body squash (seated), forward lean and yaw. Run `cc-assemble2.mjs` with `node --experimental-strip-types`
  (from a folder with @gltf-transform installed; set `PLUTO_SRC=<repo>/src` if the scripts are copied elsewhere).
  Materials: `crew` (vertex colours) and `lime` (visor). Preview: `room-crew-preview.png`, `crew-closeups.png`.

Not modelled: window glass, the view outside.
