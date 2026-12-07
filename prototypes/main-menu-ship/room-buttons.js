// Seven holographic button quads laid over the long orange plates on the projector base's sloped shoulder band.
//
// The plate layout comes from the projector piece (art/command-control-interior/pieces/projector, ccpr_plates_bronze):
// seven plates 0.74 x 0.218 m, centred 2.191 m from the projector axis and 0.77 m up, on a slope whose outward normal is
// (0.6 outward, 0.8 up). The eighth octagon side is the vent block, which has no long plate. Numbering runs round the base
// starting at the plate on the left as the default camera sees it, skipping the vent side.
//
// Each quad has the same hologram look as the planets (crawling scanlines, a sweeping bar, a rim glow, random flicker dips,
// occasional glitch slices) but runs on its own clock, so no two buttons flicker together.
import * as THREE from 'three';
import { fontReady } from './room-ticker.js';

// Angle round the projector axis (degrees, atan2(x, z)), in button order 1..7.
export const BUTTON_ANGLES = [90, 135, -135, -90, -45, 0, 45];
export const BUTTON_PLATE = { radius: 2.191, height: 0.77, outward: 0.6, up: 0.8, width: 0.74, tall: 0.218, lift: 0.012, grow: 0.10 }; // grow: extra height as a fraction of the plate, added on the top edge

const LIME = '#b8ff1a';
const FONT = (px) => `400 ${px}px "Zen Dots", "Orbitron", sans-serif`;
const reduceMotion = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;

function labelTexture(label) {
  const W = 740, H = Math.round(218 * (1 + BUTTON_PLATE.grow)); // 1 px = 1 mm
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d');
  // deep green tinted pane (hides the orange plate beneath), a bright square-cornered frame, and the label
  ctx.fillStyle = 'rgba(64,190,32,0.72)';
  ctx.beginPath(); frame(ctx, 6, 6, W - 12, H - 12, 0); ctx.fill();
  ctx.lineWidth = 6; ctx.lineJoin = 'miter'; ctx.strokeStyle = LIME; ctx.shadowColor = LIME; ctx.shadowBlur = 14;
  ctx.beginPath(); frame(ctx, 9, 9, W - 18, H - 18, 0); ctx.stroke();
  ctx.shadowBlur = 0;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  const px = 78;
  ctx.font = FONT(px);
  if (ctx.letterSpacing !== undefined) ctx.letterSpacing = `${px * 0.04}px`;
  ctx.save(); ctx.shadowColor = LIME; ctx.shadowBlur = px * 0.4; ctx.fillStyle = '#c8ff5a'; ctx.fillText(label, W / 2, H / 2 + px * 0.04); ctx.restore();
  ctx.fillStyle = '#f2ffc0'; ctx.fillText(label, W / 2, H / 2 + px * 0.04);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace; texture.anisotropy = 8;
  return texture;
}

function frame(ctx, x, y, w, h, c) { // rectangle with the four corners cut off
  ctx.moveTo(x + c, y); ctx.lineTo(x + w - c, y); ctx.lineTo(x + w, y + c); ctx.lineTo(x + w, y + h - c);
  ctx.lineTo(x + w - c, y + h); ctx.lineTo(x + c, y + h); ctx.lineTo(x, y + h - c); ctx.lineTo(x, y + c); ctx.closePath();
}

const clock = { uBtnT: { value: 0 }, uBtnMotion: { value: 1 } };

