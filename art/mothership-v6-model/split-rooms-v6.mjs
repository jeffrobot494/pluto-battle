// Split the mothership v6 menu rooms out of the assembled GLB into their own groups, so the main-menu prototype can
// tap, outline and zoom them using the real geometry (and later hide a room's shell to show its interior).
// Run it on the final mothership-v6.glb, after assemble-v6.mjs:
//
//   node split-rooms-v6.mjs mothership-v6.glb mothership-v6.glb ../mothership-v6-pieces/cockpit/materials
//
// Needs @gltf-transform/core and @gltf-transform/functions (v4), the same packages as assemble-v6.mjs.
// Rooms become ship/rooms/<key>/<key>_<material> nodes (one mesh per material, so the ship stays a few draw calls).
// Their triangles are taken out of the ship/hull and ship/command meshes; everything else is left as it was.
// - command-control: the cockpit (Command & Control). Found by matching triangles exactly against the cockpit piece's own exports
//   (cockm-<material>.glb), because the cockpit sits flush against the fortress keep.
// - front-left, front, front-right: three rim blocks of the saucer (body.forma RB blocks 210-242, 258-282 and 300-336
//   degrees, measured in Forma's XY plane from +X; the ship's front is -Y, 270 degrees). A hull triangle belongs to a
//   block when its centre is in that angle range, in the rim's outer band and within the rim's height, and it does
//   not face downward (the underside stays with the hull, so each block ends cleanly at the rim's bottom edge).
import { NodeIO } from '@gltf-transform/core';
import { prune } from '@gltf-transform/functions';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';

const [input, output, cockpitDir] = process.argv.slice(2);
if (!input || !output || !cockpitDir) { console.error('usage: node split-rooms-v6.mjs in.glb out.glb <cockpit materials dir>'); process.exit(1); }

const RIM_BLOCKS = [
  { key: 'front-left', from: 210, to: 242 },
  { key: 'front', from: 258, to: 282 },
  { key: 'front-right', from: 300, to: 336 },
];
// Rim extent from body.forma: rim ellipse ~51.5 x 38.8 m, blocks reach out to ~1.07x; rim spans z -6.6 .. 9.8.
const RIM_A = 51.5, RIM_B = 38.8, RIM_INNER = 0.93, RIM_Z0 = -6.8, RIM_Z1 = 9.9;

const io = new NodeIO();
const doc = await io.read(input);
const root = doc.getRoot();
const byName = (name) => root.listNodes().find((n) => n.getName() === name);
const ship = byName('ship');
const hull = byName('hull'), command = byName('command');
if (!ship || !hull || !command) throw new Error('expected ship/hull and ship/command nodes (an assemble-v6.mjs export)');
if (byName('rooms')) throw new Error('this GLB already has ship/rooms; run on a fresh assemble-v6.mjs export');

// glTF is Y-up; Forma is Z-up with x right and -Y forward: forma (x, y, z) = glTF (x, -z, y).
const toForma = (x, y, z) => [x, -z, y];
const key3 = (x, y, z) => `${Math.round(x * 1000)},${Math.round(y * 1000)},${Math.round(z * 1000)}`;

function triangles(prim, M) {
  // Yields [i0, i1, i2, cx, cy, cz] in world (glTF) space.
  const pos = prim.getAttribute('POSITION').getArray(), idx = prim.getIndices()?.getArray();
  const count = idx ? idx.length : pos.length / 3, out = [];
  const w = (i) => { const x = pos[i*3], y = pos[i*3+1], z = pos[i*3+2];
    return [M[0]*x+M[4]*y+M[8]*z+M[12], M[1]*x+M[5]*y+M[9]*z+M[13], M[2]*x+M[6]*y+M[10]*z+M[14]]; };
  for (let t = 0; t < count; t += 3) {
    const i0 = idx ? idx[t] : t, i1 = idx ? idx[t+1] : t+1, i2 = idx ? idx[t+2] : t+2;
    const a = w(i0), b = w(i1), c = w(i2);
    // Face normal's vertical part (glTF Y), for leaving out downward faces.
    const ux = b[0]-a[0], uy = b[1]-a[1], uz = b[2]-a[2], vx = c[0]-a[0], vy = c[1]-a[1], vz = c[2]-a[2];
    const nx = uy*vz-uz*vy, ny = uz*vx-ux*vz, nz = ux*vy-uy*vx, nl = Math.hypot(nx, ny, nz) || 1;
    out.push([i0, i1, i2, (a[0]+b[0]+c[0])/3, (a[1]+b[1]+c[1])/3, (a[2]+b[2]+c[2])/3, ny / nl]);
  }
  return out;
}

