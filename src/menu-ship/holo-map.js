// The C&C hologram table uses the authored room planets for the system and binds campaign destinations to them.
// The base, disc, rings, and animated sun also come from the room. Each campaign opens its own mission globe.
// On a planet the system shrinks away and that planet grows into a globe over the same table, with one glowing site
// glyph per mission at a stable latitude and longitude.
// The table only draws and picks; the 2D frontend owns the cards, and every pick is reported as an id.
import * as THREE from 'three';
import { WORLD_LOOK_BY_ID as GLOBE_LOOK_BY_ID, hashString, planetGeometry, plutoGeometry, plutoMoonGeometry } from './world-bodies.js';
import { shipOrbitAngle, shipOrbitAxes, shipOrbitFrame } from './ship-orbit.js';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { TEAM_COLORS } from '../config.ts';
import { fontReady } from './room-ticker.js';

const LIME = new THREE.Color(0xb8ff1a), GOLD = new THREE.Color(0xffc23a), WHITE = new THREE.Color(0xf4fff0);
const DECORATIVE = /^ccmp_(p\d|halo\d|reticle|marker|stems)/;
const BODY_RADIUS = 0.21, GLOBE_RADIUS = 0.78;
const SUN_SCALE = 0.5;
// The ship marker's scale on the map, its model length, and the gap it keeps from worlds (map units, before the
// system scales).
const SHIP_SCALE = 0.35, SHIP_LENGTH = 0.36, SHIP_ORBIT_GAP = 0.015;
// Captured worlds: a camera-facing halo in the player's colour (a perfect circle, unlike the authored tilted orbit rings)
// with a gold pennant planted on top (the gold of won sites and captured labels). The planet's own colours are washed
// out so open targets stand out.
const PLAYER = new THREE.Color(TEAM_COLORS[0]);
const CAPTURED_DESATURATE = 0.65, CAPTURED_DIM = 0.8;
/** Authored planets with no destination behind them (not tappable) are drawn fully grey. */
const INERT = { amount: 1, dim: 0.7 };
const CAPTURED = { amount: CAPTURED_DESATURATE, dim: CAPTURED_DIM };
// Authored room planet (ccmp_pN) per destination id: 1 blue/green earth, 2 rust, 3 orange sand, 4 violet ball,
// 5 teal, 6 pale ash, 7 ringed gas giant. Destinations not listed take the free slots in FALLBACK_SLOTS order; slots
// left over are inert. Ancient Terra takes slot 4, the one beside Pluto.
const SLOT_BY_ID = {
  'pluto': 6,
  '4123333119-474400363-3153281688-1255250403': 1, // Zenobia IV: lush
  '702732531-430726628-122970823-810878989': 3, // Sectoid Prime: dusty
  '3771915158-661579380-3118479143-1294242304': 5, // Epsilon IV
  '1091126003-1581441682-141015587-1023341455': 4, // Ancient Terra
};
const FALLBACK_SLOTS = [6, 3, 1, 5, 7, 4, 2];
// Pluto (6) and Epsilon IV (5) are moved off their authored spots to the commander's edge of the table (map -z), so
// they are the nearest worlds when the room camera comes to rest; every other planet keeps its authored spot.
// Slot -> centre, in the room's map space (the authored spots' frame).
// Pluto and Epsilon IV are also drawn a little larger than their authored planets (scale about their centre).
const GROW = { 6: 1.3, 5: 1.3 };
const MOVED_SPOT = { 6: [-0.42, 2.45, -1.25], 5: [0.22, 2.55, -1.4] };
/** Slots repainted in code (the authored mesh is a plain ball): slot number -> look. */
const SLOT_LOOK = { 4: 'radioactive', 5: 'ore', 6: 'pluto' };
const MODE_SECONDS = 0.8;
const ease = (x) => x * x * (3 - 2 * x);
const wrap = (a) => a - Math.round(a / (2 * Math.PI)) * 2 * Math.PI;

/** Unit direction on a globe for a latitude/longitude in radians (longitude 0 faces +Z). */
export function siteDirection(lat, lon, out = new THREE.Vector3()) {
  return out.set(Math.cos(lat) * Math.sin(lon), Math.sin(lat), Math.cos(lat) * Math.cos(lon));
}

