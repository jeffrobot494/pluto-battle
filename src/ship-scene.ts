import * as THREE from 'three';

export type ShipStation = 'campaign' | 'armory';
export interface ShipTarget { label: string; status: string; color: string; x: number; y: number; selected: boolean }

export class ShipScene {
  private scene = new THREE.Scene();
  private camera = new THREE.OrthographicCamera(-5, 5, 4, -4, .1, 70);
  private renderer?: THREE.WebGLRenderer;
  private look = new THREE.Vector3(0, 2.4, 0);
  private desired = this.look.clone();
  private size = 1;
  private desiredSize = 1;
  private targets = new THREE.Group();
  private buttons: HTMLButtonElement[] = [];
  private points: THREE.Vector3[] = [];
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
    }
    this.scene.add(new THREE.HemisphereLight(0xbfedff, 0x171a2c, 2));
    const lamp = new THREE.DirectionalLight(0x8adbd9, 2);
    lamp.position.set(2, 7, 6);
    this.scene.add(lamp, this.targets);
    this.box(0, -.36, .4, 29, .65, 8, 0x203443);
    this.box(0, 2.3, -2.3, 29, 5.3, .3, 0x152632);
    for (let x = -8; x <= 16; x += 3) {
      this.box(x, 2.4, -2.1, .18, 4.8, .26, 0x41606a);
      this.box(x + 1.5, 4.5, -2.06, 2.25, .05, .1, 0x71c1bb, true);
    }
    this.box(0, .34, 0, 8, .46, 2.8, 0x244554);
    this.box(0, .59, 0, 7.7, .05, 2.65, 0x3f8c8d, true);
    this.box(11, 2.3, -.72, 6.6, 3.65, .42, 0x395361);
    for (let row = 0; row < 3; row++) {
      this.box(11, 1.18 + row * .88, -.44, 5.8, .62, .12, 0x152631);
      this.box(10.5, 1.18 + row * .88, -.34, 3.2 - row * .44, .17, .12, 0x75bdb5, true);
    }
    this.observer = new ResizeObserver(() => this.layout());
    this.observer.observe(host);
    this.resume();
  }

  private box(x: number, y: number, z: number, w: number, h: number, d: number, color: number, glow = false) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), glow ? new THREE.MeshBasicMaterial({ color }) : new THREE.MeshStandardMaterial({ color }));
    mesh.position.set(x, y, z);
    this.scene.add(mesh);
  }

  private clearTargets() {
    for (const button of this.buttons) button.remove();
    this.buttons = []; this.points = [];
    this.targets.traverse(node => {
      if (node instanceof THREE.Mesh) { node.geometry.dispose(); node.material.dispose(); }
    });
    this.targets.clear();
  }

  show(station: ShipStation, targets: ShipTarget[], planet: string | undefined, select: (index: number) => void) {
    this.clearTargets();
    this.desired.set(station === 'armory' ? 11 : 0, 2.4, 0);
    this.desiredSize = 1;
    if (station === 'campaign') {
      if (planet) {
        const globe = new THREE.Mesh(new THREE.SphereGeometry(2.65, 24, 12), new THREE.MeshStandardMaterial({ color: planet, roughness: .9, flatShading: true }));
        globe.position.set(0, 2.5, -.86);
        this.targets.add(globe);
      }
      for (const [index, target] of targets.entries()) {
        const point = new THREE.Vector3((target.x - 50) / 12, 4.85 - target.y / 21, 1.4);
        const shape = planet ? new THREE.BoxGeometry(.34, .29, .31) : new THREE.IcosahedronGeometry(target.selected ? .69 : .55, 2);
        const mesh = new THREE.Mesh(shape, new THREE.MeshStandardMaterial({ color: target.color, roughness: .84, flatShading: true,
          emissive: target.color, emissiveIntensity: target.selected ? .25 : .07 }));
        mesh.position.copy(point); mesh.rotation.y = .46;
        this.targets.add(mesh);
        this.points.push(point);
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

  focus(index: number, follow: boolean) {
    this.buttons.forEach((button, i) => button.setAttribute('aria-pressed', String(i === index)));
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
    const aspect = width / height, half = Math.max(5, aspect * 3.1);
    this.camera.left = -half; this.camera.right = half;
    this.camera.top = half / aspect; this.camera.bottom = -half / aspect;
    this.renderer?.setSize(width, height);
    this.paint(width, height);
  }

  private paint(width: number, height: number) {
    this.look.lerp(this.desired, this.reduced.matches ? 1 : .13);
    this.size += (this.desiredSize - this.size) * (this.reduced.matches ? 1 : .13);
    this.camera.zoom = this.size;
    this.camera.position.copy(this.look).add(new THREE.Vector3(0, 1.6, 15));
    this.camera.lookAt(this.look);
    this.camera.updateMatrixWorld(); this.camera.updateProjectionMatrix();
    this.renderer?.render(this.scene, this.camera);
    this.points.forEach((point, i) => {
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
    this.suspend(); this.observer.disconnect(); this.clearTargets();
    this.scene.traverse(node => { if (node instanceof THREE.Mesh) { node.geometry.dispose(); node.material.dispose(); } });
    this.renderer?.dispose(); this.renderer?.forceContextLoss();
  }
}
