import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { CONFIG, TEAM_COLORS, WEAPONS, WEAPON_ID } from './config.ts';
import { jumpjetGeometry } from './flight-models.ts';
import type { EnemyLook } from './biomes.ts';

/**
 * The one definition of how a soldier looks. The battle, corpse and squad hangar
 * renderers all build their meshes from these parts and place them with SoldierPose
 * (src/soldier-pose.ts). Change a soldier's appearance here, not in a renderer.
 *
 * Factories return fresh geometry and materials, because each scene disposes its own.
 * Colour lists are shared; never mutate them.
 */
export { makeRankBody, makeSoldierBody } from './rank-armor.ts';
import { makeSoldierBody } from './rank-armor.ts';

const color = (value: string) => new THREE.Color(value);

// --- Body -------------------------------------------------------------------
/** Plain capsule tint per team; the body material is white so instance colours show as-is. */
export const SOLDIER_BODY_COLORS: readonly THREE.Color[] = ['#20242b', '#925b3b'].map(color);
export const soldierBodyMaterial = () => new THREE.MeshStandardMaterial({ roughness: 0.85, metalness: 0.18 });
/** Rank armour carries its own vertex colours (see rank-armor.ts). */
export const soldierRankMaterial = () => new THREE.MeshLambertMaterial({ vertexColors: true });

// --- Visor ------------------------------------------------------------------
// The glowing visor bar doubles as the face: eye shapes are cut out of its glow, so the same soldier reads as
// focused, hurting or dead. Each instance picks a cell of one shared expression atlas with its `aExpression`
// attribute (a SOLDIER_EXPRESSION id): one draw call for every visor, and an expression change is one float write.
// Anything with a visor-style face (civilians later) can reuse the atlas, the material and the attribute.
export const SOLDIER_VISOR_COLORS: readonly THREE.Color[] = TEAM_COLORS.map(color);
/** Face expressions, by atlas cell. Add new ones at the end and draw them in drawExpression(). */
export const SOLDIER_EXPRESSION = { calm: 0, pain: 1, dead: 2, scared: 3 } as const;
export type SoldierExpression = typeof SOLDIER_EXPRESSION[keyof typeof SOLDIER_EXPRESSION];
/** How long a soldier winces after taking damage, in battle seconds. */
export const PAIN_EXPRESSION_SECONDS = 0.5;
/** The expression a soldier shows: dead overrides a wince, which overrides the calm face. */
export const soldierExpression = (dead: boolean, sinceHit: number): SoldierExpression =>
  dead ? SOLDIER_EXPRESSION.dead : sinceHit >= 0 && sinceHit < PAIN_EXPRESSION_SECONDS ? SOLDIER_EXPRESSION.pain : SOLDIER_EXPRESSION.calm;

const VISOR_WIDTH = 0.25, VISOR_HEIGHT = 0.055;
// Atlas cells keep the visor front's aspect, so eyes are not stretched. One spare cell is the plain glow used by the
// visor's sides, top and bottom; cells beyond that are room for new expressions.
const EXPRESSION_CELLS = 8, PLAIN_CELL = EXPRESSION_CELLS - 1, CELL_HEIGHT = 32, CELL_WIDTH = Math.round(CELL_HEIGHT * VISOR_WIDTH / VISOR_HEIGHT);

/** Visor box. Only the front face shows the expression; the other faces map their UVs off the atlas (u < 0). */
export function soldierVisorGeometry() {
  const geometry = new THREE.BoxGeometry(VISOR_WIDTH, VISOR_HEIGHT, 0.045);
  const uv = geometry.getAttribute('uv') as THREE.BufferAttribute;
  // BoxGeometry writes faces in +x, -x, +y, -y, +z, -z order, four vertices each; +z (index 4) faces forward.
  for (let v = 0; v < uv.count; v++) if (v >> 2 !== 4) uv.setXY(v, -1, 0.5);
  return geometry;
}

/** One `aExpression` per instance (a SOLDIER_EXPRESSION id). Every visor mesh needs one: without it WebGL reads a stale default. */
export function soldierExpressionAttribute(capacity: number, expression: SoldierExpression = SOLDIER_EXPRESSION.calm) {
  return new THREE.InstancedBufferAttribute(new Float32Array(capacity).fill(expression), 1).setUsage(THREE.DynamicDrawUsage);
}

