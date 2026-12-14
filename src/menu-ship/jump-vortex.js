// The hyperspace jump, seen from inside the command room: the effect happens OUTSIDE the ship, through the windows and
// over the open roof, and the room stays in front of it.
//
// 1. open: ahead of the ship a vortex swirls open in space: a black / deep-blue / purple disc with a glowing purple rim
//    and green lightning. It grows from a point until it fills the view: the ship is flying into it.
// 2. tunnel: the ship runs down the wormhole. The shell round the ship (exterior.js setWarp) streaks past every window,
//    with the light at the end of the tunnel ahead.
// 3. punch: the streaks speed up, the lens stretches wide and the light at the end floods the view (a white-out).
//    At its peak the world outside and the table change unseen.
// 4. out: the white clears onto the new world, a shock ring blows outward past the windows, the lens snaps back with a
//    jolt and the stretch relaxes: the ship has come out the other side.
//
// The disc and the ring are meshes in the scene (so the room's walls and window frames stand in front of them). The
// white-out and the stretch are one screen pass after the RenderPass and before the bloom (the pipeline is linear HDR
// until the OutputPass tone maps it, so the flash and the ring bloom).
// Reduced motion: no vortex, no tunnel, no stretch; a plain dark fade over the same peak.
import * as THREE from 'three';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';

const clamp01 = (x) => Math.min(1, Math.max(0, x));
const smooth = (x) => { const k = clamp01(x); return k * k * (3 - 2 * k); };

/** Seconds per stage. The peak (full white-out, the swap) is at open + tunnel + punch. */
export const JUMP_STAGES = {
  normal: { open: 1.5, tunnel: 0.9, punch: 0.3, out: 1.3 },
  quick: { open: 0.5, tunnel: 0.25, punch: 0.15, out: 0.55 },
  reduced: { open: 0.25, tunnel: 0, punch: 0, out: 0.3 },
};
export const jumpPeak = (stages) => stages.open + stages.tunnel + stages.punch;
export const jumpEnd = (stages) => jumpPeak(stages) + stages.out;

const NONE = { mouth: 0, mouthFade: 0, tunnel: 0, speed: 1, bolts: 0, flash: 0, stretch: 0, fov: 0, shake: 0, ring: 0, glow: 0, exit: 0 };

/**
 * The effect's levels at timeline time `t` (seconds; pure, no DOM or WebGL).
 * - mouth: 0..1 radius of the vortex disc ahead (1 = fills the view); mouthFade: 0..1 its opacity.
 * - tunnel: 0..1 opacity of the wormhole shell round the ship (1 from the end of `open` to the peak); speed: >= 1.
 * - bolts: 0..1 lightning strength. glow: 0..1 the vortex's light on the room.
 * - flash: 0..1 white-out (dark fade when reduced); exactly 1 at the peak. stretch: 0..1 radial stretch of the view.
 * - fov: degrees added to the lens. shake: 0..1 camera jolt. ring: 0..1 progress of the exit shock ring (0 = none).
 * - exit: 0..1 progress after the peak.
 */
