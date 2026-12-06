// Crew for the Command & Control room, built from the game's soldier model (src/rank-armor.ts + the visor box of
// src/soldier-model.ts), so the crew look like the soldiers in battle. No separate crew model.
// Imported by cc-assemble2.mjs; needs `node --experimental-strip-types` (rank-armor.ts is TypeScript).
// A soldier is a capsule with rank armour; poses are made with body height (seated = squashed), forward lean and yaw.
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url));
const SRC = process.env.PLUTO_SRC ?? resolve(here, '../../../src'); // PLUTO_SRC when run from a copy (e.g. ~/gt)
const { makeRankBody } = await import(pathToFileURL(`${SRC}/rank-armor.ts`).href);
const { CONFIG } = await import(pathToFileURL(`${SRC}/config.ts`).href);
const R = CONFIG.soldier.radius, H = CONFIG.soldier.height;

// pose: x,y = Forma room position of the feet (or seat centre), z = height above the room floor of the feet/seat,
// look = [x,y] Forma point the soldier faces, s = size, sy = vertical squash (seated), lean = forward tilt in degrees,
// level = rank (1 plain capsule ... 14 cape and crown)
export const CREW = [
  // command chair (command piece: scale 0.5, rot 180 at room (0,-19.4); seat about 0.8 above the floor)
  { name: 'commander', x: 0, y: -18.85, z: 0.78, look: [0, -30], s: 1.12, sy: 0.74, lean: -4, level: 14 },
  // workstations 1, 3, 4 (chair centre = console origin + 0.95 toward the operator side)
  { name: 'operator1', ws: 0, z: 0.49, s: 1.0, sy: 0.74, lean: 9, level: 4 },
  { name: 'operator3', ws: 2, z: 0.49, s: 1.0, sy: 0.74, lean: 6, level: 6 },
  { name: 'operator4', ws: 3, z: 0.49, s: 1.0, sy: 0.74, lean: 11, level: 3 },
  // standing at the system map, looking up at it
  { name: 'mapwatcher', x: 2.65, y: -21.9, z: 0, look: [0, -24.41], s: 1.4, sy: 1, lean: -6, level: 8 },
];

export async function addCrew(out, root, { FL, WS, mul, F2G, G2F, TRS }) {
  const { Document } = createRequire(import.meta.url)('@gltf-transform/core');
  const buf = out.createBuffer();
  const bodyMat = out.createMaterial('crew').setRoughnessFactor(0.85).setMetallicFactor(0.18);
  const visorMat = out.createMaterial('lime').setBaseColorFactor([0.72, 1, 0.1, 1]).setEmissiveFactor([0.72, 1, 0.1]);
  const { geometry, indexCountByLevel } = makeRankBody(R);
  const pos = geometry.getAttribute('position').array, col = geometry.getAttribute('color').array, idx = geometry.index.array;
  const A = (type, arr, n) => out.createAccessor().setType(type).setArray(arr).setBuffer(buf);
  const P = A('VEC3', new Float32Array(pos)), C = A('VEC3', new Float32Array(col));
  const meshes = new Map();
  const bodyMesh = (level) => {
    if (!meshes.has(level)) {
      const n = indexCountByLevel[Math.min(level, indexCountByLevel.length - 1)];
      const prim = out.createPrimitive().setAttribute('POSITION', P).setAttribute('COLOR_0', C)
        .setIndices(A('SCALAR', new Uint16Array(idx.slice(0, n)))).setMaterial(bodyMat);
      meshes.set(level, out.createMesh(`crew_body_L${level}`).addPrimitive(prim));
    }
    return meshes.get(level);
  };
  // visor: the game's box 0.25 x 0.055 x 0.045
  const bx = [0.125, 0.0275, 0.0225], vp = [], vi = [];
  for (const [ax, sg] of [[0, 1], [0, -1], [1, 1], [1, -1], [2, 1], [2, -1]]) {
    const u = (ax + 1) % 3, v = (ax + 2) % 3, base = vp.length / 3;
    for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { const p = [0, 0, 0]; p[ax] = sg * bx[ax]; p[u] = a * bx[u]; p[v] = b * bx[v]; vp.push(...p); }
    vi.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  const visorMesh = out.createMesh('crew_visor').addPrimitive(out.createPrimitive()
    .setAttribute('POSITION', A('VEC3', new Float32Array(vp))).setIndices(A('SCALAR', new Uint16Array(vi))).setMaterial(visorMat));
  const crew = out.createNode('crew'); root.addChild(crew);
  const rad = Math.PI / 180;
  for (const c of CREW) {
    let { x, y, look } = c, yawFx, yawFy;
    if (c.ws !== undefined) {
      const [wx, wy, h] = WS[c.ws], co = Math.cos(h * rad), si = Math.sin(h * rad);
      x = wx + (-si) * 0.95; y = wy + co * 0.95;           // local (0, 0.95) rotated by the heading
      yawFx = si; yawFy = -co;                              // local facing (0,-1) rotated
    } else { yawFx = look[0] - x; yawFy = look[1] - y; }
    const yaw = Math.atan2(yawFx, -yawFy);                  // soldier faces +Z in glTF = -Y in Forma
    const g = out.createNode(c.name).setTranslation([x, FL + c.z, -y]);
    g.setRotation([0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)]);
    const lean = out.createNode(c.name + '_lean'); const a = c.lean * rad;
    lean.setRotation([Math.sin(a / 2), 0, 0, Math.cos(a / 2)]); g.addChild(lean);
    const body = out.createNode(c.name + '_body').setMesh(bodyMesh(c.level))
      .setTranslation([0, H / 2 * c.s * c.sy, 0]).setScale([c.s, c.s * c.sy, c.s]);
    lean.addChild(body);
    const visor = out.createNode(c.name + '_visor').setMesh(visorMesh)
      .setTranslation([0, H / 2 * c.s * c.sy + (0.88 - H / 2) * c.s * c.sy, 0.907 * R * c.s]).setScale([c.s, c.s * c.sy, c.s]);
    lean.addChild(visor);
    crew.addChild(g);
  }
  return crew;
}
