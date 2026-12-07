import * as THREE from 'three';
import type { Terrain } from './terrain.ts';
import type { CoverPiece } from './cover.ts';

function reflectorEnvironment() {
  // A tiny procedural sky strip gives polished facets an inexpensive, stable reflection.
  const data = new Uint8Array(64 * 32 * 4);
  for (let y = 0; y < 32; y++) for (let x = 0; x < 64; x++) {
    const light = y < 15 ? 0.65 + 0.3 * Math.sin(x / 64 * Math.PI * 2) ** 8 : 0.22;
    const i = (y * 64 + x) * 4;
    data[i] = light * 255; data[i + 1] = light * (y < 15 ? 244 : 180); data[i + 2] = light * (y < 15 ? 235 : 135); data[i + 3] = 255;
  }
  const texture = new THREE.DataTexture(data, 64, 32, THREE.RGBAFormat);
  texture.mapping = THREE.EquirectangularReflectionMapping; texture.colorSpace = THREE.SRGBColorSpace; texture.needsUpdate = true;
  return texture;
}

/** Scenery is merged by material, with no per-prop draw call or per-frame geometry upload. */
export class CoverRenderer {
  readonly group = new THREE.Group();
  private terrain: Terrain | null = null;
  private revision = -1;
  private readonly linePoints: number[] = [];
  private readonly environment = reflectorEnvironment();
  private readonly materials = [
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, flatShading: true }),
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, metalness: 0.3, flatShading: true }),
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.2, metalness: 0.65, envMap: this.environment, envMapIntensity: 1.6, flatShading: true }),
    new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false }),
    new THREE.MeshBasicMaterial({ color: '#ff3e18', transparent: true, opacity: 0.52, side: THREE.DoubleSide, depthWrite: false, toneMapped: false }),
    new THREE.MeshBasicMaterial({ color: '#ff3916', transparent: true, opacity: 0.35, side: THREE.DoubleSide, depthWrite: false, toneMapped: false }),
    // Biome flames (smoking crater): additive and flickering, coloured per piece.
    new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }),
  ];
  private clear() { for (const child of this.group.children) (child as THREE.Mesh).geometry.dispose(); this.group.clear(); this.linePoints.length = 0; }
  update(terrain: Terrain, time: number) {
    (this.materials[5] as THREE.MeshBasicMaterial).opacity = 0.12 + (0.5 + Math.sin(time * 27) * 0.5) * 0.27;
    (this.materials[6] as THREE.MeshBasicMaterial).opacity = 0.7 + Math.sin(time * 13) * 0.12 + Math.sin(time * 31) * 0.08;
    if (this.terrain === terrain && this.revision === terrain.cover.revision) return;
    this.terrain = terrain; this.revision = terrain.cover.revision; this.clear();
    const buffers = this.materials.map(() => ({ positions: [] as number[], colors: [] as number[] }));
    const color = new THREE.Color();
    const faces = [[0, 2, 1], [1, 2, 3], [4, 5, 6], [5, 7, 6], [0, 1, 4], [1, 5, 4], [2, 6, 3], [3, 6, 7], [0, 4, 2], [2, 4, 6], [1, 3, 5], [3, 7, 5]];
    for (const o of terrain.cover.objects) for (const p of o.pieces) {
      const alien = o.style === 'sectoid', energy = p.material === 'energy', accent = p.material === 'accent';
      const material = p.material === 'flame' ? 6 : energy ? o.state === 1 ? 5 : 4 : accent ? 3 : p.material === 'stone' ? 0 : alien && p.material === 'armor' ? 2 : 1;
      const buffer = buffers[material];
      if (p.color) color.set(p.color);
      else color.set(accent ? alien ? '#ff2818' : '#b7db45' : p.material === 'stone' ? terrain.palette?.rocks[o.id % terrain.palette.rocks.length] ?? '#986457'
        : alien ? p.material === 'armor' ? '#b3b0af' : '#594234' : p.material === 'frame' ? '#46434b' : '#777580');
      if (o.state === 1 && !energy) color.multiplyScalar(0.64);
      const co = Math.cos(o.angle), so = Math.sin(o.angle), c = Math.cos(o.angle + p.angle), s = Math.sin(o.angle + p.angle);
      const cx = o.x + p.x * co + p.z * so, cz = o.z - p.x * so + p.z * co;
      const vertex = (i: number) => {
        const top = (i & 4) !== 0, x = ((i & 1) ? 1 : -1) * p.width / 2 * (top ? p.taper : 1), z = ((i & 2) ? 1 : -1) * p.depth / 2 * (top ? p.taper : 1);
        buffer.positions.push(cx + x * c + z * s, o.base + p.y + (top ? p.height : 0), cz - x * s + z * c);
        color.toArray(buffer.colors, buffer.colors.length);
      };
      for (const face of faces) for (const i of [face[0], face[2], face[1]]) vertex(i);
      // Shield frames and a few solid trim bands make low-poly silhouettes readable from above.
      if (energy) this.addShieldLines(o.x, o.z, o.base, o.angle, p, o.state === 1);
    }
    for (let i = 0; i < buffers.length; i++) {
      const b = buffers[i]; if (!b.positions.length) continue;
      const geometry = new THREE.BufferGeometry(); geometry.setAttribute('position', new THREE.Float32BufferAttribute(b.positions, 3));
      geometry.setAttribute('color', new THREE.Float32BufferAttribute(b.colors, 3)); geometry.computeVertexNormals(); geometry.computeBoundingSphere();
      const mesh = new THREE.Mesh(geometry, this.materials[i]); mesh.name = `cover-batch-${i}`; this.group.add(mesh);
    }
    if (this.linePoints.length) {
      const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(this.linePoints, 3));
      this.group.add(new THREE.LineSegments(geo, this.lineMaterial));
    }
  }
  private addShieldLines(x: number, z: number, base: number, angle: number, p: CoverPiece, damaged: boolean) {
    const c = Math.cos(angle), s = Math.sin(angle);
    const vertex = (a: number, y: number) => this.linePoints.push(x + a * c, base + y, z - a * s);
    for (const y of [p.y, p.y + p.height]) { vertex(-p.width / 2, y); vertex(p.width / 2, y); }
    if (damaged) { vertex(-0.5, p.y); vertex(0.15, p.y + p.height * 0.6); vertex(0.15, p.y + p.height * 0.6); vertex(0.4, p.y + p.height); }
  }
  private readonly lineMaterial = new THREE.LineBasicMaterial({ color: '#ff8b43', toneMapped: false });
  dispose() { this.clear(); for (const material of this.materials) material.dispose(); this.lineMaterial.dispose(); this.environment.dispose(); }
}
