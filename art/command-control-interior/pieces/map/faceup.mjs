// SOURCE OF TRUTH for the "face up" pose of the map. map-side.glb (the Forma export, upright things face +Y, the
// sheet camera) -> map.glb (final): everything that stands upright and faces +Y is turned 90 deg about the X axis
// around its own centre so it faces UP (+Z Forma / +Y glTF) for a camera looking down. Sun face: raised SUN_TILT (60) deg
// from horizontal, not 90, so it looks up but not straight at the camera; forehead toward -Y/up, beard toward +Y. Halos and the earth reticle lie flat around their planets, the
// shield marker lies flat above the earth, its stalk is stretched up to it. The disc, rings, text, planets, gas
// giant ring are untouched. Run from a folder with @gltf-transform installed:
//   node faceup.mjs map-side.glb map.glb
import { NodeIO } from '@gltf-transform/core';
import { prune } from '@gltf-transform/functions';
const [,, inp, out] = process.argv;
const io = new NodeIO(); const doc = await io.read(inp);
const g2f = (x, y, z) => [x, -z, y], f2g = (x, y, z) => [x, z, -y];
const SUN_DROP = 0.215; // user: halve the gap between the sun body (sphere bottom 0.43 above the disc) and the disc
const SUN_TILT = 60; // deg the sun's face is raised from horizontal (0 = faces +Y sideways, 90 = straight up)
const rxA = (deg) => { const c = Math.cos(deg * Math.PI / 180), s = Math.sin(deg * Math.PI / 180); return (x, y, z) => [x, y * c - z * s, y * s + z * c]; };
const SUN_C = [0, 0, 2.85];
const nodes = doc.getRoot().listNodes().filter(n => n.getMesh());
// 1. unshare + bake node translations so every node owns its vertices
for (const n of nodes) {
  const old = n.getMesh(); const m = doc.createMesh(old.getName());
  const t = n.getTranslation(), r = n.getRotation(), sc = n.getScale();
  if (r.some((v, i) => v !== [0, 0, 0, 1][i]) || sc.some(v => v !== 1)) throw new Error('rot/scale on ' + n.getName());
  for (const op of old.listPrimitives()) {
    const p = doc.createPrimitive().setMode(op.getMode()).setMaterial(op.getMaterial());
    if (op.getIndices()) p.setIndices(op.getIndices());
    for (const sem of op.listSemantics()) {
      const src = op.getAttribute(sem); const a = doc.createAccessor().setType(src.getType()).setArray(src.getArray().slice()).setNormalized(src.getNormalized()); p.setAttribute(sem, a);
      if (sem === 'POSITION' && t.some(v => v)) { for (let i = 0; i < a.getCount(); i++) { const v = a.getElement(i, [0, 0, 0]); a.setElement(i, [v[0] + t[0], v[1] + t[1], v[2] + t[2]]); } }
    }
    m.addPrimitive(p);
  }
  n.setMesh(m);
  n.setTranslation([0, 0, 0]);
}
const bboxCentre = (n) => { const mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9];
  for (const p of n.getMesh().listPrimitives()) { const a = p.getAttribute('POSITION'); for (let i = 0; i < a.getCount(); i++) { const v = a.getElement(i, [0, 0, 0]); for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], v[k]); mx[k] = Math.max(mx[k], v[k]); } } }
  return [0, 1, 2].map(k => (mn[k] + mx[k]) / 2); };
const rotate = (n, cG, deg = 90, dy = 0) => { const c = g2f(...cG); const rx90 = rxA(deg);
  for (const p of n.getMesh().listPrimitives()) {
    const a = p.getAttribute('POSITION');
    for (let i = 0; i < a.getCount(); i++) { const v = g2f(...a.getElement(i, [0, 0, 0])); const d = [v[0] - c[0], v[1] - c[1], v[2] - c[2]]; const r = rx90(...d); a.setElement(i, f2g(c[0] + r[0], c[1] + r[1] + 0, c[2] + r[2] - dy)); }
    const nm = p.getAttribute('NORMAL');
    if (nm) for (let i = 0; i < nm.getCount(); i++) nm.setElement(i, f2g(...rx90(...g2f(...nm.getElement(i, [0, 0, 0])))));
  } };
const log = [];
for (const n of nodes) {
  const name = n.getName();
  if (/^ccmp_(sun_|sunrays|sunface|beard|eyes)/.test(name)) { rotate(n, f2g(...SUN_C), SUN_TILT, SUN_DROP); log.push('sun ' + name); }
  else if (/^ccmp_(halo\d|reticle|marker_)/.test(name)) { rotate(n, bboxCentre(n)); log.push('flat ' + name); }
}
// stalk: stretch its top up to the flat marker's height
const marker = nodes.find(n => n.getName() === 'ccmp_marker_lime'), stem = nodes.find(n => n.getName() === 'ccmp_markerstem_lime');
const topY = bboxCentre(marker)[1];
for (const p of stem.getMesh().listPrimitives()) { const a = p.getAttribute('POSITION'); let lo = 1e9, hi = -1e9;
  for (let i = 0; i < a.getCount(); i++) { const y = a.getElement(i, [0, 0, 0])[1]; lo = Math.min(lo, y); hi = Math.max(hi, y); }
  const k = (topY - lo) / (hi - lo);
  for (let i = 0; i < a.getCount(); i++) { const v = a.getElement(i, [0, 0, 0]); a.setElement(i, [v[0], lo + (v[1] - lo) * k, v[2]]); } }
// the sun's own stalk (the stems part, vertices near x=0,z=0) is shortened to follow the sun down
const stems = nodes.find(n => n.getName() === 'ccmp_stems_holo');
for (const p of stems.getMesh().listPrimitives()) { const a = p.getAttribute('POSITION'); let lo = 1e9, hi = -1e9; const idx = [];
  for (let i = 0; i < a.getCount(); i++) { const v = a.getElement(i, [0, 0, 0]); if (Math.abs(v[0]) < 0.06 && Math.abs(v[2]) < 0.06) { idx.push(i); lo = Math.min(lo, v[1]); hi = Math.max(hi, v[1]); } }
  const k = (hi - lo - SUN_DROP) / (hi - lo);
  for (const i of idx) { const v = a.getElement(i, [0, 0, 0]); a.setElement(i, [v[0], lo + (v[1] - lo) * k, v[2]]); }
  console.log('sun stalk', idx.length, 'verts', lo.toFixed(2), '->', hi.toFixed(2), 'shortened by', SUN_DROP); }
await doc.transform(prune());
await io.write(out, doc);
console.log(log.length, 'nodes turned;', 'stem stretched to', topY.toFixed(2));
