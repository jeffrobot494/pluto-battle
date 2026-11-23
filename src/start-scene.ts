import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { StartBattle } from './start-battle.ts';
import { makeStartTable } from './start-table.ts';

const modelURL = new URL('./assets/lower-bridge.glb', import.meta.url).href;
const skyURL = new URL('./assets/start-sky.webp', import.meta.url).href;
const planetURL = new URL('./assets/start-planet.webp', import.meta.url).href;
const dustURL = new URL('./assets/start-dust.webp', import.meta.url).href;
const mapURL = new URL('./assets/start-map.webp', import.meta.url).href;
const effectsURL = new URL('./assets/start-effects.webp', import.meta.url).href;

function loadTexture(url: string) {
  return new THREE.TextureLoader().loadAsync(url).then(texture => {
    texture.colorSpace = THREE.SRGBColorSpace;
    return texture;
  });
}

async function loadAssets(signal: AbortSignal) {
  const glb = fetch(modelURL, { signal }).then(async response => {
    if (!response.ok) throw new Error(`Bridge asset returned ${response.status}`);
    const { scene } = await new GLTFLoader().parseAsync(await response.arrayBuffer(), '');
    return scene;
  });
  const textures = [skyURL, planetURL, dustURL, mapURL, effectsURL].map(loadTexture);
  const loads = await Promise.allSettled([glb, ...textures] as const);
  const [model, sky, planet, dust, map, effects] = loads;
  if (!signal.aborted && model.status === 'fulfilled' && sky.status === 'fulfilled' &&
    planet.status === 'fulfilled' && dust.status === 'fulfilled' &&
    map.status === 'fulfilled' && effects.status === 'fulfilled') {
    return [model.value, sky.value, planet.value, dust.value, map.value, effects.value] as const;
  }
  for (const load of loads) {
    if (load.status !== 'fulfilled') continue;
    if (load.value instanceof THREE.Texture) load.value.dispose();
    else disposeScene(load.value);
  }
  throw loads.find(load => load.status === 'rejected')?.reason ?? signal.reason;
}

function disposeScene(root: THREE.Object3D, textures: THREE.Texture[] = []) {
  const images = new Set<ImageBitmap>();
  const textureSet = new Set(textures);
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  root.traverse(node => {
    if (node instanceof THREE.InstancedMesh) node.dispose();
    if (!(node instanceof THREE.Mesh)) return;
    geometries.add(node.geometry);
    for (const material of [node.material].flat()) materials.add(material);
  });
  for (const material of materials) {
    for (const value of Object.values(material)) if (value instanceof THREE.Texture) textureSet.add(value);
    material.dispose();
  }
  geometries.forEach(geometry => geometry.dispose());
  for (const texture of textureSet) {
    if (typeof ImageBitmap !== 'undefined' && texture.image instanceof ImageBitmap) images.add(texture.image);
    texture.dispose();
  }
  images.forEach(image => image.close());
}

function makeSky(texture: THREE.Texture) {
  const sky = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
    uniforms: { stars: { value: texture }, aspect: { value: 1 } },
    vertexShader: `
      varying vec2 screenUV;
      void main() { screenUV = uv; gl_Position = vec4(position.xy, .9999, 1.); }
    `,
    fragmentShader: `
      uniform sampler2D stars;
      uniform float aspect;
      varying vec2 screenUV;
      void main() {
        vec2 scale = vec2(clamp(aspect / 1.28, .58, 1.), min(1.28 / aspect, 1.));
        vec2 p = (screenUV - .5) * scale + .5;
        vec3 background = texture2D(stars, p).rgb;
        float falloff = smoothstep(.25, .82, length(screenUV - vec2(.48, .65)));
        gl_FragColor = vec4(background * (1.19 - .65 * falloff), 1.);
        #include <colorspace_fragment>
      }
    `,
    depthWrite: false,
    depthTest: false,
  }));
  sky.frustumCulled = false;
  sky.renderOrder = -10;
  return sky;
}

function makePlanet(terrain: THREE.Texture, dust: THREE.Texture) {
  dust.colorSpace = THREE.NoColorSpace;
  dust.wrapS = THREE.RepeatWrapping;
  return new THREE.Mesh(new THREE.SphereGeometry(1, 96, 56), new THREE.ShaderMaterial({
    uniforms: { terrainArt: { value: terrain }, dustMask: { value: dust }, weatherDrift: { value: 0 } },
    vertexShader: `
      varying vec2 surfaceUV;
      varying vec3 surfaceNormal;
      void main() {
        surfaceUV = uv;
        surfaceNormal = normalMatrix * normal;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }
    `,
    fragmentShader: `
      uniform sampler2D terrainArt;
      uniform sampler2D dustMask;
      uniform float weatherDrift;
      varying vec2 surfaceUV;
      varying vec3 surfaceNormal;
      void main() {
        vec3 n = normalize(surfaceNormal);
        vec3 terrain = texture2D(terrainArt, surfaceUV).rgb;
        float day = max(0., dot(n, normalize(vec3(-.38, .91, .19))));
        float edge = 1. - max(n.z, 0.);
        float rim = pow(edge, 4.5);
        float horizon = pow(edge, 24.);
        float dust = texture2D(dustMask, surfaceUV - vec2(weatherDrift, 0.)).r;
        vec3 litGround = terrain * (.34 + day * .82);
        vec3 cloud = vec3(.76, .47, .29) * (.62 + .48 * day);
        vec3 color = mix(litGround, cloud, dust * .93) +
          vec3(.27, .095, .032) * rim * (.43 + day * .56) +
          vec3(.19, .38, .65) * horizon * (.25 + day * .69);
        gl_FragColor = vec4(color, 1.);
        #include <colorspace_fragment>
      }
    `,
  }));
}