function ringMesh(radius, tube, color, { arc = Math.PI * 2, sides = 24, opacity = 0.9 } = {}) {
  const mesh = new THREE.Mesh(new THREE.TorusGeometry(radius, tube, 3, sides, arc),
    new THREE.MeshBasicMaterial({ color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
  mesh.rotation.x = Math.PI / 2;
  return mesh;
}
/** Pull a colour toward its own grey (by `amount`) and dim it, in place. */
function washOut(color, amount = CAPTURED_DESATURATE, dim = CAPTURED_DIM) {
  const grey = color.r * 0.299 + color.g * 0.587 + color.b * 0.114;
  return color.lerp(new THREE.Color(grey, grey, grey), amount).multiplyScalar(dim);
}
function washOutGeometry(geometry, { amount, dim } = CAPTURED) {
  const colors = geometry.getAttribute('color');
  if (!colors) return geometry;
  const c = new THREE.Color();
  const k = 1 - amount;
  for (let i = 0; i < colors.count; i++) {
    c.setRGB(colors.getX(i), colors.getY(i), colors.getZ(i));
    const grey = c.r * 0.299 + c.g * 0.587 + c.b * 0.114;
    colors.setXYZ(i, (grey + (c.r - grey) * k) * dim, (grey + (c.g - grey) * k) * dim, (grey + (c.b - grey) * k) * dim);
  }
  colors.needsUpdate = true;
  return geometry;
}
/** A washed-out copy of a planet material that keeps its hologram shader patch. */
function washOutMaterial(material, { amount, dim } = CAPTURED) {
  const copy = material.clone();
  copy.onBeforeCompile = material.onBeforeCompile;
  if (material.customProgramCacheKey) copy.customProgramCacheKey = material.customProgramCacheKey;
  if (copy.color) washOut(copy.color, amount, dim);
  if (copy.emissive) washOut(copy.emissive, amount, dim);
  return copy;
}
/** The "captured" marker: halo and pennant, drawn flat and turned to face the camera each frame. */
function capturedBadge(radius) {
  const g = new THREE.Group();
  g.name = 'holo-map-captured-badge';
  const flat = (color, opacity, blending = THREE.NormalBlending) => new THREE.MeshBasicMaterial({
    color, toneMapped: false, transparent: true, opacity, blending, depthWrite: false, side: THREE.DoubleSide });
  const inner = radius * 1.3, outer = radius * 1.4;
  // A dark backing keeps the halo readable over the lime table.
  const backing = new THREE.Mesh(new THREE.RingGeometry(inner - 0.012, outer + 0.012, 48), flat(0x050a08, 0.55));
  backing.renderOrder = 1;
  const halo = new THREE.Mesh(new THREE.RingGeometry(inner, outer, 48), flat(PLAYER, 0.95));
  halo.renderOrder = 2;
  g.add(backing, halo);
  const gold = flat(GOLD, 0.95);
  const h = Math.max(0.1, radius * 0.75);
  const pole = new THREE.Mesh(new THREE.PlaneGeometry(0.014, h), gold);
  pole.position.y = outer + h / 2;
  const w = h * 0.6;
  const flag = new THREE.Mesh(new THREE.ShapeGeometry(new THREE.Shape([
    [0, 0], [w, 0], [w * 0.75, -h * 0.2], [w, -h * 0.4], [0, -h * 0.4],
  ].map(([x, y]) => new THREE.Vector2(x, y)))), gold);
  flag.position.set(0.007, outer + h, 0);
  pole.renderOrder = flag.renderOrder = 2;
  g.add(pole, flag);
  return g;
}
// The player's ship marker. Model space: nose +X, up +Y, starboard +Z; about 0.36 long before scaling.
// Shading is baked into vertex colours from a fixed key light, so it reads the same wherever the room lights fall.
const SHIP_HULL = new THREE.Color(0xd9ccff), SHIP_TRIM = new THREE.Color(0x8a3cff), SHIP_INK = new THREE.Color(0x12051f);
const SHIP_GLOW = new THREE.Color(1.4, 0.55, 2.2);
const SHIP_LIGHT = new THREE.Vector3(-0.35, 0.85, 0.55).normalize();
const SHIP_OUTLINE = 0.022;
const PING_RADIUS = 0.29; // mid-line of the ping ring geometry
function shadeShipPart(geometry, color) {
  const g = geometry.index ? geometry.toNonIndexed() : geometry.clone();
  g.deleteAttribute('uv');
  const pos = g.getAttribute('position');
  const colors = new Float32Array(pos.count * 3);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3();
  for (let i = 0; i < pos.count; i += 3) {
    a.fromBufferAttribute(pos, i); b.fromBufferAttribute(pos, i + 1); c.fromBufferAttribute(pos, i + 2);
    n.subVectors(c, b).cross(a.sub(b)).normalize();
    // Key light plus a little sky fill from above; undersides fall dark so the hull has volume.
    const k = 0.28 + 0.62 * Math.max(0, n.dot(SHIP_LIGHT)) + 0.18 * Math.max(0, n.y);
    for (let j = 0; j < 3; j++) colors.set([color.r * k, color.g * k, color.b * k], (i + j) * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  g.computeVertexNormals();
  return g;
}
/** The same part pushed out along its smoothed normals and drawn dark behind the body makes the ink outline. */
function inflateShipPart(geometry) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', geometry.getAttribute('position').clone());
  if (geometry.index) g.setIndex(geometry.index.clone());
  const merged = mergeVertices(g, 1e-4);
  merged.computeVertexNormals();
  const pos = merged.getAttribute('position'), nor = merged.getAttribute('normal');
  for (let i = 0; i < pos.count; i++) {
    pos.setXYZ(i, pos.getX(i) + nor.getX(i) * SHIP_OUTLINE, pos.getY(i) + nor.getY(i) * SHIP_OUTLINE, pos.getZ(i) + nor.getZ(i) * SHIP_OUTLINE);
  }
  merged.deleteAttribute('normal');
  return merged;
}
function createShipMarker() {
  const marker = new THREE.Group();
  marker.name = 'holo-map-ship';
  // Drawn over everything (a "you are here" marker must not hide behind the sun), so parts are listed in painter's
  // order for a view from above: wings, engine pods, hull, bridge.
  const parts = [];
  const add = (geometry, color, matrix) => { geometry.applyMatrix4(matrix); parts.push({ geometry, color }); };
  const m = (x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) => new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(sx, sy, sz));
  // Delta wings swept back from mid-hull, with purple tips.
  const wing = new THREE.Shape([[0.06, 0], [-0.1, 0.17], [-0.13, 0.17], [-0.12, 0]].map(([x, y]) => new THREE.Vector2(x, y)));
  const wingGeometry = () => new THREE.ExtrudeGeometry(wing, { depth: 0.018, bevelEnabled: false });
  add(wingGeometry(), SHIP_TRIM, m(0, 0.009, 0, Math.PI / 2, 0, 0)); // starboard (+Z)
  add(wingGeometry(), SHIP_TRIM, m(0, -0.009, 0, -Math.PI / 2, 0, 0)); // port (-Z)
  // Twin engine pods at the stern.
  for (const z of [-0.05, 0.05]) add(new THREE.CylinderGeometry(0.026, 0.03, 0.1, 6), SHIP_HULL, m(-0.13, -0.004, z, 0, 0, Math.PI / 2));
  // Hull: a six-sided wedge, nose forward, flattened top to bottom.
  add(new THREE.ConeGeometry(0.075, 0.34, 6), SHIP_HULL, m(0.02, 0, 0, 0, 0, -Math.PI / 2, 1, 1, 1).premultiply(new THREE.Matrix4().makeScale(1, 0.5, 1)));
  // Raised bridge towards the stern.
  add(new THREE.CylinderGeometry(0.028, 0.042, 0.04, 5), SHIP_HULL, m(-0.06, 0.042, 0, 0, Math.PI / 5, 0, 1.5, 1, 1));
  const fill = mergeGeometries(parts.map(p => shadeShipPart(p.geometry, p.color)));
  const ink = mergeGeometries(parts.map(p => inflateShipPart(p.geometry)));
  const model = new THREE.Group();
  model.name = 'holo-map-ship-model';
  const body = new THREE.Mesh(fill, new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false, depthTest: false, depthWrite: false }));
  const outline = new THREE.Mesh(ink, new THREE.MeshBasicMaterial({ color: SHIP_INK, toneMapped: false, depthTest: false, depthWrite: false }));
  // Engine exhausts: glowing discs on the pod sterns that pulse.
  const glowMaterial = new THREE.MeshBasicMaterial({ color: SHIP_GLOW, toneMapped: false, transparent: true, opacity: 0.95, depthTest: false, depthWrite: false });
  const glows = [-0.05, 0.05].map(z => {
    const disc = new THREE.Mesh(new THREE.CircleGeometry(0.024, 8), glowMaterial);
    disc.position.set(-0.182, -0.004, z); disc.rotation.y = -Math.PI / 2;
    return disc;
  });
  outline.renderOrder = 12; body.renderOrder = 13;
  for (const glow of glows) glow.renderOrder = 14;
  model.add(outline, body, ...glows);
  model.scale.setScalar(1.5);
  marker.add(model);
  // A ring in the camera plane that pings outwards round the occupied world, inside the ship's orbit: the "you are
  // here" beat. Dark backing keeps it off the lime table. The map places it (it is not part of the flying ship).
  const flat = (color, opacity) => new THREE.MeshBasicMaterial({ color, toneMapped: false, transparent: true, opacity, depthTest: false, depthWrite: false, side: THREE.DoubleSide });
  const ping = new THREE.Group();
  ping.name = 'holo-map-ship-ping';
  const pingBack = new THREE.Mesh(new THREE.RingGeometry(0.27, 0.31, 40), flat(SHIP_INK, 0.5));
  const pingRing = new THREE.Mesh(new THREE.RingGeometry(0.28, 0.3, 40), flat(SHIP_GLOW, 0.8));
  pingBack.renderOrder = 10; pingRing.renderOrder = 11;
  ping.add(pingBack, pingRing);
  marker.userData = { model, glowMaterial, ping, pingMaterials: [pingBack.material, pingRing.material] };
  return marker;
}
const shipBasis = new THREE.Matrix4(), shipNose = new THREE.Vector3(), shipDeck = new THREE.Vector3(), shipSide = new THREE.Vector3();
const shipBank = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -0.18);
/**
 * Pose the ship marker: the model flies along its orbit (nose on the direction of travel, deck on the orbit's up,
 * banked a little into the turn), exhaust pulsing, and the ping swelling from `pingFrom` to `pingTo` map units round the
 * world (still without motion). The marker group itself faces the camera, so the orbit frame, given in camera space,
 * is the marker's own space.
 */
