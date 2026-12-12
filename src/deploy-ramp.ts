import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { CONFIG, WEAPON_ID } from './config.ts';
import { SoldierPose, setGunScale } from './soldier-pose.ts';
import { HANGAR_SOLDIER_SPACING } from './squad-hangar-layout.ts';
import {
  SOLDIER_BODY_COLORS, SOLDIER_VISOR_COLORS, makeSoldierBody, soldierBodyMaterial, soldierExpressionAttribute, soldierGunColor,
  soldierGunGeometry, soldierGunMaterial, soldierShadowGeometry, soldierShadowMaterial, soldierVisorGeometry, soldierVisorMaterial,
} from './soldier-model.ts';

/**
 * Local visual prototype: the dropship's open rear ramp as a camera-relative foreground on the deployment screen
 * (model: art/dropship-ramp/, reference: art/dropship-ramp/ramp-mockup-reference.png).
 *
 * The ramp lives in its own small scene with its own fixed camera, drawn over the battlefield after a depth clear
 * (BattleRenderer.foreground). So it stays pinned to the bottom of the screen whatever the battlefield camera does
 * (pan, zoom, twist), and the battlefield camera, picking and HUD are untouched. Only the screen area the ramp
 * covers stops taking ground picks (covers()), since the ground there is hidden.
 *
 * Dev server only, opt-in with ?ramp in the URL; mission-deploy.ts imports it dynamically behind import.meta.env.DEV,
 * so release builds never include it or its GLB.
 */

/** Where the lip's centre sits on screen, as a fraction of the height from the top (the reference has it at ~82%). */
const LIP_DOWN = 0.815;
/**
 * How much of the screen width the lip spans (corner to corner) at the reference's aspect (1073x1466): ~70%. Narrower
 * screens crop the sides more rather than stretching the view tall (lipWidth()), so a phone still shows a low ramp.
 * This framing span is the reference's 6.2 m; the model itself is wider (10.4 m) so it runs past the frame edges.
 */
const LIP_WIDTH = 0.70, REFERENCE_ASPECT = 1073 / 1466;
const lipWidth = (aspect: number) => Math.min(0.9, LIP_WIDTH * (REFERENCE_ASPECT / aspect) ** 0.4);
/**
 * Eye position relative to the lip's centre (glTF space: +z toward the battlefield, y up), metres. Far enough back that
 * the field of view stays moderate: the lip framing above fixes the view's width, and a tall phone screen multiplies
 * that into its height, so from 2.6 m up and 4.6 m back a portrait phone needed a ~150 degree vertical view, which drew
 * everything near the screen bottom (the squad) about twice as long as it should be. From twice as far it is ~80.
 */
const EYE_HEIGHT = 5.2, EYE_BACK = 9.2;
/** Lip front edge (glTF z) from dropship-ramp.forma (Forma y=-3.5 → glTF z=3.5), and the framed half width. */
const LIP_Z = 3.5, LIP_HALF = 3.1;

/**
 * Material colours by material name; the GLB's Forma colours are placeholders (art/MODELING.md, section 3). Sampled
 * from the reference: the lit floor reads #62394a and the lip band #8d5369. The ramp is not tone mapped, so with the
 * lights below an upward face comes out close to these values and the faceted sides fall off from them.
 */
const COLORS: Record<string, string> = { hull: '#62394a', trim: '#8d5369', seam: '#52303e', lime: '#c8ff4a' };

/**
 * The troops waiting on the ramp: plain Plutonian riflemen filling the whole floor, packed in the squad screen's square
 * grid (HANGAR_SOLDIER_SPACING apart at battle size), front row just behind the lip, facing FACING. As in the reference they are drawn at TROOP_SCALE of their battle size, so the grid shrinks with
 * them. FLOOR_BACK_Z is the floor's back edge (dropship-ramp.forma: 10.4 m wide, back edge glTF z=-1.6) less a soldier's
 * radius and a little; how much of it shows depends on the screen's aspect (a phone sees back to about z=0.1).
 * Ramp metres; the floor top is y=0.
 */
