// Faceted world bodies shared by the view outside the ship (src/menu-ship/exterior.js) and the hologram table
// (src/menu-ship/holo-map.js), so a planet on the map and the same planet through the windows read as one place.
// - Pluto: dark cobalt cloud bands, a storm eye and blue-green rifts painted on the faces of the homeworld.
// - A campaign planet: its editor appearance (ground, rock, sky) mixed over facets by a seeded noise.
// Both are non-indexed icosahedra with vertex colours; a `seed` (from the campaign id) keeps each one stable.
import * as THREE from 'three';
import { stormCloudColor } from './pluto-storm.js';

/**
 * Each campaign world's look by destination id, matching its system-map slot (holo-map.js SLOT_BY_ID): used by the
 * mission-select globe and the planet outside the windows, in place of the campaign's editor appearance.
 */
export const WORLD_LOOK_BY_ID = {
  '4123333119-474400363-3153281688-1255250403': { style: 'continents', ocean: '#2472be', ground: '#369d3b', rock: '#277a2c', sky: '#2472be' },
  '702732531-430726628-122970823-810878989': { style: 'plain', ground: '#d8722b', rock: '#a9521c', sky: '#d8722b' },
  '3771915158-661579380-3118479143-1294242304': { style: 'ore', ground: '#3a2214', rock: '#0c0b0c', sky: '#7f8894' },
  '1091126003-1581441682-141015587-1023341455': { style: 'radioactive', ground: '#1c1e20', rock: '#0b0c0d', sky: '#7fff10' },
};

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
function paintFaces(geometry, colorOf, vertexDetail = 0) {
  const p = geometry.attributes.position, colors = new Float32Array(p.count * 3);
  const faceColor = new THREE.Color(), c = new THREE.Color(), corner = new THREE.Vector3();
  const a = new THREE.Vector3(), b = new THREE.Vector3(), d = new THREE.Vector3(), centre = new THREE.Vector3();
  for (let i = 0; i < p.count; i += 3) {
    a.fromBufferAttribute(p, i); b.fromBufferAttribute(p, i + 1); d.fromBufferAttribute(p, i + 2);
    centre.copy(a).add(b).add(d).normalize();
    colorOf(centre, faceColor);
    for (let k = i; k < i + 3; k++) {
      c.copy(faceColor);
      if (vertexDetail) {
        colorOf(corner.fromBufferAttribute(p, k).normalize(), c);
        c.lerp(faceColor, 1 - vertexDetail);
      }
      c.toArray(colors, k * 3);
    }
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  return geometry;
}

export function plutoGeometry(radius, detail = 4) {
  // Blend some corner colour into each face so spiral arms carry across the facets at small screen sizes.
  return paintFaces(facetedSphere(radius, detail, 0x51f15e, 0.012), stormCloudColor(noise3(0x9e3779b9)), 0.60);
}

export function plutoMoonGeometry(radius) {
  const shade = new THREE.Color(0x283451), frost = new THREE.Color(0x91a8c7);
  const noise = noise3(0x37d05a);
  return paintFaces(facetedSphere(radius, 2, 0x12a396, 0.07), (dir, c) => {
    c.copy(shade).lerp(frost, 0.12 + noise(dir, 4) * 0.66);
  });
}

/**
 * A campaign planet from its editor appearance (`{ ground, rock, sky }` CSS colours), stable per seed. An optional
 * `appearance.style` picks a fixed look instead, matching the planet's system-map model:
 * - 'plain': `ground` facets jittered in lightness, some toward `rock`.
 * - 'continents': `ocean` with `ground` land (darker `rock` inland); land is guaranteed under every `sites` direction.
 * - 'ore': brown / light-brown / charcoal crust, silver ridges, gold flecks (as the map's Epsilon IV, holo-map.js oreParts).
 * - 'radioactive': charcoal crust, lime fissures, red canyons, a little yellow (as the map's radioactive planet).
 */
export function planetGeometry(radius, appearance, seed, detail = 3, sites = []) {
  if (appearance.style) return paintFaces(facetedSphere(radius, detail, seed, 0.03), STYLED[appearance.style](appearance, seed, sites));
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
  return appearance ? new THREE.Color(appearance.sky).lerp(new THREE.Color(appearance.ground), 0.35).lerp(new THREE.Color(0xffffff), 0.25) : new THREE.Color(0x538fff);
}

// Fixed looks for planetGeometry's `appearance.style`: each returns a colour function for paintFaces.
const STYLED = {
  plain(appearance, seed) {
    const ground = new THREE.Color(appearance.ground), rock = new THREE.Color(appearance.rock), n = noise3(seed);
    return (dir, c) => {
      const k = n(dir, 2.6), jitter = (n(dir, 23) - 0.5) * 0.12;
      c.copy(ground).lerp(rock, THREE.MathUtils.smoothstep(k, 0.5, 0.75) * 0.85);
      c.offsetHSL(0, 0, jitter);
    };
  },
  continents(appearance, seed, sites) {
    const ocean = new THREE.Color(appearance.ocean), ground = new THREE.Color(appearance.ground), rock = new THREE.Color(appearance.rock);
    const n = noise3(seed), m = noise3(seed ^ 0x5bd1e995), deep = ocean.clone().multiplyScalar(0.8);
    const land = (dir) => {
      // Noise continents, plus a ragged blob round each mission site so every site stands on land.
      let k = n(dir, 1.8) - 0.53;
      for (const s of sites) k = Math.max(k, (dir.dot(s) - Math.cos(0.3 + 0.12 * m(dir, 5))) * 4);
      return k;
    };
    return (dir, c) => {
      const k = land(dir);
      if (k < 0) { c.copy(ocean).lerp(deep, THREE.MathUtils.smoothstep(-k, 0.03, 0.15)); return; }
      c.copy(ground).lerp(rock, THREE.MathUtils.smoothstep(k + (m(dir, 6) - 0.5) * 0.08, 0.06, 0.18) * 0.6);
      c.offsetHSL(0, 0, (m(dir, 21) - 0.5) * 0.05);
    };
  },
  ore(appearance, seed) {
    const brown = new THREE.Color(0x3a2214), brownLight = new THREE.Color(0x5a361c), black = new THREE.Color(0x0c0b0c);
    const silver = new THREE.Color(0x7f8894), gold = new THREE.Color(1.0, 0.72, 0.18);
    return (d, c) => {
      // The map's wave field (holo-map.js oreParts): zero lines are silver ridges, troughs charcoal; ~5% gold flecks (bigger facets than the map).
      const a = Math.sin(d.x * 4.3 + d.y * 1.7 + 0.4) + Math.sin(d.z * 3.6 - d.x * 2.9);
      const k = Math.abs(Math.sin(d.x * 127.1 + d.y * 311.7 + d.z * 74.7 + seed % 997) * 43758.5453) % 1;
      c.copy(k > 0.95 ? gold : Math.abs(a) < 0.12 ? silver : a < -0.9 ? black : k < 0.4 ? brownLight : brown);
    };
  },
  radioactive(appearance, seed) {
    const crust = new THREE.Color(0x0b0c0d), crustLight = new THREE.Color(0x1c1e20), canyon = new THREE.Color(0x9a2414);
    const glow = new THREE.Color(0.5, 1.1, 0.06), yellow = new THREE.Color(0.95, 0.8, 0.1), rand = noise3(seed);
    return (d, c) => {
      // The map's two crossing wave fields: zero lines glow, troughs are canyons (see holo-map.js radioactivePart).
      const a = Math.sin(d.x * 5.1 + d.y * 2.3 + 0.7) + Math.sin(d.z * 4.4 - d.y * 3.7);
      const b = Math.sin(d.y * 6.3 + d.z * 1.9) * Math.cos(d.x * 3.3 - 1.1);
      c.copy(Math.abs(a) < 0.07 ? glow : b > 0.8 ? yellow : a < -1.0 ? canyon : rand(d, 19) < 0.4 ? crustLight : crust);
    };
  },
};
