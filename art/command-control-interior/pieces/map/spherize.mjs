// Turns the flat "pancake" map (map-flat.glb, the locked faceup version) into a roughly spherical cloud.
//   node spherize.mjs map-flat.glb map.glb
// User request Dec 6 21:35: planets half as far from the sun (sideways), vertical offsets between planets doubled,
// every sphere 30% smaller, sun moved up to the centre of the cloud. Then (21:39) the disc, rim, orbit rings and ring text
// are scaled sideways by the same DIST so the planets sit on their rings again and the whole map is half as wide.
// Planet data (Forma x,y = sideways, h = centre height above the disc, r = radius) comes from map.forma.
// glTF is Y-up: gx = x, gy = DISC + h, gz = -y.
import { NodeIO } from '@gltf-transform/core';
const [,, inp, out] = process.argv;
const DIST = 0.5, VGAIN = 2, SIZE = 0.7, DISC = 1.85, CLEAR = 0.05;
const SUN_Y = 2.635, SUN_R = 0.55; // sun centre height after faceup (2.85 - SUN_DROP .215), body radius
const P = [
  { re: /^ccmp_(p1_|p1land|halo1_|reticle|marker_|markerstem)/, x: 1.92, y: 1.42, h: 0.42, r: 0.42 },
  { re: /^ccmp_(p2_|halo2_)/, x: 0.56, y: 1.84, h: 0.26, r: 0.25 },
  { re: /^ccmp_(p3_|halo3_)/, x: 1.58, y: -0.74, h: 0.95, r: 0.30 },
  { re: /^ccmp_(p4_|halo4_)/, x: -2.32, y: -0.34, h: 0.80, r: 0.28 },
  { re: /^ccmp_(p5_|halo5_)/, x: -1.47, y: -1.04, h: 1.25, r: 0.30 },
  { re: /^ccmp_(p6_|halo6_)/, x: -1.19, y: -0.11, h: 0.75, r: 0.17 },
  { re: /^ccmp_(p7_|p7band|p7bandb|p7ring|halo7_)/, x: -1.64, y: 1.40, h: 0.42, r: 0.48 },
];
const mean = P.reduce((s, p) => s + p.h, 0) / P.length;
for (const p of P) { p.h2 = mean + VGAIN * (p.h - mean); p.r2 = p.r * SIZE; p.x2 = p.x * DIST; p.y2 = p.y * DIST; }
// lift the whole cloud just enough that no planet dips under the disc
const lift = Math.max(0, CLEAR - Math.min(...P.map(p => p.h2 - p.r2)));
for (const p of P) p.h2 += lift;
const lo = Math.min(...P.map(p => p.h2 - p.r2)), hi = Math.max(...P.map(p => p.h2 + p.r2));
const sunH = (lo + hi) / 2, sunR2 = SUN_R * SIZE;
const io = new NodeIO(); const doc = await io.read(inp);
const nodes = doc.getRoot().listNodes().filter(n => n.getMesh());
const move = (n, c0, c1) => { // v' = c1 + SIZE*(v - c0)
  if (n.getTranslation().some(v => v) || n.getRotation().some((v, i) => v !== [0, 0, 0, 1][i]) || n.getScale().some(v => v !== 1)) throw new Error('node transform on ' + n.getName());
  for (const pr of n.getMesh().listPrimitives()) { const a = pr.getAttribute('POSITION');
    for (let i = 0; i < a.getCount(); i++) { const v = a.getElement(i, [0, 0, 0]); a.setElement(i, [0, 1, 2].map(k => c1[k] + SIZE * (v[k] - c0[k]))); } } };
const used = new Set();
for (const p of P) {
  const c0 = [p.x, DISC + p.h, -p.y], c1 = [p.x2, DISC + p.h2, -p.y2];
  for (const n of nodes) if (p.re.test(n.getName())) { if (used.has(n)) throw new Error('twice ' + n.getName()); used.add(n); move(n, c0, c1); }
}
// flat parts: shrink sideways about the centre (height and thickness unchanged)
for (const n of nodes) if (/^ccmp_(disc|rim|orbit\d|textbands|text\d)/.test(n.getName())) { used.add(n);
  if (n.getTranslation().some(v => v)) throw new Error('node transform on ' + n.getName());
  for (const pr of n.getMesh().listPrimitives()) { const a = pr.getAttribute('POSITION');
    for (let i = 0; i < a.getCount(); i++) { const v = a.getElement(i, [0, 0, 0]); a.setElement(i, [v[0] * DIST, v[1], v[2] * DIST]); } } }
const sun0 = [0, SUN_Y, 0], sun1 = [0, DISC + sunH, 0];
for (const n of nodes) if (/^ccmp_(sun_|sunrays|sunface|beard|eyes)/.test(n.getName())) { used.add(n); move(n, sun0, sun1); }

// User request Dec 6 23:13: turn the sun so its gaze meets the commander in his chair. The face was modelled lying back,
// looking up and a little towards -Z (forward below, from the face plate's mean normal). It is pitched forward about the sun's
// own centre until the line from its eyes points at the commander's visor. COMMANDER is in map-local coordinates:
// room position (0, 24.228, 19.093) minus the map origin (0, 22.71, 24.41).
const COMMANDER = [0, 1.518, -5.317], FACE_FWD = [0, 0.87, -0.5];
const unit = (v) => { const l = Math.hypot(...v); return v.map(x => x / l); };
const sub = (a, b) => a.map((x, i) => x - b[i]);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const mul = (m, v) => [dot(m[0], v), dot(m[1], v), dot(m[2], v)];
const matmul = (a, b) => a.map((r) => [0, 1, 2].map((j) => r[0] * b[0][j] + r[1] * b[1][j] + r[2] * b[2][j]));
const between = (a, b) => { // rotation matrix taking unit a to unit b (Rodrigues)
  const v = cross(a, b), c = dot(a, b), k = 1 / (1 + c);
  return [[c + v[0] * v[0] * k, v[0] * v[1] * k - v[2], v[0] * v[2] * k + v[1]],
          [v[0] * v[1] * k + v[2], c + v[1] * v[1] * k, v[1] * v[2] * k - v[0]],
          [v[0] * v[2] * k - v[1], v[1] * v[2] * k + v[0], c + v[2] * v[2] * k]]; };
