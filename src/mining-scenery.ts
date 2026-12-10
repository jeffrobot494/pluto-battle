import * as THREE from 'three';
import { random } from './random.ts';
import { biomeProp, type BiomeCoverKind } from './biome-props.ts';
import type { CoverPiece } from './cover.ts';
import type { Terrain } from './terrain.ts';

export interface SceneryReservation { x: number; z: number; radius: number }

/**
 * Render-only mining-outpost dressing outside the playable rectangle (Level.scenery 'mining', Epsilon IV), laid over
 * the sandy basin (sand-scenery.ts): a small annex of the outpost's own prefab huts, drill rig, ore hauler and ore heaps
 * (biome-props.ts shapes, merged), spoil heaps, compacted haul roads and ore stains, and a few slow dust puffs over the
 * workings. Four draws, seeded, nothing here touches collision. Returns the ground it took so the sand keeps clear.
 */
export function addMiningScenery(world: THREE.Group, terrain: Terrain, bottom: number, backdrop: THREE.InstancedMesh): SceneryReservation[] {
  const rng = random(terrain.seed ^ 0x2d1e7a5), group = new THREE.Group();
  group.name = 'mining-scenery';
  const hw = terrain.halfWidth, hd = terrain.halfDepth;
  const solid = { positions: [] as number[], colors: [] as number[] }, glow = { positions: [] as number[], colors: [] as number[] };
  const stainPositions: number[] = [], stainColors: number[] = [], stainUv: number[] = [], stainAlpha: number[] = [];
  const puffs: { x: number; y: number; z: number; size: number }[] = [];
  const color = new THREE.Color(), dummy = new THREE.Object3D(), point = new THREE.Vector3(), matrix = new THREE.Matrix4();
  const stone = new THREE.IcosahedronGeometry(1, 0);
  const spoil = ['#7d4636', '#6b3a32', '#5a3029', '#83493a'].map(c => new THREE.Color(c));
  const taken: SceneryReservation[] = [];
  for (let i = 0; i < backdrop.count; i++) {
    backdrop.getMatrixAt(i, matrix); matrix.decompose(dummy.position, dummy.quaternion, dummy.scale);
    taken.push({ x: dummy.position.x, z: dummy.position.z, radius: Math.max(dummy.scale.x, dummy.scale.z) * 0.9 });
  }
  const reserved: SceneryReservation[] = [];
  // Well clear of the cube's walls (so its boundary stays crisp) and of the perimeter boulders and each other.
  const clear = (x: number, z: number, radius: number) =>
    (Math.abs(x) > hw + radius + 2.5 || Math.abs(z) > hd + radius + 2.5)
    && Math.abs(x) < 115 - radius && Math.abs(z) < 115 - radius
    && taken.every(t => Math.hypot(x - t.x, z - t.z) > t.radius + radius);
  const claim = (x: number, z: number, radius: number) => { const r = { x, z, radius }; taken.push(r); reserved.push(r); };

  const faces = [[0, 2, 1], [1, 2, 3], [4, 5, 6], [5, 7, 6], [0, 1, 4], [1, 5, 4], [2, 6, 3], [3, 6, 7], [0, 4, 2], [2, 4, 6], [1, 3, 5], [3, 7, 5]];
  const pieces: CoverPiece[] = [];
  /** The prop exactly as the battlefield draws it (cover-renderer.ts tapered boxes), merged into two buffers. */
  const prop = (kind: BiomeCoverKind, x: number, z: number, angle: number) => {
    pieces.length = 0; biomeProp(kind, 0, pieces);
    const co = Math.cos(angle), so = Math.sin(angle);
    for (const p of pieces) {
      const buffer = p.material === 'accent' ? glow : solid;
      color.set(p.color ?? '#777580');
      const c = Math.cos(angle + p.angle), s = Math.sin(angle + p.angle), cx = x + p.x * co + p.z * so, cz = z - p.x * so + p.z * co;
      for (const face of faces) for (const i of [face[0], face[2], face[1]]) {
        const top = (i & 4) !== 0, px = ((i & 1) ? 1 : -1) * p.width / 2 * (top ? p.taper : 1), pz = ((i & 2) ? 1 : -1) * p.depth / 2 * (top ? p.taper : 1);
        buffer.positions.push(cx + px * c + pz * s, bottom + p.y + (top ? p.height : 0), cz - px * s + pz * c);
        color.toArray(buffer.colors, buffer.colors.length);
      }
    }
  };
  const blob = (x: number, y: number, z: number, sx: number, sy: number, sz: number, tint: THREE.Color) => {
    dummy.position.set(x, y, z); dummy.rotation.set(0, rng() * Math.PI, 0); dummy.scale.set(sx, sy, sz); dummy.updateMatrix();
    const attribute = stone.getAttribute('position');
    for (let i = 0; i < attribute.count; i++) {
      if (i % 3 === 0) color.copy(tint).multiplyScalar(0.92 + rng() * 0.16);
      point.fromBufferAttribute(attribute, i).applyMatrix4(dummy.matrix);
      solid.positions.push(point.x, Math.max(bottom - 0.05, point.y), point.z); color.toArray(solid.colors, solid.colors.length);
    }
  };
  /** A soft-edged flat patch on the sand: haul-road dirt, ore stains, contact shade. */
  const stain = (x: number, z: number, rx: number, rz: number, angle: number, hex: string, alpha: number) => {
    color.set(hex); const cs = Math.cos(angle), sn = Math.sin(angle);
    for (const [u, v] of [[0, 0], [0, 1], [1, 0], [1, 0], [0, 1], [1, 1]]) {
      const dx = (u * 2 - 1) * rx, dz = (v * 2 - 1) * rz;
      stainPositions.push(x + dx * cs - dz * sn, bottom + 0.012, z + dx * sn + dz * cs);
      color.toArray(stainColors, stainColors.length); stainUv.push(u, v); stainAlpha.push(alpha);
    }
  };
  /** A low spoil heap of loose rock, glinting lime where ore shows. */
  const heap = (x: number, z: number, size: number) => {
    const tint = spoil[Math.floor(rng() * spoil.length)];
    blob(x, bottom + size * 0.1, z, size * 1.5, size * 0.55, size * 1.2, tint);
    for (let k = 0; k < 3; k++) {
      const a = rng() * Math.PI * 2, d = size * (0.9 + rng() * 0.6), s = size * (0.3 + rng() * 0.25);
      blob(x + Math.cos(a) * d, bottom + s * 0.15, z + Math.sin(a) * d, s, s * 0.6, s * 0.9, spoil[(k + 1) % spoil.length]);
    }
    stain(x + size * 0.3, z - size * 0.1, size * 2.4, size * 1.9, rng() * Math.PI, '#2a1716', 0.5);
    claim(x, z, size * 1.8);
  };
  /** Tries a few jittered spots near (x, z) and returns the first clear one. */
  const spot = (x: number, z: number, radius: number, spread: number) => {
    for (let attempt = 0; attempt < 12; attempt++) {
      const px = x + (rng() - 0.5) * spread * (attempt ? 2 : 1), pz = z + (rng() - 0.5) * spread * (attempt ? 2 : 1);
      if (clear(px, pz, radius)) return { x: px, z: pz };
    }
    return null;
  };

  // Haul roads: compacted dark tracks leaving each end of the battlefield and bending away into the basin.
  const roads: { x: number; z: number }[][] = [];
  for (const end of [-1, 1]) {
    let x = (rng() - 0.5) * hw * 0.9, z = end * (hd + 2.2), heading = (rng() - 0.5) * 0.5;
    const line: { x: number; z: number }[] = [];
    for (let step = 0; step < 16; step++) {
      line.push({ x, z }); heading += (rng() - 0.5) * 0.22;
      const nx = x + Math.sin(heading) * 2.6, nz = z + end * Math.cos(heading) * 2.6;
      stain((x + nx) / 2, (z + nz) / 2, 1.45, 1.9, -heading * end, '#3a201c', 0.42 - step * 0.018);
      x = nx; z = nz;
    }
    roads.push(line);
  }

  // The annex behind the far (enemy) end, by the outpost: two huts, a drill rig at work, an ore hauler on the road and
  // ore heaps, with spoil heaps and dust around the dig.
  const far = roads[0], annex = far[9], dust = (x: number, z: number, y: number, size: number) => puffs.push({ x, y: bottom + y, z, size });
  const plan: [BiomeCoverKind, number, number, number][] = [
    ['prefab-hut', -7.5, -2.5, 3], ['prefab-hut', -7, 3, 3], ['drill-rig', 7.5, -4, 3.5], ['ore-heap', 6, 2.5, 2.2], ['ore-heap', 9.5, 1, 2.2],
  ];
  for (const [kind, dx, dz, radius] of plan) {
    const at = spot(annex.x + dx, annex.z + dz, radius, 1.5); if (!at) continue;
    const angle = (rng() - 0.5) * 0.8 + (kind === 'drill-rig' ? Math.PI * 0.85 : 0);
    prop(kind, at.x, at.z, angle); claim(at.x, at.z, radius);
    stain(at.x + 0.5, at.z - 0.2, radius * 1.1, radius * 0.9, angle, '#2a1716', 0.45);
    if (kind === 'drill-rig') dust(at.x + 2.2 * Math.cos(angle), at.z - 2.2 * Math.sin(angle), 0.3, 0.7);
  }
  const hauler = far[5], heading = Math.atan2(far[6].x - far[4].x, far[6].z - far[4].z);
  if (clear(hauler.x, hauler.z, 2.6)) { prop('ore-hauler', hauler.x, hauler.z, heading); claim(hauler.x, hauler.z, 2.6); stain(hauler.x, hauler.z, 1.6, 2.4, -heading, '#2a1716', 0.5); }
  for (let i = 0; i < 6; i++) {
    const size = 0.9 + rng() * 0.9, side = i % 2 ? 1 : -1;
    const at = spot(annex.x + side * (12 + rng() * 6), annex.z + (rng() - 0.3) * 12, size * 1.8, 3);
    if (!at) continue;
    heap(at.x, at.z, size);
    if (i < 2) dust(at.x, at.z, size * 0.5, 0.9);
  }
  // Tailings by the near road, where the deploy camera looks out over the player's end.
  const near = roads[1], tailings = near[6];
  for (let i = 0; i < 5; i++) {
    const size = 0.8 + rng() * 0.8, side = i % 2 ? 1 : -1;
    const at = spot(tailings.x + side * (5 + rng() * 6), tailings.z + (rng() - 0.5) * 10, size * 1.8, 3);
    if (!at) continue;
    heap(at.x, at.z, size);
    if (i === 0) dust(at.x, at.z, size * 0.5, 0.8);
  }
  for (let i = 0; i < 14; i++) {
    const on = (i % 2 ? far : near)[2 + Math.floor(rng() * 12)], a = rng() * Math.PI * 2, d = 3 + rng() * 6;
    const x = on.x + Math.cos(a) * d, z = on.z + Math.sin(a) * d;
    if (clear(x, z, 1.5)) stain(x, z, 1.2 + rng() * 1.6, 0.8 + rng() * 1.2, rng() * Math.PI, '#94604a', 0.22);
  }
  // Every road segment keeps the grass and bones off it.
  for (const line of roads) for (let i = 0; i < line.length; i += 2) reserved.push({ x: line[i].x, z: line[i].z, radius: 2 });

  const mesh = (buffer: { positions: number[]; colors: number[] }, material: THREE.Material, name: string) => {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(buffer.positions, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(buffer.colors, 3)); geometry.computeVertexNormals();
    const object = new THREE.Mesh(geometry, material); object.name = name; group.add(object);
  };
  mesh(solid, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, flatShading: true }), 'mining-props');
  mesh(glow, new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false }), 'mining-lights');

  const stainGeometry = new THREE.BufferGeometry();
  stainGeometry.setAttribute('position', new THREE.Float32BufferAttribute(stainPositions, 3));
  stainGeometry.setAttribute('color', new THREE.Float32BufferAttribute(stainColors, 3));
  stainGeometry.setAttribute('uv', new THREE.Float32BufferAttribute(stainUv, 2));
  stainGeometry.setAttribute('stainAlpha', new THREE.Float32BufferAttribute(stainAlpha, 1));
  const stainMaterial = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false });
  stainMaterial.onBeforeCompile = shader => {
    shader.vertexShader = `attribute float stainAlpha; varying vec2 vStainUv; varying float vStainAlpha;\n${shader.vertexShader}`
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvStainUv = uv * 2.0 - 1.0; vStainAlpha = stainAlpha;');
    shader.fragmentShader = `varying vec2 vStainUv; varying float vStainAlpha;\n${shader.fragmentShader}`
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.a *= (1.0 - smoothstep(0.15, 1.0, dot(vStainUv, vStainUv))) * vStainAlpha;');
  };
  stainMaterial.customProgramCacheKey = () => 'pluto-mining-stains-v1';
  const stains = new THREE.Mesh(stainGeometry, stainMaterial); stains.name = 'mining-ground'; stains.renderOrder = -1; group.add(stains);

  // Dust: each source lifts four puffs that swell, drift downwind and fade on staggered cycles, all on the GPU.
  const dustPositions: number[] = [], dustCenters: number[] = [], dustSeeds: number[] = [];
  const unit = stone.getAttribute('position');
  for (const source of puffs) for (let k = 0; k < 4; k++) {
    const phase = k / 4 + rng() * 0.1, period = 6 + rng() * 3;
    for (let i = 0; i < unit.count; i++) {
      dustPositions.push(unit.getX(i), unit.getY(i) * 0.7, unit.getZ(i));
      dustCenters.push(source.x + (rng() - 0.5) * 0.02, source.y, source.z);
      dustSeeds.push(phase, 1 / period, source.size);
    }
  }
  const dustGeometry = new THREE.BufferGeometry();
  dustGeometry.setAttribute('position', new THREE.Float32BufferAttribute(dustPositions, 3));
  dustGeometry.setAttribute('dustCenter', new THREE.Float32BufferAttribute(dustCenters, 3));
  dustGeometry.setAttribute('dustSeed', new THREE.Float32BufferAttribute(dustSeeds, 3));
  const dustMaterial = new THREE.MeshBasicMaterial({ color: '#c99a7e', transparent: true, depthWrite: false });
  const time = { value: 0 }, reduced = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)'), began = performance.now();
  dustMaterial.onBeforeCompile = shader => {
    shader.uniforms.dustTime = time;
    shader.vertexShader = `uniform float dustTime; attribute vec3 dustCenter; attribute vec3 dustSeed; varying float vDust;\n${shader.vertexShader}`
      .replace('#include <begin_vertex>', `#include <begin_vertex>
      float life = fract(dustTime * dustSeed.y + dustSeed.x);
      transformed = dustCenter + position * dustSeed.z * (0.45 + life * 1.5) + vec3(life * 2.2, life * 2.6, life * -0.8);
      vDust = sin(life * 3.14159) * 0.32;`);
    shader.fragmentShader = `varying float vDust;\n${shader.fragmentShader}`
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.a *= vDust;');
  };
  dustMaterial.customProgramCacheKey = () => 'pluto-mining-dust-v1';
  const dustCloud = new THREE.Mesh(dustGeometry, dustMaterial); dustCloud.name = 'mining-dust';
  // The shader moves every vertex, so the geometry's own bounds mean nothing; it is a handful of puffs.
  dustCloud.frustumCulled = false;
  dustCloud.onBeforeRender = () => { time.value = reduced?.matches ? 0 : (performance.now() - began) / 1000; };
  group.add(dustCloud);

  stone.dispose();
  group.userData.reserved = reserved;
  world.add(group);
  return reserved;
}
