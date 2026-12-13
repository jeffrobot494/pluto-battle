// What the ship floats in: the world it is at (Pluto, or a campaign planet), a small bright Sun, and the jump gate ahead
// of the ship. All of it lies forward of the ship (+Z, the way C&C's windows face), low enough to fill the windows'
// lower half from the bridge and the lower part of the title shot, which looks forward over the ship's stern.
// The jump is drawn here too, without a second WebGL scene: a warp shell around the ship (inside the planet, outside
// the hull) streaks lime and white across the windows, so the world can be swapped behind it at its peak while the
// bridge stays in view.
import * as THREE from 'three';
import { hashString, hazeColor, planetGeometry, plutoGeometry } from './world-bodies.js';

/** World layout, in the menu scene's world space (ship at the origin, +Z ahead, Y up). */
export const EXTERIOR = {
  world: { position: [-137, -47, 798], radius: 260 },
  sun: { position: [-287, 419, 1080], radius: 15 },
  gate: { position: [144, 161, 696], radius: 40, facing: [0, 0, -1] },
  warpRadius: 330,
};
const LIME = 0xb8ff1a;

function makeGate() {
  const group = new THREE.Group();
  group.name = 'jump-gate';
  const hull = new THREE.MeshStandardMaterial({ color: 0x3a2346, roughness: 0.65, metalness: 0.1, flatShading: true });
  const trim = new THREE.MeshStandardMaterial({ color: 0x1a1020, roughness: 0.9, flatShading: true });
  const glow = new THREE.MeshStandardMaterial({ color: 0x000000, emissive: LIME, emissiveIntensity: 1.6, toneMapped: false });
  const R = 1, SEGMENTS = 8;
  for (let i = 0; i < SEGMENTS; i++) {
    const a = (i + 0.5) / SEGMENTS * Math.PI * 2, b = (i + 1) / SEGMENTS * Math.PI * 2;
    // A thick faceted span between two pylons.
    const span = new THREE.Mesh(new THREE.BoxGeometry(2 * R * Math.sin(Math.PI / SEGMENTS) * 0.9, 0.16, 0.22), hull);
    span.position.set(Math.cos(a) * R, Math.sin(a) * R, 0);
    span.rotation.z = a + Math.PI / 2;
    group.add(span);
    const inner = new THREE.Mesh(new THREE.BoxGeometry(2 * R * Math.sin(Math.PI / SEGMENTS) * 0.8, 0.04, 0.08), glow);
    inner.position.set(Math.cos(a) * (R - 0.1), Math.sin(a) * (R - 0.1), 0);
    inner.rotation.z = a + Math.PI / 2;
    group.add(inner);
    // A pylon with a lime lamp on its tip, pointing outward.
    const pylon = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.13, 0.34, 5), trim);
    pylon.position.set(Math.cos(b) * (R + 0.12), Math.sin(b) * (R + 0.12), 0);
    pylon.rotation.z = b - Math.PI / 2;
    group.add(pylon);
    const lamp = new THREE.Mesh(new THREE.OctahedronGeometry(0.06), glow);
    lamp.position.set(Math.cos(b) * (R + 0.32), Math.sin(b) * (R + 0.32), 0);
    group.add(lamp);
  }
  // The gate's field: invisible at rest, it brightens from the rim inward as the gate charges.
  const field = new THREE.Mesh(new THREE.CircleGeometry(R - 0.12, 32), new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, toneMapped: false,
    uniforms: { uCharge: { value: 0 }, uT: { value: 0 } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `uniform float uCharge; uniform float uT; varying vec2 vUv;
      void main(){
        vec2 p = vUv * 2.0 - 1.0; float r = length(p);
        float ring = smoothstep(1.0 - uCharge * 1.05, 1.0, r) * smoothstep(1.0, 0.92, r);
        float swirl = 0.5 + 0.5 * sin(atan(p.y, p.x) * 6.0 + r * 12.0 - uT * 5.0);
        vec3 col = mix(vec3(0.72, 1.0, 0.1), vec3(1.0), smoothstep(0.7, 1.0, uCharge) * (1.0 - r));
        float a = uCharge * (0.25 + 0.75 * ring) * (0.75 + 0.25 * swirl) + smoothstep(0.85, 1.0, uCharge) * 0.6;
        gl_FragColor = vec4(col * a * 1.6, 1.0);
      }`,
  }));
  group.add(field);
  return { group, field, glow };
}

