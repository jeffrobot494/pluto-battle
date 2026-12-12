import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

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
/** Eye position relative to the lip's centre (glTF space: +z toward the battlefield, y up), metres. */
const EYE_HEIGHT = 2.6, EYE_BACK = 4.6;
/** Lip front edge (glTF z) from dropship-ramp.forma (Forma y=-3.5 → glTF z=3.5), and the framed half width. */
const LIP_Z = 3.5, LIP_HALF = 3.1;

/**
 * Material colours by material name; the GLB's Forma colours are placeholders (art/MODELING.md, section 3). Sampled
 * from the reference: the lit floor reads #62394a and the lip band #8d5369. The ramp is not tone mapped, so with the
 * lights below an upward face comes out close to these values and the faceted sides fall off from them.
 */
const COLORS: Record<string, string> = { hull: '#62394a', trim: '#8d5369', seam: '#52303e', lime: '#c8ff4a' };

const modelURL = new URL('../art/dropship-ramp/dropship-ramp.glb', import.meta.url).href;

export class DeployRamp {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(50, 1, 0.1, 60);
  private readonly root = new THREE.Group();
  private readonly raycaster = new THREE.Raycaster();
  private readonly pointer = new THREE.Vector2();
  private aspect = 0;
  private disposed = false;

  constructor() {
    this.scene.add(this.root);
    // Flat, matte, mostly-ambient light so the faceted faces read as a few plain tones, brightest on top.
    // The camera faces +z, so world -x is screen right: the key light comes from above and the right, as in the reference.
    this.scene.add(new THREE.HemisphereLight('#ffffff', '#5a4652', 1.3));
    const key = new THREE.DirectionalLight('#fff0e8', 0.75); key.position.set(-3, 6, 1); this.scene.add(key);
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
      if (mesh.material) for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) m.dispose();
    });
  }
}
