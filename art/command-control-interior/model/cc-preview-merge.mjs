// Preview only: the interior plus the v6 cockpit below the room floor (band and roof clipped away).
import { NodeIO } from '@gltf-transform/core';
import { mergeDocuments } from '@gltf-transform/functions';
const io = new NodeIO(); const [out, interior, ...cock] = process.argv.slice(2);
const doc = await io.read(interior); const scene = doc.getRoot().listScenes()[0];
for (const f of cock) {
  const d = await io.read(f); const map = mergeDocuments(doc, d);
  for (const n of d.getRoot().listNodes()) { const m = map.get(n); if (!m.getMesh()) continue;
    const p = m.getMesh().listPrimitives()[0], P = p.getAttribute('POSITION').getArray(), I = p.getIndices().getArray(), keep = [];
    for (let t = 0; t < I.length; t += 3) { const cy = (P[I[t]*3+1] + P[I[t+1]*3+1] + P[I[t+2]*3+1]) / 3; if (cy < 22.6) keep.push(I[t], I[t+1], I[t+2]); }
    p.setIndices(doc.createAccessor().setType('SCALAR').setArray(new Uint32Array(keep)).setBuffer(doc.getRoot().listBuffers()[0]));
    if (!m.getParentNode()) scene.addChild(m); }
}
for (const s of doc.getRoot().listScenes()) if (s !== scene) s.dispose();
const b0 = doc.getRoot().listBuffers()[0]; for (const b of doc.getRoot().listBuffers()) if (b !== b0) b.dispose(); for (const a of doc.getRoot().listAccessors()) a.setBuffer(b0);
await io.write(out, doc);