function holoQuadMaterial(map, phase, speed) {
  const own = { uBtnPhase: { value: phase }, uBtnSpeed: { value: speed }, uBtnLight: { value: 1 } };
  const mat = new THREE.MeshBasicMaterial({
    map, transparent: true, depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
    polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
  });
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, clock, own);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
uniform float uBtnT; uniform float uBtnMotion; uniform float uBtnPhase; uniform float uBtnSpeed; uniform float uBtnLight;
float btnHash(float n) { return fract(sin(n * 127.1) * 43758.5453); }`)
      .replace('#include <map_fragment>', `
{
  float t = (uBtnT * uBtnSpeed + uBtnPhase) * uBtnMotion + uBtnPhase * (1.0 - uBtnMotion);
  vec2 uv = vMapUv;
  float gStep = floor(t * 8.0);
  float glitch = step(0.965, btnHash(gStep * 0.7)) * uBtnMotion;
  float slice = step(0.0, sin(uv.y * 14.0 + gStep * 3.1));
  uv.x += glitch * slice * 0.035 * sin(uv.y * 60.0 + t * 50.0);
  vec4 texel = texture2D(map, uv);
  float lines = 0.5 + 0.5 * sin(uv.y * 150.0 - t * 5.0);
  float sweep = pow(max(0.0, 1.0 - abs(fract(uv.y * 0.9 - t * 0.28) - 0.5) * 2.0), 7.0);
  float edge = min(min(vMapUv.x, 1.0 - vMapUv.x) * 3.4, min(vMapUv.y, 1.0 - vMapUv.y));
  float rim = pow(1.0 - clamp(edge * 9.0, 0.0, 1.0), 2.0);
  float fl = (1.0 - 0.45 * step(0.93, btnHash(floor(t * 14.0)))) * (0.93 + 0.07 * sin(t * 37.0));
  vec3 col = texel.rgb * (0.72 + 0.28 * lines) * fl + vec3(0.72, 1.0, 0.10) * (sweep * 0.45 + rim * 0.25 + 0.05 * lines) * (0.35 + texel.a);
  diffuseColor = vec4(col, clamp(texel.a + sweep * 0.35 + rim * 0.25, 0.0, 1.0));
  diffuseColor.a *= fl * uBtnLight;
}`);
  };
  mat.customProgramCacheKey = () => 'pluto-holo-button';
  return { mat, own };
}

// centre: [x, z] of the projector axis in the room group; y0: the projector's floor level.
export function createButtonPanels(centre, y0, labelFor = (i) => `Button ${i}`) {
  const group = new THREE.Group();
  group.name = 'projector-buttons';
  const { radius, height, outward, up, width, tall, lift, grow } = BUTTON_PLATE;
  const geometry = new THREE.PlaneGeometry(width, tall * (1 + grow));
  const buttons = [];
  const textures = [];
  BUTTON_ANGLES.forEach((deg, i) => {
    const a = THREE.MathUtils.degToRad(deg);
    const out = new THREE.Vector3(Math.sin(a), 0, Math.cos(a));
    const n = out.clone().multiplyScalar(outward).add(new THREE.Vector3(0, up, 0)).normalize();
    const upSlope = new THREE.Vector3(0, 1, 0).addScaledVector(n, -n.y).normalize(); // up the slope, towards the projector
    const right = new THREE.Vector3().crossVectors(upSlope, n);                     // reads left to right from outside
    const pos = new THREE.Vector3(centre[0], y0 + height, centre[1]).addScaledVector(out, radius).addScaledVector(n, lift)
      .addScaledVector(upSlope, tall * grow / 2); // the bottom edge stays on the plate's, the extra height goes on top
    const texture = labelTexture(labelFor(i + 1));
    textures.push({ texture, label: labelFor(i + 1) });
    // an unrelated phase and slightly different speed per button, so the flicker and sweep never line up
    const { mat, own } = holoQuadMaterial(texture, i * 2.37 + 0.9, 1 + ((i * 5) % 7) * 0.035);
    const mesh = new THREE.Mesh(geometry, mat);
    mesh.name = `ccbtn_${i + 1}`;
    mesh.renderOrder = 6; mesh.frustumCulled = false; mesh.matrixAutoUpdate = false;
    mesh.matrix.makeBasis(right, upSlope, n).setPosition(pos);
    group.add(mesh);
    buttons.push({ index: i + 1, mesh, own });
  });
  // the label font may arrive after the first draw; redraw each label once it has
  fontReady.then(() => {
    textures.forEach((entry, i) => {
      const fresh = labelTexture(entry.label);
      buttons[i].mesh.material.map = fresh; buttons[i].mesh.material.needsUpdate = true;
      entry.texture.dispose(); entry.texture = fresh;
    });
  });
  return {
    group,
    get count() { return buttons.length; },
    update(lightP) {
      clock.uBtnT.value = (performance.now() / 1000) % 4000;
      clock.uBtnMotion.value = reduceMotion?.matches ? 0 : 1;
      for (const { own } of buttons) own.uBtnLight.value = lightP;
    },
  };
}
