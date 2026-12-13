import { join } from 'node:path';
import { Document, NodeIO } from '@gltf-transform/core';
import { dedup, joinPrimitives, mergeDocuments, prune, transformPrimitive } from '@gltf-transform/functions';

const [input, outputDirectory, prefix = 'hatch26'] = process.argv.slice(2);
if (!input || !outputDirectory) throw new Error('Usage: node assemble.mjs <Forma scene.glb> <output directory> [part prefix]');

const io = new NodeIO();
const source = await io.read(input);
const pieces = ['frame', 'deck', 'fittings'];

async function build(selectedPieces, destination) {
  const document = new Document();
  const buffer = document.createBuffer();
  const scene = document.createScene('Dropship cargo hatch');
  const imported = mergeDocuments(document, source);
  const groups = new Map();
  for (const node of source.getRoot().listNodes()) {
    if (!node.getName().startsWith(`${prefix}_`)) continue;
    const match = /^(frame|deck|fittings)_(.+)$/.exec(node.getName().slice(prefix.length + 1));
    if (!match || !selectedPieces.includes(match[1])) continue;
    const [, piece, part] = match;
    const movingPart = /^(go_button|go_letter_[go])$/.test(part) ? 'go-cap' : /^(laser|sniper|rocket)_/.exec(part)?.[1];
    const signal = /^signal_(safe|hold)$/.exec(part)?.[1];
    const group = signal ? `jump-${signal}` : movingPart ?? piece;
    if (!groups.has(group)) groups.set(group, new Map());
    const batches = groups.get(group);
    for (const primitive of imported.get(node).getMesh().listPrimitives()) {
      const copy = primitive.clone();
      for (const semantic of primitive.listSemantics()) {
        const attribute = primitive.getAttribute(semantic);
        copy.setAttribute(semantic, attribute.clone().setArray(attribute.getArray().slice()).setBuffer(buffer));
      }
      transformPrimitive(copy, node.getWorldMatrix());
      const material = copy.getMaterial().getName();
      if (!batches.has(material)) batches.set(material, []);
      const batch = batches.get(material);
      if (batch.length) copy.setMaterial(batch[0].getMaterial());
      batch.push(copy);
    }
  }

  for (const [name, batches] of groups) {
    const group = document.createNode(name);
    scene.addChild(group);
    for (const [material, primitives] of batches) {
      const primitive = primitives.length === 1 ? primitives[0] : joinPrimitives(primitives);
      primitive.setMaterial(primitives[0].getMaterial());
      const mesh = document.createMesh(`${name}-${material}`).addPrimitive(primitive);
      group.addChild(document.createNode(mesh.getName()).setMesh(mesh));
    }
  }

  for (const unused of document.getRoot().listScenes()) if (unused !== scene) unused.dispose();
  for (const accessor of document.getRoot().listAccessors()) accessor.setBuffer(buffer);
  await document.transform(prune(), dedup());
  const meshes = document.getRoot().listMeshes();
  const triangleCount = meshes.flatMap(mesh => mesh.listPrimitives()).reduce((sum, primitive) => (
    sum + (primitive.getIndices()?.getCount() ?? primitive.getAttribute('POSITION').getCount()) / 3
  ), 0);
  if (!triangleCount) throw new Error(`No hatch geometry in ${destination}`);
  await io.write(destination, document);
  console.log(`${destination}: ${triangleCount} triangles, ${meshes.length} material batches`);
}

for (const piece of pieces) await build([piece], join(outputDirectory, piece, `${piece}.glb`));
await build(pieces, join(outputDirectory, 'cargo-hatch.glb'));
