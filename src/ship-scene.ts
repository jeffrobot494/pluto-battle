import * as THREE from 'three';
import { buildBridge } from './ship-bridge.ts';
import { armoryProjection, displayFrame, holographicGlobe, ring } from './ship-holograms.ts';

export type ShipStation = 'campaign' | 'armory';
export interface ShipTarget { label: string; status: string; color: string; x: number; y: number; selected: boolean }

const cameraOffset = new THREE.Vector3(0, 1.6, 15);
const viewNormal = cameraOffset.clone().normalize();
const viewUp = new THREE.Vector3(0, viewNormal.z, -viewNormal.y);
const globeCenter = new THREE.Vector3(0, 2.81, -.24);
const globeRadius = 2.17;

function siteAnchor(target: ShipTarget) {
  const mapPosition = new THREE.Vector2((target.x - 50) / 15, (50 - target.y) / 16).clampLength(0, 1.8);
  const depth = Math.sqrt(globeRadius ** 2 - mapPosition.lengthSq());
  return globeCenter.clone().addScaledVector(viewUp, mapPosition.y)
    .addScaledVector(viewNormal, depth + .06).add(new THREE.Vector3(mapPosition.x, 0, 0));
}

export class ShipScene {
  private scene = new THREE.Scene();
  private camera = new THREE.OrthographicCamera(-5, 5, 4, -4, .1, 70);
  private renderer?: THREE.WebGLRenderer;
  private look = new THREE.Vector3(0, 2.4, 0);
  private desired = this.look.clone();
  private size = 1;
  private desiredSize = 1;
  private targets = new THREE.Group();
  private globes: ReturnType<typeof holographicGlobe>[] = [];
  private planetTargets: THREE.Object3D[] = [];
  private raycaster = new THREE.Raycaster();
  private pointer = new THREE.Vector2();
  private events = new AbortController();
  private halos: ReturnType<typeof ring>[] = [];
  private payload?: THREE.Group;
  private buttons: HTMLButtonElement[] = [];
  private points: THREE.Vector3[] = [];
  private labels: THREE.Vector3[] = [];
  private observer: ResizeObserver;
  private draw = 0;
  private reduced = matchMedia('(prefers-reduced-motion: reduce)');