function makeWarp() {
  // A shell around the ship: inside the hull's lights and the room, outside everything else. Opaque at its peak.
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide, transparent: true, depthWrite: false, toneMapped: false,
    uniforms: { uWarp: { value: 0 }, uT: { value: 0 }, uMotion: { value: 1 } },
    vertexShader: 'varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `uniform float uWarp; uniform float uT; uniform float uMotion; varying vec3 vDir;
      float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      void main(){
        // Streaks run along the ship's heading (+Z): angle around it picks a lane, distance along it scrolls.
        float around = atan(vDir.y, vDir.x);
        float lane = floor(around * 40.0);
        float along = vDir.z * 3.0 - uT * 2.6 * uMotion + hash(vec2(lane, 1.0)) * 7.0;
        float streak = smoothstep(0.55, 1.0, fract(along)) * step(0.45, hash(vec2(lane, floor(along))));
        float ahead = smoothstep(-0.2, 1.0, vDir.z);
        vec3 base = mix(vec3(0.05, 0.02, 0.09), vec3(0.20, 0.32, 0.04), ahead);
        vec3 col = base + vec3(0.75, 1.0, 0.35) * streak * (0.6 + 1.6 * ahead) + vec3(1.0) * pow(ahead, 8.0) * 1.4;
        gl_FragColor = vec4(col, smoothstep(0.0, 0.8, uWarp));
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(EXTERIOR.warpRadius, 48, 24), material);
  mesh.name = 'warp-shell';
  mesh.renderOrder = -1; // after the opaque world, before the room's own transparent holograms
  mesh.frustumCulled = false;
  mesh.visible = false;
  return { mesh, material };
}

