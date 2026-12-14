import { VEHICLE_TYPES } from './vehicle-types.ts';
import { BattleAssetRenderer } from './battle-asset-renderer.ts';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { BATTLE_CAMERA_FOV, CONFIG, NO_WEAPON, TEAM_COLORS, WEAPON_ID } from './config.ts';
import { PROJECTILE_CAPACITY } from './projectiles.ts';
import { CoverRenderer } from './cover-renderer.ts';
import { GroundRenderCache, InstanceColorCache } from './render-cache.ts';
import { BattleSimulation } from './simulation.ts';
import { CameraTwist } from './camera-twist.ts';
import { ShipCamera } from './ship-camera.ts';
import { ShipThrusterSound } from './ship-thruster-sound.ts';
import { DEFAULT_TUNING, type TuningValues } from './tuning.ts';
import { Terrain } from './terrain.ts';
import { addTerrainWorld, loadBedrockDetail, paletteOf } from './terrain-renderer.ts';
import type { GroundPoint } from './battle-input.ts';
import { UPGRADES } from './upgrades.ts';
import { AbilityRenderer } from './ability-renderer.ts';
import { BattleTimers } from './battle-timers.ts';
import { CorpseRenderer, type CorpseArmor } from './corpse-renderer.ts';
import { SoldierPose, setGunScale, createSoldierPoseTarget } from './soldier-pose.ts';
import { SniperModel } from './sniper-model.ts';
import {
  ENEMY_VISOR_DEPTH, makeEnemyBody, makeRankBody, makeSoldierBody, soldierBodyMaterial, soldierClawGeometry, type EnemyShape, soldierClawMaterial, soldierGunColor, soldierTeamColors,
  soldierGunGeometry, soldierGunMaterial, soldierJumpjetGeometry, soldierJumpjetMaterial, soldierRankMaterial,
  soldierShadowGeometry, soldierShadowMaterial, soldierVisorGeometry, soldierVisorMaterial, usesSniperModel,
  soldierExpression, soldierExpressionAttribute,
} from './soldier-model.ts';
import type { WalkerInstances } from './walker-model.ts';
import { BIOMES, biomeById } from './biomes.ts';
import { VEHICLE_MODELS } from './vehicle-models.ts';
import { DRIVER, GUNNER, PASSENGER, TRUCK, TURRET_EFFECT, angleDelta } from './vehicle-types.ts';
import { Celebration, type CelebrationSound } from './celebration.ts';
import { JUMPJET_BIT } from './equipment.ts';
import { EXPLOSION_LOOK } from './explosions.ts';
import type { PovCamera } from './pov-camera.ts';

const teamColors = TEAM_COLORS.map(c => new THREE.Color(c));
// Sniper shots: a slightly deeper Plutonian green; the Sectoid red stays the faction colour.
const sniperColors = [new THREE.Color('#4fd61c'), teamColors[1]];
const SNIPER_FLASH_SECONDS = 0.09, flashWhite = new THREE.Color('#ffffff');
const upgradeColors = Object.fromEntries(UPGRADES.flatMap(upgrade => upgrade.kind === 'weapon' || upgrade.kind === 'gear'
  ? [[upgrade.weapon, new THREE.Color(upgrade.color)]] : []));
const truckColors = [new THREE.Color('#ffffff'), new THREE.Color('#ffc4b6')];
const PULSE_SECONDS = 0.7;
// Ability zone mesh resolution: a polar grid draped over the terrain.
const ZONE_RINGS = 40, ZONE_SEGMENTS = 128;

