// Makes the lower-half copy of the portrait cargo hatch: everything above the top of the gun rack is cut away.
// Triangles that cross the cut are clipped at it (not dropped), so posts and walls end cleanly at the cut height.
//   node art/deployment/hatch-portrait/cut-top.mjs [input.glb] [output.glb]
import { NodeIO } from '@gltf-transform/core';
import { prune } from '@gltf-transform/functions';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const folder = dirname(fileURLToPath(import.meta.url));
const [input = resolve(folder, 'cargo-hatch.glb'), output = resolve(folder, 'cargo-hatch-lower.glb')] = process.argv.slice(2);
const io = new NodeIO();
const document = await io.read(input);
const root = document.getRoot();

// The cut: the top of the rack (the highest point of the `fittings` part, which holds the rack), in GLB metres.
const fittings = root.listNodes().find(node => node.getName() === 'fittings');
if (!fittings) throw new Error('No "fittings" node: is this the portrait cargo hatch?');
let cut = -Infinity;
for (const node of [fittings, ...fittings.listChildren()]) for (const primitive of node.getMesh()?.listPrimitives() ?? []) {
  const position = primitive.getAttribute('POSITION').getArray();
  for (let i = 1; i < position.length; i += 3) cut = Math.max(cut, position[i]);
}
cut += 0.005;

// The assembled model bakes every transform into its vertices (all node matrices are identity), so vertex y is world y.
for (const node of root.listNodes()) {
  if (node.getMatrix().some((v, i) => Math.abs(v - (i % 5 === 0 ? 1 : 0)) > 1e-6)) throw new Error(`Node ${node.getName()} has a transform`);
}

let before = 0, after = 0;
for (const mesh of root.listMeshes()) for (const primitive of mesh.listPrimitives()) {
  if (primitive.getMode() !== 4) throw new Error('Only triangle lists are supported');
  const semantics = primitive.listSemantics(), attributes = semantics.map(s => primitive.getAttribute(s));
  const sizes = attributes.map(a => a.getElementSize()), arrays = attributes.map(a => a.getArray());
  const positionIndex = semantics.indexOf('POSITION');
  const indices = primitive.getIndices()?.getArray() ?? Array.from({ length: attributes[0].getCount() }, (_, i) => i);
  const out = attributes.map(() => []);
  const vertex = i => arrays.map((array, a) => Array.from(array.subarray(i * sizes[a], (i + 1) * sizes[a])));
  const lerp = (p, q, t) => p.map((attribute, a) => {
    const v = attribute.map((x, k) => x + (q[a][k] - x) * t);
    if (semantics[a] === 'NORMAL') { const l = Math.hypot(...v) || 1; return v.map(x => x / l); }
    return v;
  });
  const y = v => v[positionIndex][1];
  const emit = v => v.forEach((attribute, a) => out[a].push(...attribute));
  for (let t = 0; t < indices.length; t += 3) {
    before++;
    const polygon = [vertex(indices[t]), vertex(indices[t + 1]), vertex(indices[t + 2])];
    // Keep the part at or below the cut (Sutherland-Hodgman against one plane).
    const kept = [];
    for (let i = 0; i < 3; i++) {
      const p = polygon[i], q = polygon[(i + 1) % 3], pIn = y(p) <= cut, qIn = y(q) <= cut;
      if (pIn) kept.push(p);
      if (pIn !== qIn) kept.push(lerp(p, q, (cut - y(p)) / (y(q) - y(p))));
    }
    for (let i = 1; i + 1 < kept.length; i++) { emit(kept[0]); emit(kept[i]); emit(kept[i + 1]); after++; }
  }
  attributes.forEach((attribute, a) => attribute.setArray(new Float32Array(out[a])));
  primitive.setIndices(null);
  if (!out[0].length) primitive.dispose();
}
for (const mesh of root.listMeshes()) if (!mesh.listPrimitives().length) mesh.dispose();
await document.transform(prune());
await io.write(output, document);
console.log(`${output}: cut at y = ${cut.toFixed(3)} m, ${before} triangles in, ${after} out`);