const eyes = nodes.find(n => n.getName().startsWith('ccmp_eyes'));
const eyeBox = [[1e9, 1e9, 1e9], [-1e9, -1e9, -1e9]];
for (const pr of eyes.getMesh().listPrimitives()) { const a = pr.getAttribute('POSITION');
  for (let i = 0; i < a.getCount(); i++) { const v = a.getElement(i, [0, 0, 0]); for (let k = 0; k < 3; k++) { eyeBox[0][k] = Math.min(eyeBox[0][k], v[k]); eyeBox[1][k] = Math.max(eyeBox[1][k], v[k]); } } }
const eye0 = eyeBox[0].map((x, k) => (x + eyeBox[1][k]) / 2);
let Rt = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
for (let it = 0; it < 8; it++) { // the eyes move as the head turns, so aim again from where they end up
  const eyeNow = sub(eye0, sun1).length ? mul(Rt, sub(eye0, sun1)).map((x, k) => x + sun1[k]) : eye0;
  Rt = matmul(between(mul(Rt, unit(FACE_FWD)), unit(sub(COMMANDER, eyeNow))), Rt); }
for (const n of nodes) if (/^ccmp_(sun_|sunrays|sunface|beard|eyes)/.test(n.getName()))
  for (const pr of n.getMesh().listPrimitives()) {
    const a = pr.getAttribute('POSITION'), nm = pr.getAttribute('NORMAL');
    for (let i = 0; i < a.getCount(); i++) { const v = a.getElement(i, [0, 0, 0]); a.setElement(i, mul(Rt, sub(v, sun1)).map((x, k) => x + sun1[k])); }
    if (nm) for (let i = 0; i < nm.getCount(); i++) nm.setElement(i, mul(Rt, nm.getElement(i, [0, 0, 0])));
  }
{ const f = mul(Rt, unit(FACE_FWD)), e = mul(Rt, sub(eye0, sun1)).map((x, k) => x + sun1[k]), g = unit(sub(COMMANDER, e));
  console.log('sun gaze', f.map(x => x.toFixed(3)).join(','), 'target', g.map(x => x.toFixed(3)).join(','), 'error deg', (Math.acos(Math.min(1, dot(f, g))) * 180 / Math.PI).toFixed(2)); }
// rebuild the stems: one thin prism per floating sphere, from the disc up to its underside
const stems = nodes.find(n => n.getName() === 'ccmp_stems_holo'); used.add(stems);
const pos = [], nor = [], idx = []; const SIDES = 6, R = 0.01;
const stem = (x, z, top) => { const b = pos.length / 3, y0 = DISC;
  for (let i = 0; i < SIDES; i++) { const a = i / SIDES * 2 * Math.PI, c = Math.cos(a), s = Math.sin(a);
    pos.push(x + R * c, y0, z + R * s, x + R * c, top, z + R * s); nor.push(c, 0, s, c, 0, s); }
  for (let i = 0; i < SIDES; i++) { const j = (i + 1) % SIDES; idx.push(b + 2 * i, b + 2 * j, b + 2 * i + 1, b + 2 * j, b + 2 * j + 1, b + 2 * i + 1); }
  for (const [y, ny] of [[y0, -1], [top, 1]]) { const c = pos.length / 3; pos.push(x, y, z); nor.push(0, ny, 0);
    for (let i = 0; i < SIDES; i++) { const a = i / SIDES * 2 * Math.PI; pos.push(x + R * Math.cos(a), y, z + R * Math.sin(a)); nor.push(0, ny, 0); }
    for (let i = 0; i < SIDES; i++) { const j = (i + 1) % SIDES; ny > 0 ? idx.push(c, c + 1 + i, c + 1 + j) : idx.push(c, c + 1 + j, c + 1 + i); } } };
for (const p of P) { const gap = p.h2 - p.r2; if (gap > 0.03) stem(p.x2, -p.y2, DISC + gap); }
stem(0, 0, DISC + sunH - sunR2);
const sp = stems.getMesh().listPrimitives()[0];
sp.getAttribute('POSITION').setArray(new Float32Array(pos)); sp.getAttribute('NORMAL').setArray(new Float32Array(nor));
sp.getIndices().setArray(idx.length > 65535 ? new Uint32Array(idx) : new Uint16Array(idx));
for (const n of nodes) if (/^ccmp_(p\d|halo|sun|beard|eyes|reticle|marker|disc|rim|orbit|text)/.test(n.getName()) && !used.has(n)) console.log('NOT MOVED', n.getName());
console.log('mean h', mean.toFixed(3), 'lift', lift.toFixed(3), 'cloud', lo.toFixed(2), '..', hi.toFixed(2), 'sun h', sunH.toFixed(2), 'sun r', sunR2.toFixed(2));
for (const p of P) console.log('  planet', p.x2.toFixed(2), p.y2.toFixed(2), 'h', p.h2.toFixed(2), 'r', p.r2.toFixed(2), 'dist to sun', Math.hypot(p.x2, p.y2, p.h2 - sunH).toFixed(2));
await io.write(out, doc);