export function jumpLevels(t, stages, reduced) {
  const { open, tunnel, punch, out } = stages;
  const tunnelAt = open, punchAt = open + tunnel, peak = punchAt + punch, end = peak + out;
  if (!(t > 0)) return { ...NONE };
  if (t >= end) return { ...NONE, exit: 1 };
  const exit = t <= peak ? 0 : clamp01((t - peak) / out);
  if (reduced) {
    const flash = t <= peak ? smooth(t / peak) : 1 - smooth(exit);
    return { ...NONE, flash, exit };
  }
  if (t <= peak) {
    const grow = clamp01(t / open);
    const mouth = grow * grow; // slow at first, then rushing at the ship
    const mouthFade = 1 - smooth((t - tunnelAt) / Math.max(0.05, 0.4 * tunnel + 0.05));
    const tunnelLevel = smooth((t - 0.72 * open) / (0.28 * open));
    const pk = punch > 0 ? clamp01((t - punchAt) / punch) : t >= punchAt ? 1 : 0;
    const bolts = smooth((t - 0.25 * open) / (0.45 * open)) * (1 - 0.5 * pk);
    const flash = t >= peak ? 1 : pk * pk;
    const fov = 5 * smooth(t / open) + 3 * smooth((t - tunnelAt) / Math.max(tunnel, 0.05)) + 16 * smooth(pk);
    const shake = 0.25 * smooth((t - 0.6 * open) / (0.4 * open)) + 0.75 * pk;
    const glow = Math.max(smooth(t / open), tunnelLevel);
    return { mouth, mouthFade, tunnel: tunnelLevel, speed: 1 + 3 * pk * pk, bolts, flash, stretch: smooth(pk), fov, shake, ring: 0, glow, exit: 0 };
  }
  // Out the other side: the white clears fast, the lens recoils past normal and settles, the ring blows outward.
  const flash = 1 - smooth(exit / 0.45);
  const recoil = -7 * Math.exp(-4.5 * exit) * Math.cos(exit * 11) * (1 - exit);
  return { ...NONE, flash, stretch: 1 - smooth(exit / 0.55), fov: recoil, shake: Math.exp(-6 * exit) * (1 - exit), ring: exit,
    glow: 0.6 * (1 - smooth(exit / 0.4)), exit };
}

// --- The vortex disc ahead of the ship ---------------------------------------------------------------------------
const NOISE = `
  float hash12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash12(i), hash12(i + vec2(1.0, 0.0)), u.x), mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), u.x), u.y);
  }
  float fbm4(vec2 p) {
    float s = 0.0, a = 0.5;
    for (int i = 0; i < 4; i++) { s += a * noise(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p + 7.3; a *= 0.5; }
    return s / 0.9375;
  }
  float fbm3(vec2 p) {
    float s = 0.0, a = 0.5;
    for (int i = 0; i < 3; i++) { s += a * noise(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p + 3.1; a *= 0.5; }
    return s / 0.875;
  }
  mat2 rot(float a) { float c = cos(a), s = sin(a); return mat2(c, s, -s, c); }`;

