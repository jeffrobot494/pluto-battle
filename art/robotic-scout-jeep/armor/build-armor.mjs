// Convert the Forma armour GLBs into flat-shaded game buffers, merged in by src/truck-model.ts so a
// Blender rebuild of scout-jeep.json keeps them:
//   scout-jeep-armor.forma (doors + gunner side shields) -> src/assets/scout-jeep-armor.json (chassis)
//   turret-shield.forma (gun shields by the barrel)      -> src/assets/scout-jeep-turret-shield.json (turret)
// Colours match the chassis palette in scripts/build-scout-jeep.py (linear sRGB), keyed by material name.
import { NodeIO } from '@gltf-transform/core';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const linear = (h) => [1, 3, 5].map((i) => { const c = parseInt(h.slice(i, i + 2), 16) / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
const COLORS = { plum: linear('#51394c'), edge: linear('#78566d'), dark: linear('#28232b'), lime: linear('#c6ef08') };

async function convert(glb, json) {
const doc = await new NodeIO().read(here(glb));
const out = { position: [], normal: [], color: [] };
const r = (v) => Math.round(v * 1e6) / 1e6;
for (const node of doc.getRoot().listNodes()) {
  const mesh = node.getMesh();
  if (!mesh) continue;
  const m = node.getWorldMatrix();
  const xf = (p) => [0, 1, 2].map((k) => m[k] * p[0] + m[4 + k] * p[1] + m[8 + k] * p[2] + m[12 + k]);
  for (const prim of mesh.listPrimitives()) {
    const name = prim.getMaterial()?.getName();
    const color = COLORS[name];
    if (!color) throw new Error(`unknown material ${name}`);
    const pos = prim.getAttribute('POSITION');
    const idx = prim.getIndices();
    const count = idx ? idx.getCount() : pos.getCount();
    for (let t = 0; t < count; t += 3) {
      const v = [0, 1, 2].map((j) => xf(pos.getElement(idx ? idx.getScalar(t + j) : t + j, [])));
      const a = v[1].map((c, k) => c - v[0][k]), b = v[2].map((c, k) => c - v[0][k]);
      const n = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
      const len = Math.hypot(...n) || 1;
      for (const p of v) { out.position.push(...p.map(r)); out.normal.push(...n.map((c) => r(c / len))); out.color.push(...color.map(r)); }
    }
  }
}
writeFileSync(here(`../../../src/assets/${json}`), JSON.stringify(out) + '\n');
console.log(`${json} triangles: ${out.position.length / 9}`);
}

await convert('./scout-jeep-armor.glb', 'scout-jeep-armor.json');
await convert('./turret-shield.glb', 'scout-jeep-turret-shield.json');
