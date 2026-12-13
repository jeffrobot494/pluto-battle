import { NodeIO, Document } from '@gltf-transform/core';
import { joinPrimitives, mergeDocuments, prune, dedup, cloneDocument } from '@gltf-transform/functions';
import { readdir, mkdir } from 'node:fs/promises';

import { fileURLToPath } from 'node:url';
import { applyKeyFace } from './key-faces.mjs';

const io = new NodeIO();
const root = new URL('./', import.meta.url);
const file = (name) => new URL(name, root);
const raw = 'forma-exports/';
const doc = new Document();
const buffer = doc.createBuffer();
const scene = doc.createScene('Mouth cockpit');
const cockpit = doc.createNode('dropmouth_cockpit');
scene.addChild(cockpit);

const groups = new Map();
const materials = new Map();
for (const fileName of (await readdir(file(raw))).filter((name) => name.endsWith('.glb'))) {
  const input = await io.read(fileURLToPath(file(raw + fileName)));
  const mapping = mergeDocuments(doc, input);
  for (const node of input.getRoot().listNodes()) {
    const mesh = node.getMesh();
    if (!mesh) continue;
    if (node.getWorldMatrix().some((v, i) => Math.abs(v - (i % 5 === 0 ? 1 : 0)) > 1e-6)) {
      throw new Error('Forma must export baked coordinates: ' + node.getName());
    }
    const part = node.getName().replace(/^dropmouth_/, '');
    const key = part.match(/^key_(launch|machine_gun|sniper|rocket)(?:_|$)/)?.[1] ?? 'static';
    const byMaterial = groups.get(key) ?? new Map();
    groups.set(key, byMaterial);
    for (const source of mesh.listPrimitives()) {
      const primitive = mapping.get(source);
      const name = primitive.getMaterial().getName();
      if (!materials.has(name)) materials.set(name, primitive.getMaterial());
      primitive.setMaterial(materials.get(name));
      const batch = byMaterial.get(name) ?? [];
      batch.push(primitive);
      byMaterial.set(name, batch);
    }
  }
}
let triangles = 0;
for (const key of ['static', 'launch', 'machine_gun', 'sniper', 'rocket']) {
  const byMaterial = groups.get(key);
  if (!byMaterial) throw new Error('Missing cockpit geometry group: ' + key);
  const parent = key === 'static' ? cockpit : doc.createNode(key);
  if (parent !== cockpit) cockpit.addChild(parent);
  for (const [name, primitives] of byMaterial) {
    const joined = primitives.length === 1 ? primitives[0].clone() : joinPrimitives(primitives);
    if (key !== 'static') await applyKeyFace(doc, joined, key, parent, buffer);
    const id = key + '_' + name;
    parent.addChild(doc.createNode(id).setMesh(doc.createMesh(id).addPrimitive(joined)));
    triangles += (joined.getIndices()?.getCount() ?? joined.getAttribute('POSITION').getCount()) / 3;
  }
}
for (const leftover of doc.getRoot().listScenes()) if (leftover !== scene) leftover.dispose();
for (const accessor of doc.getRoot().listAccessors()) accessor.setBuffer(buffer);
await doc.transform(prune(), dedup());
await io.write(fileURLToPath(file('mouth-cockpit.glb')), doc);
await mkdir(file('materials/'), { recursive: true });
for (const name of materials.keys()) {
  const subset = cloneDocument(doc);
  for (const node of subset.getRoot().listNodes()) {
    const mesh = node.getMesh();
    if (mesh && !mesh.listPrimitives().some((p) => p.getMaterial().getName() === name)) node.dispose();
  }
  await subset.transform(prune());
  await io.write(fileURLToPath(file('materials/' + name + '.glb')), subset);
}
console.log({ triangles, materials: [...materials.keys()], groups: [...groups.keys()] });