export class StartScene {
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.OrthographicCamera(-5, 5, 9, -9, .1, 200);
  private readonly events = new AbortController();
  private readonly reduced = matchMedia('(prefers-reduced-motion: reduce)');
  private readonly observer: ResizeObserver;
  private readonly safeFrame: HTMLElement;
  private readonly sky;
  private readonly planet;
  private readonly table;
  private readonly battle;
  private readonly bridge: THREE.Object3D;
  private readonly deckGlobe: THREE.Mesh;
  private readonly capital: THREE.Object3D;
  private readonly heads: THREE.Object3D[];
  private readonly point = new THREE.Vector3();
  private readonly sizes = { width: 0, height: 0 };
  private pixelRatio = 1.25;
  private slow = false;
  private pace = 0;
  private frame = 0;
  private prior = 0;
  private nextRenderAt = 0;
  private time = 0;
  private lost = false;
  private lift = 0;

  static async open(host: HTMLElement, buttons: HTMLButtonElement[], signal: AbortSignal) {
    const [model, ...textures] = await loadAssets(signal);
    let renderer: THREE.WebGLRenderer | undefined;
    try {
      if (signal.aborted) throw signal.reason;
      renderer = new THREE.WebGLRenderer({ antialias: devicePixelRatio <= 1, alpha: false, powerPreference: 'low-power' });
      return new StartScene(host, buttons, renderer, model, textures);
    } catch (error) {
      renderer?.dispose();
      renderer?.forceContextLoss();
      renderer?.domElement.remove();
      disposeScene(model, textures);
      throw error;
    }
  }

