// The hyperspace jump: a black / deep-blue / purple vortex swirls open in front of the ship, spreads over the whole
// view, green lightning crackles through it, then it blows open onto the new world.
//
// One full-screen ShaderPass in screen space (so it works wherever the camera looks). It belongs right after the
// RenderPass and before the bloom: the bolts and the exit shock ring go above 1 so they bloom, while the vortex itself
// stays very dark (the pipeline is linear HDR until the OutputPass tone maps it).
//
// Timing: the jump timeline (`t`, seconds) has three stages. The vortex covers the screen completely (opaque) from
// 0.9 × warpIn through warpIn + hold, so the world can be swapped at the peak (t = warpIn) unseen. The hold may be
// stretched by freezing `t`; the covered look animates from the free-running `time`, so it keeps moving meanwhile.
import * as THREE from 'three';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';

const clamp01 = (x) => Math.min(1, Math.max(0, x));
const smooth = (x) => { const k = clamp01(x); return k * k * (3 - 2 * k); };

/** Fraction of warpIn by which the screen is fully covered. */
const COVER_AT = 0.9;

/**
 * The effect's levels at timeline time `t` (pure; no DOM or WebGL).
 * - open: 0..1 growth of the vortex disc (1 = past the farthest corner), reached at 0.9 × warpIn.
 * - covered: 0..1 opacity of a full-screen cover; exactly 1 from 0.9 × warpIn through warpIn + hold.
 * - burst: 0..1 progress of the exit (0 until warpIn + hold, 1 at the end).
 * - bolts: 0..1 lightning strength (0 when reduced).
 */
export function vortexLevels(t, stages, reduced) {
  const { warpIn, hold, warpOut } = stages;
  const coverAt = COVER_AT * warpIn, exitAt = warpIn + hold, end = exitAt + warpOut;
  if (!(t > 0)) return { open: 0, covered: 0, burst: 0, bolts: 0 };
  if (t >= end) return { open: 1, covered: 0, burst: 1, bolts: 0 };
  const burst = t <= exitAt ? 0 : clamp01((t - exitAt) / warpOut);
  if (reduced) {
    // A plain dark fade: in over warpIn (full by 0.9 × warpIn), held, out over warpOut.
    const covered = t >= coverAt ? 1 - burst : smooth(t / coverAt);
    return { open: covered, covered, burst, bolts: 0 };
  }
  const open = t >= coverAt ? 1 : smooth(t / coverAt);
  // The full cover fades in over the last stretch of the disc's growth, as a guarantee behind the disc.
  const covered = t >= coverAt ? (burst > 0 ? 1 - burst : 1) : smooth((t - 0.75 * warpIn) / (coverAt - 0.75 * warpIn));
  // Bolts from mid warpIn, full at the cover, tapering out over the first 60% of the exit.
  const boltsIn = t >= coverAt ? 1 : smooth((t - 0.5 * warpIn) / (coverAt - 0.5 * warpIn));
  const bolts = boltsIn * (1 - smooth(burst / 0.6));
  return { open, covered, burst, bolts };
}

const vertexShader = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;