// Cockpit triangle centres, from the cockpit piece's per-material exports.
const cockpitCentres = new Set();
for (const f of readdirSync(cockpitDir).filter((f) => /^cockm-.*\.glb$/.test(f))) {
  const d = await io.read(join(cockpitDir, f));
  for (const n of d.getRoot().listNodes()) {
    const mesh = n.getMesh(); if (!mesh) continue;
    for (const p of mesh.listPrimitives()) for (const t of triangles(p, n.getWorldMatrix())) cockpitCentres.add(key3(t[3], t[4], t[5]));
  }
}

function rimBlockOf(cx, cy, cz, up) {
  // The rim's underside is a fan of long thin triangles, so sorting them by centre would leave a sawtooth edge:
  // downward faces stay with the hull, and each block ends cleanly at the rim's bottom edge.
  if (up < -0.6) return null;
  const [fx, fy, fz] = toForma(cx, cy, cz);
  if (fz < RIM_Z0 || fz > RIM_Z1 || Math.hypot(fx / RIM_A, fy / RIM_B) < RIM_INNER) return null;
  let a = Math.atan2(fy, fx) * 180 / Math.PI; if (a < 0) a += 360;
  return RIM_BLOCKS.find((b) => a >= b.from && a < b.to)?.key ?? null;
}

// New primitive holding only the given triangles of `prim` (vertices compacted, all attributes kept).
function subset(prim, tris) {
  const out = prim.clone();
  const remap = new Map(), keep = [];
  for (const [i0, i1, i2] of tris) for (const i of [i0, i1, i2]) { if (!remap.has(i)) { remap.set(i, keep.length); keep.push(i); } }
  for (const sem of out.listSemantics()) {
    const acc = out.getAttribute(sem), src = acc.getArray(), n = acc.getElementSize();
    const dst = new src.constructor(keep.length * n);
    keep.forEach((oldI, newI) => { for (let k = 0; k < n; k++) dst[newI * n + k] = src[oldI * n + k]; });
    out.setAttribute(sem, doc.createAccessor().setType(acc.getType()).setArray(dst).setBuffer(acc.getBuffer()).setNormalized(acc.getNormalized()));
  }
  const ind = new Uint32Array(tris.length * 3);
  tris.forEach(([i0, i1, i2], t) => { ind[t*3] = remap.get(i0); ind[t*3+1] = remap.get(i1); ind[t*3+2] = remap.get(i2); });
  out.setIndices(doc.createAccessor().setType('SCALAR').setArray(ind).setBuffer(prim.getIndices()?.getBuffer() ?? root.listBuffers()[0]));
  return out;
}

const rooms = doc.createNode('rooms'); ship.addChild(rooms);
const roomNodes = new Map();
const roomNode = (key) => { if (!roomNodes.has(key)) { const n = doc.createNode(key); rooms.addChild(n); roomNodes.set(key, n); } return roomNodes.get(key); };
const report = {};
for (const [group, classify] of [
  [command, (t) => (cockpitCentres.has(key3(t[3], t[4], t[5])) ? 'command-control' : null)],
  [hull, (t) => rimBlockOf(t[3], t[4], t[5], t[6])],
]) {
  for (const node of group.listChildren()) {
    const mesh = node.getMesh(); if (!mesh) continue;
    const prim = mesh.listPrimitives()[0], mat = prim.getMaterial(), matName = mat.getName();
    const buckets = new Map(), rest = [];
    for (const t of triangles(prim, node.getWorldMatrix())) { const k = classify(t); if (k) { if (!buckets.has(k)) buckets.set(k, []); buckets.get(k).push(t); } else rest.push(t); }
    if (!buckets.size) continue;
    for (const [k, tris] of buckets) {
      const m = doc.createMesh(`${k}_${matName}`).addPrimitive(subset(prim, tris));
      roomNode(k).addChild(doc.createNode(`${k}_${matName}`).setMesh(m));
      (report[k] ??= {})[matName] = tris.length;
    }
    mesh.removePrimitive(prim).addPrimitive(subset(prim, rest));
    prim.dispose();
  }
}
await doc.transform(prune());
console.log('rooms (triangles per material):', JSON.stringify(report));
const cockpitTotal = Object.values(report['command-control'] ?? {}).reduce((a, b) => a + b, 0);
console.log(`cockpit triangles matched: ${cockpitTotal} of ${cockpitCentres.size} in the cockpit piece`);
await io.write(output, doc);
