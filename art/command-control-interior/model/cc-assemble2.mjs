// Assemble the Command & Control room from the locked piece GLBs (attempt 2).
// usage (from a folder with @gltf-transform installed, e.g. ~/gt):
//   node cc-assemble2.mjs <pieces dir> <out.glb> [deck=0]
// Each piece GLB is a flat set of named nodes in its own local Forma frame (glTF Y-up on disk). A group node per
// placement carries matrix F2G * T * G2F with T = translate * rotZ(heading) * scale in Forma coords (Z up, front -Y).
// Room frame: floor slab bottom z 4.95, top 5.10; room (0,-23.8) is the floor/windows/projector origin.
// Pass deck=17.6 to lift the room onto the v6 body deck (game integration); the review viewer uses 0.
// Placements (user settled, Dec 6): command station rot 180, scale 0.5 at room (0,-19.4) (back wall, faces the front
// windows and the map); projector and map centred at room y -23.8; four workstations on the front chamfers and the
// sides facing the wall; floor and windows at their own origin. Back wall (ccbw) is added later. Crew: cc-crew.mjs (soldier-model rank bodies; run with node --experimental-strip-types).
import { NodeIO, Document } from '@gltf-transform/core';
import { mergeDocuments, unpartition } from '@gltf-transform/functions';
import { addCrew } from './cc-crew.mjs';
const [,, dir, outPath, deckArg] = process.argv;
const DECK = Number(deckArg ?? 0), FL = 5.1 + DECK, SLAB = 4.95 + DECK, CY = -23.8;
const io = new NodeIO();
const out = new Document(); const scene = out.createScene('interior'); const root = out.createNode('interior'); scene.addChild(root);
const mul = (a, b) => { const r = new Array(16).fill(0); for (let c = 0; c < 4; c++) for (let rr = 0; rr < 4; rr++) for (let k = 0; k < 4; k++) r[c * 4 + rr] += a[k * 4 + rr] * b[c * 4 + k]; return r; };
const F2G = [1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1]; // column-major: (x,y,z)->(x,z,-y)
const G2F = [1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1]; // (x,y,z)->(x,-z,y)
const TRS = (t, deg, s) => { const c = Math.cos(deg * Math.PI / 180) * s, n = Math.sin(deg * Math.PI / 180) * s;
  return [c, n, 0, 0, -n, c, 0, 0, 0, 0, s, 0, t[0], t[1], t[2], 1]; };
const pieces = {};
for (const p of ['floor', 'windows', 'projector', 'map', 'command', 'workstation']) {
  const d = await io.read(`${dir}/${p}/${p}.glb`);
  const map = mergeDocuments(out, d); // copies materials, meshes, nodes; returns Map(source -> target)
  const nodes = []; for (const sc of d.getRoot().listScenes()) for (const n of sc.listChildren()) nodes.push(map.get(n));
  for (const sc of out.getRoot().listScenes()) if (sc !== scene) sc.dispose();
  for (const n of nodes) for (const par of n.listParents()) if (par.propertyType === 'Scene') par.removeChild(n);
  pieces[p] = nodes;
}
const clone = (n) => { const c = out.createNode(n.getName()); if (n.getMesh()) c.setMesh(n.getMesh());
  c.setTranslation(n.getTranslation()).setRotation(n.getRotation()).setScale(n.getScale()); for (const ch of n.listChildren()) c.addChild(clone(ch)); return c; };
const place = (piece, name, t, deg = 0, s = 1) => { const g = out.createNode(name); g.setMatrix(mul(F2G, mul(TRS(t, deg, s), G2F))); root.addChild(g);
  for (const n of pieces[piece]) g.addChild(clone(n)); };
place('floor', 'floor', [0, CY, SLAB]);
place('windows', 'windows', [0, CY, SLAB]);
const PY = CY - 0.61; // user, Dec 6: map and projector 2 ft toward the windows
place('projector', 'projector', [0, PY, FL + 0.01]);
place('map', 'map', [0, PY, FL + 0.01]);
place('command', 'command', [0, -19.4, FL], 180, 0.5);
// workstations: origin at the console centre, operator on +Y facing -Y; heading 0 faces the front. [x, y, heading]
const WS = [[-8.75, -27.95, -45], [8.75, -27.95, 45], [-9.25, -23.0, -90], [9.25, -23.0, 90]];
WS.forEach(([x, y, h], i) => place('workstation', `workstation${i + 1}`, [x, y, FL], h, 1));
await addCrew(out, root, { FL, WS, mul, F2G, G2F, TRS });
for (const n of pieces.floor.concat(pieces.windows, pieces.projector, pieces.map, pieces.command, pieces.workstation)) n.dispose();
await out.transform(unpartition());
await io.write(outPath, out);
let tris = 0; for (const m of out.getRoot().listMeshes()) for (const p of m.listPrimitives()) tris += p.getIndices() ? p.getIndices().getCount() / 3 : 0;
console.log('groups', root.listChildren().length, 'meshes', out.getRoot().listMeshes().length, 'tris(unique meshes)', tris);
