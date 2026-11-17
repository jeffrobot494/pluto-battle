import * as THREE from 'three';

const CYCLE = 16;
const PASSES = [
  { start: -2.4, duration: 8.1, height: .062, direction: 1, size: .44, lane: 0 },
  { start: .9, duration: 7.7, height: -.006, direction: -1, size: .29, lane: 1 },
  { start: 4.2, duration: 6.8, height: .116, direction: 1, size: .24, lane: 2 },
  { start: 7.0, duration: 8.8, height: .036, direction: -1, size: .41, lane: 1 },
  { start: 11.2, duration: 7.0, height: .125, direction: 1, size: .27, lane: 2 },
];
// Events are surface-relative. Bomb flight and the resulting burst share the impact time.
const BOMBS = [
  { pass: 0, release: 1.85, impact: 2.58, x: .11, y: -.026 },
  { pass: 3, release: 11.20, impact: 12.03, x: -.17, y: -.05 },
];
const STRIKES = [
  { impact: .12, x: -.24, y: .020, size: .59 },
  { impact: 4.90, x: .28, y: .085, size: .64 },
  { impact: 7.15, x: -.11, y: .13, size: .40 },
  { impact: 8.22, x: .18, y: .014, size: .74 },
  { impact: 14.62, x: .30, y: -.037, size: .55 },
  ...BOMBS.map(bomb => ({ ...bomb, size: 1.05 })),
];
const BEAMS = 24;
const PARTICLES = 32;
const colors = {
  exhaust: new THREE.Color('#85f66c'),
  laser: new THREE.Color('#b8ff97'),
  missile: new THREE.Color('#ffd379'),
};

function instances(geometry: THREE.BufferGeometry, material: THREE.Material, capacity: number) {
  const mesh = new THREE.InstancedMesh(geometry, material, capacity);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.count = 0;
  mesh.frustumCulled = false;
  return mesh;
}

export class StartBattle {
  readonly group = new THREE.Group();
  private readonly ships: THREE.InstancedMesh[] = [];
  private readonly beams = instances(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial(), BEAMS);
  private readonly opacity = new THREE.InstancedBufferAttribute(new Float32Array(PARTICLES), 1).setUsage(THREE.DynamicDrawUsage);
  private readonly tile = new THREE.InstancedBufferAttribute(new Float32Array(PARTICLES), 1).setUsage(THREE.DynamicDrawUsage);
  private readonly sprites: THREE.InstancedMesh;
  private readonly dummy = new THREE.Object3D();
  private readonly position = new THREE.Vector3();
  private readonly target = new THREE.Vector3();
  private readonly release = new THREE.Vector3();
  private readonly projectile = new THREE.Vector3();
  private span = 10;
  private height = 18;
  private unit = 1;
  private lift = 0;

  constructor(fighter: THREE.Object3D, atlas: THREE.Texture, private readonly planet: THREE.Object3D) {
    fighter.traverse(node => {
      if (node instanceof THREE.Mesh) this.ships.push(instances(node.geometry, node.material, PASSES.length));
    });
    const quad = new THREE.PlaneGeometry(1, 1);
    quad.setAttribute('opacity', this.opacity);
    quad.setAttribute('tile', this.tile);
    this.sprites = instances(quad, new THREE.ShaderMaterial({
      uniforms: { atlas: { value: atlas } },
      vertexShader: `
        attribute float opacity;
        attribute float tile;
        varying vec2 spriteUV;
        varying float alpha;
        void main() {
          spriteUV = (mix(vec2(.012), vec2(.988), uv) + vec2(mod(tile, 2.), 1. - floor(tile / 2.))) * .5;
          alpha = opacity;
          gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.);
        }
      `,
      fragmentShader: `
        uniform sampler2D atlas;
        varying vec2 spriteUV;
        varying float alpha;
        void main() {
          vec4 sprite = texture2D(atlas, spriteUV);
          gl_FragColor = vec4(sprite.rgb, sprite.a * alpha);
          #include <colorspace_fragment>
        }
      `,
      transparent: true,
      depthWrite: false,
    }), PARTICLES);
    this.sprites.renderOrder = 2;
    for (let i = 0; i < BEAMS; i++) this.beams.setColorAt(i, colors.exhaust);
    this.beams.instanceColor!.setUsage(THREE.DynamicDrawUsage);
    this.group.add(...this.ships, this.beams, this.sprites);
  }

  resize(width: number, height: number, lift: number) {
    this.span = Math.min(width, 20);
    this.height = height;
    this.unit = Math.min(1.37, this.span / 10);
    this.lift = lift;
  }

  private path(pass: typeof PASSES[number], time: number, point: THREE.Vector3) {
    const progress = THREE.MathUtils.euclideanModulo(time - pass.start, CYCLE) / pass.duration;
    const x = (progress - .5) * (this.span + 3.5) * pass.direction;
    const y = pass.height * this.height + this.lift + Math.sin(progress * Math.PI * 2 + pass.lane) * .48 * this.unit;
    return point.set(x, y, -14 - pass.lane);
  }