  private constructor(
    private readonly host: HTMLElement,
    private readonly buttons: HTMLButtonElement[],
    private readonly renderer: THREE.WebGLRenderer,
    model: THREE.Group,
    private readonly textures: [THREE.Texture, THREE.Texture, THREE.Texture, THREE.Texture, THREE.Texture],
  ) {
    const [sky, planet, dust, map, effects] = textures;
    this.sky = makeSky(sky);
    this.planet = makePlanet(planet, dust);
    this.table = makeStartTable(map, this.buttons.length);
    this.bridge = model.getObjectByName('Bridge')!;
    this.capital = model.getObjectByName('Capital')!;
    this.heads = ['OfficerLeftHead', 'OfficerRightHead'].map(name => model.getObjectByName(name)!);
    this.battle = new StartBattle(model.getObjectByName('Fighter')!, effects, this.planet);
    this.bridge.rotation.x = .59;
    this.deckGlobe = new THREE.Mesh(new THREE.SphereGeometry(.36, 12, 7), new THREE.MeshBasicMaterial({
      color: '#9cf46c', wireframe: true, transparent: true, opacity: .64, depthWrite: false,
    }));
    this.deckGlobe.position.set(0, -2.08, -7.55);
    this.bridge.add(this.table.group, this.deckGlobe);
    this.capital.rotation.set(.18, -.14, -.065);
    const fill = new THREE.HemisphereLight('#c6baff', '#393259', 1.8);
    const key = new THREE.DirectionalLight('#dfd4ff', 2.15);
    key.position.set(-3, 8, 4);
    this.scene.add(this.sky, this.planet, this.bridge, this.capital, this.battle.group, fill, key);
    this.camera.position.z = 65;
    this.safeFrame = this.host.parentElement!.querySelector<HTMLElement>('.start-safe-frame')!;
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, this.pixelRatio));
    const { domElement } = renderer;
    host.prepend(domElement);
    const options = { signal: this.events.signal };
    domElement.addEventListener('webglcontextlost', event => {
      event.preventDefault();
      this.lost = true;
      this.pause();
      this.host.parentElement?.removeAttribute('data-live');
    }, options);
    domElement.addEventListener('webglcontextrestored', () => {
      this.lost = false;
      this.layout();
    }, options);
    document.addEventListener('visibilitychange', () => document.hidden ? this.pause() : this.resume(), options);
    this.reduced.addEventListener('change', () => {
      this.pause();
      this.paint();
      this.resume();
    }, options);
    for (const [i, button] of this.buttons.entries()) {
      const update = () => {
        const control = this.table.controls[i];
        const pressed = button.matches(':active');
        control.face.position.y = pressed ? -.045 : 0;
        control.face.material.emissiveIntensity = button.matches(':hover, :focus') ? .16 : control.idle;
        if (this.reduced.matches) this.paint();
      };
      for (const event of ['pointerenter', 'pointerleave', 'pointerdown', 'pointerup', 'pointercancel', 'focus', 'blur', 'keydown', 'keyup']) {
        button.addEventListener(event, update, options);
      }
    }
    this.observer = new ResizeObserver(() => this.layout());
    this.observer.observe(host);
    this.observer.observe(this.safeFrame);
    this.layout();
  }

  private layout() {
    const { clientWidth: px, clientHeight: py } = this.host;
    if (!px || !py) {
      this.sizes.width = 0;
      this.pause();
      return;
    }
    if (this.lost) return;
    const aspect = px / py;
    const height = Math.max(10, 10 / aspect);
    const width = height * aspect;
    const unit = Math.min(1.19, height / 10.6);
    const visibleWidth = Math.min(width, 20);
    this.lift = Math.min(.143, Math.max(0, aspect - 1) * .17) * height;
    const parent = this.host.parentElement!;
    const safeWidthScale = Math.max(.74, this.safeFrame.clientWidth / px);
    const bottom = py - this.safeFrame.clientHeight;
    this.sizes.width = px;
    this.sizes.height = py;
    this.camera.left = -width / 2;
    this.camera.right = width / 2;
    this.camera.top = height / 2;
    this.camera.bottom = -height / 2;
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld();
    this.sky.material.uniforms.aspect.value = aspect;
    const radius = Math.max(12.6, visibleWidth * .80, height * .68);
    this.planet.scale.setScalar(radius);
    this.planet.position.set(0, height * .231 - radius + this.lift, -radius - 18);
    this.planet.rotation.set(-.24, -.38, -.13);
    this.bridge.scale.set(unit * safeWidthScale, unit, unit);
    this.bridge.position.y = -height / 2 + 2.44 * unit - this.lift * .17 + Math.max(0, bottom - 22) * height / py;
    this.capital.scale.setScalar(Math.min(1.48, visibleWidth / 10) * .71);
    this.battle.resize(width, height, this.lift);
    this.renderer.setSize(px, py, false);
    this.bridge.updateMatrixWorld(true);
    for (const [i, { plate }] of this.table.controls.entries()) {
      this.point.set(0, .09, 0);
      plate.localToWorld(this.point).project(this.camera);
      const style = this.buttons[i].style;
      style.setProperty('--button-x', `${(this.point.x + 1) * px * .5}px`);
      style.setProperty('--button-y', `${(1 - this.point.y) * py * .5}px`);
      style.setProperty('--button-width', `${Math.max(48, 1.89 * 3 / this.buttons.length * px / width * this.bridge.scale.x)}px`);
    }
    this.paint();
    parent.setAttribute('data-live', '');
    this.resume();
  }

  private paint() {
    if (!this.sizes.width || this.lost) return;
    const time = this.reduced.matches ? 2.77 : this.time;
    const { right, top } = this.camera;
    const wide = Math.min(this.lift / top * 3.6, 1);
    this.capital.position.set(-Math.min(right, 10) * (.49 + wide * .22) + Math.sin(time * .31) * .30,
      top * (.49 - wide * .03) + Math.sin(time * .61) * .095, -13);
    this.heads[0].rotation.y = Math.sin(time * .65) * .055;
    this.heads[1].rotation.y = Math.sin(time * .75 + 1.3) * .082;
    this.heads[1].rotation.x = Math.sin(time * 1.35) * .026;
    this.deckGlobe.rotation.y = time * .46;
    this.table.display.uniforms.time.value = time;
    this.planet.material.uniforms.weatherDrift.value = (time * .0028) % 1;
    this.battle.update(time, this.slow);
    this.renderer.render(this.scene, this.camera);
  }

  private tick = (now: number) => {
    this.frame = requestAnimationFrame(this.tick);
    const elapsed = this.prior ? now - this.prior : 0;
    this.prior = now;
    this.time += elapsed / 1000;
    if (!this.slow && elapsed) {
      this.pace = Math.max(0, this.pace + (elapsed > 22 ? 2 : -1));
      if (this.pace > 60) {
        this.pace = 0;
        if (this.pixelRatio > 1 && this.renderer.getPixelRatio() > 1) {
          this.pixelRatio = 1;
          this.renderer.setPixelRatio(1);
        } else {
          this.slow = true;
        }
      }
    }
    if (now + 1 < this.nextRenderAt) return;
    const interval = 1000 / (this.slow ? 30 : 60);
    this.nextRenderAt += interval;
    if (this.nextRenderAt <= now) this.nextRenderAt = now + interval;
    this.paint();
  };

  private resume() {
    if (this.sizes.width && !this.frame && !this.lost && !document.hidden && !this.reduced.matches) {
      this.frame = requestAnimationFrame(this.tick);
    }
  }

  private pause() {
    cancelAnimationFrame(this.frame);
    this.frame = this.prior = this.nextRenderAt = 0;
  }

  dispose() {
    if (this.events.signal.aborted) return;
    this.pause();
    this.events.abort();
    this.observer.disconnect();
    disposeScene(this.scene, this.textures);
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
  }
}
