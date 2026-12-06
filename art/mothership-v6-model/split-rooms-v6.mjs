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
// - front-left, front, front-right: three rim blocks of the saucer, body.forma RB(210,242,...), RB(258,282,...) and
//   RB(300,336,...) (degrees in Forma's XY plane from +X; the ship's front is -Y, 270 degrees): each block's whole
//   visible surface, with hull triangles that cross a block's border cut at the border (see GROW_HULL). Keep
//   RIM_BLOCKS in step with body.forma if the blocks change.
import { NodeIO } from '@gltf-transform/core';
import { prune } from '@gltf-transform/functions';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';

const [input, output, cockpitDir] = process.argv.slice(2);
if (!input || !output || !cockpitDir) { console.error('usage: node split-rooms-v6.mjs in.glb out.glb <cockpit materials dir>'); process.exit(1); }

// The blocks exactly as body.forma builds them: RB(a1, a2, z0, z1, s).
const RIM_BLOCKS = [
  { key: 'front-left', rb: [210, 242, -6.2, 9.5, 1.06] },
  { key: 'front', rb: [258, 282, -5.5, 9.6, 1.04] },
  { key: 'front-right', rb: [300, 336, -6.2, 9.2, 1.07] },
];
// A vertex belongs to a block when it is inside the block's loft, grown by GROW_HULL for hull triangles (the block's
// own surface) and by GROW_DETAIL for the other materials (the bronze end panels are the same loft 1-2 % larger;
// lights and the hangar's recess sit on or in it). A triangle with vertices on both sides of a block's border is cut
// in two exactly at the border (found by bisection along its edges), so each room's edge follows the block's real
// outline instead of the triangles' zigzag, and the dark band's very large triangles behind the blocks are trimmed
// to the block. GROW_Z grows each loft up and down.
const GROW_HULL = 1.006, GROW_DETAIL = 1.025, GROW_Z = 0.12;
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

// body.forma's S5 profile and RB loft (five rings, straight between rings), in Forma XY.
const rad = (d) => d * Math.PI / 180;
const S5 = (a1, a2, A, B, dg, cr, k) => [
  [A*k*Math.cos(rad(a1+0.5)), B*k*Math.sin(rad(a1+0.5))], [A*Math.cos(rad(a1+dg)), B*Math.sin(rad(a1+dg))],
  [A*cr*Math.cos(rad((a1+a2)/2)), B*cr*Math.sin(rad((a1+a2)/2))], [A*Math.cos(rad(a2-dg)), B*Math.sin(rad(a2-dg))],
  [A*k*Math.cos(rad(a2-0.5)), B*k*Math.sin(rad(a2-0.5))]];
