// Pluto's storms are laid out in planet-local space, with +Z facing the ship in its resting title pose.
import * as THREE from 'three';

const { clamp, smoothstep } = THREE.MathUtils;
const ABYSS = new THREE.Color(0x080e23);
const NIGHT = new THREE.Color(0x111a38);
const COBALT = new THREE.Color(0x213ba3);
const CREST = new THREE.Color(0x376cca);
const RIFT = new THREE.Color(0x43b9c1);

function surfaceDirection(x, y) {
  return new THREE.Vector3(x, y, Math.sqrt(1 - x * x - y * y));
}

// Tangent axes let the eye wrap around the sphere as it turns. Its long axis climbs toward the right.
const EYE = surfaceDirection(0.39, -0.43);
const EYE_RIGHT = new THREE.Vector3(1, 0.37, 0).projectOnPlane(EYE).normalize();
const EYE_UP = new THREE.Vector3().crossVectors(EYE, EYE_RIGHT);
const RIFTS = [
  { x: -0.43, y: 0.51, tilt: 0.44, span: 0.24, glow: 0.68 },
  { x: -0.61, y: -0.26, tilt: 0.45, span: 0.16, glow: 0.62 },
  { x: -0.13, y: -0.71, tilt: -0.24, span: 0.23, glow: 0.66 },
];

export function stormCloudColor(noise) {
  return (dir, color) => {
    const { x, y, z } = dir;
    const billows = noise(dir, 5.2);
    const flow = noise(dir, 2.8);
    const latitude = y - 0.33 * x - 0.23 * x * x + 0.10 * Math.sin(4 * x + 2 * z) + 0.32 * (flow - 0.5);
    const stream = latitude * 17 + z * 1.7;
    let blue = smoothstep(Math.sin(stream) * 0.77 + Math.sin(stream * 0.55 - 1) * 0.23, -0.28, 0.86);
    let crest = smoothstep(blue, 0.65, 1) * smoothstep(billows, 0.28, 0.73) * 0.55;
    let eye = 0;
    if (dir.dot(EYE) > 0.78) {
      const across = dir.dot(EYE_RIGHT), along = dir.dot(EYE_UP) * 1.55;
      const radius = Math.hypot(across, along);
      const angle = Math.atan2(along, across);
      const vorticity = 1 - smoothstep(radius, 0.26, 0.53);
      const spiral = 0.5 + 0.5 * Math.cos(radius * 31 - angle * 2 + 0.8);
      const eyewall = smoothstep(radius, 0.10, 0.17) * (1 - smoothstep(radius, 0.20, 0.28));
      blue = THREE.MathUtils.lerp(blue, Math.max(eyewall * 0.91, spiral * 0.94), vorticity);
      crest = Math.max(crest * (1 - vorticity), (eyewall * 0.58 + spiral ** 3 * 0.29) * vorticity);
      eye = 1 - smoothstep(radius, 0.083, 0.157);
    }
    color.copy(NIGHT).lerp(COBALT, blue * (0.46 + billows * 0.42 + flow * 0.25)).lerp(CREST, crest).lerp(ABYSS, eye);
    color.multiplyScalar(0.75 + billows * 0.45);

    if (z < 0.15) return;
    for (const rift of RIFTS) {
      const dx = x - rift.x, dy = y - rift.y - rift.tilt * dx;
      const length = Math.abs(dx / rift.span);
      const width = 0.014 + 0.052 * (1 - clamp(length, 0, 1));
      const pocket = (1 - smoothstep(length, 0, 1)) * (1 - smoothstep(Math.abs(dy + dx * dx * 0.35), 0, width));
      color.lerp(RIFT, pocket * rift.glow);
    }
  };
}

// A few tapered surface ribbons carry the thin forks at phone scale. They share one mesh and stay static.
const LIGHTNING = [
  [0.0044, [[0.44, 0.48], [0.48, 0.44], [0.53, 0.46], [0.57, 0.41], [0.59, 0.36]]],
  [0.0024, [[0.48, 0.44], [0.46, 0.38], [0.48, 0.33]]],
  [0.0021, [[0.53, 0.46], [0.58, 0.46], [0.63, 0.43]]],
  [0.0042, [[-0.63, 0.08], [-0.67, 0.03], [-0.66, -0.02], [-0.72, -0.06], [-0.75, -0.13]]],
  [0.0023, [[-0.66, -0.02], [-0.60, -0.04], [-0.60, -0.09], [-0.55, -0.12]]],
  [0.0020, [[-0.72, -0.06], [-0.78, -0.06], [-0.81, -0.10]]],
  [0.0037, [[0.66, -0.58], [0.60, -0.61], [0.56, -0.66], [0.50, -0.66], [0.46, -0.72]]],
  [0.0022, [[0.56, -0.66], [0.55, -0.71], [0.57, -0.75]]],
  [0.0021, [[0.60, -0.61], [0.65, -0.63], [0.68, -0.62]]],
];

export function plutoLightning(radius) {
  const positions = [], colors = [], indices = [];
  const green = new THREE.Color(0x46d99b);
  for (const [width, points] of LIGHTNING) {
    const start = positions.length / 3;
    for (const [i, [x, y]] of points.entries()) {
      const before = points[Math.max(0, i - 1)], after = points[Math.min(i + 1, points.length - 1)];
      const dx = after[0] - before[0], dy = after[1] - before[1];
      const t = i / (points.length - 1);
      const taper = width * (1 - t * 0.90) / Math.hypot(dx, dy) * 0.65;
      for (const side of [1, -1]) {
        const p = surfaceDirection(x - side * dy * taper, y + side * dx * taper).multiplyScalar(radius * 1.008);
        positions.push(p.x, p.y, p.z);
        colors.push(green.r, green.g, green.b, (0.12 + 0.36 * Math.sin(Math.PI * t)) * Math.min(1, width / 0.003));
      }
      if (i > 0) {
        const a = start + i * 2 - 2;
        indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 4));
  geometry.setIndex(indices);
  return new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false }));
}
