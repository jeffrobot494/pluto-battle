// Bake the authored, texture-free GLBs into the shared battle and hangar geometry format.
import { readFile, writeFile } from 'node:fs/promises';
import { NodeIO } from '@gltf-transform/core';
import { Matrix3, Matrix4, Vector3 } from 'three';
import { ZENOBIAN_TANK, SECTOID_TANK, TERRAN_TANK } from '../src/vehicle-types.ts';

const sources = [
  { file: 'zenobian', type: ZENOBIAN_TANK, scale: 1, floor: .06, moving: ['zen_cannon', 'zen_sensor', 'zen_turret'] },
  { file: 'sectoid', type: SECTOID_TANK, scale: .8, floor: .06, moving: ['sectoid_cannon_l', 'sectoid_cannon_r', 'sectoid_turret'] },
  { file: 'ancient-terran', type: TERRAN_TANK, scale: .52, floor: .05,
    moving: ['terran_cannon', 'terran_casemate', 'terran_muzzle', 'terran_trim_l', 'terran_trim_r'] },
];
const io = new NodeIO(), point = new Vector3(), normal = new Vector3();
const round = (n) => Math.round(n * 100000) / 100000;
const geometry = () => ({ position: [], normal: [], color: [] });
const models = {};
for (const { file, type, scale, floor, moving } of sources) {
  const source = new URL(`../art/${file}-tank-model.glb`, import.meta.url);
  const root = (await io.readBinary(await readFile(source))).getRoot();
  const body = geometry(), turret = geometry();
  const nodes = root.listNodes().filter(node => node.getMesh());
  if (moving.some(name => !nodes.some(node => node.getName() === name))) throw new Error(`Missing turret part in ${file}`);
  for (const node of nodes) {
    const part = moving.includes(node.getName()) ? turret : body;
    const transform = new Matrix4().fromArray(node.getWorldMatrix());
    const normalTransform = new Matrix3().getNormalMatrix(transform);
    for (const primitive of node.getMesh().listPrimitives()) {
      const positions = primitive.getAttribute('POSITION'), normals = primitive.getAttribute('NORMAL'), indices = primitive.getIndices();
      const material = primitive.getMaterial();
      if (!positions || !normals || material?.getBaseColorTexture() || primitive.getMode() !== 4) {
        throw new Error(`Unsupported geometry in ${file}/${node.getName()}`);
      }
      const rgb = (material?.getBaseColorFactor() ?? [1, 1, 1]).slice(0, 3).map(round);
      for (let index = 0; index < (indices?.getCount() ?? positions.getCount()); index++) {
        const vertex = indices?.getScalar(index) ?? index;
        point.fromArray(positions.getElement(vertex, [])).applyMatrix4(transform);
        normal.fromArray(normals.getElement(vertex, [])).applyNormalMatrix(normalTransform);
        // The source barrel points along -X. The ground controller uses +Z.
        const pivot = part === turret ? type.turret : { x: 0, y: 0, z: 0 };
        part.position.push(round(point.z * scale - pivot.x), round((point.y - floor) * scale - pivot.y), round(-point.x * scale - pivot.z));
        part.normal.push(round(normal.z), round(normal.y), round(-normal.x));
        part.color.push(...rgb);
      }
    }
  }
  models[type.key] = { body, turret };
}
await writeFile(new URL('../src/assets/tank-models.json', import.meta.url), JSON.stringify(models) + '\n');