/** Builds the exterior into `scene`. `setWorld` swaps the world in place (call it under the warp's peak). */
export function createExterior(scene) {
  const worldGroup = new THREE.Group();
  worldGroup.name = 'exterior-world';
  worldGroup.position.fromArray(EXTERIOR.world.position);
  scene.add(worldGroup);
  // The world has its own light, so the ship's pink key (which lights the hull from ahead) doesn't leave the face turned
  // to the ship in shadow: it is lit from between the Sun and the ship, so the side the player sees is the day side.
  const worldMaterial = new THREE.ShaderMaterial({
    vertexColors: true,
    uniforms: { uLight: { value: new THREE.Vector3(0, 1, 0) } },
    vertexShader: `varying vec3 vColor; varying vec3 vWorld; varying vec3 vNormalW;
      void main(){ vColor = color; vec4 w = modelMatrix * vec4(position, 1.0); vWorld = w.xyz; vNormalW = normalize(mat3(modelMatrix) * position);
        gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: `uniform vec3 uLight; varying vec3 vColor; varying vec3 vWorld; varying vec3 vNormalW;
      void main(){
        vec3 n = normalize(cross(dFdx(vWorld), dFdy(vWorld)));
        float lit = max(dot(n, uLight), 0.0);
        float rim = pow(1.0 - max(dot(normalize(vNormalW), normalize(cameraPosition - vWorld)), 0.0), 3.0);
        vec3 col = vColor * (0.1 + 0.78 * lit) + vec3(0.35, 0.45, 0.8) * rim * 0.35;
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  function aimLight() {
    const at = worldGroup.position, toSun = sun.position.clone().sub(at).normalize(), toShip = at.clone().negate().normalize();
    worldMaterial.uniforms.uLight.value.copy(toSun.multiplyScalar(0.5).addScaledVector(toShip, 0.8).add(new THREE.Vector3(0, 0.3, 0)).normalize());
  }
  const haze = new THREE.Mesh(new THREE.SphereGeometry(EXTERIOR.world.radius * 1.035, 48, 24),
    new THREE.MeshBasicMaterial({ color: 0x8fb4ff, transparent: true, opacity: 0.13, side: THREE.BackSide, depthWrite: false }));
  worldGroup.add(haze);
  let worldMesh = null, worldKey = '';
  const geometries = new Map();
  /** `world`: `{ id: 'pluto' }` or `{ id, appearance: { ground, rock, sky } }`. */
  function setWorld(world) {
    const key = world.appearance ? `${world.id}:${world.appearance.ground}:${world.appearance.rock}:${world.appearance.sky}` : world.id;
    if (key === worldKey) return;
    worldKey = key;
    if (!geometries.has(key)) geometries.set(key, world.appearance
      ? planetGeometry(EXTERIOR.world.radius, world.appearance, hashString(world.id), 4) : plutoGeometry(EXTERIOR.world.radius, 5));
    if (!worldMesh) { worldMesh = new THREE.Mesh(geometries.get(key), worldMaterial); worldMesh.name = 'exterior-world-body'; worldGroup.add(worldMesh); }
    else worldMesh.geometry = geometries.get(key);
    // Turn the world so its most recognisable side (Pluto's heart) faces the ship from below and ahead.
    worldMesh.rotation.set(0.02, world.appearance ? hashString(world.id) % 628 / 100 : Math.PI + 0.17, 0);
    worldMesh.userData.yaw = worldMesh.rotation.y;
    haze.material.color.copy(hazeColor(world.appearance));
    haze.material.opacity = world.appearance ? 0.16 : 0.11;
  }

  // The Sun: small and far, but bright enough to bloom.
  const sun = new THREE.Mesh(new THREE.IcosahedronGeometry(EXTERIOR.sun.radius, 1), new THREE.MeshBasicMaterial({ color: new THREE.Color(5, 4.4, 3.4), toneMapped: false }));
  sun.name = 'exterior-sun';
  sun.position.fromArray(EXTERIOR.sun.position);
  const corona = new THREE.Mesh(new THREE.IcosahedronGeometry(EXTERIOR.sun.radius * 2.4, 2),
    new THREE.MeshBasicMaterial({ color: 0xfff0c8, transparent: true, opacity: 0.18, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
  sun.add(corona);
  scene.add(sun);
  aimLight();

  const gate = makeGate();
  gate.group.position.fromArray(EXTERIOR.gate.position);
  gate.group.scale.setScalar(EXTERIOR.gate.radius);
  gate.group.lookAt(new THREE.Vector3().fromArray(EXTERIOR.gate.position).add(new THREE.Vector3().fromArray(EXTERIOR.gate.facing)));
  gate.group.rotateZ(Math.PI / 8);
  scene.add(gate.group);

  const warp = makeWarp();
  scene.add(warp.mesh);
  let charge = 0, warpAmount = 0;
  return {
    setWorld,
    get worldKey() { return worldKey; },
    /** Gate charge 0..1: its field fills from the rim and its lamps flare. */
    setCharge(value) { charge = value; },
    /** Warp 0..1: the shell hides everything outside the ship at 1. */
    setWarp(value) { warpAmount = value; },
    /** Screen-space check for review: the world, gate and sun positions. */
    anchors: { world: worldGroup, gate: gate.group, sun },
    /** Review aid: move the world `[x, y, z, radius]`, the gate `[x, y, z, radius]` and the sun `[x, y, z]`. */
    place({ world, gate: g, sun: s } = {}) {
      if (world) { worldGroup.position.set(world[0], world[1], world[2]); worldGroup.scale.setScalar(world[3] / EXTERIOR.world.radius); }
      if (g) { gate.group.position.set(g[0], g[1], g[2]); gate.group.scale.setScalar(g[3]); }
      if (s) sun.position.set(s[0], s[1], s[2]);
      aimLight();
    },
    update(dt, t, motion) {
      gate.field.material.uniforms.uCharge.value = charge;
      gate.field.material.uniforms.uT.value = t;
      gate.glow.emissiveIntensity = 1.6 + charge * 3 + (motion ? 0.25 * Math.sin(t * 2.2) : 0);
      warp.mesh.visible = warpAmount > 0.001;
      warp.material.uniforms.uWarp.value = warpAmount;
      warp.material.uniforms.uT.value = t;
      warp.material.uniforms.uMotion.value = motion ? 1 : 0;
      if (worldMesh) worldMesh.rotation.y = worldMesh.userData.yaw + (motion ? 0.06 * Math.sin(t * 0.02) : 0); // a slow turn back and forth
    },
  };
}