  constructor(private host: HTMLElement) {
    try { this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true }); }
    catch { /* The projected controls still work when WebGL is unavailable. */ }
    if (this.renderer) {
      this.renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
      this.renderer.domElement.setAttribute('aria-hidden', 'true');
      host.prepend(this.renderer.domElement);
      const canvas = this.renderer.domElement, options = { signal: this.events.signal };
      canvas.addEventListener('click', event => {
        const button = this.buttons[this.planetAt(event)];
        if (button) {
          button.focus({ preventScroll: true });
          button.click();
        }
      }, options);
      canvas.addEventListener('pointermove', event => {
        canvas.style.cursor = this.planetAt(event) >= 0 ? 'pointer' : '';
      }, options);
      canvas.addEventListener('pointerleave', () => { canvas.style.cursor = ''; }, options);
    }
    this.scene.add(new THREE.HemisphereLight(0xa0c7df, 0x28222b, 1.4));
    const lamp = new THREE.DirectionalLight(0x9bd7f8, 2.15);
    lamp.position.set(-3, 7, 2);
    this.scene.add(lamp, this.targets);
    if (this.renderer) buildBridge(this.scene);
    this.observer = new ResizeObserver(() => this.layout());
    this.observer.observe(host);
    this.resume();
  }

  private clearTargets() {
    for (const button of this.buttons) button.remove();
    this.buttons = [];
    this.points = [];
    this.labels = [];
    this.globes = [];
    this.planetTargets = [];
    if (this.renderer) this.renderer.domElement.style.cursor = '';
    this.halos = [];
    this.payload = undefined;
    disposeGeometry(this.targets);
    this.targets.clear();
  }

  show(station: ShipStation, targets: ShipTarget[], planet: string | undefined, select: (index: number) => void) {
    this.clearTargets();
    const armory = station === 'armory';
    this.desired.set(armory ? 11 : 0, 2.4, 0);
    this.desiredSize = 1;
    if (this.renderer) {
      const frame = displayFrame(Boolean(planet), armory);
      frame.position.x = this.desired.x;
      this.targets.add(frame);
      if (armory) {
        this.payload = armoryProjection();
        this.payload.position.set(11, 2.69, .28);
        this.payload.rotation.z = -.28;
        this.targets.add(this.payload);
        for (const [radius, y] of [[1.17, 1.69], [1.49, 2.43], [.87, 3.88]]) {
          const orbit = ring(radius, .018, 0x66d7f4, .54);
          orbit.position.set(11, y, .24);
          orbit.rotation.set(Math.PI * .38, -.17, .12);
          this.targets.add(orbit);
        }
      } else if (!planet) {
        for (const [radius, tilt] of [[3.38, .14], [2.98, .39]]) {
          const orbit = ring(radius, .016, 0x66b9d4, .46);
          orbit.position.set(0, 2.68, -.38);
          orbit.scale.y = .29;
          orbit.rotation.z = tilt;
          this.targets.add(orbit);
        }
      }
    }
    if (!armory) {
      const planetRadius = targets.length === 1 ? 1.32 : .63;
      if (this.renderer && planet) {
        const globe = holographicGlobe(globeRadius, planet, true);
        globe.position.copy(globeCenter);
        globe.rotation.set(.11, -.55, -.17);
        globe.renderOrder = 1;
        this.globes.push(globe);
        this.targets.add(globe);
      }
      for (const [index, target] of targets.entries()) {
        const point = planet ? siteAnchor(target) : new THREE.Vector3(
          (target.x - 50) / 12, targets.length === 1 ? 2.98 : 4.85 - target.y / 21, .85,
        );
        if (this.renderer) {
          if (!planet) {
            const globe = holographicGlobe(planetRadius, target.color, targets.length === 1);
            globe.position.copy(point);
            globe.rotation.set(.16, index * 2.4, -.23);
            globe.renderOrder = 1;
            this.globes.push(globe);
            this.planetTargets.push(globe);
            this.targets.add(globe);
          }
          const halo = ring(planet ? .39 : planetRadius + .18, .018, 0x9aeaff, target.selected ? .92 : .27);
          halo.position.copy(point);
          halo.position.addScaledVector(viewNormal, planet ? .08 : planetRadius + .01);
          halo.rotation.x = -.1;
          halo.renderOrder = 2;
          this.halos.push(halo);
          this.targets.add(halo);
        }
        this.points.push(point);
        this.labels.push(planet ? point : point.clone().addScaledVector(viewUp, -planetRadius - .08));
        const button = document.createElement('button');
        button.type = 'button';
        button.className = planet ? 'ship-target site-target' : 'ship-target planet-target';
        button.dataset.status = target.status;
        button.setAttribute('aria-label', `${target.label}, ${target.status}`);
        button.setAttribute('aria-pressed', String(target.selected));
        button.textContent = planet ? String(index + 1) : target.label;
        button.onclick = () => select(index);
        this.buttons.push(button);
        this.host.append(button);
      }
    }
    this.layout();
  }

  private planetAt(event: MouseEvent) {
    if (!this.renderer || !this.planetTargets.length) return -1;
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (!rect.width || !rect.height) return -1;
    this.pointer.set((event.clientX - rect.left) / rect.width * 2 - 1,
      1 - (event.clientY - rect.top) / rect.height * 2);
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hit = this.raycaster.intersectObjects(this.planetTargets, false)[0];
    return hit ? this.planetTargets.indexOf(hit.object) : -1;
  }

  focus(index: number, follow: boolean) {
    this.buttons.forEach((button, i) => button.setAttribute('aria-pressed', String(i === index)));
    this.halos.forEach((halo, i) => { halo.material.opacity = i === index ? .92 : .27; });
    if (follow && this.points[index]) {
      this.desired.x = this.points[index].x * .25;
      this.desiredSize = 1.14;
    }
  }

  async approach(index: number) {
    if (this.reduced.matches || !this.points[index]) return;
    this.desired.copy(this.points[index]);
    this.desiredSize = 3.1;
    await new Promise(resolve => setTimeout(resolve, 300));
  }

  private layout() {
    const { clientWidth: width, clientHeight: height } = this.host;
    if (!width || !height) return;
    const aspect = width / height, half = Math.max(4.55, aspect * 3.1);
    this.camera.left = -half; this.camera.right = half;
    this.camera.top = half / aspect; this.camera.bottom = -half / aspect;
    this.renderer?.setSize(width, height);
    this.paint(width, height);
  }

  private paint(width: number, height: number) {
    const reduced = this.reduced.matches;
    const time = reduced ? 0 : performance.now() / 1000;
    this.look.lerp(this.desired, reduced ? 1 : .13);
    this.size += (this.desiredSize - this.size) * (reduced ? 1 : .13);
    this.camera.zoom = this.size;
    this.camera.position.copy(this.look).add(cameraOffset);
    this.camera.lookAt(this.look);
    this.camera.updateMatrixWorld(); this.camera.updateProjectionMatrix();
    for (const globe of this.globes) globe.material.uniforms.time.value = time;
    if (this.payload) this.payload.rotation.y = time * .36 + .28;
    this.renderer?.render(this.scene, this.camera);
    this.labels.forEach((point, i) => {
      const p = point.clone().project(this.camera);
      this.buttons[i].style.left = `${(p.x + 1) * width / 2}px`;
      this.buttons[i].style.top = `${(1 - p.y) * height / 2}px`;
    });
  }
  resume() {
    if (this.draw) return;
    const frame = () => {
      this.draw = requestAnimationFrame(frame);
      if (this.host.clientWidth && this.host.clientHeight) this.paint(this.host.clientWidth, this.host.clientHeight);
    };
    frame();
  }
  suspend() { cancelAnimationFrame(this.draw); this.draw = 0; }
  dispose() {
    this.events.abort();
    this.suspend(); this.observer.disconnect(); this.clearTargets();
    disposeGeometry(this.scene);
    this.renderer?.dispose(); this.renderer?.forceContextLoss();
  }
}

function disposeGeometry(group: THREE.Object3D) {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  group.traverse(node => {
    if (node instanceof THREE.InstancedMesh) node.dispose();
    if (node instanceof THREE.Mesh || node instanceof THREE.LineSegments) {
      geometries.add(node.geometry);
      for (const material of [node.material].flat()) materials.add(material);
    }
  });
  geometries.forEach(geometry => geometry.dispose());
  materials.forEach(material => material.dispose());
}
