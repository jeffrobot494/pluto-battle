import { NodeIO, Document } from '@gltf-transform/core';
import { joinPrimitives, mergeDocuments, prune, dedup, cloneDocument } from '@gltf-transform/functions';
import { mkdir } from 'node:fs/promises';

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

const partsBySegment = {
  roof: ['brow', 'header', 'roof_bevels', 'roof_recesses', 'top_rail', 'roof_gasket', 'upper_teeth',
    'fangs', 'fang_edges', 'fang_sides', 'roof_lights'],
  glazing: ['glass', 'glazing_frame'],
  bottom: ['jaw', 'sill', 'console', 'console_armor', 'console_bevels', 'console_bays', 'sill_gasket',
    'lower_teeth', 'chin', 'chin_recess', 'chin_lights',
    'key_plates', 'key_rivets', 'key_sockets', 'key_launch', 'key_plasma', 'key_smoke', 'key_teleport'],
  sides: ['side_roof', 'side_glass', 'side_frame', 'side_floor'],
  exterior: ['cheeks', 'keel'],
};
/** The pressable keys: each its own node with its own pivot (the game sinks and lights them by these names). */
const KEYS = ['launch', 'plasma', 'smoke', 'teleport'];
const materials = new Map();
let triangles = 0;
for (const [segment, parts] of Object.entries(partsBySegment)) {
  const segmentNode = doc.createNode('dropmouth_' + segment);
  cockpit.addChild(segmentNode);
  const groups = new Map();
  for (const part of parts) {
    const input = await io.read(fileURLToPath(file(raw + part + '.glb')));
    const node = input.getRoot().listNodes().find((node) => node.getName() === 'dropmouth_' + part);
    if (!node?.getMesh()) throw new Error('Missing Forma mesh for ' + part);
    if (node.getWorldMatrix().some((v, i) => Math.abs(v - (i % 5 === 0 ? 1 : 0)) > 1e-6)) {
      throw new Error('Forma must export baked coordinates: ' + node.getName());
    }
    const mapping = mergeDocuments(doc, input);
    const key = part.startsWith('key_') && KEYS.includes(part.slice(4)) ? part.slice(4) : null;
    const parent = key ? doc.createNode(key) : segmentNode;
    if (key) segmentNode.addChild(parent);
    const byMaterial = groups.get(parent) ?? new Map();
    groups.set(parent, byMaterial);
    for (const source of node.getMesh().listPrimitives()) {
      const primitive = mapping.get(source);
      const name = primitive.getMaterial().getName();
      if (!materials.has(name)) materials.set(name, primitive.getMaterial());
      primitive.setMaterial(materials.get(name));
      const batch = byMaterial.get(name) ?? [];
      batch.push(primitive);
      byMaterial.set(name, batch);
    }
  }
  for (const [parent, byMaterial] of groups) {
    for (const [name, primitives] of byMaterial) {
      const joined = primitives.length === 1 ? primitives[0].clone() : joinPrimitives(primitives);
      if (parent !== segmentNode) await applyKeyFace(doc, joined, parent.getName(), parent, buffer);
      const id = parent.getName() + '_' + name;
      parent.addChild(doc.createNode(id).setMesh(doc.createMesh(id).addPrimitive(joined)));
      triangles += (joined.getIndices()?.getCount() ?? joined.getAttribute('POSITION').getCount()) / 3;
    }
  }
}
for (const leftover of doc.getRoot().listScenes()) if (leftover !== scene) leftover.dispose();
for (const accessor of doc.getRoot().listAccessors()) accessor.setBuffer(buffer);
await doc.transform(prune(), dedup({keepUniqueNames:true}));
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
await mkdir(file('segments/'), { recursive: true });
for (const segment of ['roof', 'glazing', 'bottom']) {
  const subset = cloneDocument(doc);
  const root = subset.getRoot().listNodes().find((node) => node.getName() === 'dropmouth_cockpit');
  for (const node of root.listChildren()) {
    if (node.getName() !== 'dropmouth_' + segment) root.removeChild(node);
  }
  await subset.transform(prune());
  await io.write(fileURLToPath(file('segments/' + segment + '.glb')), subset);
}
console.log({ triangles, materials: [...materials.keys()], groups: Object.keys(partsBySegment) });