const fragmentShader = `
  uniform sampler2D tDiffuse;
  uniform float uTime, uAspect, uOpen, uCovered, uBurst, uBolts, uReduced, uSeed, uFlicker, uFlash;
  uniform vec2 uCenter;
  varying vec2 vUv;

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
  mat2 rot(float a) { float c = cos(a), s = sin(a); return mat2(c, s, -s, c); }
  float segDist(vec2 p, vec2 a, vec2 b) {
    vec2 pa = p - a, ba = b - a;
    float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-6), 0.0, 1.0);
    return length(pa - ba * h);
  }
  // Distance to one jagged bolt (a 6-segment zig-zag plus a 2-segment branch) for bolt index k.
  float boltDist(vec2 p, float k, float maxR) {
    float s = uSeed + k * 17.31;
    float a0 = hash12(vec2(s, 1.0)) * 6.2832;
    float r0 = 0.03 + 0.22 * hash12(vec2(s, 2.0));
    float a1 = a0 + (hash12(vec2(s, 3.0)) - 0.5) * 2.4;
    float r1 = (0.45 + 0.6 * hash12(vec2(s, 4.0))) * maxR;
    vec2 A = r0 * vec2(cos(a0), sin(a0)), B = r1 * vec2(cos(a1), sin(a1));
    vec2 dir = B - A, nrm = normalize(vec2(-dir.y, dir.x));
    float len = length(dir);
    float d = 1e3;
    vec2 prev = A, branchAt = A;
    for (int i = 1; i <= 6; i++) {
      float fi = float(i);
      float f = fi / 6.0;
      // Big zig-zag per seed, plus a small crackle that changes every flicker step.
      float off = (hash12(vec2(s, 10.0 + fi)) - 0.5) * 0.22 * len + (hash12(vec2(s + uFlicker, 20.0 + fi)) - 0.5) * 0.03 * len;
      vec2 q = i == 6 ? B : A + dir * f + nrm * off * (1.0 - f * 0.3);
      d = min(d, segDist(p, prev, q));
      if (i == 3) branchAt = q;
      prev = q;
    }
    float ba = (hash12(vec2(s, 30.0)) - 0.5) * 1.8;
    vec2 bdir = rot(ba) * dir * 0.35;
    vec2 bmid = branchAt + bdir * 0.5 + nrm * (hash12(vec2(s, 31.0)) - 0.5) * 0.08 * len;
    d = min(d, segDist(p, branchAt, bmid));
    d = min(d, segDist(p, bmid, branchAt + bdir));
    return d;
  }

  void main() {
    vec2 p = (vUv - uCenter) * vec2(uAspect, 1.0);
    float r = length(p);
    vec2 farv = max(uCenter, 1.0 - uCenter) * vec2(uAspect, 1.0);
    float maxR = length(farv);
    vec4 base = texture2D(tDiffuse, vUv);

    if (uReduced > 0.5) {
      gl_FragColor = vec4(mix(base.rgb, vec3(0.004, 0.006, 0.02), uCovered), base.a);
      return;
    }

    // Ragged, swirling edge noise (sampled on the rotating direction, so it has no seam).
    vec2 dirv = r > 1e-4 ? p / r : vec2(1.0, 0.0);
    float edgeN = fbm3(rot(uTime * 1.3) * dirv * 2.2 + vec2(uTime * 0.4, -uTime * 0.25)) - 0.5;

    // Opening disc of vortex.
    float R = uOpen * (maxR + 0.3);
    float rr = r + edgeN * 0.15 * min(1.0, R * 4.0);
    float inside = (1.0 - smoothstep(R - 0.04, R + 0.02, rr)) * step(1e-4, uOpen);

    // Exit hole: snaps outward fast from the centre, revealing the new world.
    float hk = 1.0 - pow(1.0 - uBurst, 3.0);
    float H = hk * (maxR + 0.35);
    float rh = r + edgeN * 0.1 * min(1.0, H * 4.0);
    float hole = (1.0 - smoothstep(H - 0.05, H, rh)) * step(1e-4, uBurst);

    float mask = max(inside, uCovered) * (1.0 - hole);

    // Pull the scene into a slight swirl near the advancing edge.
    float nearEdge = exp(-abs(rr - R) * 9.0) * (1.0 - uCovered) * step(1e-4, uOpen);
    vec2 tang = vec2(-dirv.y, dirv.x) / vec2(uAspect, 1.0);
    vec3 scene = texture2D(tDiffuse, vUv + tang * 0.02 * nearEdge - (p / vec2(uAspect, 1.0)) * 0.03 * nearEdge).rgb;
    scene = mix(base.rgb, scene, step(1e-4, nearEdge));

    // The vortex: swirl gets tighter towards the eye; colours black -> deep blue -> purple.
    float twist = 2.2 / (r * 3.0 + 0.35) + uTime * 0.7;
    vec2 sp = rot(twist) * p;
    float n = fbm4(sp * 3.2 + vec2(0.0, uTime * 0.15));
    float a = atan(p.y, p.x);
    float arms = 0.5 + 0.5 * sin(a * 3.0 + log(r + 0.02) * 5.0 - uTime * 2.5 + n * 4.0);
    vec3 col = mix(vec3(0.0), vec3(0.006, 0.012, 0.06), smoothstep(0.25, 0.6, n));
    col = mix(col, vec3(0.07, 0.015, 0.12), smoothstep(0.5, 0.85, n) * (0.4 + 0.6 * arms));
    col += vec3(0.03, 0.01, 0.06) * arms * smoothstep(0.55, 0.8, n);
    col *= smoothstep(0.02, 0.3, r); // a black eye
    // Purple lit by the lightning flash.
    col += vec3(0.05, 0.1, 0.012) * uFlash * (0.4 + n);

    // Green lightning: 2-4 bolts per seed.
    float count = 2.0 + floor(hash12(vec2(uSeed, 99.0)) * 3.0);
    float core = 0.0, glow = 0.0;
    if (uBolts > 0.001) {
      for (int i = 0; i < 4; i++) {
        float fi = float(i);
        if (fi < count) {
          float d = boltDist(p, fi, maxR);
          float w = 0.6 + 0.4 * hash12(vec2(uSeed + uFlicker, fi));
          core += w * (1.0 - smoothstep(0.0015, 0.005, d));
          glow += w * exp(-d * 45.0);
        }
      }
    }
    vec3 lime = vec3(0.72, 1.0, 0.10);
    vec3 bolt = (mix(lime, vec3(0.92, 1.0, 0.75), 0.35) * 3.0 * min(core, 1.5) + lime * 0.35 * glow) * uBolts;

    vec3 vortex = col + bolt;
    vec3 outc = mix(scene, vortex, mask);

    // Glowing purple rim where the vortex meets the scene, and the green-white shock ring on the exit hole.
    float rim = exp(-abs(rr - R) * 28.0) * step(1e-4, uOpen) * (1.0 - uCovered);
    outc += vec3(0.35, 0.08, 0.6) * rim * 0.9;
    float ring = exp(-abs(rh - H) * 30.0) * step(1e-4, uBurst) * (1.0 - uBurst);
    outc += vec3(0.85, 1.0, 0.6) * ring * 3.5;
    // Whole-screen green flash when a bolt appears.
    outc += vec3(0.1, 0.18, 0.02) * uFlash * mask;

    // Safety: nothing left at the very end of the exit.
    float fade = 1.0 - smoothstep(0.9, 1.0, uBurst);
    gl_FragColor = vec4(mix(base.rgb, outc, fade), base.a);
  }`;