// Eyes are drawn black (cut out of the glow) on a white cell. Shapes are bold: the visor is a few pixels tall in play.
function drawExpression(context: CanvasRenderingContext2D, expression: number) {
  const w = CELL_WIDTH, h = CELL_HEIGHT, eyes = [w * 0.31, w * 0.69], cy = h * 0.5;
  context.fillStyle = context.strokeStyle = '#000'; context.lineCap = 'round'; context.lineJoin = 'round';
  for (const [n, cx] of eyes.entries()) {
    const side = n ? 1 : -1; // -1 = the soldier's right eye as seen from the front (screen left)
    context.beginPath();
    if (expression === SOLDIER_EXPRESSION.calm) {
      // Focused: a lens shape with a flat, slightly angled lid towards the nose.
      context.ellipse(cx, cy + 1.5, 11, 9, 0, 0, Math.PI * 2); context.fill();
      context.save(); context.fillStyle = '#fff'; context.beginPath();
      context.moveTo(cx - 16, cy - 12); context.lineTo(cx + 16, cy - 12);
      context.lineTo(cx + 16, cy - 4 - side * 3.5); context.lineTo(cx - 16, cy - 4 + side * 3.5); context.closePath(); context.fill();
      context.restore();
    } else if (expression === SOLDIER_EXPRESSION.pain) {
      // Squeezed shut: chevrons pointing at the nose, > <.
      context.lineWidth = 5;
      context.moveTo(cx + side * 9, cy - 8); context.lineTo(cx - side * 7, cy); context.lineTo(cx + side * 9, cy + 8); context.stroke();
    } else if (expression === SOLDIER_EXPRESSION.dead) {
      context.lineWidth = 5;
      context.moveTo(cx - 8, cy - 8); context.lineTo(cx + 8, cy + 8); context.moveTo(cx + 8, cy - 8); context.lineTo(cx - 8, cy + 8); context.stroke();
    } else if (expression === SOLDIER_EXPRESSION.scared) {
      // Wide open: a ring with a small pupil.
      context.lineWidth = 3.5; context.arc(cx, cy, 11, 0, Math.PI * 2); context.stroke();
      context.beginPath(); context.arc(cx, cy + 1, 4, 0, Math.PI * 2); context.fill();
    }
  }
}

let expressionAtlas: THREE.CanvasTexture | null = null;
/** Shared by every visor material. Disposing it is safe: three.js uploads it again on next use. */
function soldierExpressionAtlas() {
  if (expressionAtlas) return expressionAtlas;
  const canvas = document.createElement('canvas'); canvas.width = CELL_WIDTH * EXPRESSION_CELLS; canvas.height = CELL_HEIGHT;
  const context = canvas.getContext('2d')!;
  context.fillStyle = '#fff'; context.fillRect(0, 0, canvas.width, canvas.height);
  for (let cell = 0; cell < PLAIN_CELL; cell++) {
    context.save(); context.translate(cell * CELL_WIDTH, 0); drawExpression(context, cell); context.restore();
  }
  expressionAtlas = new THREE.CanvasTexture(canvas);
  expressionAtlas.anisotropy = 4;
  return expressionAtlas;
}

/**
 * Glowing visor whose front shows each instance's expression. Eyes take `eyeColor` (default: a near-black cut-out).
 * Instance colours tint the glow as before.
 */
export function soldierVisorMaterial(eyeColor: THREE.ColorRepresentation = '#07060a') {
  const material = new THREE.MeshBasicMaterial({ toneMapped: false, map: soldierExpressionAtlas() });
  const eye = new THREE.Color(eyeColor);
  material.onBeforeCompile = shader => {
    shader.uniforms.uEyeColor = { value: eye };
    shader.vertexShader = 'attribute float aExpression;\n' + shader.vertexShader.replace('#include <uv_vertex>', `#include <uv_vertex>
      vMapUv = uv.x < 0.0 ? vec2((${PLAIN_CELL}.5) / ${EXPRESSION_CELLS}.0, 0.5) : vec2((uv.x + aExpression) / ${EXPRESSION_CELLS}.0, uv.y);`);
    // The atlas is a mask: white keeps the tinted glow, black shows the eye colour (not tinted by the team colour).
    shader.fragmentShader = 'uniform vec3 uEyeColor;\n' + shader.fragmentShader
      .replace('#include <map_fragment>', '')
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb = mix(uEyeColor, diffuseColor.rgb, texture2D(map, vMapUv).g);');
  };
  material.customProgramCacheKey = () => 'pluto-visor-expression-v1';
  return material;
}

