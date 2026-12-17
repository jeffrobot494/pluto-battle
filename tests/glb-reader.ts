// A minimal .glb reader for tests: the node tree with world matrices, and mesh vertex positions. No dependencies.
import { readFileSync } from 'node:fs';

type Mat = number[]; // 4x4, column-major
interface GltfNode { name?: string; mesh?: number; children?: number[]; matrix?: Mat; translation?: number[]; rotation?: number[]; scale?: number[] }
export interface GlbNode { index: number; node: GltfNode; world: Mat; path: string[] }
export interface Glb { json: { nodes: GltfNode[]; scenes: { nodes: number[] }[]; scene?: number; meshes: { primitives: { attributes: { POSITION: number } }[] }[]; accessors: { bufferView: number; byteOffset?: number; count: number }[]; bufferViews: { byteOffset?: number; byteStride?: number }[] }; bin: Buffer }

export function readGlb(path: string): Glb {
  const buf = readFileSync(path);
  const jsonLength = buf.readUInt32LE(12);
  const json = JSON.parse(buf.subarray(20, 20 + jsonLength).toString('utf8'));
  return { json, bin: buf.subarray(20 + jsonLength + 8) };
}

export const multiply = (a: Mat, b: Mat): Mat => {
  const out = new Array(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) out[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
  return out;
};
/** A node's local matrix from translation, rotation (quaternion) and scale. */
export function compose(t = [0, 0, 0], q = [0, 0, 0, 1], s = [1, 1, 1]): Mat {
  const [x, y, z, w] = q;
  return [(1 - 2 * (y * y + z * z)) * s[0], 2 * (x * y + z * w) * s[0], 2 * (x * z - y * w) * s[0], 0,
    2 * (x * y - z * w) * s[1], (1 - 2 * (x * x + z * z)) * s[1], 2 * (y * z + x * w) * s[1], 0,
    2 * (x * z + y * w) * s[2], 2 * (y * z - x * w) * s[2], (1 - 2 * (x * x + y * y)) * s[2], 0, t[0], t[1], t[2], 1];
}
const local = (n: GltfNode) => n.matrix ?? compose(n.translation, n.rotation, n.scale);

/** Every node with its world matrix. `override(name)` may replace a node's local matrix (to move it as the game does). */
export function nodes(glb: Glb, override: (node: GltfNode) => Mat | undefined = () => undefined): GlbNode[] {
  const out: GlbNode[] = [];
  const identity = compose();
  const visit = (i: number, parent: Mat, path: string[]) => {
    const node = glb.json.nodes[i];
    const world = multiply(parent, override(node) ?? local(node));
    const here = [...path, node.name ?? `#${i}`];
    out.push({ index: i, node, world, path: here });
    for (const c of node.children ?? []) visit(c, world, here);
  };
  for (const r of glb.json.scenes[glb.json.scene ?? 0].nodes) visit(r, identity, []);
  return out;
}

/** A mesh's vertices in world space ([x, y, z] each). */
export function positions(glb: Glb, mesh: number, world: Mat): [number, number, number][] {
  const out: [number, number, number][] = [];
  for (const primitive of glb.json.meshes[mesh].primitives) {
    const accessor = glb.json.accessors[primitive.attributes.POSITION], view = glb.json.bufferViews[accessor.bufferView];
    const stride = view.byteStride ?? 12, offset = (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
    for (let i = 0; i < accessor.count; i++) {
      const x = glb.bin.readFloatLE(offset + i * stride), y = glb.bin.readFloatLE(offset + i * stride + 4), z = glb.bin.readFloatLE(offset + i * stride + 8);
      out.push([world[0] * x + world[4] * y + world[8] * z + world[12], world[1] * x + world[5] * y + world[9] * z + world[13], world[2] * x + world[6] * y + world[10] * z + world[14]]);
    }
  }
  return out;
}
