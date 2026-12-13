// Faceted world bodies shared by the view outside the ship (src/menu-ship/exterior.js) and the hologram table
// (src/menu-ship/holo-map.js), so a planet on the map and the same planet through the windows read as one place.
// - Pluto: icy beige with warm red-brown mottling, a dark equatorial belt and a pale heart-shaped plain whose left lobe
//   is the brightest ice. Built per face (flat shading), so the heart is made of the same big facets as everything else.
// - A campaign planet: its editor appearance (ground, rock, sky) mixed over facets by a seeded noise.
// Both are non-indexed icosahedra with a vertex colour per face; a `seed` (from the campaign id) keeps each one stable.
import * as THREE from 'three';

/** A small, stable 32-bit hash of a string (FNV-1a). */
export function hashString(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}
/** A seeded 0..1 random sequence (mulberry32). */
export function seededRandom(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Value noise on the unit sphere, seeded: smooth enough for mottling at icosahedron facet scale.
function noise3(seed) {
  const hash = (x, y, z) => {
    let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 2147483647) ^ seed;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };
  const lerp = (a, b, t) => a + (b - a) * t, fade = (t) => t * t * (3 - 2 * t);
  const at = (x, y, z) => {
    const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
    const fx = fade(x - ix), fy = fade(y - iy), fz = fade(z - iz);
    return lerp(
      lerp(lerp(hash(ix, iy, iz), hash(ix + 1, iy, iz), fx), lerp(hash(ix, iy + 1, iz), hash(ix + 1, iy + 1, iz), fx), fy),
      lerp(lerp(hash(ix, iy, iz + 1), hash(ix + 1, iy, iz + 1), fx), lerp(hash(ix, iy + 1, iz + 1), hash(ix + 1, iy + 1, iz + 1), fx), fy), fz);
  };
  return (v, scale) => 0.6 * at(v.x * scale, v.y * scale, v.z * scale) + 0.4 * at(v.x * scale * 2.1 + 7, v.y * scale * 2.1, v.z * scale * 2.1);
}