// --- Standard gun (every weapon except the sniper) --------------------------
// setGunScale() stretches this box per weapon; the instance colour tints it.
const GUN_DEFAULT_COLOR = color('#33343b');
const GUN_WEAPON_COLORS: Partial<Record<number, string>> = { [WEAPON_ID.shotgun]: '#6b4424', [WEAPON_ID.rocket]: '#821c1c' };
const GUN_COLORS = WEAPONS.map((_, w) => GUN_WEAPON_COLORS[w] ? color(GUN_WEAPON_COLORS[w]!) : GUN_DEFAULT_COLOR);
export const soldierGunGeometry = () => new THREE.BoxGeometry(0.11, 0.13, 0.68);
export const soldierGunMaterial = () => new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.64, metalness: 0.5 });
export const soldierGunColor = (weapon: number): THREE.Color => GUN_COLORS[weapon] ?? GUN_DEFAULT_COLOR;
/** Snipers use the dedicated sniper parts below instead of the standard gun box. */
export const usesSniperModel = (weapon: number) => weapon === WEAPON_ID.sniper;

// --- Sniper rifle -------------------------------------------------------------
// Sniper parts share the standard gun's local space, so the same gun matrix places all of them.
const SNIPER_BLACK = '#030405';

export function sniperBodyGeometry() {
  const scope = new THREE.CylinderGeometry(.085, .085, .28, 10).rotateX(Math.PI / 2).translate(0, .16, -.04);
  const barrel = new THREE.CylinderGeometry(.03, .03, .22, 8).rotateX(Math.PI / 2).translate(0, 0, .23);
  const parts = [
    new THREE.BoxGeometry(.11, .13, .46).translate(0, 0, -.11),
    barrel, scope,
    new THREE.BoxGeometry(.05, .09, .15).translate(0, .09, -.04),
    new THREE.BoxGeometry(.07, .055, .16).translate(.075, -.015, .25),
  ];
  const body = mergeGeometries(parts)!;
  parts.forEach(part => part.dispose());
  return body;
}

export function sniperLensGeometry() {
  // Slightly domed glass stays visible from oblique camera angles.
  const glass = [-.185, .105].map(z => new THREE.SphereGeometry(.074, 10, 6).scale(1, 1, .18).translate(0, .16, z));
  const lenses = mergeGeometries(glass)!;
  glass.forEach(part => part.dispose());
  return lenses;
}

export const sniperLaserGeometry = () => new THREE.BoxGeometry(.014, .014, 1).translate(0, 0, .5);
export const sniperBodyMaterial = () => new THREE.MeshStandardMaterial({ color: SNIPER_BLACK, roughness: .72, metalness: .2 });
export const sniperLensMaterial = () => new THREE.MeshBasicMaterial({ color: '#55ff16', toneMapped: false });
export const sniperLaserMaterial = () => new THREE.MeshBasicMaterial({ color: '#ff1828', toneMapped: false, transparent: true, opacity: .85, depthWrite: false });

/** Poses `out` as the laser beam for a gun whose matrix is up to date. */
export function sniperLaserPose(gun: THREE.Object3D, out: THREE.Object3D) {
  // Start beside the muzzle, then extend exactly one world unit along the aim.
  // Gun Z is stretched by 1.7 for snipers; only the death fade scales beam length.
  out.position.set(.075, -.015, .34).applyMatrix4(gun.matrix);
  out.quaternion.copy(gun.quaternion);
  out.scale.set(gun.scale.x, gun.scale.y, gun.scale.z / 1.7);
  out.updateMatrix();
  return out;
}

// --- Biome enemy look ----------------------------------------------------------
/** Body and visor colours per team for a biome's enemy look (biomes.ts); no look = the default colours. */
export function soldierTeamColors(look: EnemyLook | undefined) {
  return {
    body: SOLDIER_BODY_COLORS.map((c, team) => team === 1 && look ? color(look.body) : c.clone()),
    visor: SOLDIER_VISOR_COLORS.map((c, team) => team === 1 && look ? color(look.visor) : c.clone()),
  };
}

/**
 * Enemy body shapes per biome. Visual only: hitboxes, collision and stats stay the soldier capsule's. Each is the
 * same height as the capsule and centred the same way, so poses, guns and shadows fit unchanged.
 * - capsule: the standard body.  - boxy: a square-shouldered block.  - spiked: the capsule with a head spike.
 * - stocky: a broader, slightly shorter capsule.
 */