/**
 * Columns stand closer than the squad grid: the empty gap between side-by-side soldiers (spacing less one soldier's
 * width) is cut by COLUMN_GAP_CUT (user, 2026-12-12: "reduce the spacing between columns by 75%"). Rows keep the grid.
 */
const COLUMN_GAP_CUT = 0.75;
const COLUMN_SPACING = HANGAR_SOLDIER_SPACING - (HANGAR_SOLDIER_SPACING - 2 * CONFIG.soldier.radius) * COLUMN_GAP_CUT;
/**
 * Only the columns that show whole on screen are kept (user, 2026-12-12): the middle COLUMNS of the floor, centred.
 * The floor fits 25; the outer ones ran off the screen edges.
 */
const COLUMNS = 11;
/**
 * Yaw: 0 faces the battlefield (+z). -90 degrees turns them to glTF -x, which is screen right (the camera faces +z),
 * so the camera sees them in profile (user, 2026-12-12).
 */
const FACING = -Math.PI / 2;
const TROOP_SCALE = 0.6, FRONT_ROW_Z = 3.1, FLOOR_BACK_Z = -1.4;

const modelURL = new URL('../art/dropship-ramp/dropship-ramp.glb', import.meta.url).href;

export class DeployRamp {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(50, 1, 0.1, 60);
  private readonly root = new THREE.Group();
  /** Kept out of root, so covers() (ground picking) follows the ramp only and taps pass between the soldiers. */
  private readonly troops = new THREE.Group();
  private readonly raycaster = new THREE.Raycaster();
  private readonly pointer = new THREE.Vector2();
  private aspect = 0;
  private disposed = false;

  constructor() {
    this.scene.add(this.root, this.troops);
    this.addTroops();
    // Flat, matte, mostly-ambient light so the faceted faces read as a few plain tones, brightest on top.
    // The camera faces +z, so world -x is screen right: the key light comes from above and the right, as in the reference.
    this.scene.add(new THREE.HemisphereLight('#ffffff', '#5a4652', 1.3));
    const key = new THREE.DirectionalLight('#fff0e8', 0.75); key.position.set(-3, 6, 1); this.scene.add(key);
    // The lights above leave the soldiers' camera-facing sides near black. This one shines level from the camera's side,
    // so it lights them but adds nothing to the floor (its faces point up), which keeps its tuned tone.
    const fill = new THREE.DirectionalLight('#ffe6ee', 2.4); fill.position.set(0, 0, -1); this.scene.add(fill);
    void new GLTFLoader().loadAsync(modelURL).then(gltf => {
      if (this.disposed) return;
      gltf.scene.traverse(object => {
        const mesh = object as THREE.Mesh;
        if (!mesh.isMesh) return;
        const name = (mesh.material as THREE.Material).name;
        const color = COLORS[name] ?? COLORS.hull;
        mesh.material = name === 'lime'
          ? new THREE.MeshBasicMaterial({ color, toneMapped: false })
          : new THREE.MeshLambertMaterial({ color, flatShading: true, toneMapped: false });
      });
      this.root.add(gltf.scene);
    }).catch(reason => console.warn('Dropship ramp model failed to load', reason));
  }