  private surface(x: number, y: number, point: THREE.Vector3) {
    const { position, scale } = this.planet;
    const wx = x * this.span, wy = y * this.height + this.lift;
    const depth = Math.sqrt(Math.max(0, scale.x ** 2 - wx ** 2 - (wy - position.y) ** 2));
    return point.set(wx, wy, position.z + depth + .13);
  }

  private beam(x: number, y: number, z: number, length: number, width: number, angle: number, color: THREE.Color) {
    const slot = this.beams.count++;
    this.dummy.position.set(x, y, z);
    this.dummy.rotation.set(0, 0, angle);
    this.dummy.scale.set(length, width, width);
    this.dummy.updateMatrix();
    this.beams.setMatrixAt(slot, this.dummy.matrix);
    this.beams.setColorAt(slot, color);
  }

  private sprite(x: number, y: number, z: number, width: number, height: number, angle: number, tile: number, opacity: number) {
    const slot = this.sprites.count++;
    this.dummy.position.set(x, y, z);
    this.dummy.rotation.set(0, 0, angle);
    this.dummy.scale.set(width, height, 1);
    this.dummy.updateMatrix();
    this.sprites.setMatrixAt(slot, this.dummy.matrix);
    this.tile.setX(slot, tile);
    this.opacity.setX(slot, opacity);
  }

  update(time: number, low: boolean) {
    const t = time % CYCLE;
    this.beams.count = this.sprites.count = 0;
    let visible = 0;
    for (const pass of PASSES) {
      const age = THREE.MathUtils.euclideanModulo(t - pass.start, CYCLE);
      if (age > pass.duration || (low && pass.size < .27)) continue;
      const { x, y, z } = this.path(pass, t, this.position);
      const size = pass.size * this.unit;
      const bank = Math.cos(age * 2.1 + pass.lane) * .21;
      this.dummy.position.copy(this.position);
      this.dummy.rotation.set(.32 + bank, pass.direction < 0 ? Math.PI : 0, bank * .37);
      this.dummy.scale.setScalar(size);
      this.dummy.updateMatrix();
      this.ships.forEach(mesh => mesh.setMatrixAt(visible, this.dummy.matrix));
      visible++;
      this.beam(x - pass.direction * size * 1.4, y, z + .05, size * 2.0, size * .07, 0, colors.exhaust);
      const volley = (age + pass.lane * .17) % 2.52;
      if (volley < .46) {
        for (let shot = 0; shot < 2; shot++) {
          const progress = (volley - shot * .09) / .30;
          if (progress < 0 || progress > 1) continue;
          this.beam(x + pass.direction * (size + progress * 1.15), y - progress * .20, z + .13,
            size * 1.22, .027 * this.unit, -pass.direction * .13, colors.laser);
        }
      }
    }
    for (const bomb of BOMBS) {
      if (t < bomb.release || t >= bomb.impact) continue;
      const a = this.path(PASSES[bomb.pass], bomb.release, this.release);
      const b = this.surface(bomb.x, bomb.y, this.target);
      const progress = (t - bomb.release) / (bomb.impact - bomb.release);
      const point = this.projectile.lerpVectors(a, b, progress);
      point.y += .35 * Math.sin(Math.PI * progress);
      this.beam(point.x, point.y, point.z, .22 * this.unit, .055 * this.unit,
        Math.atan2(b.y - a.y, b.x - a.x), colors.missile);
    }
    for (const strike of STRIKES) {
      const age = THREE.MathUtils.euclideanModulo(t - strike.impact, CYCLE);
      if (age > 5.4) continue;
      const { x, y, z } = this.surface(strike.x, strike.y, this.position);
      const size = strike.size * this.unit * 1.30;
      for (let i = 0; i < (low ? 2 : 4); i++) {
        const p = (age - .29 - i * .24) / (4.2 + i * .20);
        if (p < 0 || p > 1) continue;
        const drift = p * (.38 + i * .24);
        const spread = size * (.48 + p * 1.21);
        this.sprite(x + drift, y + size * (.18 + i * .12 + p * 1.47), z + .28,
          spread * 1.24, spread, .6 * i + p * .34, 1, Math.sin(Math.PI * p) ** .65 * .79);
      }
      if (age < .98) {
        const flash = size * (1.15 + age * 1.40);
        this.sprite(x, y, z + .25, flash, flash, 0, 2, (1 - age / .98) * .90);
        this.sprite(x, y + age * size * .45, z + .30, size * (.56 + age * .8),
          size * (.52 + age * 1.21), age * .36, 0, 1 - age * .92);
        this.sprite(x + age * size * .09, y + age * size * .75, z + .32,
          size * (.33 + age * .99), size * (.28 + age * .59), -age, 0, .80 * (1 - age));
      }
      if (age < .61 && !low) {
        const ring = size * (.31 + age * 3.8);
        this.sprite(x, y, z + .34, ring, ring * .30, 0, 3, .75 * (1 - age / .61));
      }
    }
    for (const mesh of this.ships) {
      mesh.count = visible;
      mesh.instanceMatrix.needsUpdate = true;
    }
    this.beams.instanceMatrix.needsUpdate = this.sprites.instanceMatrix.needsUpdate = true;
    this.beams.instanceColor!.needsUpdate = this.opacity.needsUpdate = this.tile.needsUpdate = true;
  }
}