/** The jump vortex pass and its driver. Insert `pass` after the RenderPass, before the bloom. */
export function createJumpVortex() {
  const pass = new ShaderPass({
    uniforms: {
      tDiffuse: { value: null },
      uTime: { value: 0 },
      uCenter: { value: new THREE.Vector2(0.5, 0.5) },
      uAspect: { value: 1 },
      uOpen: { value: 0 },
      uCovered: { value: 0 },
      uBurst: { value: 0 },
      uBolts: { value: 0 },
      uReduced: { value: 0 },
      uSeed: { value: 0 },
      uFlicker: { value: 0 },
      uFlash: { value: 0 },
    },
    vertexShader,
    fragmentShader,
  });
  pass.enabled = false;
  const u = pass.uniforms;
  // Lightning re-seeds at irregular 80-200 ms intervals of the free-running time.
  let seedAt = -Infinity, nextSeedAt = -Infinity, seed = 0, flashPeak = 0;
  const hash = (x) => { const s = Math.sin(x * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };

  function update(state) {
    pass.enabled = !!state.active;
    if (!state.active) { seedAt = nextSeedAt = -Infinity; return; }
    const levels = vortexLevels(state.t, state.stages, state.reduced);
    const time = state.time % 600; // keep shader time small for float precision
    if (time >= nextSeedAt || time < seedAt) {
      seed = Math.floor(hash(time + seed) * 997) + 1;
      seedAt = time;
      nextSeedAt = time + 0.08 + 0.12 * hash(seed * 0.37);
      flashPeak = 0.5 + 0.5 * hash(seed * 1.91);
    }
    const flash = state.reduced ? 0 : flashPeak * Math.exp(-(time - seedAt) * 22) * levels.bolts;
    u.uTime.value = time;
    u.uCenter.value.set(state.center.x, state.center.y);
    u.uAspect.value = state.aspect;
    u.uOpen.value = levels.open;
    u.uCovered.value = levels.covered;
    u.uBurst.value = levels.burst;
    u.uBolts.value = levels.bolts;
    u.uReduced.value = state.reduced ? 1 : 0;
    u.uSeed.value = seed;
    u.uFlicker.value = Math.floor(time * 30) % 61;
    u.uFlash.value = flash;
  }

  return { pass, update, dispose() { pass.dispose(); } };
}