export type EnemyShape = 'capsule' | 'boxy' | 'spiked' | 'stocky';
/** How far forward the visor sits for each shape, as a multiple of the capsule's (stocky bodies are deeper). */
export const ENEMY_VISOR_DEPTH: Record<EnemyShape, number> = { capsule: 1, boxy: 1.02, spiked: 1, stocky: 1.12 };
const plain = (geometry: THREE.BufferGeometry) => {
  const flat = geometry.index ? geometry.toNonIndexed() : geometry;
  if (flat !== geometry) geometry.dispose();
  flat.deleteAttribute('uv');
  return flat;
};
export function makeEnemyBody(radius: number, shape: EnemyShape) {
  const height = CONFIG.soldier.height, half = height / 2;
  if (shape === 'capsule') return makeSoldierBody(radius);
  if (shape === 'stocky') {
    // Broader and deeper, 8% shorter, feet kept on the ground.
    return makeSoldierBody(radius).scale(1.18, 0.92, 1.12).translate(0, -half * 0.08, 0);
  }
  const parts: THREE.BufferGeometry[] = [];
  if (shape === 'spiked') {
    parts.push(makeSoldierBody(radius));
    // A four-sided horn on the crown, raked back.
    parts.push(plain(new THREE.ConeGeometry(radius * 0.32, height * 0.32, 4).rotateY(Math.PI / 4).rotateX(-0.3).translate(0, half + height * 0.1, -radius * 0.18)));
  } else {
    // Boxy: a chamfered block body, a narrower head block and two square feet.
    parts.push(plain(new THREE.BoxGeometry(radius * 2, height * 0.62, radius * 1.8).translate(0, -half + 0.08 + height * 0.31, 0)));
    parts.push(plain(new THREE.BoxGeometry(radius * 1.7, height * 0.3, radius * 1.6).translate(0, half - height * 0.15, 0)));
    for (const side of [-1, 1]) parts.push(plain(new THREE.BoxGeometry(radius * 0.6, 0.1, radius * 0.9).translate(side * radius * 0.5, -half + 0.05, radius * 0.15)));
  }
  const body = mergeGeometries(parts)!;
  parts.forEach(part => part.dispose());
  return body;
}

// --- Clawed hands (biome enemy look) --------------------------------------------
// In the standard gun's local space, placed with the gun matrix (its length scale removed, so the hands keep their
// size along the barrel). Two hands grip the rifle: a palm on the body side, three long fingers over the top and
// curved claws hanging past the far side, so the fingers read from the RTS camera. Visual only.
export function soldierClawGeometry() {
  const parts: THREE.BufferGeometry[] = [];
  for (const [zc, palm] of [[-0.13, 0.12], [0.16, 0.1]] as const) {
    parts.push(new THREE.BoxGeometry(0.05, 0.12, palm).translate(-0.085, -0.02, zc));
    for (let k = -1; k <= 1; k++) {
      const z = zc + k * 0.045, reach = 1 - Math.abs(k) * 0.25;
      parts.push(new THREE.BoxGeometry(0.19, 0.03, 0.032).translate(-0.005, 0.08, z));
      // A four-sided cone pointing down and slightly forward: the claw.
      parts.push(new THREE.ConeGeometry(0.022, 0.26 * reach, 4).rotateX(Math.PI - 0.35).translate(0.085, 0.075 - 0.13 * reach, z + 0.04 * reach));
    }
  }
  const merged = mergeGeometries(parts.map(part => part.index ? part.toNonIndexed() : part))!;
  parts.forEach(part => part.dispose());
  return merged;
}
export const soldierClawMaterial = () => new THREE.MeshLambertMaterial({ flatShading: true });

// --- Jumpjet ------------------------------------------------------------------
// Placed with the body matrix, scaled by soldier size.
export const soldierJumpjetGeometry = jumpjetGeometry;
export const soldierJumpjetMaterial = () => new THREE.MeshLambertMaterial({ vertexColors: true });

// --- Contact shadow -------------------------------------------------------------
export const soldierShadowGeometry = () => new THREE.PlaneGeometry(1.4, 1.4);
/** Soft radial shadow. The material owns its texture: dispose `material.map` with it. */
export function soldierShadowMaterial() {
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = 64;
  const context = canvas.getContext('2d')!;
  const gradient = context.createRadialGradient(32, 32, 2, 32, 32, 31);
  gradient.addColorStop(0, 'rgba(12,6,17,0.42)'); gradient.addColorStop(0.55, 'rgba(12,6,17,0.23)'); gradient.addColorStop(1, 'rgba(12,6,17,0)');
  context.fillStyle = gradient; context.fillRect(0, 0, 64, 64);
  return new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(canvas), transparent: true, depthWrite: false, toneMapped: false });
}
