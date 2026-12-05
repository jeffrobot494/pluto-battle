// Lengthen the mothership v6 arms and add afterburner plumes, working on the assembled GLB's arm meshes.
// usage: node extend-arms.mjs old-ship.glb asm-arms-v2.forma out-arms-scene.glb out-pivots.json
// Each arm keeps its segments (with their turret, cargo, claw or thruster) and gains EXTRA plain segments
// cloned from its last plain one, each scaled by the arm's taper. Pitches are resampled along the longer
// arm with an S-shaped wiggle, so the arm snakes out. Output nodes are armm_a<N>_s<K>_<mat> (world space)
// The arm cannons (turrets) move from segment 2 to TURRET_AT, past halfway down, angled down.
// for assemble-v6.mjs; thruster tips get armm_..._plume (translucent outer flame) and _plumecore (hot core).
import { NodeIO, Document } from '@gltf-transform/core';
import fs from 'node:fs';
const [oldPath, formaPath, outPath, pivPath] = process.argv.slice(2);
const EXTRA = 2, WIGGLE = 12;            // added segments per arm; S-curve amplitude in degrees
const io = new NodeIO();
const old = await io.read(oldPath);
const segs = {};
for (const ln of fs.readFileSync(formaPath, 'utf8').split('\n')) {
  const m = ln.match(/^_a(\d)(\d) = arm_seg\(([\d.]+),([\d.]+),([\d.]+)\)(.*?)\| rot\(0,(-?[\d.]+),0\) \| rot\(0,0,(-?[\d.]+)\) \| move\((.*)\)$/);
  if (!m) continue;
  const em = m[6].match(/arm_(\w+)\(([^)]*)\)/), extra = em ? em[1] : null, eargs = em ? em[2].split(',').map(Number) : [];
  (segs[m[1]] ??= [])[+m[2] - 1] = { L: +m[3], w: +m[4], w2: +m[5], kind: extra, args: eargs, p: +m[7], h: +m[8], piv: m[9].split(',').map(Number) };
}
const rad = (d) => d * Math.PI / 180;
const mul = (A, B) => A.map((r) => [0, 1, 2].map((j) => r[0] * B[0][j] + r[1] * B[1][j] + r[2] * B[2][j]));
const app = (A, v) => A.map((r) => r[0] * v[0] + r[1] * v[1] + r[2] * v[2]);
const tr = (A) => [0, 1, 2].map((i) => [A[0][i], A[1][i], A[2][i]]);
const Rz = (d) => { const c = Math.cos(rad(d)), s = Math.sin(rad(d)); return [[c, -s, 0], [s, c, 0], [0, 0, 1]]; };
const Ry = (d) => { const c = Math.cos(rad(d)), s = Math.sin(rad(d)); return [[c, 0, s], [0, 1, 0], [-s, 0, c]]; };
const toG = (v) => [v[0], v[2], -v[1]], fromG = (g) => [g[0], -g[2], g[1]];
// old meshes per segment
const meshes = {};
for (const n of old.getRoot().listNodes()) {
  const m = n.getName().match(/^a(\d+)_s(\d+)_(\w+)$/); if (!m || !n.getMesh()) continue;
  ((meshes[m[1]] ??= {})[m[2]] ??= []).push({ mat: m[3], prim: n.getMesh().listPrimitives()[0] });
}
const doc = new Document(); const buf = doc.createBuffer(); const scene = doc.createScene('arms');
const mats = {};
const matOf = (name, src) => mats[name] ??= (src ? doc.createMaterial(name).copy(src) : doc.createMaterial(name)).setName(name);
function emit(name, mat, pos, nrm, idx) {
  const p = doc.createPrimitive().setMaterial(mat)
    .setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(new Float32Array(pos)).setBuffer(buf))
    .setIndices(doc.createAccessor().setType('SCALAR').setArray(new Uint32Array(idx)).setBuffer(buf));
  if (nrm) p.setAttribute('NORMAL', doc.createAccessor().setType('VEC3').setArray(new Float32Array(nrm)).setBuffer(buf));
  scene.addChild(doc.createNode(name).setMesh(doc.createMesh(name).addPrimitive(p)));
}
// lathe about local -Z from z0 downward: profile [(t 0..1 along length, r)], 12 sides, capped tip
function lathe(prof, z0, len, sides = 12) {
  const pos = [], idx = [];
  for (const [t, r] of prof) for (let k = 0; k < sides; k++) { const a = (k + 0.5) / sides * 2 * Math.PI; pos.push(r * Math.cos(a), r * Math.sin(a), z0 - t * len); }
  for (let i = 0; i < prof.length - 1; i++) for (let k = 0; k < sides; k++) {
    const a = i * sides + k, b = i * sides + (k + 1) % sides, c = a + sides, d = b + sides; idx.push(a, c, b, b, c, d); }
  const tip = pos.length / 3; pos.push(0, 0, z0 - len * 1.04);
  const last = (prof.length - 1) * sides; for (let k = 0; k < sides; k++) idx.push(last + k, tip, last + (k + 1) % sides);
  return { pos, idx };
}
const plumeMat = doc.createMaterial('plume').setBaseColorFactor([0.72, 1, 0.1, 0.35]).setEmissiveFactor([0.72, 1, 0.1]).setAlphaMode('BLEND').setDoubleSided(true);
const coreMat = doc.createMaterial('plumecore').setBaseColorFactor([0.92, 1, 0.7, 0.8]).setEmissiveFactor([0.92, 1, 0.7]).setAlphaMode('BLEND').setDoubleSided(true);
const pivots = {};
const TURRET_AT = 5;   // new segment the arm cannons (old segment 2) are moved to, past halfway down the longer arms
const TURRET_DOWN = 25; // cannon barrels point this many degrees below horizontal
for (const N of Object.keys(segs).sort()) {
  const S = segs[N], n = S.length, h = S[0].h;
  let src = n - 2; while (S[src].kind) src--;          // last plain segment to clone
  const plan = S.slice(0, n - 1).map((s, i) => ({ k: i, sc: 1 }));
  const taper = S[src].w2 / S[src].w; let sc = 1;
  for (let e = 0; e < EXTRA; e++) { sc *= taper; plan.push({ k: src, sc }); }
  plan.push({ k: n - 1, sc });
  const m = plan.length;
  plan.forEach((q, i) => { const u = i * (n - 1) / (m - 1), a = Math.floor(u), f = u - a;
    const base = S[a].p + (S[Math.min(a + 1, n - 1)].p - S[a].p) * f;
    q.p = base - WIGGLE * Math.sin(2 * Math.PI * i / (m - 1)); });
  // pass 1: each new segment's frame, and its meshes in the source segment's local frame (scaled)
  let piv = S[0].piv.slice(); pivots[N] = [];
  for (const q of plan) {
    const s = S[q.k], MoldT = tr(mul(Rz(s.h), Ry(s.p)));
    q.s = s; q.M = mul(Rz(h), Ry(q.p)); q.piv = piv.slice();
    pivots[N].push(toG(piv).map((v) => +v.toFixed(3)));
    q.parts = meshes[N][q.k + 1].map(({ mat, prim }) => {
      const P = prim.getAttribute('POSITION').getArray(), Nn = prim.getAttribute('NORMAL')?.getArray(), loc = [], ln = Nn ? [] : null;
      for (let j = 0; j < P.length; j += 3) {
        const f = fromG([P[j], P[j + 1], P[j + 2]]);
        loc.push(app(MoldT, [f[0] - s.piv[0], f[1] - s.piv[1], f[2] - s.piv[2]]).map((v) => v * q.sc));
        if (Nn) ln.push(app(MoldT, fromG([Nn[j], Nn[j + 1], Nn[j + 2]])));
      }
      return { mat, src: prim.getMaterial(), loc, ln, idx: Array.from(prim.getIndices().getArray()) };
    });
    const d = app(q.M, [0, 0, -s.L * q.sc]); piv = [piv[0] + d[0], piv[1] + d[1], piv[2] + d[2]];
  }
  // pass 2: move a cannon to TURRET_AT. Its triangles are the ones outside the segment's own sleeve box;
  // it is rescaled to the new segment's width and turned so its barrels point TURRET_DOWN below horizontal.
  const from = plan.find((q) => q.s.kind === 'turret'), to = plan[TURRET_AT - 1];
  if (from && to && from !== to) {
    const w = from.s.w * from.sc, L = from.s.L * from.sc, inSleeve = (v) => Math.abs(v[0]) < 0.6 * w && Math.abs(v[1]) < 0.6 * w && v[2] > -L - 0.5 && v[2] < 0.35 * w;
    const k = (to.s.w * to.sc) / w, [tp, tw, tph] = from.s.args, mount = [tw * 0.5, 0, -tp], R = Ry(TURRET_DOWN - tph - to.p);
    for (const part of from.parts) {
      const keep = [], move = [];
      for (let t = 0; t < part.idx.length; t += 3) {
        const tri = part.idx.slice(t, t + 3), c = [0, 1, 2].map((a) => (part.loc[tri[0]][a] + part.loc[tri[1]][a] + part.loc[tri[2]][a]) / 3);
        (inSleeve(c) ? keep : move).push(...tri);
      }
      part.idx = keep;
      if (!move.length) continue;
      let dst = to.parts.find((p) => p.mat === part.mat);
      if (!dst) { dst = { mat: part.mat, src: part.src, loc: [], ln: part.ln ? [] : null, idx: [] }; to.parts.push(dst); }
      const remap = new Map();
      for (const v of move) {
        if (!remap.has(v)) {
          remap.set(v, dst.loc.length);
          const p = part.loc[v], r = app(R, [p[0] - mount[0], p[1] - mount[1], p[2] - mount[2]]);
          dst.loc.push([mount[0] * k + r[0] * k, r[1] * k, mount[2] * k + r[2] * k]);
          if (dst.ln) dst.ln.push(part.ln ? app(R, part.ln[v]) : [0, 0, 1]);
        }
        dst.idx.push(remap.get(v));
      }
    }
  }
  // pass 3: emit in world space, plus the afterburner flames
  plan.forEach((q, i) => {
    const K = i + 1, s = q.s, place = (v) => { const w = app(q.M, v); return toG([w[0] + q.piv[0], w[1] + q.piv[1], w[2] + q.piv[2]]); };
    for (const part of q.parts) {
      if (!part.idx.length) continue;
      emit(`armm_a${N}_s${K}_${part.mat}`, matOf(part.mat, part.src), part.loc.flatMap(place), part.ln ? part.ln.flatMap((v) => toG(app(q.M, v))) : null, part.idx);
    }
    if (s.kind === 'thruster') {   // afterburner flame out of the nozzle (nozzle lip at local z = -L-3-0.75w)
      const w = s.w2, z0 = -s.L - 3.0 - 0.75 * w + 0.3, len = w * 3.6;
      const parts = [['plume', plumeMat, [[0, 0.92], [0.12, 1.0], [0.35, 0.86], [0.65, 0.55], [0.9, 0.22], [1, 0.08]].map(([t, r]) => [t, r * w]), len],
                     ['plumecore', coreMat, [[0, 0.55], [0.2, 0.5], [0.5, 0.32], [0.85, 0.1], [1, 0.03]].map(([t, r]) => [t, r * w]), len * 0.55]];
      for (const [mn, mm, prof, L2] of parts) {
        const { pos, idx } = lathe(prof, z0, L2); const out = [];
        for (let j = 0; j < pos.length; j += 3) out.push(...place([pos[j] * q.sc, pos[j + 1] * q.sc, pos[j + 2] * q.sc]));
        emit(`armm_a${N}_s${K}_${mn}`, mm, out, null, idx);
      }
    }
  });
}
await io.write(outPath, doc);
fs.writeFileSync(pivPath, JSON.stringify(pivots));
console.log(Object.fromEntries(Object.entries(pivots).map(([k, v]) => [k, v.length])));
