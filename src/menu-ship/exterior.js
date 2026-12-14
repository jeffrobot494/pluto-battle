// The occupied world, the exterior Sun, and the warp shell that hides the world swap during travel.
import * as THREE from 'three';
import { WORLD_LOOK_BY_ID, hashString, hazeColor, planetGeometry, plutoGeometry, plutoMoonGeometry } from './world-bodies.js';
import { plutoLightning } from './pluto-storm.js';

/** World layout, in the menu scene's world space (ship at the origin, +Z ahead, Y up). */
export const EXTERIOR = {
  world: { position: [-137, -47, 798], radius: 260 },
  sun: { position: [-287, 419, 1080], radius: 15 },
  warpRadius: 330,
};
function makeWarp() {
  // The wormhole (jump-vortex.js): a shell round the ship, inside the hull's lights and the room, outside everything else.
  // Opaque at its peak. Streaks run along the ship's heading (+Z) and turn round it, past every window; the light at the
  // end of the tunnel is ahead.
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide, transparent: true, depthWrite: false, toneMapped: false,
    uniforms: { uWarp: { value: 0 }, uPhase: { value: 0 }, uSpin: { value: 0 }, uSpeed: { value: 1 } },
    vertexShader: 'varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `uniform float uWarp; uniform float uPhase; uniform float uSpin; uniform float uSpeed; varying vec3 vDir;
      float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      void main(){
        // Angle around the heading picks a lane (the lanes turn: the tunnel swirls), distance along it scrolls.
        float around = atan(vDir.y, vDir.x) / 6.2832 + 0.5 + uSpin;
        float lane = floor(fract(around) * 240.0);
        float along = vDir.z * 3.0 - uPhase + hash(vec2(lane, 1.0)) * 7.0;
        float len = clamp(0.3 + 0.15 * uSpeed, 0.3, 0.9); // the faster, the longer the streaks
        float streak = smoothstep(1.0 - len, 1.0, fract(along)) * step(0.45, hash(vec2(lane, floor(along))));
        float ahead = smoothstep(-0.2, 1.0, vDir.z);
        vec3 base = mix(vec3(0.004, 0.008, 0.04), vec3(0.07, 0.015, 0.12), ahead) * (0.7 + 0.6 * hash(vec2(lane, 3.0)));
        vec3 tint = hash(vec2(lane, 5.0)) > 0.55 ? vec3(0.55, 0.2, 1.0) : vec3(0.7, 1.0, 0.25);
        vec3 col = base + tint * streak * (0.5 + 1.4 * ahead);
        col += vec3(0.9, 1.0, 0.8) * pow(max(vDir.z, 0.0), 24.0 / uSpeed) * 1.6 * uSpeed; // the light at the end
        gl_FragColor = vec4(col, smoothstep(0.0, 0.8, uWarp));
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(EXTERIOR.warpRadius, 48, 24), material);
  mesh.name = 'warp-shell';
  mesh.renderOrder = -2; // after the opaque world, before the jump's vortex disc and the room's transparent holograms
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
    uniforms: { uLight: { value: new THREE.Vector3(0, 1, 0) }, uPluto: { value: 0 } },
    vertexShader: `varying vec3 vColor; varying vec3 vWorld; varying vec3 vNormalW;
      void main(){ vColor = color; vec4 w = modelMatrix * vec4(position, 1.0); vWorld = w.xyz; vNormalW = normalize(mat3(modelMatrix) * position);
        gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: `uniform vec3 uLight; uniform float uPluto; varying vec3 vColor; varying vec3 vWorld; varying vec3 vNormalW;
      void main(){
        vec3 n = normalize(cross(dFdx(vWorld), dFdy(vWorld)));
        float lit = max(dot(n, uLight), 0.0);
        vec3 radial = normalize(vNormalW);
        float edge = 1.0 - max(dot(radial, normalize(cameraPosition - vWorld)), 0.0);
        if (uPluto > 0.5) {
          float sunward = 0.35 + max(dot(radial, uLight), 0.0) * 0.65;
          vec3 storm = vColor * (0.33 + 0.60 * lit) + vec3(0.055, 0.19, 0.52) * pow(edge, 13.0) * sunward;
          gl_FragColor = vec4(storm, 1.0);
        } else {
          vec3 campaign = vColor * (0.1 + 0.78 * lit) + vec3(0.35, 0.45, 0.8) * pow(edge, 3.0) * 0.35;
          gl_FragColor = vec4(campaign, 1.0);
        }
      }`,
  });
  function aimLight() {
    const at = worldGroup.position, toSun = sun.position.clone().sub(at).normalize(), toShip = at.clone().negate().normalize();
    worldMaterial.uniforms.uLight.value.copy(toSun.multiplyScalar(0.5).addScaledVector(toShip, 0.8).add(new THREE.Vector3(0, 0.3, 0)).normalize());
  }
  const haze = new THREE.Mesh(new THREE.SphereGeometry(EXTERIOR.world.radius * 1.035, 48, 24),
    new THREE.MeshBasicMaterial({ color: 0x8fb4ff, transparent: true, opacity: 0.16, side: THREE.BackSide, depthWrite: false }));
  worldGroup.add(haze);

  // These accents share Pluto's pose during the title dive and disappear together at the warp's world swap.
  const pluto = new THREE.Group();
  pluto.name = 'pluto-features';
  const radius = EXTERIOR.world.radius;
  const moon = new THREE.Mesh(plutoMoonGeometry(radius * 0.077), worldMaterial);
  moon.name = 'pluto-moon';
  moon.position.set(0.78, 0.82, -0.10).multiplyScalar(radius);
  pluto.add(moon, plutoLightning(radius));

  let worldMesh = null, worldKey = '';
  const geometries = new Map();
  /** `world`: `{ id: 'pluto' }` or `{ id, appearance: { ground, rock, sky } }`. */
  function setWorld(world) {
    if (world.appearance && WORLD_LOOK_BY_ID[world.id]) world = { ...world, appearance: WORLD_LOOK_BY_ID[world.id] };
    const key = world.appearance ? `${world.id}:${JSON.stringify(world.appearance)}` : world.id;
    if (key === worldKey) return;
    worldKey = key;
    home = !world.appearance;
    lastTitle = -1;
    if (!geometries.has(key)) geometries.set(key, world.appearance
      ? planetGeometry(radius, world.appearance, hashString(world.id), world.appearance.style ? 24 : 4) : plutoGeometry(radius, 10));
    if (!worldMesh) {
      worldMesh = new THREE.Mesh(geometries.get(key), worldMaterial);
      worldMesh.name = 'exterior-world-body';
      worldMesh.add(pluto);
      worldGroup.add(worldMesh);
    } else worldMesh.geometry = geometries.get(key);
    // Face Pluto's storm eye toward the ship in both staged poses.
    worldMesh.rotation.set(0.02, world.appearance ? hashString(world.id) % 628 / 100 : Math.PI + 0.17, 0);
    worldMesh.userData.baseYaw = worldMesh.userData.yaw = worldMesh.rotation.y;
    pluto.visible = home;
    worldMaterial.uniforms.uPluto.value = home ? 1 : 0;
    haze.material.color.copy(hazeColor(world.appearance));
    haze.scale.setScalar(home ? 1.010 / 1.035 : 1);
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
  let warpAmount = 0, warpSpeed = 1, warpPhase = 0, warpSpin = 0, lastT = 0, home = true, customWorld = false;
  const titlePluto = new THREE.Vector3(-104, -87, -680);
  const titleCampaign = new THREE.Vector3(-101, 43, 135);
  const bridgeWorld = new THREE.Vector3().fromArray(EXTERIOR.world.position);
  const plutoPass = new THREE.Vector3(-1000, 40, 20);
  let lastTitle = -1, lastTitleDrop = 0;

  function stageWorld(title, titleDrop) {
    if (customWorld || (title === lastTitle && titleDrop === lastTitleDrop)) return;
    lastTitle = title;
    lastTitleDrop = titleDrop;
    if (home) {
      // Move around the ship's flank while the diving camera turns away from Pluto.
      const bridge = 1 - title;
      worldGroup.position.copy(titlePluto).multiplyScalar(title * title)
        .addScaledVector(plutoPass, 2 * title * bridge).addScaledVector(bridgeWorld, bridge * bridge);
      worldGroup.position.y -= titleDrop * title * title;
    } else worldGroup.position.copy(bridgeWorld).lerp(titleCampaign, title);
    worldGroup.scale.setScalar(THREE.MathUtils.lerp(1, home ? 0.93 : 0.37, title));
    if (worldMesh) worldMesh.userData.yaw = home ? Math.PI + 0.17 - Math.PI * title : worldMesh.userData.baseYaw;
    aimLight();
  }
  return {
    setWorld,
    get worldKey() { return worldKey; },
    /** Warp 0..1: the wormhole shell hides everything outside the ship at 1. `speed` (1 and up) runs its streaks faster. */
    setWarp(value, speed = 1) { warpAmount = value; warpSpeed = speed; },
    /** Turn the tunnel so its light at the end (the shell's +Z) sits where the ray `from` -> `through` meets the shell. */
    aimWarp(from, through) {
      const o = warp.mesh.position, d = through.clone().sub(from).normalize(), f = from.clone().sub(o);
      const b = f.dot(d), c = f.lengthSq() - EXTERIOR.warpRadius ** 2;
      const hit = from.clone().addScaledVector(d, -b + Math.sqrt(Math.max(0, b * b - c))).sub(o).normalize();
      warp.mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), hit);
    },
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
    update(t, motion, title, titleDrop = 0) {
      stageWorld(title, titleDrop);
      const dt = Math.min(0.1, Math.max(0, t - lastT));
      lastT = t;
      warp.mesh.visible = warpAmount > 0.001;
      // Inside the closed wormhole nothing outside shows (the Sun's corona and the world's haze would draw over it).
      sun.visible = worldGroup.visible = warpAmount < 0.99;
      if (warp.mesh.visible) { warpPhase = (warpPhase + dt * 2.6 * warpSpeed * (motion ? 1 : 0)) % 1000; warpSpin = (warpSpin + dt * 0.06 * warpSpeed) % 1; }
      warp.material.uniforms.uWarp.value = warpAmount;
      warp.material.uniforms.uPhase.value = warpPhase;
      warp.material.uniforms.uSpin.value = warpSpin;
      warp.material.uniforms.uSpeed.value = warpSpeed;
      if (worldMesh) worldMesh.rotation.y = worldMesh.userData.yaw + (motion ? 0.06 * Math.sin(t * 0.02) : 0); // a slow turn back and forth
    },
  };
}
