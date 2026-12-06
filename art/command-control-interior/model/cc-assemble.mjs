// Assemble the Command & Control interior GLB from the Forma scene export (parts cci_*; cc-interior.forma).
// usage: node cc-assemble.mjs cci-scene.glb out.glb
// Forma builds the room shell (cci_room_<mat>), its fittings (cci_fit_<mat>: dais, holo-projector), one console and one chair (cci_kit_*) and the map pieces
// (cci_map_*). This script places the kit copies (PLACE, below), lifts everything onto the v6 body deck
// (+17.6 m) and writes: interior/room_<mat> (one merged mesh per material) and interior/map/<piece>
// (separate nodes, so the game can spin the orbits, tap planets and move the marker).
// Forma is Z-up (front -Y); glTF is Y-up: (x, y, z) -> (x, z, -y).
import { NodeIO, Document } from '@gltf-transform/core';
const [inPath, outPath] = process.argv.slice(2);
const DECK = 17.6, FLOOR = 5.1, DAIS = 5.7;
// [kit, x, y, floor z, heading deg (0 = operator faces -Y, the front), scale]
const PLACE = [
  ['console', -8.6, -27.9, FLOOR, -45, 1.3], ['chair', -7.55, -26.85, FLOOR, -45, 1.2],
  ['console', 8.6, -27.9, FLOOR, 45, 1.3], ['chair', 7.55, -26.85, FLOOR, 45, 1.2],
  ['console', -9.35, -23.0, FLOOR, -90, 1.3], ['chair', -7.9, -23.0, FLOOR, -90, 1.2],
  ['console', 9.35, -23.0, FLOOR, 90, 1.3], ['chair', 7.9, -23.0, FLOOR, 90, 1.2],
  ['console', -2.2, -28.6, DAIS, 0, 0.9], ['console', 2.2, -28.6, DAIS, 0, 0.9],
  ['chair', 0, -27.75, DAIS, 180, 1.5],   // commander, facing into the room
];
const io = new NodeIO();
const src = await io.read(inPath);
const parts = {};
for (const n of src.getRoot().listNodes()) if (n.getMesh() && n.getName().startsWith('cci_')) parts[n.getName()] = n.getMesh().listPrimitives()[0];
const doc = new Document(); const buf = doc.createBuffer(); const scene = doc.createScene('interior');
const root = doc.createNode('interior'); scene.addChild(root); const mapNode = doc.createNode('map'); root.addChild(mapNode);
const mats = {}; const matOf = (prim) => { const m = prim.getMaterial(), name = m.getName().replace(/[._].*$/, ''); return mats[name] ??= doc.createMaterial(name).copy(m).setName(name); };
const fromG = (g) => [g[0], -g[2], g[1]], toG = (v) => [v[0], v[2], -v[1]];
function xform(prim, th = 0, s = 1, t = [0, 0, 0]) { // Forma: scale, rotate about Z, translate; then lift onto the deck
  const c = Math.cos(th * Math.PI / 180), sn = Math.sin(th * Math.PI / 180), P = prim.getAttribute('POSITION').getArray(), out = [];
  for (let i = 0; i < P.length; i += 3) { const [x, y, z] = fromG([P[i], P[i + 1], P[i + 2]]).map((v) => v * s);
    out.push(...toG([c * x - sn * y + t[0], sn * x + c * y + t[1], z + t[2] + DECK])); }
  return { pos: out, idx: Array.from(prim.getIndices().getArray()) };
}
function mesh(name, mat, chunks, parent) {
  const pos = [], idx = []; for (const ch of chunks) { const b = pos.length / 3; pos.push(...ch.pos); idx.push(...ch.idx.map((i) => i + b)); }
  const p = doc.createPrimitive().setMaterial(mat)
    .setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(new Float32Array(pos)).setBuffer(buf))
    .setIndices(doc.createAccessor().setType('SCALAR').setArray(new Uint32Array(idx)).setBuffer(buf));
  parent.addChild(doc.createNode(name).setMesh(doc.createMesh(name).addPrimitive(p)));
}
const room = {};
const put = (prim, ch) => { const m = matOf(prim); (room[m.getName()] ??= { m, ch: [] }).ch.push(ch); };
for (const [k, prim] of Object.entries(parts)) if (k.startsWith('cci_room_') || k.startsWith('cci_fit_')) put(prim, xform(prim));
for (const [kit, x, y, z, th, s] of PLACE)
  for (const [k, prim] of Object.entries(parts)) if (k.startsWith(`cci_kit_${kit}_`)) put(prim, xform(prim, th, s, [x, y, z]));
for (const { m, ch } of Object.values(room)) mesh(`room_${m.getName()}`, m, ch, root);
for (const [k, prim] of Object.entries(parts)) if (k.startsWith('cci_map_')) mesh(k.replace('cci_', ''), matOf(prim), [xform(prim)], mapNode);
await io.write(outPath, doc);
let tris = 0; for (const m of doc.getRoot().listMeshes()) tris += m.listPrimitives()[0].getIndices().getCount() / 3;
console.log('meshes', doc.getRoot().listMeshes().length, 'tris', tris, 'materials', Object.keys(mats).join(','));
