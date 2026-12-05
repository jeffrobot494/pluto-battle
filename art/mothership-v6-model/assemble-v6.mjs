// Assemble mothership-v6.glb from per-piece, per-material Forma exports.
// usage: node assemble.mjs out.glb hull:<glb,...> command:<glb,...> arms:<scene.glb>
// hull/command files: every mesh is merged into ONE mesh per material inside that group (few draw calls).
// arms file: a Forma scene export; nodes named armm_a<N>_s<K>_<mat> become ship/arms/aN/s1/s2/... groups.
import { NodeIO, Document } from '@gltf-transform/core';
import { joinPrimitives, mergeDocuments, unpartition, prune, dedup, weld } from '@gltf-transform/functions';
const io = new NodeIO();
const [out, ...specs] = process.argv.slice(2);
const doc = new Document(); const buf = doc.createBuffer();
const scene = doc.createScene('ship'); const ship = doc.createNode('ship'); scene.addChild(ship);
const mats = new Map();
const matFor = (m) => {
  const name = (m?.getName() || 'hull').replace(/[._].*$/, '');
  if (!mats.has(name)) { const c = m ? doc.createMaterial(name).copy(m) : doc.createMaterial(name); c.setName(name); mats.set(name, c); }
  return mats.get(name);
};
async function load(path) {
  const d = await io.read(path); const map = mergeDocuments(doc, d);
  return d.getRoot().listNodes().map((n) => map.get(n));
}
function worldPrims(node, acc = []) {
  const mesh = node.getMesh(); const M = node.getWorldMatrix();
  if (mesh) for (const p of mesh.listPrimitives()) acc.push({ p, M, mat: matFor(p.getMaterial()) });
  return acc;
}
function bake(p, M) { // apply world matrix to positions (normals are flat-shaded anyway; recompute not needed for identity)
  const pos = p.getAttribute('POSITION'); const a = pos.getArray().slice();
  const id = M.every((v, i) => v === (i % 5 === 0 ? 1 : 0)); if (id) return p;
  for (let i = 0; i < a.length; i += 3) { const [x, y, z] = [a[i], a[i+1], a[i+2]];
    a[i] = M[0]*x+M[4]*y+M[8]*z+M[12]; a[i+1] = M[1]*x+M[5]*y+M[9]*z+M[13]; a[i+2] = M[2]*x+M[6]*y+M[10]*z+M[14]; }
  pos.setArray(a); return p;
}
function groupByMat(list, parent, prefix) {
  const by = new Map();
  for (const { p, M, mat } of list) { const q = bake(p.clone(), M); q.setMaterial(mat); if (!by.has(mat)) by.set(mat, []); by.get(mat).push(q); }
  for (const [mat, prims] of by) {
    const joined = prims.length > 1 ? joinPrimitives(prims) : prims[0]; joined.setMaterial(mat);
    const mesh = doc.createMesh(`${prefix}_${mat.getName()}`).addPrimitive(joined);
    parent.addChild(doc.createNode(`${prefix}_${mat.getName()}`).setMesh(mesh));
  }
}
const stats = {};
for (const spec of specs) {
  const [group, files] = spec.split(':'); const g = doc.createNode(group); ship.addChild(g);
  if (group !== 'arms') {
    const prims = []; for (const f of files.split(',')) for (const n of await load(f)) worldPrims(n, prims);
    groupByMat(prims, g, group);
  } else {
    const nodes = (await load(files)).filter((n) => /^armm_a\d+_s\d+_/.test(n.getName()));
    const seg = {};
    for (const n of nodes) { const [, a, s] = n.getName().match(/^armm_a(\d+)_s(\d+)_/); ((seg[a] ??= {})[s] ??= []).push(...worldPrims(n)); }
    for (const a of Object.keys(seg).sort((x, y) => x - y)) {
      let parent = doc.createNode(`a${a}`); g.addChild(parent);
      for (const s of Object.keys(seg[a]).sort((x, y) => x - y)) { const sn = doc.createNode(`s${s}`); parent.addChild(sn); groupByMat(seg[a][s], sn, `a${a}_s${s}`); parent = sn; }
    }
  }
}
// drop everything merged in but not used, then share one buffer
for (const s of doc.getRoot().listScenes()) if (s !== scene) s.dispose();
for (const b of doc.getRoot().listBuffers()) if (b !== buf) b.dispose();
for (const a of doc.getRoot().listAccessors()) a.setBuffer(buf);
await doc.transform(prune(), dedup());
let tris = 0; for (const m of doc.getRoot().listMeshes()) for (const p of m.listPrimitives()) tris += (p.getIndices()?.getCount() ?? p.getAttribute('POSITION').getCount()) / 3;
console.log('meshes', doc.getRoot().listMeshes().length, 'materials', [...mats.keys()].join(','), 'tris', tris);
await io.write(out, doc);