function animateShipMarker(marker, frame, motion, t, pingFrom, pingTo) {
  const { model, glowMaterial, ping, pingMaterials } = marker.userData;
  shipNose.fromArray(frame.heading); shipDeck.fromArray(frame.up);
  shipSide.crossVectors(shipNose, shipDeck);
  model.quaternion.setFromRotationMatrix(shipBasis.makeBasis(shipNose, shipDeck, shipSide)).multiply(shipBank);
  glowMaterial.opacity = motion ? 0.7 + 0.3 * Math.sin(t * 6) : 0.95;
  const phase = motion ? (t * 0.6) % 1 : 0.35;
  ping.scale.setScalar((pingFrom + (pingTo - pingFrom) * phase) / PING_RADIUS);
  const fade = motion ? Math.sin(phase * Math.PI) : 1;
  pingMaterials[0].opacity = 0.4 * fade;
  pingMaterials[1].opacity = 0.75 * fade;
}
// Ancient Terra's radioactive look: a charcoal crust with lime glowing fissures, red canyons and a few yellow spots,
// painted per facet so it keeps the faceted style. Cloned geometry and material: the shared GLB ones stay untouched.
const RAD_CRUST = new THREE.Color(0x0b0c0d), RAD_CRUST_LIGHT = new THREE.Color(0x1c1e20), RAD_CANYON = new THREE.Color(0x9a2414);
const RAD_GLOW = new THREE.Color(0.5, 1.1, 0.06), RAD_YELLOW = new THREE.Color(0.95, 0.8, 0.1);
function radioactivePart(geometry, material, holoPatch) {
  const g = geometry.index ? geometry.toNonIndexed() : geometry.clone();
  const pos = g.getAttribute('position');
  const colors = new Float32Array(pos.count * 3);
  const centre = new THREE.Vector3(), v = new THREE.Vector3();
  g.computeBoundingBox();
  const mid = g.boundingBox.getCenter(new THREE.Vector3());
  for (let i = 0; i < pos.count; i += 3) {
    centre.set(0, 0, 0);
    for (let j = 0; j < 3; j++) centre.add(v.fromBufferAttribute(pos, i + j));
    const d = centre.divideScalar(3).sub(mid).normalize();
    // Two crossing wave fields: their zero lines make glowing fissures, their troughs canyons.
    const a = Math.sin(d.x * 5.1 + d.y * 2.3 + 0.7) + Math.sin(d.z * 4.4 - d.y * 3.7);
    const b = Math.sin(d.y * 6.3 + d.z * 1.9) * Math.cos(d.x * 3.3 - 1.1);
    const k = Math.abs(Math.sin(i * 12.9898) * 43758.5453) % 1;
    const c = Math.abs(a) < 0.09 ? RAD_GLOW : b > 0.8 ? RAD_YELLOW : a < -1.0 ? RAD_CANYON : k < 0.35 ? RAD_CRUST_LIGHT : RAD_CRUST;
    for (let j = 0; j < 3; j++) colors.set([c.r, c.g, c.b], (i + j) * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  // A fainter hologram rim than the other planets: the full lime rim would swamp the dark crust.
  const m = holoPatch(material.clone(), 0.35);
  m.vertexColors = true;
  if (m.color) m.color.set(0xffffff);
  if (m.emissive) { m.emissive.set(0x000000); m.emissiveIntensity = 1; }
  if (m.map) m.map = null;
  m.flatShading = true;
  if (m.roughness !== undefined) { m.roughness = 1; m.metalness = 0; }
  m.needsUpdate = true;
  return { geometry: g, material: m };
}
// Pluto as on the title screen: the shared storm-cloud body (world-bodies.js plutoGeometry, the exterior's model) and
// its frosty moon, in body-origin space, turned so the storm eye faces the bridge camera.
const PLUTO_YAW = Math.PI + 0.17;
function plutoMaterial(material, holoPatch) {
  const m = oreMaterial(material, holoPatch, 0.75, 0);
  // Lift the dark cobalt bands toward the title shader's ambient so the night side doesn't go black.
  if (m.emissive) { m.emissive.set(0x0a1430); }
  return m;
}
function plutoParts(material, radius, holoPatch) {
  const m = plutoMaterial(material, holoPatch);
  const turn = new THREE.Matrix4().makeRotationY(PLUTO_YAW);
  const moon = plutoMoonGeometry(radius * 0.16).translate(0.78 * radius * 1.25, 0.82 * radius * 1.25, -0.10 * radius);
  return [
    { geometry: plutoGeometry(radius, 5), material: m, matrix: turn },
    { geometry: moon, material: m, matrix: turn },
  ];
}
// Epsilon IV's ore-world look: a half-size body with a brown and charcoal crust, silver ridge plates and gold flecks,
// plus a handful of low-poly surface bits (spires, shards, a crater rim, ore nodules). Cloned materials only.
const ORE_DROP = 0.7;
const ORE_SCALE = 0.5;
const ORE_BROWN = new THREE.Color(0x3a2214), ORE_BROWN_LIGHT = new THREE.Color(0x5a361c), ORE_BLACK = new THREE.Color(0x0c0b0c);
const ORE_SILVER = new THREE.Color(0x7f8894), ORE_GOLD = new THREE.Color(1.0, 0.72, 0.18);
function orePaint(g, pick) {
  const pos = g.getAttribute('position');
  const colors = new Float32Array(pos.count * 3);
  const centre = new THREE.Vector3(), v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i += 3) {
    centre.set(0, 0, 0);
    for (let j = 0; j < 3; j++) centre.add(v.fromBufferAttribute(pos, i + j));
    const c = pick(centre.divideScalar(3), i);
    for (let j = 0; j < 3; j++) colors.set([c.r, c.g, c.b], (i + j) * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return g;
}
function oreMaterial(material, holoPatch, roughness, metalness) {
  const m = holoPatch(material.clone(), 0.35);
  m.vertexColors = true;
  if (m.color) m.color.set(0xffffff);
  if (m.emissive) { m.emissive.set(0x000000); m.emissiveIntensity = 1; }
  if (m.map) m.map = null;
  m.flatShading = true;
  if (m.roughness !== undefined) { m.roughness = roughness; m.metalness = metalness; }
  m.needsUpdate = true;
  return m;
}
/** The recoloured body plus its surface details, all in the body's origin space (already scaled by ORE_SCALE). */
function oreParts(geometry, material, matrix, radius, holoPatch) {
  const g = (geometry.index ? geometry.toNonIndexed() : geometry.clone()).applyMatrix4(matrix);
  g.computeBoundingBox();
  const mid = g.boundingBox.getCenter(new THREE.Vector3());
  const d = new THREE.Vector3();
  orePaint(g, (centre, i) => {
    d.copy(centre).sub(mid).normalize();
    const a = Math.sin(d.x * 4.3 + d.y * 1.7 + 0.4) + Math.sin(d.z * 3.6 - d.x * 2.9);
    const k = Math.abs(Math.sin(i * 12.9898) * 43758.5453) % 1;
    if (k > 0.92) return ORE_GOLD;
    if (Math.abs(a) < 0.16) return ORE_SILVER;
    if (a < -0.9) return ORE_BLACK;
    return k < 0.4 ? ORE_BROWN_LIGHT : ORE_BROWN;
  });
  const crust = oreMaterial(material, holoPatch, 1, 0);
  const metal = oreMaterial(material, holoPatch, 0.35, 0.45);
  const parts = [{ geometry: g, material: crust, matrix: new THREE.Matrix4() }];
  const up = new THREE.Vector3(0, 1, 0);
  // Stand a detail on the surface at direction (x, y, z), its +Y along the surface normal.
  const place = (geo, color, dir, lift, mat = metal, spin = 0, scale = [1, 1, 1]) => {
    const n = new THREE.Vector3(...dir).normalize();
    const q = new THREE.Quaternion().setFromUnitVectors(up, n).multiply(new THREE.Quaternion().setFromAxisAngle(up, spin));
    const m = new THREE.Matrix4().compose(n.clone().multiplyScalar(radius * lift), q, new THREE.Vector3(...scale));
    const piece = orePaint(geo.toNonIndexed().applyMatrix4(m), typeof color === 'function' ? color : () => color);
    parts.push({ geometry: piece, material: mat, matrix: new THREE.Matrix4() });
  };
  const r = radius;
  // Two metal spires with gold beacon tips.
  for (const [dir, h] of [[[0.15, 1, 0.1], 0.8], [[0.45, 0.85, -0.35], 0.5]]) {
    place(new THREE.CylinderGeometry(r * 0.035, r * 0.09, r * h, 5).translate(0, r * h / 2, 0), ORE_SILVER, dir, 0.9);
    place(new THREE.OctahedronGeometry(r * 0.09), ORE_GOLD, dir, 0.9 + h);
  }
  // A cluster of dark crystal shards, one gold.
  const shard = new THREE.OctahedronGeometry(r * 0.15).scale(0.55, 1.9, 0.55);
  [[[-0.75, 0.55, 0], ORE_BLACK, 0], [[-0.65, 0.68, 0.12], ORE_SILVER, 0.6], [[-0.82, 0.42, 0.1], ORE_GOLD, 1.1]]
    .forEach(([dir, c, s], i) => place(shard, c, dir, 0.98 + i * 0.03, metal, s, [1, 0.8 + i * 0.25, 1]));
  // A crater rim on the near face.
  place(new THREE.TorusGeometry(r * 0.3, r * 0.06, 4, 9).rotateX(Math.PI / 2), ORE_BLACK, [0.4, 0.75, 0.6], 0.94, crust);
  place(new THREE.CircleGeometry(r * 0.26, 9).rotateX(-Math.PI / 2), ORE_BLACK, [0.4, 0.75, 0.6], 0.95, crust);
  // Gold ore nodules.
  for (const dir of [[-0.4, 0.5, 0.8], [0.9, 0.3, 0.2], [-0.3, 0.6, -0.8], [0.6, 0.1, -0.8]]) place(new THREE.IcosahedronGeometry(r * 0.11, 0), ORE_GOLD, dir, 0.97);
  return parts;
}
/**
 * Close-up surface details for the 'ore' mission globe (globe-local, so they turn with it): spires with gold tips,
 * crystal shard clusters, crater rims and gold nodules, kept clear of the mission-site directions.
 */
function oreGlobeDetails(radius, siteDirs, seed, crust, metal) {
  let s = seed >>> 0 || 1;
  const rand = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  const up = new THREE.Vector3(0, 1, 0), taken = [];
  const meshes = [];
  // A random surface direction at least `clear` radians from every site and `gap` from earlier details.
  const spot = (clear, gap) => {
    for (let tries = 0; tries < 80; tries++) {
      const z = rand() * 2 - 1, t = rand() * Math.PI * 2, rr = Math.sqrt(1 - z * z);
      const n = new THREE.Vector3(rr * Math.cos(t), z, rr * Math.sin(t));
      if (siteDirs.some(d => n.angleTo(d) < clear) || taken.some(d => n.angleTo(d) < gap)) continue;
      taken.push(n);
      return n;
    }
    return null;
  };
  const place = (geo, color, n, lift, mat = metal, spin = 0, tilt = null) => {
    const q = new THREE.Quaternion().setFromUnitVectors(up, n).multiply(new THREE.Quaternion().setFromAxisAngle(up, spin));
    if (tilt) q.multiply(tilt);
    const m = new THREE.Matrix4().compose(n.clone().multiplyScalar(radius * lift), q, new THREE.Vector3(1, 1, 1));
    const mesh = new THREE.Mesh(orePaint(geo.toNonIndexed().applyMatrix4(m), () => color), mat);
    mesh.name = 'holo-map-globe-ore';
    meshes.push(mesh);
  };
  const r = radius;
  for (let i = 0; i < 5; i++) { // spires
    const n = spot(0.42, 0.35); if (!n) break;
    const h = 0.1 + rand() * 0.12;
    place(new THREE.CylinderGeometry(r * 0.008, r * 0.022, r * h, 5).translate(0, r * h / 2, 0), ORE_SILVER, n, 0.97);
    place(new THREE.OctahedronGeometry(r * 0.022), ORE_GOLD, n, 0.97 + h);
  }
  for (let i = 0; i < 6; i++) { // crystal shard clusters
    const n = spot(0.38, 0.3); if (!n) break;
    const colours = [ORE_BLACK, ORE_SILVER, rand() < 0.5 ? ORE_GOLD : ORE_BLACK];
    colours.forEach((c, j) => {
      const tilt = new THREE.Quaternion().setFromEuler(new THREE.Euler((rand() - 0.5) * 0.8, 0, (rand() - 0.5) * 0.8));
      const shard = new THREE.OctahedronGeometry(r * 0.03).scale(0.55, 1.6 + j * 0.4, 0.55).translate(0, r * 0.03, 0);
      const offset = n.clone().add(new THREE.Vector3(rand() - 0.5, rand() - 0.5, rand() - 0.5).multiplyScalar(0.06)).normalize();
      place(shard, c, offset, 0.985, metal, rand() * 3, tilt);
    });
  }
  for (let i = 0; i < 4; i++) { // crater rims
    const n = spot(0.45, 0.4); if (!n) break;
    const cr = r * (0.08 + rand() * 0.07);
    place(new THREE.TorusGeometry(cr, cr * 0.2, 4, 10).rotateX(Math.PI / 2), ORE_BLACK, n, 0.99, crust, rand() * 3);
    place(new THREE.CircleGeometry(cr * 0.88, 10).rotateX(-Math.PI / 2), ORE_BLACK, n, 0.985, crust);
  }
  for (let i = 0; i < 9; i++) { // gold nodules
    const n = spot(0.3, 0.2); if (!n) break;
    place(new THREE.IcosahedronGeometry(r * (0.018 + rand() * 0.018), 0), ORE_GOLD, n, 0.995, metal, rand() * 3);
  }
  return meshes;
}
// The "Select target" prompt: lime lettering with a glow and scanlines, drawn once to a canvas (redrawn when the
// embedded display face arrives). Height above the disc and width, in map units.
const PROMPT_HEIGHT = 2.95, PROMPT_WIDTH = 1.45;
function selectTargetSprite() {
  const canvas = document.createElement('canvas');
  canvas.width = 1280; canvas.height = 160;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const draw = () => {
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.font = '400 84px "Zen Dots", "Orbitron", sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    if ('letterSpacing' in ctx) ctx.letterSpacing = '12px';
    ctx.shadowColor = '#b8ff1a'; ctx.shadowBlur = 24;
    ctx.fillStyle = '#d8ff7a';
    ctx.fillText('SELECT TARGET', canvas.width / 2, canvas.height / 2);
    ctx.shadowBlur = 0;
    ctx.globalCompositeOperation = 'destination-out';
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    for (let y = 0; y < canvas.height; y += 6) ctx.fillRect(0, y, canvas.width, 2);
    ctx.globalCompositeOperation = 'source-over';
    texture.needsUpdate = true;
  };
  draw();
  fontReady.then(draw);
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
  sprite.name = 'holo-map-prompt';
  sprite.scale.set(PROMPT_WIDTH, PROMPT_WIDTH * canvas.height / canvas.width, 1);
  return sprite;
}
export function createHoloMap(root, { holoPatch }) {
  const map = root.getObjectByName('map');
  if (!map) return null;
  root.updateMatrixWorld(true); // map-life.js has just re-parented the sun under new groups
  const disc = map.getObjectByName('ccmp_disc_holo');
  const sunMesh = map.getObjectByName('ccmp_sun_sungold');
  const discBox = disc ? new THREE.Box3().setFromObject(disc) : new THREE.Box3(new THREE.Vector3(-1.6, 24.5, 22.8), new THREE.Vector3(1.6, 24.55, 26));
  const centre = discBox.getCenter(new THREE.Vector3());
  const discTop = discBox.max.y, discRadius = Math.max(discBox.max.x - discBox.min.x, discBox.max.z - discBox.min.z) / 2;
  const sunBox = sunMesh ? new THREE.Box3().setFromObject(sunMesh) : null;
  const sunHeight = sunBox ? sunBox.getCenter(new THREE.Vector3()).y - discTop : 1.1;
  const sunBob = map.getObjectByName('map-sun-bob');
  const sunHead = map.getObjectByName('map-sun-head');
  sunHead?.scale.setScalar(SUN_SCALE);

  const group = new THREE.Group();
  group.name = 'holo-map';
  group.position.set(centre.x, discTop, centre.z);
  root.add(group);
  const system = new THREE.Group(); system.name = 'holo-map-system'; group.add(system);

  // Reuse the original spheres, continents, bands, rings and halos from the room GLB.
  // Keep the authored orientation so the red planet sits on the commander’s side of the table.
  const authoredPlanets = new Map(FALLBACK_SLOTS.map(number => [number, authoredPlanet(number)]));
  function authoredPlanet(number) {
    const bob = map.getObjectByName(`map-planet${number}-bob`);
    const body = bob?.children.find(mesh => mesh.name.startsWith(`ccmp_p${number}_`));
    if (!body) return null;
    const bounds = new THREE.Box3().setFromObject(body);
    const origin = bounds.getCenter(new THREE.Vector3());
    const radius = bounds.getSize(new THREE.Vector3()).multiplyScalar(0.5).x;
    const toOrigin = new THREE.Matrix4().makeTranslation(-origin.x, -origin.y, -origin.z);
    const parts = bob.children
      .filter(mesh => mesh.name.startsWith(`ccmp_p${number}`) || mesh.name.startsWith(`ccmp_halo${number}_`))
      .map(mesh => ({ geometry: mesh.geometry, material: mesh.material, matrix: toOrigin.clone().multiply(mesh.matrixWorld) }));
    if (SLOT_LOOK[number] === 'radioactive') {
      for (const part of parts) if (part.geometry === body.geometry) Object.assign(part, radioactivePart(part.geometry, part.material, holoPatch));
    }
    if (SLOT_LOOK[number] === 'pluto') {
      const at = parts.findIndex(part => part.geometry === body.geometry);
      parts.splice(at, 1, ...plutoParts(body.material, radius, holoPatch));
    }
    if (SLOT_LOOK[number] === 'ore') {
      // Half size: shrink every part (halo included) about the body's centre, and the recorded radius with it.
      const shrink = new THREE.Matrix4().makeScale(ORE_SCALE, ORE_SCALE, ORE_SCALE);
      for (const part of parts) part.matrix.premultiply(shrink);
      const at = parts.findIndex(part => part.geometry === body.geometry);
      const ore = oreParts(body.geometry, body.material, parts[at].matrix, radius * ORE_SCALE, holoPatch);
      parts.splice(at, 1, ...ore);
      // Sits lower than its authored spot, which left it floating alone above the others.
      if (!MOVED_SPOT[number]) origin.y -= ORE_DROP;
      return grown(number, { origin: spotOrigin(number, origin), radius: radius * ORE_SCALE, parts });
    }
    return grown(number, { origin: spotOrigin(number, origin), radius, parts });
  }
  function grown(number, planet) {
    const k = GROW[number];
    if (!k) return planet;
    const scale = new THREE.Matrix4().makeScale(k, k, k);
    for (const part of planet.parts) part.matrix.premultiply(scale);
    planet.radius *= k;
    return planet;
  }
  function spotOrigin(number, origin) {
    return MOVED_SPOT[number] ? map.localToWorld(origin.fromArray(MOVED_SPOT[number])) : origin;
  }
  map.traverse(o => { if (o.isMesh && DECORATIVE.test(o.name)) o.visible = false; });

  // "Select target": hologram lettering floating over the system map, always facing the camera.
  const prompt = selectTargetSprite();
  prompt.position.y = PROMPT_HEIGHT;
  group.add(prompt);

  const globeHolder = new THREE.Group(); globeHolder.name = 'holo-map-globe-holder'; globeHolder.position.y = sunHeight + 0.05; group.add(globeHolder);
  const globe = new THREE.Group(); globe.name = 'holo-map-globe'; globeHolder.add(globe);
  globeHolder.visible = false;

  // "You are here": a small low-poly mothership with an inked outline, slowly orbiting the occupied world.
  const shipMarker = createShipMarker();
  shipMarker.visible = false;
  group.add(shipMarker);
  const shipPing = shipMarker.userData.ping;
  group.add(shipPing);

  const globeMarker = new THREE.Mesh(new THREE.ConeGeometry(0.075, 0.16, 3), new THREE.MeshBasicMaterial({
    color: LIME, toneMapped: false, transparent: true, opacity: 0.95,
  }));
  globeMarker.rotation.x = Math.PI;
  globeMarker.visible = false;
  group.add(globeMarker);

  const markerParentRotation = new THREE.Quaternion();
  const bodyMaterials = new Map();
  function holoMaterial(key, build) {
    if (!bodyMaterials.has(key)) bodyMaterials.set(key, build());
    return bodyMaterials.get(key);
  }
  const baseMaterial = () => holoPatch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, flatShading: true }), 0.85);

  const washedMaterials = new Map();
  const washed = (material, wash) => {
    const key = wash === INERT ? 'inert' : 'captured';
    if (!washedMaterials.has(key)) washedMaterials.set(key, new Map());
    const cache = washedMaterials.get(key);
    if (!cache.has(material)) cache.set(material, washOutMaterial(material, wash));
    return cache.get(material);
  };

  let bodies = [], bodyKey = '', sites = [], siteKey = '', view = null;
  let modeBlend = 0, modeGoal = 0;
  // The globe takes its planet's place on the table (same spot and size) instead of filling the projector: `host` is that
  // planet's body while the globe shows or fades, `globeFit` the globe's scale that matches the body's size.
  let host = null, globeFit = 1;
  const pose = { yaw: 0, pitch: 0.25, yawGoal: 0, pitchGoal: 0.25, spinYaw: 0, spinPitch: 0 };
  let focusSite = null;

  function disposeGroup(g) {
    for (const child of [...g.children]) { g.remove(child); child.traverse(o => { if (o.isMesh) o.geometry.dispose(); }); }
  }
  function buildBodies(list) {
    disposeGroup(system);
    const destinations = [];
    // Pair each destination with its authored slot (explicit first, then free fallback slots); uncharted worlds take the slots left over, and any still spare go inert.
    const used = new Set(), slotOf = new Map();
    for (const body of list) {
      const slot = SLOT_BY_ID[body.id];
      if (slot && authoredPlanets.get(slot) && !used.has(slot)) { used.add(slot); slotOf.set(body, slot); }
    }
    for (const body of list) {
      if (slotOf.has(body)) continue;
      const slot = FALLBACK_SLOTS.find(n => authoredPlanets.get(n) && !used.has(n));
      if (slot) { used.add(slot); slotOf.set(body, slot); }
    }
    const entries = [
      ...list.map(body => ({ body, authored: authoredPlanets.get(slotOf.get(body)) ?? null })),
      ...FALLBACK_SLOTS.filter(n => authoredPlanets.get(n) && !used.has(n)).map(n => ({ body: null, authored: authoredPlanets.get(n) })),
    ];
    let extras = 0;
    for (let i = 0; i < entries.length; i++) {
      const { body, authored } = entries[i];
      const radius = authored?.radius ?? BODY_RADIUS;
      const holder = new THREE.Group();
      if (authored) {
        const offset = authored.origin.clone().sub(group.position);
        holder.position.copy(offset);
      } else {
        const extra = extras++;
        holder.position.set(extra % 2 ? 0.46 : -0.46, 2.4 + extra * 0.47, -0.2);
      }
      if (body?.kind === 'uncharted' && !authored) continue; // uncharted worlds only fill spare authored planets

      const mesh = new THREE.Group();
      holder.add(mesh);
      const captured = body?.status === 'captured';
      const wash = !body ? INERT : captured ? CAPTURED : null;
      if (authored) {
        for (const part of authored.parts) {
          const geometry = part.geometry.clone().applyMatrix4(part.matrix);
          mesh.add(wash ? new THREE.Mesh(washOutGeometry(geometry, wash), washed(part.material, wash)) : new THREE.Mesh(geometry, part.material));
        }
      } else {
        const geometry = body.appearance ? planetGeometry(radius, body.appearance, hashString(body.id), 2) : plutoGeometry(radius, 2);
        mesh.add(new THREE.Mesh(captured ? washOutGeometry(geometry) : geometry, holoMaterial('extra', baseMaterial)));
      }
      let badge = null;
      if (captured) {
        badge = capturedBadge(radius);
        mesh.add(badge);
      }

      const selection = body ? ringMesh(radius * 2.0, 0.01, WHITE, { opacity: 0 }) : null;
      if (selection) holder.add(selection);
      const height = holder.position.y;
      const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.005, 0.005, height, 4), new THREE.MeshBasicMaterial({ color: LIME, transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
      stem.position.y = -height / 2;
      holder.add(stem);
      system.add(holder);
      destinations.push({ id: body?.id, holder, mesh, selection, badge, radius, x: holder.position.x, phase: i * 2.17 });
    }
    bodies = destinations;
  }

  function siteGlyph(status) {
    const won = status === 'won', color = won ? GOLD : LIME;
    const g = new THREE.Group();
    const glow = new THREE.MeshBasicMaterial({ color, toneMapped: false, transparent: true, opacity: won ? 0.8 : 1 });
    const tower = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.03, 0.08, 6), new THREE.MeshStandardMaterial({ color: 0x2a1a30, emissive: color, emissiveIntensity: won ? 0.25 : 0.5, flatShading: true }));
    tower.position.y = 0.04; g.add(tower);
    // Ready: a lit beacon on the tower; completed: a flag instead.
    const tip = won ? new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.03, 0.004), glow) : new THREE.Mesh(new THREE.OctahedronGeometry(0.03), glow);
    tip.position.set(won ? 0.025 : 0, won ? 0.1 : 0.11, 0); g.add(tip);
    const base = ringMesh(0.06, 0.006, color, { opacity: won ? 0.6 : 0.9, sides: won ? 4 : 16 });
    g.add(base);
    const selection = ringMesh(0.1, 0.008, WHITE, { opacity: 0 });
    g.add(selection);
    return { g, tip, selection };
  }
  function buildGlobe(globeView) {
    disposeGroup(globe);
    const look = GLOBE_LOOK_BY_ID[globeView.id], appearance = look ?? globeView.appearance;
    const siteDirs = globeView.sites.map(site => siteDirection(site.lat, site.lon));
    const geometry = appearance ? planetGeometry(GLOBE_RADIUS, appearance, hashString(globeView.id), look ? 4 : 3, siteDirs) : plutoGeometry(GLOBE_RADIUS, 6);
    const material = look
      ? holoMaterial(`globe-${look.style}`, () => holoPatch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, flatShading: true,
        emissive: new THREE.Color(look.style === 'radioactive' ? 0x0a1a02 : 0x000000) }), 0.35))
      : !appearance ? holoMaterial('globe-pluto', () => plutoMaterial(new THREE.MeshStandardMaterial(), holoPatch))
      : holoMaterial('globe', () => holoPatch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, flatShading: true, emissive: new THREE.Color(0x0c1206) }), 0.7));
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = 'holo-map-globe-body';
    globe.add(mesh);
    if (look?.style === 'ore') {
      const crust = holoMaterial('globe-ore-crust', () => holoPatch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0, flatShading: true }), 0.35));
      const metal = holoMaterial('globe-ore-metal', () => holoPatch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.35, metalness: 0.45, flatShading: true }), 0.35));
      for (const detail of oreGlobeDetails(GLOBE_RADIUS, siteDirs, hashString(globeView.id), crust, metal)) globe.add(detail);
    }
    const halo = ringMesh(GLOBE_RADIUS * 1.12, 0.01, LIME, { opacity: 0.4, sides: 48 });
    globeHolder.add(halo); halo.name = 'holo-map-globe-halo';
    sites = globeView.sites.map(site => {
      const glyph = siteGlyph(site.status);
      const dir = siteDirection(site.lat, site.lon);
      glyph.g.position.copy(dir).multiplyScalar(GLOBE_RADIUS * 0.98);
      glyph.g.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
      globe.add(glyph.g);
      return { id: site.id, site, dir, ...glyph, phase: hashString(site.id) % 100 / 16 };
    });
    globe.userData.halo = halo;
  }

  /** Turn the globe so `dir` (globe-local) faces the camera. */
  function poseFacing(dir, camera) {
    const toCamera = camera.position.clone();
    globeHolder.worldToLocal(toCamera);
    toCamera.normalize();
    // yaw about Y first (longitude), then pitch about X (latitude), matching rotation order 'XYZ' (Rx * Ry).
    const lonCam = Math.atan2(toCamera.x, toCamera.z), lonDir = Math.atan2(dir.x, dir.z);
    const yaw = lonCam - lonDir;
    const latCam = Math.asin(THREE.MathUtils.clamp(toCamera.y, -1, 1)), latDir = Math.asin(THREE.MathUtils.clamp(dir.y, -1, 1));
    // Pitching about X by +p moves a point at the camera's longitude (z < 0 here) up when... test both and keep the better.
    let best = 0, bestDot = -2;
    for (const sign of [1, -1]) {
      const p = THREE.MathUtils.clamp(sign * (latCam - latDir), -1.1, 1.1);
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(p, yaw, 0, 'XYZ'));
      const d = dir.clone().applyQuaternion(q).dot(toCamera);
      if (d > bestDot) { bestDot = d; best = p; }
    }
    return { yaw, pitch: best };
  }

  const tmp = new THREE.Vector3(), tmp2 = new THREE.Vector3(), tmp3 = new THREE.Vector3(), camLocal = new THREE.Vector3();
  const sunBounds = new THREE.Box3(), cameraTurn = new THREE.Quaternion();
  function project(worldPoint, camera, rect) {
    tmp.copy(worldPoint).project(camera);
    return { x: (tmp.x + 1) / 2 * rect.width, y: (1 - tmp.y) / 2 * rect.height, z: tmp.z };
  }
  /** Put the globe where its planet's body is drawn (group-local). */
  function placeOnHost() {
    host.holder.updateMatrixWorld(true);
    host.holder.getWorldPosition(tmp3);
    globeHolder.position.copy(group.worldToLocal(tmp3)).add(host.mesh.position);
  }
  function siteFacing(site, camera) {
    site.g.getWorldPosition(tmp2);
    globeHolder.getWorldPosition(tmp);
    const normal = tmp2.clone().sub(tmp).normalize();
    const toCam = camera.position.clone().sub(tmp2).normalize();
    return normal.dot(toCam);
  }

  return {
    group,
    /** The map's view data; rebuilt only when its content changes. */
    setView(next, camera) {
      const prevView = view;
      view = next;
      const key = JSON.stringify(next.bodies.map(b => [b.id, b.appearance, b.status === 'captured']));
      if (key !== bodyKey) { bodyKey = key; buildBodies(next.bodies); }
      const nextGlobe = next.mode === 'globe' && next.globe ? next.globe : null;
      const gKey = nextGlobe ? JSON.stringify([nextGlobe.id, nextGlobe.appearance, nextGlobe.sites.map(s => [s.id, s.status, s.lat, s.lon])]) : '';
      if (gKey && gKey !== siteKey) {
        const samePlanet = prevView?.globe?.id === nextGlobe.id && siteKey !== '';
        siteKey = gKey; buildGlobe(nextGlobe);
        if (!samePlanet) {
          const remembered = nextGlobe.pose;
          if (remembered) Object.assign(pose, { yaw: remembered.yaw, pitch: remembered.pitch, yawGoal: remembered.yaw, pitchGoal: remembered.pitch });
          else {
            // First ready site (authored order) on the visible side; else the first site.
            const first = sites.find(s => s.site.status === 'ready') ?? sites[0];
            if (first && camera) { const p = poseFacing(first.dir, camera); Object.assign(pose, { yaw: p.yaw, pitch: p.pitch, yawGoal: p.yaw, pitchGoal: p.pitch }); }
          }
        }
      }
      modeGoal = nextGlobe ? 1 : 0;
      if (nextGlobe) {
        const next = bodies.find(b => b.id && b.id === nextGlobe.id) ?? null;
        if (host && host !== next) { host.mesh.visible = true; host.mesh.scale.setScalar(1); }
        host = next;
        if (host) { globeFit = host.radius / GLOBE_RADIUS; placeOnHost(); }
      }
      for (const body of bodies) body.selected = next.mode === 'system' && body.id === next.selectedId;
      for (const site of sites) site.selected = next.mode === 'globe' && site.id === next.selectedId;
    },
    /** Bring a site to the front of the globe (focus cycling, keyboard focus, or a preview opening). */
    focus(id, camera) {
      const site = sites.find(s => s.id === id);
      if (!site || !camera) return;
      focusSite = site;
      const p = poseFacing(site.dir, camera);
      pose.yawGoal = pose.yaw + wrap(p.yaw - pose.yaw); pose.pitchGoal = p.pitch;
      pose.spinYaw = pose.spinPitch = 0;
    },
    /** A drag on the globe, in fractions of the screen; `release` hands over a coast. */
    dragGlobe(dx, dy, velocity) {
      focusSite = null;
      pose.yaw += dx * Math.PI; pose.pitch = THREE.MathUtils.clamp(pose.pitch + dy * Math.PI * 0.8, -1.15, 1.15);
      pose.yawGoal = pose.yaw; pose.pitchGoal = pose.pitch;
      if (velocity) { pose.spinYaw = velocity.x * Math.PI; pose.spinPitch = velocity.y * Math.PI * 0.8; }
    },
    get globeActive() { return modeGoal === 1 && modeBlend > 0.5; },
    get pose() { return { yaw: wrap(pose.yaw), pitch: pose.pitch }; },
    get modeBlend() { return modeBlend; },
    get shipLocation() { return shipMarker.visible ? view.location : null; },
    update(camera, dt, motion, t) {
      modeBlend = motion ? THREE.MathUtils.clamp(modeBlend + (modeGoal ? 1 : -1) * dt / MODE_SECONDS, 0, 1) : modeGoal;
      const m = ease(modeBlend);
      if (host && !bodies.includes(host)) host = null; // the bodies were rebuilt
      if (host) {
        // In place: the table stays as it is and the planet's body hands over to its globe (a quick shrink, then a grow).
        system.visible = true; system.scale.setScalar(1);
        if (sunBob) { sunBob.scale.setScalar(1); sunBob.visible = true; }
        globeFit = host.radius / GLOBE_RADIUS;
        host.mesh.visible = m < 0.5;
        host.mesh.scale.setScalar(Math.max(0.001, 1 - 0.3 * Math.min(1, m * 2)));
        globeHolder.visible = m >= 0.5;
        globeHolder.scale.setScalar(globeFit * (0.7 + 0.3 * Math.max(0, m * 2 - 1)));
        if (modeBlend <= 0 && !modeGoal) { host.mesh.visible = true; host.mesh.scale.setScalar(1); host = null; }
      } else {
        globeFit = 1;
        system.visible = m < 0.999;
        system.scale.setScalar(Math.max(0.001, 1 - m));
        globeHolder.visible = m > 0.001;
        globeHolder.scale.setScalar(Math.max(0.001, 0.25 + 0.75 * m));
        globeHolder.position.set(0, sunHeight + 0.05, 0);
        if (sunBob) { sunBob.scale.setScalar(Math.max(0.001, 1 - m)); sunBob.visible = m < 0.999; }
      }
      // Globe orientation: coast after a drag, ease to a focus goal.
      if (pose.spinYaw || pose.spinPitch) {
        pose.yaw += pose.spinYaw * dt; pose.pitch = THREE.MathUtils.clamp(pose.pitch + pose.spinPitch * dt, -1.15, 1.15);
        pose.yawGoal = pose.yaw; pose.pitchGoal = pose.pitch;
        const decay = Math.exp(-dt * 4);
        pose.spinYaw *= decay; pose.spinPitch *= decay;
        if (Math.abs(pose.spinYaw) + Math.abs(pose.spinPitch) < 0.01) pose.spinYaw = pose.spinPitch = 0;
      } else {
        const k = motion ? 1 - Math.exp(-dt * 6) : 1;
        pose.yaw += (pose.yawGoal - pose.yaw) * k; pose.pitch += (pose.pitchGoal - pose.pitch) * k;
      }
      globe.rotation.set(pose.pitch, pose.yaw, 0, 'XYZ');
      // Keep the authored arrangement, tightening only on especially narrow portrait screens.
      const horizontalSpread = Math.min(1, camera.aspect / 0.54);
      if (bodies.some(b => b.badge)) group.getWorldQuaternion(markerParentRotation).invert();
      for (const b of bodies) {
        b.holder.position.x = b.x * horizontalSpread;
        if (b.badge) b.badge.quaternion.copy(markerParentRotation).multiply(camera.quaternion);
        b.mesh.position.y = motion ? 0.03 * (1 + Math.sin(t * 1.3 + b.phase)) : 0;
        if (!b.selection) continue;
        b.selection.position.y = b.mesh.position.y;
        b.selection.material.opacity = b.selected ? 0.9 : 0;
        b.selection.scale.setScalar(b.selected && motion ? 1 + 0.05 * Math.sin(t * 5) : 1);
        b.holder.scale.setScalar(b.selected ? 1.08 : 1);
      }
      for (const s of sites) {
        s.tip.scale.setScalar(s.site.status === 'ready' && motion ? 1 + 0.25 * Math.sin(t * 4 + s.phase) : 1);
        s.selection.material.opacity = s.selected ? 0.95 : 0;
        s.g.scale.setScalar(s.selected ? 1.35 : 1);
      }
      if (host) placeOnHost(); // follows the body's bob, after the bodies have moved this frame
      const at = bodies.find(b => b.id && b.id === view?.location);
      prompt.visible = m < 0.999;
      prompt.material.opacity = (1 - m) * (motion ? 0.85 + 0.15 * Math.sin(t * 9.1) * Math.sin(t * 2.3) : 0.95);
      globeMarker.visible = m > 0.5;
      globeMarker.scale.setScalar(globeHolder.scale.y);
      globeMarker.position.set(globeHolder.position.x, globeHolder.position.y + (GLOBE_RADIUS + 0.22) * globeHolder.scale.y, globeHolder.position.z);
      globeMarker.rotation.y += motion ? dt * 1.5 : 0;
      shipMarker.visible = shipPing.visible = !!at && m <= 0.5;
      if (shipMarker.visible) {
        at.mesh.getWorldPosition(tmp);
        group.worldToLocal(tmp);
        const scale = system.scale.x;
        group.getWorldQuaternion(markerParentRotation).invert();
        shipMarker.quaternion.copy(markerParentRotation).multiply(camera.quaternion);
        // Orbit the occupied world clear of the planet and its halo (the pennant tip may peek past behind), but short
        // of the sun and every other world as seen on the camera plane: the map is crowded on a portrait phone.
        const keepOut = at.radius * at.holder.scale.x * (at.badge ? 1.4 : 1.1) * scale;
        const toCamera = cameraTurn.copy(shipMarker.quaternion).invert();
        const obstacles = [];
        const addObstacle = (world, radius) => {
          group.worldToLocal(tmp2.copy(world)).sub(tmp).applyQuaternion(toCamera);
          obstacles.push({ dx: tmp2.x, dy: tmp2.y, radius });
        };
        for (const b of bodies) {
          if (b === at) continue;
          addObstacle(b.mesh.getWorldPosition(camLocal), b.radius * b.holder.scale.x * (b.badge ? 1.4 : 1) * scale);
        }
        if (sunMesh && sunBob?.visible !== false) {
          sunBounds.setFromObject(sunMesh);
          addObstacle(sunBounds.getCenter(camLocal), sunBounds.getSize(tmp3).x * 0.5 * 1.2); // the spikes reach past the gold body;
        }
        const shipHalf = SHIP_LENGTH * 0.5 * SHIP_SCALE * scale, gap = SHIP_ORBIT_GAP * scale;
        const { across, upDown } = shipOrbitAxes({ keepOut, shipHalf, gap, obstacles, preferred: (keepOut + shipHalf + gap) * 1.3 });
        const frame = shipOrbitFrame(shipOrbitAngle(t, motion), across, upDown);
        const [ox, oy, oz] = frame.position;
        const bob = motion ? 0.01 * Math.sin(t * 2.3) : 0;
        tmp2.set(ox, oy + bob * scale, oz).applyQuaternion(shipMarker.quaternion);
        shipMarker.position.copy(tmp).add(tmp2);
        shipMarker.scale.setScalar(SHIP_SCALE * scale);
        shipPing.position.copy(tmp);
        shipPing.quaternion.copy(shipMarker.quaternion);
        animateShipMarker(shipMarker, frame, motion, t, keepOut + 0.02 * scale, Math.max(keepOut + 0.04 * scale, Math.min(across, upDown) - shipHalf));
      }
    },
    /**
     * Pickable things on screen right now (CSS px within `rect`): bodies on the system map, front-facing sites on a globe.
     * `radius` is the touch radius (enlarged beyond the drawn size).
     */
    targets(camera, rect) {
      const out = [];
      if (modeBlend < 0.5) {
        for (const b of bodies) {
          if (!b.id) continue;
          b.mesh.getWorldPosition(tmp2);
          const p = project(tmp2, camera, rect);
          // The body's apparent radius in px, from a point on its silhouette.
          const edge = tmp2.clone().add(camLocal.set(1, 0, 0).applyQuaternion(camera.quaternion).multiplyScalar(b.radius * b.holder.scale.x * system.scale.x));
          const pe = project(edge, camera, rect);
          const anchor = project(tmp2.clone().add(new THREE.Vector3(0, (b.radius * 1.9 + 0.05) * system.scale.x, 0)), camera, rect);
          out.push({ kind: 'body', id: b.id, x: p.x, y: p.y, labelX: anchor.x, labelY: anchor.y, depth: p.z,
            radius: Math.max(30, Math.hypot(pe.x - p.x, pe.y - p.y) + 16), visible: p.z < 1 });
        }
      } else {
        for (const s of sites) {
          s.tip.getWorldPosition(tmp2);
          const p = project(tmp2, camera, rect), facing = siteFacing(s, camera);
          out.push({ kind: 'site', id: s.id, x: p.x, y: p.y, labelX: p.x, labelY: p.y - 14, depth: p.z, radius: 30, visible: facing > 0.12 && p.z < 1 });
        }
      }
      return out;
    },
    /** The globe's centre and radius on screen, so a drag that starts on it turns it. */
    globeScreen(camera, rect) {
      globeHolder.getWorldPosition(tmp2);
      const c = project(tmp2, camera, rect);
      const edge = project(tmp2.clone().add(camLocal.set(1, 0, 0).applyQuaternion(camera.quaternion).multiplyScalar(GLOBE_RADIUS * globeHolder.getWorldScale(tmp3).x)), camera, rect);
      return { x: c.x, y: c.y, radius: Math.hypot(edge.x - c.x, edge.y - c.y) };
    },
    /**
     * Where a system body is drawn (world position into `out`) and its drawn radius in world units, for the camera's
     * planet focus; null if there is no such body.
     */
    bodyFocus(id, out) {
      const b = bodies.find(item => item.id && item.id === id);
      if (!b) return null;
      b.mesh.getWorldPosition(out);
      return b.radius * b.holder.getWorldScale(tmp).x;
    },
    /** The globe's centre (world, into `out`) and its radius at full size, for framing it. */
    globeFocus(out) {
      globeHolder.getWorldPosition(out);
      return GLOBE_RADIUS * globeFit * group.getWorldScale(tmp).x;
    },
    /** Finish a system/globe change at once (under the jump vortex, where the grow animation would be hidden anyway). */
    settleMode() { modeBlend = modeGoal; },
    get frame() { return { discTop, discRadius, sunHeight, centre: centre.toArray() }; },
    get bodies() { return bodies.flatMap(b => b.id ? [b.id] : []); },
    get sites() { return sites.map(s => s.id); },
    get focusedSite() { return focusSite?.id ?? null; },
  };
}
