// The occupied world, the exterior Sun, and the warp shell that hides the world swap during travel.
import * as THREE from 'three';
import { hashString, hazeColor, planetGeometry, plutoGeometry } from './world-bodies.js';

/** World layout, in the menu scene's world space (ship at the origin, +Z ahead, Y up). */
export const EXTERIOR = {
  world: { position: [-137, -47, 798], radius: 260 },
  sun: { position: [-287, 419, 1080], radius: 15 },
  warpRadius: 330,
};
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
    home = !world.appearance;
    lastTitle = -1;
    if (!geometries.has(key)) geometries.set(key, world.appearance
      ? planetGeometry(EXTERIOR.world.radius, world.appearance, hashString(world.id), 4) : plutoGeometry(EXTERIOR.world.radius, 5));
    if (!worldMesh) { worldMesh = new THREE.Mesh(geometries.get(key), worldMaterial); worldMesh.name = 'exterior-world-body'; worldGroup.add(worldMesh); }
    else worldMesh.geometry = geometries.get(key);
    // Turn the world so its most recognisable side (Pluto's heart) faces the ship from below and ahead.
    worldMesh.rotation.set(0.02, world.appearance ? hashString(world.id) % 628 / 100 : Math.PI + 0.17, 0);
    worldMesh.userData.baseYaw = worldMesh.userData.yaw = worldMesh.rotation.y;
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

  const warp = makeWarp();
  scene.add(warp.mesh);
  let warpAmount = 0, home = true, customWorld = false;
  const titlePluto = new THREE.Vector3(-76, -74, -680);
  const titleCampaign = new THREE.Vector3(-101, 43, 135);
  const bridgeWorld = new THREE.Vector3().fromArray(EXTERIOR.world.position);
  const plutoPass = new THREE.Vector3(-1000, 40, 20);
  let lastTitle = -1;

  function stageWorld(title) {
    if (customWorld || title === lastTitle) return;
    lastTitle = title;
    if (home) {
      // Move around the ship's flank while the diving camera turns away from Pluto.
      const bridge = 1 - title;
      worldGroup.position.copy(titlePluto).multiplyScalar(title * title)
        .addScaledVector(plutoPass, 2 * title * bridge).addScaledVector(bridgeWorld, bridge * bridge);
    } else worldGroup.position.copy(bridgeWorld).lerp(titleCampaign, title);
    worldGroup.scale.setScalar(THREE.MathUtils.lerp(1, home ? 1 : 0.37, title));
    if (worldMesh) worldMesh.userData.yaw = home ? Math.PI + 0.17 - Math.PI * title : worldMesh.userData.baseYaw;
    aimLight();
  }
  return {
    setWorld,
    get worldKey() { return worldKey; },
    /** Warp 0..1: the shell hides everything outside the ship at 1. */
    setWarp(value) { warpAmount = value; },
    /** Review aid: override the exterior framing for a capture. */
    place({ world, sun: s } = {}) {
      if (world) {
        customWorld = true;
        worldGroup.position.set(world[0], world[1], world[2]);
        worldGroup.scale.setScalar(world[3] / EXTERIOR.world.radius);
      }
      if (s) sun.position.set(s[0], s[1], s[2]);
      aimLight();
    },
    update(t, motion, title) {
      stageWorld(title);
      warp.mesh.visible = warpAmount > 0.001;
      warp.material.uniforms.uWarp.value = warpAmount;
      warp.material.uniforms.uT.value = t;
      warp.material.uniforms.uMotion.value = motion ? 1 : 0;
      if (worldMesh) worldMesh.rotation.y = worldMesh.userData.yaw + (motion ? 0.06 * Math.sin(t * 0.02) : 0); // a slow turn back and forth
    },
  };
}