  /** Builds the squad from soldier-model.ts parts, so the soldiers look exactly as they do in battle. */
  private addTroops() {
    this.troops.scale.setScalar(TROOP_SCALE); // positions below are in battle-size units: ramp metres / TROOP_SCALE
    const pose = new SoldierPose(), dummy = new THREE.Object3D(), y = CONFIG.soldier.height / 2 + 0.02;
    const bodies: THREE.Matrix4[] = [], visors: THREE.Matrix4[] = [], guns: THREE.Matrix4[] = [], shadows: THREE.Matrix4[] = [];
    const columns = COLUMNS;
    const rows = Math.floor((FRONT_ROW_Z - FLOOR_BACK_Z) / (HANGAR_SOLDIER_SPACING * TROOP_SCALE)) + 1;
    for (let row = 0; row < rows; row++) for (let column = 0; column < columns; column++) {
      const x = (column - (columns - 1) / 2) * COLUMN_SPACING, z = FRONT_ROW_Z / TROOP_SCALE - row * HANGAR_SOLDIER_SPACING;
      dummy.position.set(x, y, z); dummy.rotation.set(0, FACING, 0); dummy.scale.setScalar(1); dummy.updateMatrix();
      bodies.push(dummy.matrix.clone());
      pose.set(x, y, z, FACING);
      pose.visor(dummy, CONFIG.soldier.radius); dummy.scale.setScalar(1); dummy.updateMatrix(); visors.push(dummy.matrix.clone());
      pose.gun(dummy, CONFIG.soldier.radius, 0); setGunScale(dummy.scale, WEAPON_ID.rifle, 1); dummy.updateMatrix(); guns.push(dummy.matrix.clone());
      dummy.position.set(x, 0.014, z); dummy.quaternion.identity(); dummy.rotation.set(-Math.PI / 2, 0, 0); dummy.scale.setScalar(1); dummy.updateMatrix();
      shadows.push(dummy.matrix.clone());
    }
    const batch = (geometry: THREE.BufferGeometry, material: THREE.Material, matrices: THREE.Matrix4[], color?: THREE.Color) => {
      const mesh = new THREE.InstancedMesh(geometry, material, matrices.length);
      matrices.forEach((matrix, i) => { mesh.setMatrixAt(i, matrix); if (color) mesh.setColorAt(i, color); });
      mesh.computeBoundingSphere();
      this.troops.add(mesh);
      return mesh;
    };
    batch(makeSoldierBody(CONFIG.soldier.radius), soldierBodyMaterial(), bodies, SOLDIER_BODY_COLORS[0]);
    const visorGeometry = soldierVisorGeometry();
    visorGeometry.setAttribute('aExpression', soldierExpressionAttribute(visors.length));
    batch(visorGeometry, soldierVisorMaterial(), visors, SOLDIER_VISOR_COLORS[0]);
    batch(soldierGunGeometry(), soldierGunMaterial(), guns, soldierGunColor(WEAPON_ID.rifle));
    batch(soldierShadowGeometry(), soldierShadowMaterial(), shadows).renderOrder = 1;
  }

  /** Re-aims the fixed camera so the lip sits LIP_DOWN of the way down and spans lipWidth() of the viewport. */
  fit(aspect: number) {
    if (aspect === this.aspect) return;
    this.aspect = aspect;
    const depression = Math.atan2(EYE_HEIGHT, EYE_BACK), distance = Math.hypot(EYE_HEIGHT, EYE_BACK);
    const lipNdc = 1 - 2 * LIP_DOWN; // negative: below the centre
    // Pitch and field of view depend on each other; a few rounds settle them.
    let pitch = depression, tanHalfV = 0.5;
    for (let n = 0; n < 8; n++) {
      const off = depression - pitch, depth = distance * Math.cos(off);
      const tanHalfH = LIP_HALF / (lipWidth(aspect) * depth);
      tanHalfV = tanHalfH / aspect;
      pitch = depression - Math.atan(-lipNdc * tanHalfV);
    }
    this.camera.aspect = aspect;
    this.camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(tanHalfV));
    this.camera.position.set(0, EYE_HEIGHT, LIP_Z - EYE_BACK);
    this.camera.rotation.set(-pitch, Math.PI, 0, 'YXZ'); // looks toward +z (the battlefield), tipped down by pitch
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld();
  }

  /** Whether the ramp hides the battlefield at this canvas point (CSS pixels relative to the canvas). */
  covers(x: number, y: number, width: number, height: number) {
    if (!this.root.children.length) return false;
    this.pointer.set(x / width * 2 - 1, 1 - y / height * 2);
    this.raycaster.setFromCamera(this.pointer, this.camera);
    return this.raycaster.intersectObject(this.root, true).length > 0;
  }

  dispose() {
    this.disposed = true;
    this.scene.traverse(object => {
      const mesh = object as THREE.Mesh;
      mesh.geometry?.dispose();
      (mesh as THREE.InstancedMesh).dispose?.();
      // The contact shadow owns its texture; the visor's expression atlas is shared, so it stays.
      if (mesh.material) for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
        if (m.transparent) (m as THREE.MeshBasicMaterial).map?.dispose();
        m.dispose();
      }
    });
  }
}