const planeVertex = `varying vec2 vP; void main(){ vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;

const mouthFragment = `
  uniform float uTime, uOpen, uFade, uBolts, uSeed, uFlicker, uFlash;
  varying vec2 vP;
  ${NOISE}
  float segDist(vec2 p, vec2 a, vec2 b) {
    vec2 pa = p - a, ba = b - a;
    float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-6), 0.0, 1.0);
    return length(pa - ba * h);
  }
  // Distance to one jagged bolt (a 6-segment zig-zag plus a 2-segment branch) for bolt index k.
  float boltDist(vec2 p, float k) {
    float s = uSeed + k * 17.31;
    float a0 = hash12(vec2(s, 1.0)) * 6.2832;
    float r0 = 0.03 + 0.2 * hash12(vec2(s, 2.0));
    float a1 = a0 + (hash12(vec2(s, 3.0)) - 0.5) * 2.4;
    float r1 = 0.45 + 0.5 * hash12(vec2(s, 4.0));
    vec2 A = r0 * vec2(cos(a0), sin(a0)), B = r1 * vec2(cos(a1), sin(a1));
    vec2 dir = B - A, nrm = normalize(vec2(-dir.y, dir.x));
    float len = length(dir);
    float d = 1e3;
    vec2 prev = A, branchAt = A;
    for (int i = 1; i <= 6; i++) {
      float fi = float(i), f = fi / 6.0;
      float off = (hash12(vec2(s, 10.0 + fi)) - 0.5) * 0.22 * len + (hash12(vec2(s + uFlicker, 20.0 + fi)) - 0.5) * 0.03 * len;
      vec2 q = i == 6 ? B : A + dir * f + nrm * off * (1.0 - f * 0.3);
      d = min(d, segDist(p, prev, q));
      if (i == 3) branchAt = q;
      prev = q;
    }
    vec2 bdir = rot((hash12(vec2(s, 30.0)) - 0.5) * 1.8) * dir * 0.35;
    vec2 bmid = branchAt + bdir * 0.5 + nrm * (hash12(vec2(s, 31.0)) - 0.5) * 0.08 * len;
    d = min(d, segDist(p, branchAt, bmid));
    d = min(d, segDist(p, bmid, branchAt + bdir));
    return d;
  }
  void main() {
    float R = max(uOpen, 1e-4);
    float r = length(vP);
    vec2 dirv = r > 1e-4 ? vP / r : vec2(1.0, 0.0);
    // Ragged, swirling edge (sampled on the rotating direction, so it has no seam).
    float edgeN = fbm3(rot(uTime * 1.3) * dirv * 2.2 + vec2(uTime * 0.4, -uTime * 0.25)) - 0.5;
    float rr = r + edgeN * 0.16 * R;
    float inside = 1.0 - smoothstep(R * 0.96, R * 1.01, rr);
    float rim = exp(-abs(rr - R) / (0.025 * R + 0.002));
    // The swirl is drawn in the disc's own scale, so the whole vortex grows towards the ship as it opens.
    vec2 p = vP / R * 0.9;
    float pr = length(p);
    float twist = 2.2 / (pr * 3.0 + 0.35) + uTime * 0.9;
    float n = fbm4(rot(twist) * p * 3.2 + vec2(0.0, uTime * 0.15));
    float arms = 0.5 + 0.5 * sin(atan(p.y, p.x) * 3.0 + log(pr + 0.02) * 5.0 - uTime * 2.8 + n * 4.0);
    vec3 col = mix(vec3(0.0), vec3(0.008, 0.016, 0.075), smoothstep(0.25, 0.6, n));
    col = mix(col, vec3(0.09, 0.02, 0.16), smoothstep(0.5, 0.85, n) * (0.4 + 0.6 * arms));
    col += vec3(0.04, 0.012, 0.08) * arms * smoothstep(0.55, 0.8, n);
    col *= smoothstep(0.02, 0.3, pr); // a black eye
    col += vec3(0.05, 0.1, 0.012) * uFlash * (0.4 + n);
    // Green lightning: 2-4 bolts per seed.
    float count = 2.0 + floor(hash12(vec2(uSeed, 99.0)) * 3.0);
    float core = 0.0, glow = 0.0;
    if (uBolts > 0.001) {
      for (int i = 0; i < 4; i++) {
        float fi = float(i);
        if (fi < count) {
          float d = boltDist(p, fi);
          float w = 0.6 + 0.4 * hash12(vec2(uSeed + uFlicker, fi));
          core += w * (1.0 - smoothstep(0.002, 0.007, d));
          glow += w * exp(-d * 40.0);
        }
      }
    }
    vec3 lime = vec3(0.72, 1.0, 0.10);
    col += (mix(lime, vec3(0.92, 1.0, 0.75), 0.35) * 3.0 * min(core, 1.5) + lime * 0.35 * glow) * uBolts * inside;
    col += vec3(0.45, 0.1, 0.8) * rim * 1.4;
    float alpha = max(inside, rim * 0.85) * uFade;
    if (alpha < 0.003) discard;
    gl_FragColor = vec4(col, alpha);
  }`;

// --- The exit shock ring -----------------------------------------------------------------------------------------
const ringFragment = `
  uniform float uTime, uRing;
  varying vec2 vP;
  ${NOISE}
  void main() {
    float r = length(vP);
    vec2 dirv = r > 1e-4 ? vP / r : vec2(1.0, 0.0);
    float k = 1.0 - pow(1.0 - uRing, 2.5);
    float R = 0.04 + k * 1.1;
    float rr = r + (fbm3(dirv * 3.0 + uTime * 0.5) - 0.5) * 0.06 * R;
    float fade = 1.0 - smoothstep(0.35, 1.0, uRing);
    float ring = exp(-abs(rr - R) / (0.012 + 0.03 * R)) * fade;
    // Purple wisps left behind inside the ring, thinning as it spreads.
    float wisp = (1.0 - smoothstep(0.0, R, r)) * fbm3(vP * 4.0 + uTime * 0.6) * 0.5 * (1.0 - smoothstep(0.0, 0.6, uRing));
    vec3 col = vec3(0.85, 1.0, 0.6) * ring * 2.6 + vec3(0.35, 0.08, 0.6) * (wisp + ring * 0.6);
    if (max(col.r, max(col.g, col.b)) < 0.002) discard;
    gl_FragColor = vec4(col, 1.0);
  }`;

// --- The screen pass: white-out and stretch ----------------------------------------------------------------------
const passVertex = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const passFragment = `
  uniform sampler2D tDiffuse;
  uniform float uFlash, uStretch, uAspect, uReduced;
  uniform vec2 uCenter;
  varying vec2 vUv;
  void main() {
    vec4 base = texture2D(tDiffuse, vUv);
    if (uReduced > 0.5) { gl_FragColor = vec4(mix(base.rgb, vec3(0.004, 0.006, 0.02), uFlash), base.a); return; }
    vec2 d = vUv - uCenter;
    vec3 col = base.rgb;
    if (uStretch > 0.001) {
      // Radial streaks toward the centre with a chromatic split: the view smeared by the speed.
      vec3 acc = vec3(0.0);
      for (int i = 0; i < 12; i++) {
        float s = 1.0 - uStretch * 0.3 * float(i) / 11.0;
        acc.r += texture2D(tDiffuse, uCenter + d * s * (1.0 + 0.012 * uStretch)).r;
        acc.g += texture2D(tDiffuse, uCenter + d * s).g;
        acc.b += texture2D(tDiffuse, uCenter + d * s * (1.0 - 0.012 * uStretch)).b;
      }
      col = acc / 12.0;
    }
    // The light at the end of the tunnel: brightest in the centre, and the last to clear is the rim of the view.
    float edge = length(d * vec2(uAspect, 1.0)) / length(vec2(uAspect, 1.0) * 0.5);
    float amount = clamp(uFlash * (1.0 + (1.0 - uFlash) * (edge - 0.6) * 0.8), 0.0, 1.0);
    vec3 white = mix(vec3(0.8, 1.0, 0.65), vec3(1.0), 0.5) * (1.6 - 0.5 * edge);
    gl_FragColor = vec4(mix(col, white, amount), base.a);
  }`;

/**
 * The jump effect: `group` goes in the scene (the disc and the ring, outside the ship), `pass` after the RenderPass and
 * before the bloom. Call `place(camera)` once the camera faces the windows, then `update(state)` each frame.
 */
export function createJumpVortex() {
  const mouthMaterial = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uOpen: { value: 0 }, uFade: { value: 0 }, uBolts: { value: 0 }, uSeed: { value: 0 }, uFlicker: { value: 0 }, uFlash: { value: 0 } },
    vertexShader: planeVertex, fragmentShader: mouthFragment, transparent: true, depthWrite: true, toneMapped: false,
  });
  const ringMaterial = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uRing: { value: 0 } },
    vertexShader: planeVertex, fragmentShader: ringFragment, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
  });
  const plane = new THREE.PlaneGeometry(2, 2);
  const mouth = new THREE.Mesh(plane, mouthMaterial);
  const ring = new THREE.Mesh(plane, ringMaterial);
  mouth.name = 'jump-vortex'; ring.name = 'jump-ring';
  // After the opaque world and the wormhole shell (renderOrder -2), before the room's transparent glass and holograms.
  mouth.renderOrder = ring.renderOrder = -1;
  mouth.frustumCulled = ring.frustumCulled = false;
  mouth.visible = ring.visible = false;
  const group = new THREE.Group();
  group.name = 'jump-effect';
  group.add(mouth, ring);

  const pass = new ShaderPass({
    uniforms: { tDiffuse: { value: null }, uFlash: { value: 0 }, uStretch: { value: 0 }, uAspect: { value: 1 }, uReduced: { value: 0 }, uCenter: { value: new THREE.Vector2(0.5, 0.5) } },
    vertexShader: passVertex, fragmentShader: passFragment,
  });
  pass.enabled = false;

  const DISTANCE = 90; // metres ahead of the camera: well beyond the windows
  const RAISE = 0.18; // NDC: the vortex opens a little above the middle of the view, over the window band
  const ndc = new THREE.Vector3(), centre = new THREE.Vector3(), axisFrom = new THREE.Vector3(), screen = new THREE.Vector3();
  /** Fix the disc and the ring ahead of the camera, facing it, big enough that the open disc fills the view. */
  function place(camera) {
    camera.updateMatrixWorld();
    ndc.set(0, RAISE, 0.5).unproject(camera).sub(camera.position).normalize();
    centre.copy(camera.position).addScaledVector(ndc, DISTANCE);
    const halfH = DISTANCE * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
    const reach = halfH * Math.hypot(camera.aspect, 1 + RAISE) * 1.5; // past the farthest corner, with the lens widened
    for (const mesh of [mouth, ring]) {
      mesh.position.copy(centre);
      mesh.quaternion.copy(camera.quaternion); // the plane's +Z (its face) towards the camera
      mesh.scale.setScalar(reach);
    }
    group.updateMatrixWorld(true);
    // Where the tunnel's light at the end must sit: the camera's ray through the vortex centre, hit on the warp shell.
    axisFrom.copy(camera.position);
  }

  // Lightning re-seeds at irregular 80-200 ms intervals of the free-running time.
  let seedAt = -Infinity, nextSeedAt = -Infinity, seed = 0, flashPeak = 0, flicker = 0;
  const hash = (x) => { const s = Math.sin(x * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };

  /** state: { active, levels (jumpLevels), time (free-running seconds), aspect, reduced, camera }. */
  function update(state) {
    const l = state.active ? state.levels : NONE;
    const time = state.time % 600; // keep shader time small for float precision
    if (time >= nextSeedAt || time < seedAt) {
      seed = Math.floor(hash(time + seed) * 997) + 1;
      seedAt = time;
      nextSeedAt = time + 0.08 + 0.12 * hash(seed * 0.37);
      flashPeak = 0.5 + 0.5 * hash(seed * 1.91);
    }
    flicker = state.reduced ? 0 : flashPeak * Math.exp(-(time - seedAt) * 22) * l.bolts;
    mouth.visible = !state.reduced && l.mouth > 0.0005 && l.mouthFade > 0.001;
    const mu = mouthMaterial.uniforms;
    mu.uTime.value = time; mu.uOpen.value = l.mouth; mu.uFade.value = l.mouthFade; mu.uBolts.value = l.bolts;
    mu.uSeed.value = seed; mu.uFlicker.value = Math.floor(time * 30) % 61; mu.uFlash.value = flicker;
    ring.visible = !state.reduced && l.ring > 0 && l.ring < 1;
    ringMaterial.uniforms.uTime.value = time; ringMaterial.uniforms.uRing.value = l.ring;
    pass.enabled = !!state.active && (l.flash > 0.0005 || l.stretch > 0.0005);
    const u = pass.uniforms;
    if (pass.enabled && state.camera) { // the stretch and the white-out radiate from the vortex centre, not the screen's
      screen.copy(centre).project(state.camera);
      u.uCenter.value.set(0.5 + 0.5 * screen.x, 0.5 + 0.5 * screen.y);
    }
    u.uFlash.value = l.flash; u.uStretch.value = state.reduced ? 0 : l.stretch; u.uAspect.value = state.aspect; u.uReduced.value = state.reduced ? 1 : 0;
  }

  return {
    group, pass, place, update,
    /** The vortex centre (world space) and the camera position it was placed from: aim the tunnel along this ray. */
    centre, axisFrom,
    /** The lightning's flash right now (0..1), for lighting the room. */
    get flicker() { return flicker; },
    dispose() { pass.dispose(); plane.dispose(); mouthMaterial.dispose(); ringMaterial.dispose(); },
  };
}
