// Split the Command & Control room's roof out of ship/rooms/command-control, so the main-menu prototype can lift it
// off and dissolve it when the player enters the room (a dollhouse reveal).
// Run it after split-rooms-v6.mjs (which makes ship/rooms/command-control):
//
//   node split-roof-v6.mjs mothership-v6.glb mothership-v6.glb [roofY]
//
// Needs @gltf-transform/core and @gltf-transform/functions (v4), like the other scripts here.
// Everything of the cockpit whose triangle centre is above roofY (default 26.4: the window band's top, which is the
// deck's top at 17.6 plus 8.8) moves into ship/rooms/command-control/roof, one mesh per material:
// the roof lip, the upper tiers, the crown and the spires. The window band and everything below stay where they were.
// If the cockpit's band height changes in cockpit-gen.py, pass the new roofY (deck top 17.6 + the band's top z).
// Triangles are never cut. They go by their centre, so the few that straddle the seam (the bronze corner posts that
// stand a little above the band top) join the roof; the script reports how many.
import { NodeIO } from '@gltf-transform/core';
import { prune } from '@gltf-transform/functions';

const [input, output, roofYArg] = process.argv.slice(2);
if (!input || !output) { console.error('usage: node split-roof-v6.mjs in.glb out.glb [roofY]'); process.exit(1); }
const ROOF_Y = Number(roofYArg ?? 26.4), TOLERANCE = 0.02;

const io = new NodeIO();
const doc = await io.read(input);
const root = doc.getRoot();
const byName = (name) => root.listNodes().find((n) => n.getName() === name);
const room = byName('command-control');
if (!room) throw new Error('no command-control node: run split-rooms-v6.mjs first');
if (room.listChildren().some((n) => n.getName() === 'roof')) throw new Error('command-control already has a roof node; run on a fresh split-rooms-v6.mjs export');

// New primitive from some of `prim`'s triangles (all attributes kept, vertices compacted).
function subset(prim, tris) {
  const out = prim.clone();
  const remap = new Map(), keep = [];
  for (const tri of tris) for (const i of tri) if (!remap.has(i)) { remap.set(i, keep.length); keep.push(i); }
  for (const sem of out.listSemantics()) {
    const acc = out.getAttribute(sem), src = acc.getArray(), n = acc.getElementSize();
    const dst = new src.constructor(keep.length * n);
    keep.forEach((old, k) => { for (let c = 0; c < n; c++) dst[k * n + c] = src[old * n + c]; });
    out.setAttribute(sem, doc.createAccessor().setType(acc.getType()).setArray(dst).setBuffer(acc.getBuffer()).setNormalized(acc.getNormalized()));
  }
  const ind = new Uint32Array(tris.length * 3);
  tris.forEach((tri, t) => tri.forEach((i, c) => { ind[t * 3 + c] = remap.get(i); }));
  out.setIndices(doc.createAccessor().setType('SCALAR').setArray(ind).setBuffer(prim.getIndices()?.getBuffer() ?? root.listBuffers()[0]));
  return out;
}

const roof = doc.createNode('roof');
room.addChild(roof);
const report = {};
let crossing = 0;
for (const node of room.listChildren()) {
  const mesh = node.getMesh(); if (!mesh) continue;
  const prim = mesh.listPrimitives()[0], matName = prim.getMaterial().getName();
  const M = node.getWorldMatrix(), pos = prim.getAttribute('POSITION').getArray(), idx = prim.getIndices()?.getArray();
  const wy = (i) => M[1] * pos[i * 3] + M[5] * pos[i * 3 + 1] + M[9] * pos[i * 3 + 2] + M[13];
  const count = idx ? idx.length : pos.length / 3;
  const up = [], rest = [];
  for (let t = 0; t < count; t += 3) {
    const tri = [0, 1, 2].map((k) => (idx ? idx[t + k] : t + k));
    const ys = tri.map(wy), centre = (ys[0] + ys[1] + ys[2]) / 3;
    if (Math.min(...ys) < ROOF_Y - TOLERANCE && Math.max(...ys) > ROOF_Y + TOLERANCE) crossing++;
    (centre > ROOF_Y + TOLERANCE ? up : rest).push(tri);
  }
  if (!up.length) continue;
  const m = doc.createMesh(`command-control_roof_${matName}`).addPrimitive(subset(prim, up));
  roof.addChild(doc.createNode(`command-control_roof_${matName}`).setMesh(m));
  mesh.removePrimitive(prim).addPrimitive(subset(prim, rest));
  prim.dispose();
  report[matName] = { roof: up.length, shell: rest.length };
}
await doc.transform(prune());
console.log(`roof split at y=${ROOF_Y} (triangles per material):`, JSON.stringify(report));
if (crossing) console.log(`${crossing} triangles straddle the split and went to the roof by their centre (the bronze corner posts that stand about 0.36 m above the band top).`);
await io.write(output, doc);