/** Fill and edge meshes for one zone draped over the terrain, hidden until drawn. */
function makeZoneMeshes(scene: THREE.Scene) {
  const fill = new THREE.BufferGeometry(), fillIndex: number[] = [];
  fill.setAttribute('position', new THREE.BufferAttribute(new Float32Array((1 + ZONE_RINGS * ZONE_SEGMENTS) * 3), 3).setUsage(THREE.DynamicDrawUsage));
  const at = (ring: number, seg: number) => 1 + (ring - 1) * ZONE_SEGMENTS + seg;
  for (let s = 0; s < ZONE_SEGMENTS; s++) {
    const n = (s + 1) % ZONE_SEGMENTS;
    fillIndex.push(0, at(1, n), at(1, s));
    for (let r = 1; r < ZONE_RINGS; r++) fillIndex.push(at(r, s), at(r, n), at(r + 1, s), at(r, n), at(r + 1, n), at(r + 1, s));
  }
  fill.setIndex(fillIndex);
  const zoneMaterial = (opacity: number) => new THREE.MeshBasicMaterial({ transparent: true, opacity, depthTest: false, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
  const fillMesh = new THREE.Mesh(fill, zoneMaterial(0.13));
  const edge = new THREE.BufferGeometry(), edgeIndex: number[] = [], edgePoints = ZONE_SEGMENTS * 2;
  edge.setAttribute('position', new THREE.BufferAttribute(new Float32Array(edgePoints * 2 * 3), 3).setUsage(THREE.DynamicDrawUsage));
  for (let s = 0; s < edgePoints; s++) { const n = (s + 1) % edgePoints; edgeIndex.push(s * 2, n * 2, s * 2 + 1, n * 2, n * 2 + 1, s * 2 + 1); }
  edge.setIndex(edgeIndex);
  const edgeMesh = new THREE.Mesh(edge, zoneMaterial(0.9));
  for (const mesh of [fillMesh, edgeMesh]) { mesh.visible = false; mesh.frustumCulled = false; mesh.renderOrder = 5; scene.add(mesh); }
  return { fill: fillMesh, edge: edgeMesh };
}

/** A zone ring drawn on the ground: centre and radius in world units. `fill` scales the inside's opacity (default 1). */
export interface GroundRing { x: number; z: number; radius: number; color: string; opacity?: number; fill?: number }

interface RankBatch {
  mesh: THREE.InstancedMesh;
  hitAttribute: THREE.InstancedBufferAttribute;
  rankAttribute: THREE.InstancedBufferAttribute;
  indexCountByLevel: number[];
}

/** A layer drawn over the battlefield with its own fixed camera, so it stays put while the battlefield camera moves. */
export interface ForegroundLayer {
  readonly scene: THREE.Scene;
  readonly camera: THREE.Camera;
  /**
   * Called before each draw with the canvas aspect ratio, the battlefield camera and the point it orbits, so the layer can
   * react to the view's movement.
   */
  fit(aspect: number, view: THREE.Camera, target: THREE.Vector3): void;
  /** Whether the layer hides the battlefield at this canvas point (CSS pixels relative to the canvas). */
  covers(x: number, y: number, width: number, height: number): boolean;
}

/** Instanced capsule renderer. Hit feedback matches Pluto's emissive white pulse. */
export class BattleRenderer {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(BATTLE_CAMERA_FOV, 1, 0.1, 350);
  readonly webgl: THREE.WebGLRenderer;
  readonly controls: OrbitControls;
  readonly twist: CameraTwist;
  readonly dummy = new THREE.Object3D();
  private readonly soldierTarget = createSoldierPoseTarget();
  private readonly world = new THREE.Group();
  readonly coverRenderer = new CoverRenderer();
  readonly bodies: THREE.InstancedMesh;
  readonly guns: THREE.InstancedMesh;
  private readonly snipers: SniperModel;
  readonly visors: THREE.InstancedMesh;
  readonly shadows: THREE.InstancedMesh;
  readonly beams: THREE.InstancedMesh;
  readonly beamGlows: THREE.InstancedMesh;
  readonly sparks: THREE.InstancedMesh;
  readonly flashes: THREE.InstancedMesh;
  readonly blastSpheres: THREE.InstancedMesh;
  readonly blastSparks: THREE.InstancedMesh;
  readonly blastTimes: THREE.InstancedBufferAttribute;
  readonly blastPreview: THREE.Mesh;
  readonly rocketBodies: THREE.InstancedMesh;
  readonly rocketFlames: THREE.InstancedMesh;
  readonly smokePuffs: THREE.InstancedMesh;
  readonly smokeTimes: THREE.InstancedBufferAttribute;
  readonly selectionRing: THREE.Mesh;
  readonly upgradePulses: THREE.InstancedMesh;
  readonly vehicleMeshes: { body?: THREE.InstancedMesh; turret?: THREE.InstancedMesh; walker?: WalkerInstances; count: number }[];
  /** Existing diagnostics expose the articulated walker batches. */
  get walkers() { return this.vehicleMeshes.find(parts => parts.walker)!.walker!; }
  private readonly jetpacks: THREE.InstancedMesh;
  private readonly jetFlames: THREE.InstancedMesh;
  readonly zoneFill: THREE.Mesh;
  readonly zoneEdge: THREE.Mesh;
  /** Standing soldiers breathe and look around (before a battle, while the clock is stopped). */
  idle = false;
  /** Drawn over the battlefield after a depth clear (the deploy-ramp prototype); ground picks under it return null. */
  foreground: ForegroundLayer | null = null;
  /** While set, the drawn view is a heavy hovering ship chasing the controls' camera (dev ramp prototype; ship-camera.ts). */
  private ship: ShipCamera | null = null;
  /** The ship's thrusters, following its throttle (ship-thruster-sound.ts); only while the ship view is on. */
  private thrusters: ShipThrusterSound | null = null;
  /** Soldier ID highlighted by the selection ring; 0 for none. */
  selectedId = 0;
  selectedVehicleId = 0;
  /** First-person replay view: while set, the camera rides this soldier and their body is not drawn. */
  private pov: PovCamera | null = null;
  private orbitView: { position: THREE.Vector3; target: THREE.Vector3; fov: number; zoom: number } | null = null;
  /** Set by keepCamera() until the next update: a world rebuild then leaves the camera where it is instead of reframing the map. */
  private keepView = false;
  /** The simulation passed to the next update() is the same map rebuilt (deployment → battle), so keep the player's camera. */
  keepCamera() { this.keepView = true; }
  /** Simulation id of the soldier the first-person view rides; 0 when the normal camera is on. */
  get povId() { return this.pov?.id ?? 0; }
  /** Enters (or with null, leaves) the first-person view; leaving puts the battlefield camera back where it was. */
  setPov(pov: PovCamera | null) {
    if (pov && !this.orbitView) {
      this.twist.stop();
      this.orbitView = { position: this.camera.position.clone(), target: this.controls.target.clone(), fov: this.camera.fov, zoom: this.camera.zoom };
      this.controls.enabled = false; this.camera.zoom = 1;
    }
    if (!pov && this.orbitView) {
      const v = this.orbitView; this.orbitView = null;
      this.camera.position.copy(v.position); this.controls.target.copy(v.target);
      this.camera.fov = v.fov; this.camera.zoom = v.zoom; this.camera.updateProjectionMatrix();
      this.controls.enabled = true; this.controls.update();
    }
    this.pov = pov;
  }
  /** The winners' end-of-battle celebration, once one has started. */
  private celebration: Celebration | null = null;
  private upgradeSeen = new Uint16Array(CONFIG.capacity);
  private pulseAt = new Float64Array(CONFIG.capacity).fill(-Infinity);
  private pulseSim: BattleSimulation | null = null;
  private corpseRenderer: CorpseRenderer | null = null;
  private abilityRenderer!: AbilityRenderer;
  /** Countdown labels on the battlefield; any effect can show one each frame between begin() and end(). */
  private timers!: BattleTimers;
  private corpseArmor?: CorpseArmor;
  private readonly corpseRanks = new Map<number, number>();
  private readonly projected = new THREE.Vector3();
  activeExplosions = 0;
  readonly hitAttribute: THREE.InstancedBufferAttribute;
  readonly uniforms = { time: { value: 0 }, duration: { value: Number(CONFIG.hit.duration) }, intensity: { value: Number(CONFIG.hit.intensity) } };
  readonly resizeObserver: ResizeObserver;
  quality: 'balanced' | 'low' = 'balanced';
  activeEffects = 0;
  visibleUnits = 0;
  private width = 1;
  private height = 1;
  private cameraOffset = new THREE.Vector3();
  /**
   * Height the orbit target is held at (set by resetCamera). Panning is meant to stay level, but OrbitControls pans
   * along the camera's own x axis, and the ship camera's bank rolls that axis downward on whichever side the ship is
   * swinging toward, so every banked pan would sink the view until it scraped the ground.
   */
  private targetHeight = 0;
  private readonly soldierPose = new SoldierPose();
  private readonly groundCache = new GroundRenderCache(CONFIG.capacity);
  private readonly bodyColorsCache: InstanceColorCache;
  private readonly gunColorsCache: InstanceColorCache;
  private readonly visorColorsCache: InstanceColorCache;
  /** Per-visor face (SOLDIER_EXPRESSION id): calm, wincing after a hit, or dead. */
  private readonly visorExpressions = soldierExpressionAttribute(CONFIG.capacity);
  private axis = new THREE.Vector3(1, 0, 0);
  private shadowTexture: THREE.CanvasTexture;
  private readonly bedrockDetail: ReturnType<typeof loadBedrockDetail>;
  private fxColor = new THREE.Color();
  private worldHalfWidth: number;
  private worldHalfDepth: number;
  private bodyRadius: number;
  private readonly rankSkin: THREE.MeshLambertMaterial;
  private rankBatch: RankBatch | null = null;
  /** Team body and visor colours for the current biome's enemy look; mutated in place when the map changes. */
  private readonly teamColors = soldierTeamColors(undefined);
  /** Instance colour cache key offset: changes with the biome, so cached slots repaint. */
  private lookKey = 0;
  private readonly claws: THREE.InstancedMesh;
  private readonly clawMaterial = soldierClawMaterial();
  private showClaws = false;
  private readonly skyColor = new THREE.Color();
  private skyTexture: THREE.CanvasTexture | null = null;
  /** Enemy (team 1) bodies when the biome gives them a shape other than the capsule; same skin and hit flash. */
  private readonly enemyBodies: THREE.InstancedMesh;
  private readonly enemyHit = new THREE.InstancedBufferAttribute(new Float32Array(CONFIG.capacity), 1);
  private readonly enemyColorsCache: InstanceColorCache;
  private enemyShape: EnemyShape = 'capsule';
  private enemyShapeBuilt = '';
  private visorDepth = 1;
  private maxRank = 0;
  private readonly rankBySlot = new Uint8Array(CONFIG.capacity);
  private readonly rankedIdBySlot = new Uint32Array(CONFIG.capacity);
  private rankSim: BattleSimulation | null = null;
  private readonly raycaster = new THREE.Raycaster();
  private readonly pointer = new THREE.Vector2();
  private readonly groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private readonly groundPoint = new THREE.Vector3();

  constructor(readonly host: HTMLElement, initial: TuningValues = DEFAULT_TUNING) {
    this.worldHalfWidth = initial.halfWidth; this.worldHalfDepth = initial.halfDepth; this.bodyRadius = initial.radius;
    this.scene.add(this.world);
    this.scene.add(this.coverRenderer.group);
    this.webgl = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance', alpha: false });
    this.bedrockDetail = loadBedrockDetail();
    this.webgl.outputColorSpace = THREE.SRGBColorSpace;
    this.webgl.toneMapping = THREE.ACESFilmicToneMapping;
    this.webgl.toneMappingExposure = 1.15;
    this.webgl.setClearColor('#9a7886');
    this.webgl.domElement.setAttribute('aria-label', 'Live battlefield: black Plutonians versus brown Sectoids');
    this.webgl.domElement.setAttribute('role', 'img');
    host.append(this.webgl.domElement);
    this.scene.background = this.skyColor.set('#9a7886');
    this.scene.fog = new THREE.Fog('#9a7886', 95, 185);
    this.hemi = new THREE.HemisphereLight('#e5d8f5', '#68313b', 2.3); this.scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight('#ffd8b9', 3.0); this.sun.position.set(-25, 50, 10); this.scene.add(this.sun);
    const rim = new THREE.DirectionalLight('#b7a0ff', 1.9); rim.position.set(25, 20, -35); this.scene.add(rim);

    const capsule = makeSoldierBody(initial.radius);
    this.hitAttribute = new THREE.InstancedBufferAttribute(new Float32Array(CONFIG.capacity), 1);
    this.hitAttribute.setUsage(THREE.DynamicDrawUsage); capsule.setAttribute('aHitAt', this.hitAttribute);
    const skin = soldierBodyMaterial();
    skin.onBeforeCompile = shader => {
      shader.uniforms.uBattleTime = this.uniforms.time;
      shader.uniforms.uFlashDuration = this.uniforms.duration;
      shader.uniforms.uFlashIntensity = this.uniforms.intensity;
      shader.vertexShader = 'attribute float aHitAt; varying float vHitAt;\n' + shader.vertexShader;
      shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvHitAt = aHitAt;');
      shader.fragmentShader = 'varying float vHitAt; uniform float uBattleTime; uniform float uFlashDuration; uniform float uFlashIntensity;\n' + shader.fragmentShader;
      shader.fragmentShader = shader.fragmentShader.replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\nfloat hitAge = uBattleTime - vHitAt;\nfloat hitPulse = step(0.0, hitAge) * (1.0 - step(uFlashDuration, hitAge));\ntotalEmissiveRadiance += vec3(hitPulse * uFlashIntensity * 2.0);');
    };
    skin.customProgramCacheKey = () => 'pluto-instanced-hit-v1';
    this.bodies = this.instances(capsule, skin, CONFIG.capacity);
    this.enemyHit.setUsage(THREE.DynamicDrawUsage);
    const enemyBody = makeSoldierBody(initial.radius); enemyBody.setAttribute('aHitAt', this.enemyHit);
    this.enemyBodies = this.instances(enemyBody, skin, CONFIG.capacity);
    this.enemyBodies.name = 'Biome enemy bodies';
    this.enemyColorsCache = new InstanceColorCache(this.enemyBodies, CONFIG.capacity);
    this.rankSkin = soldierRankMaterial();
    this.rankSkin.onBeforeCompile = (shader, renderer) => {
      skin.onBeforeCompile(shader, renderer);
      // Each part's triangles have one unlock level. Clip locked parts before
      // doing lighting or transform work, keeping every veteran in one draw.
      shader.vertexShader = 'attribute float aRank; attribute float aUnlockLevel;\n' + shader.vertexShader.replace(
        'void main() {',
        'void main() {\nif (aRank < aUnlockLevel) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }',
      );
    };
    this.rankSkin.customProgramCacheKey = () => 'pluto-instanced-rank-v1';
    this.guns = this.instances(soldierGunGeometry(), soldierGunMaterial(), CONFIG.capacity);
    this.snipers = new SniperModel(this.scene, CONFIG.capacity);
    const visorGeometry = soldierVisorGeometry(); visorGeometry.setAttribute('aExpression', this.visorExpressions);
    this.visors = this.instances(visorGeometry, soldierVisorMaterial(), CONFIG.capacity);
    this.claws = this.instances(soldierClawGeometry(), this.clawMaterial, CONFIG.capacity);
    this.claws.name = 'Biome enemy claws';
    this.bodyColorsCache = new InstanceColorCache(this.bodies, CONFIG.capacity);
    this.gunColorsCache = new InstanceColorCache(this.guns, CONFIG.capacity);
    this.visorColorsCache = new InstanceColorCache(this.visors, CONFIG.capacity);
    const shadowMaterial = soldierShadowMaterial(); this.shadowTexture = shadowMaterial.map as THREE.CanvasTexture;
    this.shadows = this.instances(soldierShadowGeometry(), shadowMaterial, CONFIG.capacity);
    this.shadows.renderOrder = 1;

    const beamGeometry = new THREE.BoxGeometry(1, 1, 1);
    this.beams = this.instances(beamGeometry, new THREE.MeshBasicMaterial({ depthWrite: false, toneMapped: false }), PROJECTILE_CAPACITY);
    this.beamGlows = this.instances(beamGeometry, new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.13, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }), PROJECTILE_CAPACITY);
    this.sparks = this.instances(beamGeometry, new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.9, depthWrite: false, toneMapped: false }), CONFIG.maxEffects * 3);
    this.flashes = this.instances(new THREE.OctahedronGeometry(1, 0), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }), CONFIG.maxEffects * 2);
    this.beams.renderOrder = this.beamGlows.renderOrder = this.flashes.renderOrder = 2;
    const blastGeometry = new THREE.IcosahedronGeometry(1, 1);
    this.blastTimes = new THREE.InstancedBufferAttribute(new Float32Array(CONFIG.explosion.effects), 1);
    this.blastTimes.setUsage(THREE.DynamicDrawUsage); blastGeometry.setAttribute('aBlastAt', this.blastTimes);
    const blastMaterial = new THREE.MeshBasicMaterial({ color: '#ffd184', transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
    blastMaterial.onBeforeCompile = shader => {
      shader.uniforms.uBattleTime = this.uniforms.time;
      shader.vertexShader = 'attribute float aBlastAt; varying float vBlastAt;\n' + shader.vertexShader;
      shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvBlastAt = aBlastAt;');
      shader.fragmentShader = 'uniform float uBattleTime; varying float vBlastAt;\n' + shader.fragmentShader;
      shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>\ndiffuseColor.a *= pow(clamp(1.0 - (uBattleTime - vBlastAt) / ${CONFIG.explosion.duration}, 0.0, 1.0), 2.0);`);
    };
    blastMaterial.customProgramCacheKey = () => 'pluto-blast-v1';
    this.blastSpheres = this.instances(blastGeometry, blastMaterial, CONFIG.explosion.effects);
    this.blastSparks = this.instances(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ color: '#ffb058', toneMapped: false }), CONFIG.explosion.effects * 8);
    // Rockets: a small finned-less body (lathe profile, nose toward +Z) and an additive exhaust flame. One draw call each.
    const rocketShape = new THREE.LatheGeometry([new THREE.Vector2(0, -0.2), new THREE.Vector2(0.05, -0.2), new THREE.Vector2(0.05, 0.1), new THREE.Vector2(0.035, 0.17), new THREE.Vector2(0, 0.22)], 6).rotateX(Math.PI / 2);
    this.rocketBodies = this.instances(rocketShape, new THREE.MeshStandardMaterial({ color: '#ddd5cc', roughness: 0.5, metalness: 0.35 }), CONFIG.rocket.maxInFlight);
    this.rocketFlames = this.instances(new THREE.OctahedronGeometry(1, 0), new THREE.MeshBasicMaterial({ color: '#ffb347', transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }), CONFIG.rocket.maxInFlight);
    this.rocketFlames.renderOrder = 3;
    // Smoke fades in the shader from a per-puff birth time, so puffs never need colour uploads.
    const smokeGeometry = new THREE.IcosahedronGeometry(1, 0);
    this.smokeTimes = new THREE.InstancedBufferAttribute(new Float32Array(CONFIG.rocket.smoke), 1);
    this.smokeTimes.setUsage(THREE.DynamicDrawUsage); smokeGeometry.setAttribute('aSmokeAt', this.smokeTimes);
    const smokeMaterial = new THREE.MeshBasicMaterial({ color: '#cbbfc6', transparent: true, opacity: 0.5, depthWrite: false });
    smokeMaterial.onBeforeCompile = shader => {
      shader.uniforms.uBattleTime = this.uniforms.time;
      shader.vertexShader = 'attribute float aSmokeAt; varying float vSmokeAt;\n' + shader.vertexShader;
      shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvSmokeAt = aSmokeAt;');
      shader.fragmentShader = 'uniform float uBattleTime; varying float vSmokeAt;\n' + shader.fragmentShader;
      shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>\nfloat smokeLife = clamp((uBattleTime - vSmokeAt) / ${CONFIG.rocket.smokeLife.toFixed(3)}, 0.0, 1.0);\ndiffuseColor.rgb *= 1.0 - 0.35 * (1.0 - smokeLife);\ndiffuseColor.a *= (1.0 - smokeLife) * (1.0 - smokeLife);`);
    };
    smokeMaterial.customProgramCacheKey = () => 'pluto-smoke-v1';
    this.smokePuffs = this.instances(smokeGeometry, smokeMaterial, CONFIG.rocket.smoke);
    this.smokePuffs.renderOrder = 2;
    this.timers = new BattleTimers(this.scene);
    this.abilityRenderer = new AbilityRenderer(this.scene, this.timers);
    this.blastSpheres.renderOrder = 3;
    this.blastPreview = new THREE.Mesh(new THREE.RingGeometry(0.98, 1, 64), new THREE.MeshBasicMaterial({ color: '#ffd184', transparent: true, opacity: 0.8, depthWrite: false, side: THREE.DoubleSide }));
    this.blastPreview.rotation.x = -Math.PI / 2; this.blastPreview.visible = false; this.scene.add(this.blastPreview);
    this.selectionRing = new THREE.Mesh(new THREE.RingGeometry(0.46, 0.58, 40), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.95, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }));
    this.selectionRing.rotation.x = -Math.PI / 2; this.selectionRing.visible = false; this.selectionRing.renderOrder = 2; this.scene.add(this.selectionRing);
    this.upgradePulses = this.instances(new THREE.RingGeometry(0.8, 1, 32).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }), CONFIG.capacity * 2);
    this.upgradePulses.renderOrder = 3;
    const truckMaterial = new THREE.MeshLambertMaterial({ vertexColors: true });
    this.vehicleMeshes = VEHICLE_TYPES.map(kind => {
      const model = VEHICLE_MODELS[kind.key as keyof typeof VEHICLE_MODELS];
      return { count: 0, walker: model.walker ? new model.walker(this.scene, CONFIG.capacity) : undefined };
    });
    for (const [type, kind] of VEHICLE_TYPES.entries()) {
      const model = VEHICLE_MODELS[kind.key as keyof typeof VEHICLE_MODELS];
      if (model.body) this.vehicleMeshes[type].body = this.instances(model.body(), truckMaterial, CONFIG.capacity);
    }
    const plasma = (color: string, opacity: number) => new THREE.MeshBasicMaterial({
      color, opacity, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
    });
    this.jetpacks = this.instances(soldierJumpjetGeometry(), soldierJumpjetMaterial(), CONFIG.capacity);
    this.jetFlames = this.instances(new THREE.SphereGeometry(1, 7, 5), plasma('#ff9a49', 0.94), CONFIG.capacity * 2);
    this.jetFlames.renderOrder = 3;
    for (const [type, kind] of VEHICLE_TYPES.entries()) {
      const model = VEHICLE_MODELS[kind.key as keyof typeof VEHICLE_MODELS];
      if (model.turret) this.vehicleMeshes[type].turret = this.instances(model.turret(), truckMaterial, CONFIG.capacity);
    }
    ({ fill: this.zoneFill, edge: this.zoneEdge } = makeZoneMeshes(this.scene));
    this.buildWorld();
    this.controls = new OrbitControls(this.camera, this.webgl.domElement);
    this.controls.enableDamping = true; this.controls.dampingFactor = 0.12;
    this.controls.enableRotate = true; this.controls.screenSpacePanning = false;
    this.controls.minDistance = 12; this.controls.maxDistance = 150;
    this.controls.minPolarAngle = 0.15; this.controls.maxPolarAngle = Math.PI / 2 - 0.12;
    this.controls.mouseButtons = { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.ROTATE };
    this.controls.touches = { ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_PAN };
    this.controls.addEventListener('change', () => {
      // Bound panning, and keep it level (targetHeight), without letting camera and target diverge.
      const x = THREE.MathUtils.clamp(this.controls.target.x, -this.worldHalfWidth, this.worldHalfWidth), z = THREE.MathUtils.clamp(this.controls.target.z, -this.worldHalfDepth, this.worldHalfDepth);
      this.camera.position.x += x - this.controls.target.x; this.camera.position.z += z - this.controls.target.z;
      this.camera.position.y += this.targetHeight - this.controls.target.y;
      this.controls.target.set(x, this.targetHeight, z);
    });
    this.twist = new CameraTwist(this.webgl.domElement, this.camera, this.controls);
    this.resizeObserver = new ResizeObserver(() => this.resize()); this.resizeObserver.observe(host); this.resize();
    this.resetCamera();
  }

  /** Starts the winners' celebration (hops and fireworks, or shots into the sky); `null` ends it. Visual only. */
  celebrate(sim: BattleSimulation, winner: 0 | 1 | null, sound: CelebrationSound = () => {}) {
    this.celebration?.dispose();
    this.celebration = winner === null ? null : new Celebration(this.scene, sim, winner, performance.now() / 1000, sound);
  }

  private instances(geometry: THREE.BufferGeometry, material: THREE.Material, capacity: number) {
    const mesh = new THREE.InstancedMesh(geometry, material, capacity);
    mesh.count = 0; mesh.frustumCulled = false; mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage); this.scene.add(mesh);
    return mesh;
  }

  private upload(mesh: THREE.InstancedMesh, colors = true) {
    // Upload occupied instances, rather than the entire reinforcement reserve.
    mesh.instanceMatrix.clearUpdateRanges(); mesh.instanceMatrix.addUpdateRange(0, mesh.count * 16); mesh.instanceMatrix.needsUpdate = true;
    if (colors && mesh.instanceColor) {
      mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
      mesh.instanceColor.clearUpdateRanges(); mesh.instanceColor.addUpdateRange(0, mesh.count * 3); mesh.instanceColor.needsUpdate = true;
    }
  }

  /** Refresh at deployment, roster reset or promotion. A reused slot must match its original ID. */
  setSoldierRanks(sim: BattleSimulation, levelOf: (id: number) => number) {
    if (this.rankSim !== sim) {
      this.rankSim = sim;
      this.rankBySlot.fill(0);
      this.rankedIdBySlot.fill(0);
      this.corpseRanks.clear();
    } else {
      const retiredIds = new Set(sim.retiredCorpses.map(corpse => corpse.id));
      for (const id of this.corpseRanks.keys()) {
        if (!sim.byId.has(id) && !retiredIds.has(id)) this.corpseRanks.delete(id);
      }
    }
    let maxRank = 0;
    for (let i = 0; i < sim.used; i++) {
      const id = sim.id[i];
      // A corpse keeps the armor it fell in, even though its roster level has been reset.
      const level = sim.hp[i] > 0 ? levelOf(id)
        : this.rankedIdBySlot[i] === id && sim.time - sim.diedAt[i] < CONFIG.corpseLifetime ? this.rankBySlot[i] : 0;
      this.rankBySlot[i] = level >= 2 ? level : 0;
      if (sim.hp[i] > 0) {
        if (level >= 2) this.corpseRanks.set(id, level);
        else this.corpseRanks.delete(id);
      }
      if (level >= 2) {
        this.rankedIdBySlot[i] = id;
        maxRank = Math.max(maxRank, level);
      }
    }
    this.maxRank = maxRank;
    if (maxRank && !this.rankBatch) {
      const hitAttribute = new THREE.InstancedBufferAttribute(new Float32Array(CONFIG.capacity), 1);
      const rankAttribute = new THREE.InstancedBufferAttribute(new Uint8Array(CONFIG.capacity), 1);
      hitAttribute.setUsage(THREE.DynamicDrawUsage);
      rankAttribute.setUsage(THREE.DynamicDrawUsage);
      const { geometry, indexCountByLevel } = makeRankBody(this.bodyRadius);
      geometry.setAttribute('aHitAt', hitAttribute);
      geometry.setAttribute('aRank', rankAttribute);
      const mesh = this.instances(geometry, this.rankSkin, CONFIG.capacity);
      mesh.name = 'Plutonian rank armor';
      this.rankBatch = { mesh, hitAttribute, rankAttribute, indexCountByLevel };
    }
    if (this.rankBatch) this.rankBatch.mesh.geometry.setDrawRange(0, this.rankBatch.indexCountByLevel[maxRank]);
    this.corpseArmor = this.rankBatch ?? undefined;
  }

  private terrain: Terrain | null = null;
  private renderScale = 1;
  private adaptationFrames = 0;
  private adaptationTotal = 0;
  private beamDirection = new THREE.Vector3();
  private beamAxis = new THREE.Vector3(0, 0, 1);
  private hemi!: THREE.HemisphereLight;
  private sun!: THREE.DirectionalLight;
  private buildWorld() {
    addTerrainWorld(this.world, this.terrain ?? Terrain.flat(this.worldHalfWidth, this.worldHalfDepth), this.bedrockDetail);
    // Each map carries its own sky, fog and light colours.
    const palette = paletteOf(this.terrain), relief = Math.max(0, this.terrain?.maxHeight ?? 0);
    const biome = biomeById(this.terrain?.biome ?? undefined), sky = biome?.sky;
    // A biome's sky is a screen gradient behind the map (the RTS camera never sees a sky dome), with a matching fog.
    this.skyTexture?.dispose(); this.skyTexture = sky ? skyGradient(sky.top, sky.horizon) : null;
    this.scene.background = this.skyTexture ?? this.skyColor.set(palette.sky); this.webgl.setClearColor(sky?.horizon ?? palette.sky);
    const fog = this.scene.fog as THREE.Fog; fog.color.set(sky?.fog ?? palette.sky); fog.near = 110 + relief * 3; fog.far = 220 + relief * 5;
    this.hemi.color.set(palette.hemiSky); this.hemi.groundColor.set(palette.hemiGround);
    this.sun.color.set(palette.sun); this.sun.intensity = palette.sunIntensity;
    // Each biome can give the enemy its own colours, shape and clawed hands (biomes.ts).
    const look = biome?.enemy, colors = soldierTeamColors(look);
    colors.body.forEach((c, team) => this.teamColors.body[team].copy(c));
    colors.visor.forEach((c, team) => this.teamColors.visor[team].copy(c));
    this.lookKey = look ? (BIOMES.indexOf(biome!) + 1) * 2 : 0;
    this.showClaws = !!look?.claws;
    this.enemyShape = look?.shape ?? 'capsule'; this.visorDepth = ENEMY_VISOR_DEPTH[this.enemyShape];
    this.refreshEnemyBody();
    if (look?.claws) this.clawMaterial.color.set(look.claws);
  }

  /** Rebuilds the enemy body batch's geometry when the biome's shape or the soldier radius changes. */
  private refreshEnemyBody() {
    const key = `${this.enemyShape}:${this.bodyRadius}`;
    if (this.enemyShape === 'capsule' || key === this.enemyShapeBuilt) return;
    this.enemyShapeBuilt = key;
    this.enemyBodies.geometry.dispose();
    this.enemyBodies.geometry = makeEnemyBody(this.bodyRadius, this.enemyShape);
    this.enemyBodies.geometry.setAttribute('aHitAt', this.enemyHit);
  }

  private framingDistance(aspect: number) {
    const halfHeight = Math.max(this.worldHalfDepth * 0.92, this.worldHalfWidth * 0.82 / aspect) + Math.max(0, this.terrain?.maxHeight ?? 0) * 1.1;
    return halfHeight / Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
  }
  resetCamera() {
    // Flush orbit/pan inertia and any coasting twist before restoring the initial perspective view.
    this.twist.stop();
    const distance = this.framingDistance(this.camera.aspect);
    this.controls.maxDistance = Math.max(150, distance * 2);
    this.camera.far = Math.max(350, this.controls.maxDistance + Math.hypot(this.worldHalfWidth, this.worldHalfDepth) * 2);
    const fog = this.scene.fog as THREE.Fog;
    fog.near = Math.max(fog.near, distance * 1.5); fog.far = Math.max(fog.far, distance * 3);
    const damping = this.controls.enableDamping; this.controls.enableDamping = false; this.controls.update();
    this.targetHeight = (this.terrain?.maxHeight ?? 0) * 0.3;
    this.controls.target.set(0, this.targetHeight, 0);
    this.camera.position.set(11, 58, 40).setLength(this.framingDistance(this.camera.aspect)); this.camera.zoom = 1;
    this.camera.lookAt(0, 0, 0); this.camera.updateProjectionMatrix(); this.controls.update(); this.controls.enableDamping = damping;
    this.ship?.snap();
  }
  /** Turns the heavy-dropship camera feel on or off; off leaves the camera where the controls put it. */
  setShipView(on: boolean) {
    if (on === !!this.ship) return;
    if (on) { this.ship = new ShipCamera(); this.thrusters = new ShipThrusterSound(); }
    else {
      this.ship?.restore(this.camera); this.ship = null; this.controls.update();
      this.thrusters?.dispose(); this.thrusters = null;
    }
  }
  /**
   * Gives the battlefield camera a new vertical field of view (degrees) without changing what it frames: it moves in or
   * out along its view so the ground at the orbit target keeps its size on screen (a reframe, not flight, like resize()).
   * The hatch cockpit uses it to draw the battlefield with the pilot camera's own field of view.
   */
  setViewFov(fov: number) {
    if (!(fov > 0) || Math.abs(fov - this.camera.fov) < 1e-6) return;
    this.ship?.restore(this.camera);
    const before = this.camera.position.distanceTo(this.controls.target);
    const half = (degrees: number) => Math.tan(THREE.MathUtils.degToRad(degrees / 2));
    this.cameraOffset.copy(this.camera.position).sub(this.controls.target).multiplyScalar(half(this.camera.fov) / half(fov));
    this.camera.position.copy(this.controls.target).add(this.cameraOffset);
    this.ship?.rescale(this.cameraOffset.length() / Math.max(1e-6, before));
    this.camera.fov = fov; this.camera.updateProjectionMatrix();
  }
  zoom(factor: number) {
    this.cameraOffset.copy(this.camera.position).sub(this.controls.target);
    this.cameraOffset.setLength(THREE.MathUtils.clamp(this.cameraOffset.length() / factor, this.controls.minDistance, this.controls.maxDistance));
    this.camera.position.copy(this.controls.target).add(this.cameraOffset); this.controls.update();
  }
  project(x: number, y: number, z: number) { return new THREE.Vector3(x, y, z).project(this.camera); }
  pickGround(clientX: number, clientY: number, sim: BattleSimulation): GroundPoint | null {
    const rect = this.webgl.domElement.getBoundingClientRect();
    if (this.foreground?.covers(clientX - rect.left, clientY - rect.top, rect.width, rect.height)) return null;
    this.pointer.set((clientX - rect.left) / rect.width * 2 - 1, 1 - (clientY - rect.top) / rect.height * 2);
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const ray = this.raycaster.ray, top = Math.max(0, sim.terrain.maxHeight), bottom = Math.min(0, sim.terrain.minHeight);
    if (ray.direction.y >= -1e-6) return null;
    // March from the terrain's highest level down to its lowest, then bisect the first surface crossing.
    let near = Math.max(0, (top - ray.origin.y) / ray.direction.y), far = Math.max(near, (bottom - ray.origin.y) / ray.direction.y);
    const above = (t: number) => { ray.at(t, this.groundPoint); return this.groundPoint.y > sim.terrain.heightAt(this.groundPoint.x, this.groundPoint.z); };
    if (top > bottom) {
      const samples = 96, span = far - near;
      for (let n = 1; n <= samples; n++) { const t = near + span * n / samples; if (!above(t)) { far = t; near = t - span / samples; break; } }
      for (let n = 0; n < 24; n++) { const mid = (near + far) / 2; if (above(mid)) near = mid; else far = mid; }
    }
    ray.at(far, this.groundPoint);
    const { x, z } = this.groundPoint;
    return Math.abs(x) <= sim.grid.halfWidth && Math.abs(z) <= sim.grid.halfDepth ? { x, y: sim.terrain.heightAt(x, z), z } : null;
  }
  /** Nearest living soldier whose body is within `tolerance` CSS pixels of a screen point, or -1. */
  pickSoldier(clientX: number, clientY: number, sim: BattleSimulation, tolerance = 30) {
    const rect = this.webgl.domElement.getBoundingClientRect();
    let best = -1, bestDistance = tolerance;
    this.camera.updateMatrixWorld();
    for (let i = 0; i < sim.used; i++) {
      if (sim.hp[i] <= 0) continue;
      // Test both the chest and the feet so foreshortened capsules remain easy to hit.
      for (const height of [CONFIG.soldier.height * 0.55, 0.15]) {
        this.projected.set(sim.x[i], sim.y[i] + height, sim.z[i]).project(this.camera);
        if (this.projected.z > 1) continue;
        const d = Math.hypot(rect.left + (this.projected.x + 1) / 2 * rect.width - clientX, rect.top + (1 - this.projected.y) / 2 * rect.height - clientY);
        if (d < bestDistance) { bestDistance = d; best = i; }
      }
    }
    return best;
  }
  /** Screen position (CSS pixels relative to the canvas) above a soldier's head, or null when behind the camera. */
  soldierScreen(sim: BattleSimulation, slot: number, height = CONFIG.soldier.height + 0.15) {
    this.projected.set(sim.x[slot], sim.y[slot] + height, sim.z[slot]).project(this.camera);
    if (this.projected.z > 1) return null;
    return { x: (this.projected.x + 1) / 2 * this.width, y: (1 - this.projected.y) / 2 * this.height };
  }
  /** Screen position (CSS pixels relative to the canvas) of a world point, or null when behind the camera. */
  worldScreen(x: number, y: number, z: number) {
    this.projected.set(x, y, z).project(this.camera);
    if (this.projected.z > 1) return null;
    return { x: (this.projected.x + 1) / 2 * this.width, y: (1 - this.projected.y) / 2 * this.height };
  }
  pickVehicle(clientX: number, clientY: number, sim: BattleSimulation) {
    if (!sim.vehicles.count) return -1;
    const rect = this.webgl.domElement.getBoundingClientRect();
    this.pointer.set((clientX - rect.left) / rect.width * 2 - 1, 1 - (clientY - rect.top) / rect.height * 2);
    this.camera.updateMatrixWorld();
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const { origin: o, direction: d } = this.raycaster.ray;
    return sim.collision.pickVehicle(o.x, o.y, o.z, d.x, d.y, d.z, this.camera.far);
  }
  vehicleScreen(sim: BattleSimulation, slot: number, height = 1.75) {
    const f = sim.vehicles;
    this.projected.set(f.x[slot], f.y[slot] + height, f.z[slot]).project(this.camera);
    if (this.projected.z > 1) return null;
    return { x: (this.projected.x + 1) / 2 * this.width, y: (1 - this.projected.y) / 2 * this.height };
  }

  private updateVehicles(sim: BattleSimulation, alpha: number, now: number) {
    const f = sim.vehicles, dummy = this.dummy, party = this.celebration;
    for (const parts of this.vehicleMeshes) { parts.count = 0; parts.walker?.update(sim, alpha); }
    for (let n = 0; n < f.count; n++) {
      const v = f.active[n], type = f.type[v], kind = VEHICLE_TYPES[type], parts = this.vehicleMeshes[type];
      const x = THREE.MathUtils.lerp(f.previousX[v], f.x[v], alpha), y = THREE.MathUtils.lerp(f.previousY[v], f.y[v], alpha) + (party?.vehicleLift(v, now) ?? 0);
      const z = THREE.MathUtils.lerp(f.previousZ[v], f.z[v], alpha), yaw = f.previousYaw[v] + angleDelta(f.yaw[v], f.previousYaw[v]) * alpha;
      if (this.selectedVehicleId === f.id[v]) {
        this.selectionRing.visible = true; this.selectionRing.position.set(x, y + .05, z);
        this.selectionRing.scale.setScalar(1.95 * kind.reach / TRUCK.reach);
        (this.selectionRing.material as THREE.MeshBasicMaterial).color.copy(teamColors[f.team[v]] ?? truckColors[0]);
      }
      if (!parts.body) continue;
      const index = parts.count++, color = this.fxColor.copy(kind.purchasable ? truckColors[f.team[v]] ?? truckColors[0] : truckColors[0])
        .multiplyScalar(.60 + .40 * Math.min(1, f.hp[v] / f.maxHealth(v)));
      dummy.position.set(x, y, z); dummy.rotation.set(0, yaw, 0); dummy.scale.setScalar(1); dummy.updateMatrix();
      parts.body.setMatrixAt(index, dummy.matrix); parts.body.setColorAt(index, color);
      if (parts.turret && kind.turret) {
        const gun = kind.turret, sn = Math.sin(yaw), cs = Math.cos(yaw), aim = party?.turretAim(v, now);
        const turretYaw = aim ? aim.yaw : f.previousTurretYaw[v] + angleDelta(f.turretYaw[v], f.previousTurretYaw[v]) * alpha;
        dummy.position.set(x + gun.x * cs + gun.z * sn, y + gun.y, z - gun.x * sn + gun.z * cs);
        dummy.rotation.set(-(aim ? aim.pitch : f.turretPitch[v]), turretYaw, 0, 'YXZ'); dummy.updateMatrix();
        parts.turret.setMatrixAt(index, dummy.matrix); parts.turret.setColorAt(index, color); dummy.rotation.order = 'XYZ';
      }
    }
    for (const parts of this.vehicleMeshes) for (const mesh of [parts.body, parts.turret]) {
      if (!mesh) continue;
      mesh.count = parts.count; if (parts.count) this.upload(mesh);
    }
  }
  /** Draws the ability zone draped over the terrain; pass null to hide it. */
  setZone(point: GroundPoint | null, radius = 0, color = '#ffffff', opacity = 1) {
    this.drape({ fill: this.zoneFill, edge: this.zoneEdge }, point, radius, color, opacity, 1);
  }
  private readonly ringMeshes: { fill: THREE.Mesh; edge: THREE.Mesh }[] = [];
  private rings: readonly GroundRing[] = [];
  /** Draws standing zone rings over the terrain (deployment zones, no-go circles), replacing the last set. */
  setRings(rings: readonly GroundRing[]) {
    this.rings = rings;
    while (this.ringMeshes.length < rings.length) this.ringMeshes.push(makeZoneMeshes(this.scene));
    this.ringMeshes.forEach((meshes, n) => {
      const ring = rings[n];
      if (!ring) { meshes.fill.visible = meshes.edge.visible = false; return; }
      this.drape(meshes, { x: ring.x, y: 0, z: ring.z }, ring.radius, ring.color, ring.opacity ?? 1, ring.fill ?? 1);
    });
  }
  private drape({ fill: fillMesh, edge: edgeMesh }: { fill: THREE.Mesh; edge: THREE.Mesh }, point: GroundPoint | null, radius: number, color: string, opacity: number, fillOpacity: number) {
    const visible = !!point && radius > 0 && opacity > 0;
    fillMesh.visible = edgeMesh.visible = visible;
    if (!visible || !point) return;
    const ground = this.terrain ?? Terrain.flat(this.worldHalfWidth, this.worldHalfDepth);
    const height = (x: number, z: number) => ground.heightAt(x, z) + 0.12;
    const fill = fillMesh.geometry.getAttribute('position') as THREE.BufferAttribute;
    fill.setXYZ(0, point.x, height(point.x, point.z), point.z);
    for (let r = 1; r <= ZONE_RINGS; r++) for (let s = 0; s < ZONE_SEGMENTS; s++) {
      const angle = s / ZONE_SEGMENTS * Math.PI * 2, d = radius * r / ZONE_RINGS;
      const x = point.x + Math.cos(angle) * d, z = point.z + Math.sin(angle) * d;
      fill.setXYZ(1 + (r - 1) * ZONE_SEGMENTS + s, x, height(x, z), z);
    }
    fill.needsUpdate = true;
    const edge = edgeMesh.geometry.getAttribute('position') as THREE.BufferAttribute, width = 0.14 + radius * 0.006, edgePoints = ZONE_SEGMENTS * 2;
    for (let s = 0; s < edgePoints; s++) {
      const angle = s / edgePoints * Math.PI * 2, c = Math.cos(angle), n = Math.sin(angle);
      const inner = radius - width, outer = radius + width * 0.4;
      edge.setXYZ(s * 2, point.x + c * inner, height(point.x + c * inner, point.z + n * inner), point.z + n * inner);
      edge.setXYZ(s * 2 + 1, point.x + c * outer, height(point.x + c * outer, point.z + n * outer), point.z + n * outer);
    }
    edge.needsUpdate = true;
    for (const mesh of [fillMesh, edgeMesh]) (mesh.material as THREE.MeshBasicMaterial).color.set(color);
    (fillMesh.material as THREE.MeshBasicMaterial).opacity = 0.13 * opacity * fillOpacity;
    (edgeMesh.material as THREE.MeshBasicMaterial).opacity = 0.9 * opacity;
  }
  setExplosionPreview(point: GroundPoint | null, radius: number) {
    this.blastPreview.visible = !!point;
    if (point) { this.blastPreview.position.set(point.x, point.y + 0.025, point.z); this.blastPreview.scale.setScalar(radius); }
  }
  resize() {
    this.width = Math.max(1, this.host.clientWidth); this.height = Math.max(1, this.host.clientHeight);
    const aspect = this.width / this.height;
    // Preserve the user's orbit and relative zoom when the viewport changes shape.
    if (this.controls && this.camera.aspect !== aspect) {
      // A reframe, not flight: scale the ship's goal pose, and the ship by as much (ship-camera.ts).
      this.ship?.restore(this.camera);
      const before = this.camera.position.distanceTo(this.controls.target);
      this.cameraOffset.copy(this.camera.position).sub(this.controls.target);
      this.cameraOffset.multiplyScalar(this.framingDistance(aspect) / this.framingDistance(this.camera.aspect));
      this.cameraOffset.clampLength(this.controls.minDistance, this.controls.maxDistance);
      this.camera.position.copy(this.controls.target).add(this.cameraOffset);
      this.ship?.rescale(this.cameraOffset.length() / Math.max(1e-6, before));
    }
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
    this.webgl.setPixelRatio(Math.min(devicePixelRatio, this.quality === 'low' ? 1 : 1.5) * this.renderScale);
    this.webgl.setSize(this.width, this.height);
  }
  setQuality(quality: 'balanced' | 'low') { this.quality = quality; this.renderScale = 1; this.resize(); }
  adapt(elapsedMs: number) {
    if (elapsedMs > 100) return;
    this.adaptationTotal += elapsedMs; this.adaptationFrames++;
    if (this.adaptationFrames < 120) return;
    const mean = this.adaptationTotal / this.adaptationFrames;
    const next = mean > 18.5 ? Math.max(0.65, this.renderScale - 0.1) : mean < 16.8 ? Math.min(1, this.renderScale + 0.05) : this.renderScale;
    this.adaptationTotal = this.adaptationFrames = 0;
    if (Math.abs(next - this.renderScale) > 0.001) { this.renderScale = next; this.resize(); }
  }
  get resolutionScale() { return this.renderScale; }

  private battleAssets?: BattleAssetRenderer;
  update(sim: BattleSimulation, alpha: number, visualTime: number) {
    if (sim.battleAssets?.pickups.size) this.battleAssets ??= new BattleAssetRenderer(this.scene);
    this.battleAssets?.update(sim);
    this.coverRenderer.update(sim.terrain, visualTime);
    if (this.pulseSim !== sim || this.bodyRadius !== sim.tuning.radius) {
      this.corpseRenderer?.dispose();
      this.corpseRenderer = null;
    }
    if (this.terrain !== sim.terrain) {
      this.world.traverse(object => { const mesh = object as THREE.InstancedMesh; if (mesh.isInstancedMesh) mesh.dispose(); mesh.geometry?.dispose(); if (mesh.material) for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) m.dispose(); });
      this.world.clear(); this.worldHalfWidth = sim.grid.halfWidth; this.worldHalfDepth = sim.grid.halfDepth; this.terrain = sim.terrain; this.buildWorld();
      if (!this.keepView) this.resetCamera();
      this.setRings(this.rings);
    }
    this.keepView = false;
    if (this.bodyRadius !== sim.tuning.radius) {
      this.bodies.geometry.dispose(); this.bodyRadius = sim.tuning.radius;
      this.bodies.geometry = makeSoldierBody(this.bodyRadius);
      this.bodies.geometry.setAttribute('aHitAt', this.hitAttribute);
      this.refreshEnemyBody();
      if (this.rankBatch) {
        const { mesh, hitAttribute, rankAttribute } = this.rankBatch;
        const { geometry, indexCountByLevel } = makeRankBody(this.bodyRadius);
        geometry.setAttribute('aHitAt', hitAttribute);
        geometry.setAttribute('aRank', rankAttribute);
        geometry.setDrawRange(0, indexCountByLevel[this.maxRank]);
        mesh.geometry.dispose();
        mesh.geometry = geometry;
        this.rankBatch.indexCountByLevel = indexCountByLevel;
      }
    }
    this.uniforms.time.value = visualTime;
    this.uniforms.duration.value = sim.tuning.flashDuration; this.uniforms.intensity.value = sim.tuning.flashIntensity;
    const shaped = this.enemyShape !== 'capsule';
    let enemyCount = 0, clawCount = 0, count = 0, gunCount = 0, sniperCount = 0, shadowCount = 0, bodyCount = 0, rankedCount = 0, pulses = 0, packs = 0, flames = 0, ranksChanged = false;
    const f = sim.vehicles;
    const rankBatch = this.rankBatch;
    const ranks = this.rankSim === sim && this.maxRank > 0 ? this.rankBySlot : null;
    const now = performance.now() / 1000;
    if (this.pulseSim !== sim) { this.pulseSim = sim; this.upgradeSeen.set(sim.upgrades.subarray(0, CONFIG.capacity)); this.pulseAt.fill(-Infinity); }
    this.selectionRing.visible = false;
    const party = this.celebration?.sim === sim ? this.celebration : null;
    this.updateVehicles(sim, alpha, now);
    this.groundCache.begin(sim.terrain);
    const dummy = this.soldierTarget;
    for (let i = 0; i < sim.used; i++) {
      const upgraded = sim.upgrades[i];
      // Real time, not battle time, so feedback still plays when an upgrade lands while paused.
      if (upgraded !== this.upgradeSeen[i]) { this.pulseAt[i] = upgraded > this.upgradeSeen[i] ? now : -Infinity; this.upgradeSeen[i] = upgraded; }
      const dead = sim.hp[i] <= 0, age = dead ? visualTime - sim.diedAt[i] : 0;
      if (dead && age >= CONFIG.corpseLifetime) continue;
      if (this.pov && sim.id[i] === this.pov.id && !dead) continue;
      let x = THREE.MathUtils.lerp(sim.previousX[i], sim.x[i], alpha), z = THREE.MathUtils.lerp(sim.previousZ[i], sim.z[i], alpha);
      const v = f.ride[i], role = f.role[i], selected = this.selectedId !== 0 && sim.id[i] === this.selectedId;
      if (v >= 0 && VEHICLE_TYPES[f.type[v]].ridersHidden || f.awaitingEjection[i]) continue;
      if (v >= 0 && role !== GUNNER) {
        const hullYaw = f.previousYaw[v] + angleDelta(f.yaw[v], f.previousYaw[v]) * alpha;
        x -= Math.sin(hullYaw) * 0.26; z -= Math.cos(hullYaw) * 0.26;
      }
      if (v < 0 || selected) this.groundCache.sample(i, x, z);
      const surface = v < 0 || selected ? this.groundCache.height[i] : 0;
      // Grounded soldiers follow the interpolated terrain; airborne bodies and corpses use simulated height.
      const lift = party && !dead ? v < 0 ? party.soldierLift(i, now) : party.vehicleLift(v, now) : 0;
      const groundY = (sim.hp[i] > 0 && sim.grounded[i] ? surface : THREE.MathUtils.lerp(sim.previousY[i], sim.y[i], alpha)) + lift
        - (v >= 0 && role === PASSENGER ? 0.07 : 0)
        + (v >= 0 ? role === GUNNER ? 0.13 : 0.10 : 0);
      const aim = party && !dead && v < 0 ? party.soldierAim(i, now) : null;
      const fall = dead ? THREE.MathUtils.clamp(age / 0.32, 0, 1) : 0;
      const fade = dead && !(sim.tuning.keepCorpses && sim.pendingCorpse[i]) ? Math.min(1, (CONFIG.corpseLifetime - age) / 0.45) : 1;
      const bob = !dead && sim.grounded[i] && sim.moving[i] ? Math.sin(sim.time * 17 + i * 3.7) * 0.025 : 0;
      const idle = this.idle && !dead && v < 0 && sim.grounded[i] && !sim.moving[i];
      const breath = idle ? Math.sin(now * 1.7 + i * 2.3) * 0.012 : 0, glance = idle ? Math.sin(now * 0.45 + i * 1.9) * 0.32 + Math.sin(now * 0.23 + i * 0.7) * 0.18 : 0;
      const radius = sim.radius[i], halfHeight = CONFIG.soldier.height / 2;
      // Compact seated capsules fit the scout cabin; simulation seats remain unchanged.
      const riderScale = v >= 0 ? 0.56 : 1;
      const height = (dead ? radius + (halfHeight - radius) * Math.cos(fall * Math.PI / 2) : halfHeight) * riderScale;
      const pose = this.soldierPose;
      const yaw = role === DRIVER ? f.previousYaw[v] + angleDelta(f.yaw[v], f.previousYaw[v]) * alpha
        : role === GUNNER ? party?.turretAim(v, now)?.yaw ?? f.previousTurretYaw[v] + angleDelta(f.turretYaw[v], f.previousTurretYaw[v]) * alpha : aim ? aim.yaw : sim.facing[i];
      pose.set(x, groundY + height + bob + breath, z, yaw + glance, fall, sim.deathFallOffset[i], sim.deathRoll[i]);
      dummy.position.copy(pose.center);
      dummy.quaternion.copy(pose.rotation);
      dummy.scale.setScalar(fade * riderScale);
      dummy.updateMatrix();
      const hitAt = Number.isFinite(sim.lastHit[i]) ? sim.lastHit[i] : -10000;
      const level = ranks?.[i] ?? 0;
      if (level && rankBatch && this.rankedIdBySlot[i] === sim.id[i]) {
        rankBatch.mesh.setMatrixAt(rankedCount, dummy.matrix);
        rankBatch.hitAttribute.setX(rankedCount, hitAt);
        if (rankBatch.rankAttribute.array[rankedCount] !== level) {
          rankBatch.rankAttribute.array[rankedCount] = level;
          ranksChanged = true;
        }
        rankedCount++;
      } else if (shaped && sim.team[i] === 1) {
        this.enemyBodies.setMatrixAt(enemyCount, dummy.matrix);
        this.enemyColorsCache.set(enemyCount, this.lookKey + 1, this.teamColors.body[1]);
        this.enemyHit.setX(enemyCount++, hitAt);
      } else {
        this.bodies.setMatrixAt(bodyCount, dummy.matrix);
        this.bodyColorsCache.set(bodyCount, this.lookKey + sim.team[i], this.teamColors.body[sim.team[i]]);
        this.hitAttribute.setX(bodyCount++, hitAt);
      }

      const size = radius / CONFIG.soldier.radius;
      if (sim.inventory[i] & JUMPJET_BIT) {
        dummy.scale.setScalar(size * fade * riderScale);
        dummy.updateMatrix();
        this.jetpacks.setMatrixAt(packs++, dummy.matrix);
        if (!dead && sim.jumpjets.flying.has(i)) for (const side of [-1, 1]) {
          const flicker = 0.8 + 0.2 * Math.sin(visualTime * 75 + i + side);
          dummy.position.set(side * 0.18, -0.39, -0.34).multiplyScalar(size).applyQuaternion(pose.rotation).add(pose.center);
          dummy.scale.set(0.09 * size, 0.27 * size * flicker, 0.09 * size);
          dummy.updateMatrix();
          this.jetFlames.setMatrixAt(flames++, dummy.matrix);
        }
      }
      if (v < 0 || role === PASSENGER) {
        pose.gun(dummy, radius, aim ? aim.pitch : sim.aimPitch[i]);
        dummy.position.sub(pose.center).multiplyScalar(riderScale).add(pose.center);
        setGunScale(dummy.scale, sim.weapon[i], fade * riderScale);
        dummy.updateMatrix();
        if (usesSniperModel(sim.weapon[i])) this.snipers.set(sniperCount++, dummy, true, !dead);
        else { this.guns.setMatrixAt(gunCount, dummy.matrix); this.gunColorsCache.set(gunCount++, sim.weapon[i], soldierGunColor(sim.weapon[i])); }
        if (this.showClaws && sim.team[i] === 1 && sim.weapon[i] !== NO_WEAPON) {
          // Hands keep their size along the barrel; across it they follow the gun so the fingers wrap it.
          dummy.scale.z = fade * riderScale; dummy.updateMatrix();
          this.claws.setMatrixAt(clawCount++, dummy.matrix);
        }
      }
      pose.visor(dummy, sim.team[i] === 1 ? radius * this.visorDepth : radius);
      dummy.position.sub(pose.center).multiplyScalar(riderScale).add(pose.center);
      dummy.scale.setScalar(fade * riderScale);
      dummy.updateMatrix(); this.visors.setMatrixAt(count, dummy.matrix); this.visorColorsCache.set(count, this.lookKey + sim.team[i], this.teamColors.visor[sim.team[i]]);
      this.visorExpressions.array[count] = soldierExpression(dead, visualTime - sim.lastHit[i]);
      if (v < 0) {
        const aboveGround = Math.max(0, groundY - surface);
        dummy.position.set(x, surface + 0.025, z);
        dummy.rotation.set(this.groundCache.tiltX[i], this.groundCache.tiltY[i], 0); dummy.scale.setScalar(fade * size / (1 + aboveGround * 0.35));
        dummy.updateMatrix(); this.shadows.setMatrixAt(shadowCount++, dummy.matrix);
      }
      if (selected) {
        this.selectionRing.visible = true; this.selectionRing.position.set(x, surface + 0.04, z); this.selectionRing.scale.setScalar(size * fade);
        (this.selectionRing.material as THREE.MeshBasicMaterial).color.copy(dead ? this.fxColor.set('#8b8190') : teamColors[sim.team[i]]);
      }
      const pulseAge = now - this.pulseAt[i];
      if (!dead && pulseAge >= 0 && pulseAge < PULSE_SECONDS) {
        // Two rings sweep up the body in the new weapon's colour.
        for (let k = 0; k < 2; k++) {
          const p = (pulseAge - k * 0.12) / (PULSE_SECONDS - 0.12); if (p < 0 || p > 1) continue;
          dummy.position.set(x, groundY + 0.05 + p * CONFIG.soldier.height, z); dummy.rotation.set(0, 0, 0);
          dummy.scale.setScalar(size * (0.75 - p * 0.35) * (k ? 0.8 : 1)); dummy.updateMatrix();
          this.upgradePulses.setMatrixAt(pulses, dummy.matrix);
          this.upgradePulses.setColorAt(pulses++, this.fxColor.copy(upgradeColors[sim.upgradeWeapon[i]] ?? teamColors[sim.team[i]]).multiplyScalar(1 - p * 0.6));
        }
      }
      count++;
    }
    this.enemyBodies.count = enemyCount;
    if (enemyCount) {
      this.upload(this.enemyBodies, false); this.enemyColorsCache.upload();
      this.enemyHit.clearUpdateRanges(); this.enemyHit.addUpdateRange(0, enemyCount); this.enemyHit.needsUpdate = true;
    }
    this.bodies.count = bodyCount;
    if (bodyCount) {
      this.upload(this.bodies, false);
      this.hitAttribute.clearUpdateRanges(); this.hitAttribute.addUpdateRange(0, bodyCount); this.hitAttribute.needsUpdate = true;
    }
    if (rankBatch) {
      const { mesh, hitAttribute, rankAttribute } = rankBatch;
      mesh.count = rankedCount;
      mesh.visible = rankedCount > 0;
      if (rankedCount) {
        this.upload(mesh);
        hitAttribute.clearUpdateRanges(); hitAttribute.addUpdateRange(0, rankedCount); hitAttribute.needsUpdate = true;
        if (ranksChanged) {
          rankAttribute.clearUpdateRanges(); rankAttribute.addUpdateRange(0, rankedCount); rankAttribute.needsUpdate = true;
        }
      }
    }
    this.claws.count = clawCount; if (clawCount) this.upload(this.claws, false);
    this.guns.count = gunCount; this.visors.count = count; this.shadows.count = shadowCount;
    this.snipers.show(sniperCount);
    this.jetpacks.count = packs; this.jetFlames.count = flames;
    for (const mesh of [this.guns, this.visors]) if (mesh.count) this.upload(mesh, false);
    if (count) { this.visorExpressions.clearUpdateRanges(); this.visorExpressions.addUpdateRange(0, count); this.visorExpressions.needsUpdate = true; }
    this.bodyColorsCache.upload(); this.gunColorsCache.upload(); this.visorColorsCache.upload();
    for (const mesh of [this.shadows, this.jetpacks, this.jetFlames]) if (mesh.count) this.upload(mesh);
    if (!this.corpseRenderer && sim.tuning.keepCorpses && sim.retiredCorpses.length) {
      this.corpseRenderer = new CorpseRenderer(this.scene, this, this.teamColors.body, this.teamColors.visor);
    }
    const retained = this.corpseRenderer?.update(sim, visualTime, this.corpseArmor, this.corpseRanks) ?? 0;
    this.visibleUnits = count + retained;
    this.upgradePulses.count = pulses; if (pulses) this.upload(this.upgradePulses);

    let beams = 0, sparks = 0, flashes = 0;
    const events = sim.shots;
    for (let i = 0; i < events.capacity; i++) {
      const age = visualTime - events.at[i]; if (age < 0 || age > 0.24) continue;
      const color = teamColors[events.team[i]];
      const sniper = events.weapon[i] === WEAPON_ID.sniper, shotgun = events.weapon[i] === WEAPON_ID.shotgun;
      if (events.kind[i] === 0 && sniper && age < SNIPER_FLASH_SECONDS) {
        // A brief burst at the muzzle: a hot core plus a crossed flare, never under a few pixels at battlefield zoom.
        const fade = 1 - age / SNIPER_FLASH_SECONDS;
        const distance = Math.hypot(this.camera.position.x - events.x[i], this.camera.position.y - events.y[i], this.camera.position.z - events.z[i]);
        const pixel = 2 * distance / (this.camera.projectionMatrix.elements[5] * Math.max(1, this.webgl.domElement.clientHeight));
        const size = Math.max(0.3, pixel * 6) * (0.55 + 0.45 * fade);
        this.dummy.position.set(events.x[i], events.y[i], events.z[i]); this.dummy.rotation.set(0, i * 2.399, Math.PI / 4);
        this.dummy.scale.setScalar(size * 0.6); this.dummy.updateMatrix(); this.flashes.setMatrixAt(flashes, this.dummy.matrix);
        this.flashes.setColorAt(flashes++, this.fxColor.copy(sniperColors[events.team[i]]).lerp(flashWhite, 0.55).multiplyScalar(fade));
        this.dummy.rotation.set(age * 12, i * 2.399, 0.3);
        this.dummy.scale.set(size * 1.5, size * 0.22, size * 0.22); this.dummy.updateMatrix(); this.flashes.setMatrixAt(flashes, this.dummy.matrix);
        this.flashes.setColorAt(flashes++, this.fxColor.copy(sniperColors[events.team[i]]).multiplyScalar(fade));
      } else if (events.kind[i] === 0 && age < 0.07) {
        this.dummy.position.set(events.x[i], events.y[i], events.z[i]); this.dummy.rotation.set(0, age * 30 + i, Math.PI / 4);
        this.dummy.scale.setScalar((shotgun ? 0.23 : sniper ? 0.16 : 0.13) * (1 - age / 0.07)); this.dummy.updateMatrix(); this.flashes.setMatrixAt(flashes, this.dummy.matrix); this.flashes.setColorAt(flashes++, color);
      }
      if (events.kind[i] === 1 && this.quality !== 'low') for (let p = 0; p < 2; p++) {
        const angle = i * 2.399 + p * 2.094, speed = 1.8 + (i % 3) * 0.6;
        this.dummy.position.set(events.endX[i] + Math.cos(angle) * age * speed, events.endY[i] + age * 2 - age * age * 10, events.endZ[i] + Math.sin(angle) * age * speed);
        this.dummy.rotation.set(angle, angle, 0); this.dummy.scale.setScalar(0.045 * (1 - age / 0.24)); this.dummy.updateMatrix();
        this.sparks.setMatrixAt(sparks, this.dummy.matrix); this.sparks.setColorAt(sparks++, color);
      }
    }
    const bolts = sim.projectiles;
    for (let n = 0; n < bolts.count; n++) {
      const x = THREE.MathUtils.lerp(bolts.previousX[n], bolts.x[n], alpha);
      const y = THREE.MathUtils.lerp(bolts.previousY[n], bolts.y[n], alpha);
      const z = THREE.MathUtils.lerp(bolts.previousZ[n], bolts.z[n], alpha);
      // Clip the streak to the path already flown, so it cannot extend behind the muzzle.
      const sinceCurrent = Math.hypot(bolts.x[n] - x, bolts.y[n] - y, bolts.z[n] - z);
      const shotgun = bolts.weapon[n] === WEAPON_ID.shotgun, rifle = bolts.weapon[n] === WEAPON_ID.rifle, sniper = bolts.weapon[n] === WEAPON_ID.sniper;
      const length = Math.min(shotgun ? 1.2 : rifle ? 1.6 : 2.4, bolts.speed[n] * (rifle ? 0.032 : 0.045), Math.max(0, bolts.travelled[n] - sinceCurrent));
      // Preserve a readable core at battlefield zoom, independently of physical collision radius.
      const distance = Math.hypot(this.camera.position.x - x, this.camera.position.y - y, this.camera.position.z - z);
      const worldPerPixel = 2 * distance / (this.camera.projectionMatrix.elements[5] * Math.max(1, this.webgl.domElement.clientHeight));
      const width = Math.max(shotgun ? 0.03 : rifle ? 0.045 : sniper ? 0.085 : 0.065, worldPerPixel * (shotgun ? 0.9 : rifle ? 1 : sniper ? 1.9 : 1.4));
      this.dummy.position.set(x - bolts.dx[n] * length / 2, y - bolts.dy[n] * length / 2, z - bolts.dz[n] * length / 2);
      this.beamDirection.set(bolts.dx[n], bolts.dy[n], bolts.dz[n]);
      this.dummy.quaternion.setFromUnitVectors(this.beamAxis, this.beamDirection);
      this.dummy.scale.set(width, width, length); this.dummy.updateMatrix();
      const color = (sniper ? sniperColors : teamColors)[bolts.team[n]];
      this.beams.setMatrixAt(beams, this.dummy.matrix); this.beams.setColorAt(beams, color);
      this.dummy.scale.set(width * 3, width * 3, length); this.dummy.updateMatrix();
      this.beamGlows.setMatrixAt(beams, this.dummy.matrix); this.beamGlows.setColorAt(beams++, color);
    }
    this.beams.count = this.beamGlows.count = beams; this.sparks.count = sparks; this.flashes.count = flashes;
    for (const mesh of [this.beams, this.beamGlows, this.sparks, this.flashes]) if (mesh.count > 0) this.upload(mesh);
    let blasts = 0, debris = 0;
    for (let i = 0; i < sim.explosions.capacity; i++) {
      const e = sim.explosions, age = visualTime - e.at[i];
      if (age < 0 || age >= CONFIG.explosion.duration || e.look[i] === EXPLOSION_LOOK.plasma) continue;
      const progress = age / CONFIG.explosion.duration, radius = e.radius[i] * Math.min(1, 0.12 + progress * 3);
      this.dummy.position.set(e.x[i], e.y[i], e.z[i]); this.dummy.rotation.set(0, i * 2.399, 0); this.dummy.scale.setScalar(radius);
      this.dummy.updateMatrix(); this.blastSpheres.setMatrixAt(blasts, this.dummy.matrix); this.blastTimes.setX(blasts++, e.at[i]);
      if (this.quality !== 'low') for (let p = 0; p < 8; p++) {
        const angle = p * Math.PI / 4 + i * 2.399, reach = e.radius[i] * progress;
        this.dummy.position.set(e.x[i] + Math.cos(angle) * reach, e.y[i] + Math.sin(p * 1.7) ** 2 * reach + 0.1, e.z[i] + Math.sin(angle) * reach);
        this.dummy.rotation.set(angle, age * 8, angle); this.dummy.scale.setScalar(0.11 * (1 - progress));
        this.dummy.updateMatrix(); this.blastSparks.setMatrixAt(debris++, this.dummy.matrix);
      }
    }
    this.blastSpheres.count = blasts; this.blastSparks.count = debris; this.activeExplosions = blasts;
    if (blasts) { this.blastTimes.clearUpdateRanges(); this.blastTimes.addUpdateRange(0, blasts); this.blastTimes.needsUpdate = true; this.upload(this.blastSpheres); }
    if (debris) this.upload(this.blastSparks);
    const rockets = sim.rockets;
    for (let n = 0; n < rockets.count; n++) {
      const dx = rockets.dx[n], dy = rockets.dy[n], dz = rockets.dz[n];
      const x = THREE.MathUtils.lerp(rockets.previousX[n], rockets.x[n], alpha), y = THREE.MathUtils.lerp(rockets.previousY[n], rockets.y[n], alpha), z = THREE.MathUtils.lerp(rockets.previousZ[n], rockets.z[n], alpha);
      this.beamDirection.set(dx, dy, dz); this.dummy.quaternion.setFromUnitVectors(this.beamAxis, this.beamDirection);
      this.dummy.position.set(x, y, z); this.dummy.scale.setScalar(1); this.dummy.updateMatrix(); this.rocketBodies.setMatrixAt(n, this.dummy.matrix);
      const flicker = 0.075 + 0.03 * Math.sin(visualTime * 70 + n * 1.9);
      this.dummy.position.set(x - dx * 0.25, y - dy * 0.25, z - dz * 0.25); this.dummy.scale.set(flicker, flicker, flicker * 2.2);
      this.dummy.updateMatrix(); this.rocketFlames.setMatrixAt(n, this.dummy.matrix);
    }
    this.rocketBodies.count = this.rocketFlames.count = rockets.count;
    if (rockets.count) { this.upload(this.rocketBodies); this.upload(this.rocketFlames); }
    let puffs = 0;
    const smoke = sim.smoke, life = CONFIG.rocket.smokeLife, thin = this.quality === 'low';
    // Only scan when puffs can still be alive; an idle battle skips the loop entirely.
    if (visualTime - smoke.at[(smoke.cursor + smoke.capacity - 1) % smoke.capacity] < life) for (let i = 0; i < smoke.capacity; i++) {
      const age = visualTime - smoke.at[i];
      if (age < 0 || age >= life || (thin && i % 2)) continue;
      this.dummy.position.set(smoke.x[i], smoke.y[i] + age * 0.35, smoke.z[i]); this.dummy.rotation.set(i * 0.7, i * 2.399, 0);
      this.dummy.scale.setScalar(0.09 + age * 0.5); this.dummy.updateMatrix();
      this.smokePuffs.setMatrixAt(puffs, this.dummy.matrix); this.smokeTimes.setX(puffs++, smoke.at[i]);
    }
    this.smokePuffs.count = puffs;
    if (puffs) { this.smokeTimes.clearUpdateRanges(); this.smokeTimes.addUpdateRange(0, puffs); this.smokeTimes.needsUpdate = true; this.upload(this.smokePuffs); }
    party?.update(now);
    this.timers.begin();
    const abilityEffects = this.abilityRenderer.update(sim, visualTime, this.quality === 'low');
    this.timers.end();
    this.activeEffects = beams + sparks + flashes + blasts + debris + rockets.count * 2 + puffs + abilityEffects + flames;
    if (this.pov) {
      if (this.pov.apply(this.camera, sim, alpha, (x, z) => sim.terrain.heightAt(x, z))) { this.webgl.render(this.scene, this.camera); return; }
      this.setPov(null); // The soldier is gone: back to the battlefield view.
    }
    this.ship?.restore(this.camera);
    this.twist.settings = sim.tuning; this.twist.update();
    this.controls.update();
    if (this.terrain && Math.abs(this.camera.position.x) <= this.worldHalfWidth && Math.abs(this.camera.position.z) <= this.worldHalfDepth) {
      const minimum = this.terrain.heightAt(this.camera.position.x, this.camera.position.z) + 1.25;
      if (this.camera.position.y < minimum) { this.camera.position.y = minimum; this.camera.lookAt(this.controls.target); }
    }
    this.ship?.fly(this.camera, this.controls.target);
    if (this.ship) this.thrusters?.update(this.ship.throttle);
    this.webgl.render(this.scene, this.camera);
    if (this.foreground) {
      this.foreground.fit(this.camera.aspect, this.camera, this.ship?.target ?? this.controls.target);
      const autoClear = this.webgl.autoClear;
      this.webgl.autoClear = false; this.webgl.clearDepth();
      this.webgl.render(this.foreground.scene, this.foreground.camera);
      this.webgl.autoClear = autoClear;
    }
  }

  dispose() {
    this.battleAssets?.dispose();
    this.thrusters?.dispose(); this.thrusters = null;
    this.snipers.dispose();
    this.timers.dispose();
    this.coverRenderer.dispose();
    this.corpseRenderer?.dispose(); this.celebration?.dispose(); this.celebration = null; this.skyTexture?.dispose();
    this.resizeObserver.disconnect(); this.twist.dispose(); this.controls.dispose();
    this.bedrockDetail.texture.dispose();
    const geometries = new Set<THREE.BufferGeometry>(), materials = new Set<THREE.Material>();
    materials.add(this.rankSkin);
    this.rankBatch?.mesh.dispose();
    for (const parts of this.vehicleMeshes) { parts.walker?.dispose(); parts.body?.dispose(); parts.turret?.dispose(); }
    for (const mesh of [this.jetpacks, this.jetFlames]) mesh.dispose();
    this.scene.traverse(object => { const mesh = object as THREE.Mesh; if (mesh.geometry) geometries.add(mesh.geometry); if (mesh.material) for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) materials.add(m); });
    geometries.forEach(g => g.dispose()); materials.forEach(m => m.dispose()); this.shadowTexture.dispose(); this.webgl.dispose();
  }
}

/** A vertical screen gradient from `top` to `horizon`, used as a biome's sky behind the battlefield. */
function skyGradient(top: string, horizon: string) {
  const canvas = document.createElement('canvas'); canvas.width = 2; canvas.height = 256;
  const context = canvas.getContext('2d')!, gradient = context.createLinearGradient(0, 0, 0, 256);
  gradient.addColorStop(0, top); gradient.addColorStop(0.75, horizon); gradient.addColorStop(1, horizon);
  context.fillStyle = gradient; context.fillRect(0, 0, 2, 256);
  const texture = new THREE.CanvasTexture(canvas); texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}