/** A faceted sphere (non-indexed), its vertices nudged a little for a hand-cut silhouette. */
function facetedSphere(radius, detail, seed, roughness = 0.025) {
  const geometry = new THREE.IcosahedronGeometry(radius, detail); // already non-indexed
  const p = geometry.attributes.position, v = new THREE.Vector3(), rand = noise3(seed);
  // Displace shared corners identically (by their direction), so faces stay joined.
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i).normalize();
    p.setXYZ(i, ...v.clone().multiplyScalar(radius * (1 + (rand(v, 3.1) - 0.5) * roughness * 2)).toArray());
  }
  return geometry;
}
function paintFaces(geometry, colorOf) {
  const p = geometry.attributes.position, colors = new Float32Array(p.count * 3), c = new THREE.Color();
  const a = new THREE.Vector3(), b = new THREE.Vector3(), d = new THREE.Vector3(), centre = new THREE.Vector3();
  for (let i = 0; i < p.count; i += 3) {
    a.fromBufferAttribute(p, i); b.fromBufferAttribute(p, i + 1); d.fromBufferAttribute(p, i + 2);
    centre.copy(a).add(b).add(d).normalize();
    colorOf(centre, c);
    for (let k = 0; k < 3; k++) colors.set([c.r, c.g, c.b], (i + k) * 3);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  return geometry;
}

// Pluto's heart (Tombaugh Regio) faces local +Z, a little north of the equator. The classic heart curve
// (x² + y² - 1)³ - x² y³ <= 0, in the tangent plane at the heart's centre.
const HEART_CENTRE = new THREE.Vector3(0, 0.28, 1).normalize();
const HEART_RIGHT = new THREE.Vector3(1, 0, 0);
const HEART_UP = new THREE.Vector3().crossVectors(HEART_CENTRE, HEART_RIGHT).normalize();
const PLUTO_COLORS = {
  ice: new THREE.Color(0xbba585), // beige nitrogen-methane ice
  warm: new THREE.Color(0x86573a), // warm tholin mottling
  belt: new THREE.Color(0x4a2218), // the dark red-brown equatorial belt (Cthulhu)
  heart: new THREE.Color(0xf0ede6), // the heart's pale plain
  lobe: new THREE.Color(0xfbfcff), // its brightest western lobe (Sputnik Planitia)
};
/** Pluto's heart test for a unit direction: > 0 inside (larger towards its middle), with the bright lobe flagged. */
function heartAt(dir) {
  if (dir.dot(HEART_CENTRE) < 0.2) return { inside: 0, lobe: false };
  const x = dir.dot(HEART_RIGHT) * 1.9, y = dir.dot(HEART_UP) * 1.9 + 0.15;
  const f = (x * x + y * y - 1) ** 3 - x * x * (y ** 3);
  return { inside: f <= 0 ? Math.min(1, -f * 4 + 0.35) : 0, lobe: x < -0.05 };
}
export function plutoGeometry(radius, detail = 4) {
  const n = noise3(0x9e3779b9);
  return paintFaces(facetedSphere(radius, detail, 0x51f15e), (dir, c) => {
    const heart = heartAt(dir);
    if (heart.inside > 0) {
      c.copy(heart.lobe ? PLUTO_COLORS.lobe : PLUTO_COLORS.heart).lerp(PLUTO_COLORS.ice, (1 - heart.inside) * 0.35 + n(dir, 6) * 0.08);
      return;
    }
    const mottle = n(dir, 3.4);
    c.copy(PLUTO_COLORS.ice).lerp(PLUTO_COLORS.warm, THREE.MathUtils.smoothstep(mottle, 0.35, 0.75) * 0.85);
    // The dark belt: along the equator, west of the heart (its far side and lower left in the heart's frame).
    const lat = Math.asin(THREE.MathUtils.clamp(dir.y, -1, 1));
    const west = Math.atan2(dir.x, dir.z); // 0 at the heart's longitude
    const belt = Math.exp(-(((lat + 0.12) / 0.2) ** 2)) * THREE.MathUtils.smoothstep(-west, 0.15, 0.9) * THREE.MathUtils.smoothstep(n(dir, 5) + 0.25, 0.45, 0.8);
    c.lerp(PLUTO_COLORS.belt, Math.min(0.92, belt));
  });
}

/** A campaign planet from its editor appearance (`{ ground, rock, sky }` CSS colours), stable per seed. */
export function planetGeometry(radius, appearance, seed, detail = 3) {
  const ground = new THREE.Color(appearance.ground), rock = new THREE.Color(appearance.rock), sky = new THREE.Color(appearance.sky);
  const n = noise3(seed), rand = seededRandom(seed);
  const bands = rand() < 0.4; // some worlds get latitude bands, the rest patches
  const highlight = ground.clone().lerp(new THREE.Color(0xffffff), 0.25);
  return paintFaces(facetedSphere(radius, detail, seed, 0.035), (dir, c) => {
    const k = bands ? 0.5 + 0.5 * Math.sin(dir.y * 7 + n(dir, 2.5) * 4) : n(dir, 3.2);
    c.copy(ground).lerp(rock, THREE.MathUtils.smoothstep(k, 0.42, 0.7));
    if (n(dir, 7) > 0.72) c.lerp(highlight, 0.5);
    if (Math.abs(dir.y) > 0.86) c.lerp(sky.clone().lerp(new THREE.Color(0xffffff), 0.6), 0.55); // pale poles
  });
}
/** An atmosphere colour for a world: Pluto's thin blue haze, or the planet's sky lifted toward white. */
export function hazeColor(appearance) {
  return appearance ? new THREE.Color(appearance.sky).lerp(new THREE.Color(appearance.ground), 0.35).lerp(new THREE.Color(0xffffff), 0.25) : new THREE.Color(0x8fb4ff);
}