function rbRings([a1, a2, z0, z1, s], GROW) {
  const h = z1 - z0;
  return [[z0, 50.74, 38.27, 3.5, 1], [z0+0.25*h, 57.23, 43.17, 1.8, 1.025], [(z0+z1)/2, 59, 44.5, 1.3, 1.035],
    [z1-0.25*h, 57.23, 43.17, 1.8, 1.025], [z1, 49.56, 37.38, 3.5, 1]]
    .map(([z, A, B, dg, cr]) => ({ z, poly: S5(a1, a2, A*s*GROW, B*s*GROW, dg, cr, 0.78) }));
}
function inPoly(x, y, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
function inBlock(rings, x, y, z) {
  const zl = rings[0].z - GROW_Z, zh = rings[4].z + GROW_Z;
  if (z < zl || z > zh) return false;
  const zc = Math.min(Math.max(z, rings[0].z), rings[4].z);
  let i = 0; while (i < 3 && zc > rings[i+1].z) i++;
  const t = (zc - rings[i].z) / (rings[i+1].z - rings[i].z);
  return inPoly(x, y, rings[i].poly.map((p, k) => [p[0] + (rings[i+1].poly[k][0] - p[0]) * t, p[1] + (rings[i+1].poly[k][1] - p[1]) * t]));
}
for (const b of RIM_BLOCKS) { b.hull = rbRings(b.rb, GROW_HULL); b.detail = rbRings(b.rb, GROW_DETAIL); }
const blockAt = (which, p) => { const [fx, fy, fz] = toForma(...p); return RIM_BLOCKS.find((b) => inBlock(b[which], fx, fy, fz)) ?? null; };

// New primitive from triangles of `prim` (all attributes kept, vertices compacted). Each corner is an index of `prim`,
// or [i, j, t] for a new vertex t of the way from vertex i to vertex j (normals renormalised).
function build(prim, tris) {
  const out = prim.clone();
  const keyOf = (c) => (typeof c === 'number' ? c : c.join(','));
  const remap = new Map(), keep = [];
  for (const tri of tris) for (const c of tri) { const k = keyOf(c); if (!remap.has(k)) { remap.set(k, keep.length); keep.push(c); } }
  for (const sem of out.listSemantics()) {
    const acc = out.getAttribute(sem), src = acc.getArray(), n = acc.getElementSize();
    const dst = new src.constructor(keep.length * n);
    keep.forEach((c, newI) => {
      if (typeof c === 'number') { for (let k = 0; k < n; k++) dst[newI*n+k] = src[c*n+k]; return; }
      const [i, j, t] = c;
      for (let k = 0; k < n; k++) dst[newI*n+k] = src[i*n+k] + (src[j*n+k] - src[i*n+k]) * t;
      if (sem === 'NORMAL') { const l = Math.hypot(dst[newI*n], dst[newI*n+1], dst[newI*n+2]) || 1; for (let k = 0; k < 3; k++) dst[newI*n+k] /= l; }
    });
    out.setAttribute(sem, doc.createAccessor().setType(acc.getType()).setArray(dst).setBuffer(acc.getBuffer()).setNormalized(acc.getNormalized()));
  }
  const ind = new Uint32Array(tris.length * 3);
  tris.forEach((tri, t) => tri.forEach((c, k) => { ind[t*3+k] = remap.get(keyOf(c)); }));
  out.setIndices(doc.createAccessor().setType('SCALAR').setArray(ind).setBuffer(prim.getIndices()?.getBuffer() ?? root.listBuffers()[0]));
  return out;
}

// Where the segment from world point a (inside block b) to world point c (outside) crosses b's border, as t from a.
// Bisected in a fixed direction per edge, so triangles sharing an edge (even with duplicated vertices) cut it at the
// same point and the surface stays closed.
const pkey = (p) => p.map((q) => Math.round(q * 1e4)).join(',');
function crossing(b, which, a, c) {
  const flip = pkey(a) > pkey(c); const [p0, p1] = flip ? [c, a] : [a, c];
  const in0 = !flip; // p0 is inside when not flipped
  let lo = 0, hi = 1;
  for (let it = 0; it < 24; it++) {
    const m = (lo + hi) / 2, q = p0.map((v, k) => v + (p1[k] - v) * m);
    const [fx, fy, fz] = toForma(...q);
    if (inBlock(b[which], fx, fy, fz) === in0) lo = m; else hi = m;
  }
  const t = (lo + hi) / 2; return flip ? 1 - t : t;
}

const rooms = doc.createNode('rooms'); ship.addChild(rooms);
const roomNodes = new Map();
const roomNode = (key) => { if (!roomNodes.has(key)) { const n = doc.createNode(key); rooms.addChild(n); roomNodes.set(key, n); } return roomNodes.get(key); };
const report = {};
function addRoom(k, matName, prim, tris) {
  const m = doc.createMesh(`${k}_${matName}`).addPrimitive(build(prim, tris));
  roomNode(k).addChild(doc.createNode(`${k}_${matName}`).setMesh(m));
  (report[k] ??= {})[matName] = tris.length;
}
for (const group of [command, hull]) {
  for (const node of group.listChildren()) {
    const mesh = node.getMesh(); if (!mesh) continue;
    const prim = mesh.listPrimitives()[0], matName = prim.getMaterial().getName();
    const M = node.getWorldMatrix(), pos = prim.getAttribute('POSITION').getArray();
    const world = (i) => { const x = pos[i*3], y = pos[i*3+1], z = pos[i*3+2];
      return [M[0]*x+M[4]*y+M[8]*z+M[12], M[1]*x+M[5]*y+M[9]*z+M[13], M[2]*x+M[6]*y+M[10]*z+M[14]]; };
    const buckets = new Map(), rest = [];
    const put = (k, tri) => { if (!k) return rest.push(tri); if (!buckets.has(k)) buckets.set(k, []); buckets.get(k).push(tri); };
    for (const t of triangles(prim, M)) {
      const tri = [t[0], t[1], t[2]];
      if (group === command) { put(cockpitCentres.has(key3(t[3], t[4], t[5])) ? 'command-control' : null, tri); continue; }
      const which = matName === 'hull' ? 'hull' : 'detail';
      // A block has no flat faces of its own that show, except its top cap (facing up, high) and bottom cap (facing
      // down, low). Flat faces the other way round are a neighbour's: an underside block's top, a tier plate's
      // overhang. They stay with the hull even where they touch a block.
      const blk = blockAt('detail', [t[3], t[4], t[5]]);
      if (blk && (matName === 'hull' || matName === 'dark') && Math.abs(t[6]) > 0.97 && (t[6] > 0) !== (toForma(t[3], t[4], t[5])[2] > (blk.rb[2] + blk.rb[3]) / 2)) { rest.push(tri); continue; }
      const P = tri.map(world), at = P.map((p) => blockAt(which, p));
      const b = at.find(Boolean);
      if (!b) { rest.push(tri); continue; }
      const inside = at.map((x) => x === b);
      const nIn = inside.filter(Boolean).length;
      if (nIn === 3) { put(b.key, tri); continue; }
      // Rotate so the lone vertex (the one on its own side) comes first; the winding is kept.
      const lone = inside.findIndex((v) => (nIn === 1 ? v : !v));
      const [A, B, C] = [0, 1, 2].map((k) => (lone + k) % 3);
      const ab = [tri[A], tri[B], nIn === 1 ? crossing(b, which, P[A], P[B]) : 1 - crossing(b, which, P[B], P[A])];
      const ac = [tri[A], tri[C], nIn === 1 ? crossing(b, which, P[A], P[C]) : 1 - crossing(b, which, P[C], P[A])];
      const loneSide = [[tri[A], ab, ac]], otherSide = [[ab, tri[B], tri[C]], [ab, tri[C], ac]];
      for (const x of loneSide) put(nIn === 1 ? b.key : null, x);
      for (const x of otherSide) put(nIn === 1 ? null : b.key, x);
    }
    if (!buckets.size) continue;
    for (const [k, tris] of buckets) addRoom(k, matName, prim, tris);
    mesh.removePrimitive(prim).addPrimitive(build(prim, rest));
    prim.dispose();
  }
}
await doc.transform(prune());
console.log('rooms (triangles per material):', JSON.stringify(report));
const cockpitTotal = Object.values(report['command-control'] ?? {}).reduce((a, b) => a + b, 0);
console.log(`cockpit triangles matched: ${cockpitTotal} of ${cockpitCentres.size} in the cockpit piece`);
await io.write(output, doc);
