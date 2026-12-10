import * as THREE from 'three';
import { random } from './random.ts';
import type { Terrain } from './terrain.ts';

/** Render-only dressing outside the playable rectangle; three batched draws. `reserved`: ground other dressing
 * (mining-scenery.ts) already took. */
export function addSandScenery(world: THREE.Group, terrain: Terrain, bottom: number, backdrop: THREE.InstancedMesh,
  reserved: readonly { x: number; z: number; radius: number }[] = []) {
  const rng = random(terrain.seed ^ 0x6b41da2), group = new THREE.Group();
  group.name = 'sand-scenery';
  const positions: number[] = [], colors: number[] = [], blades: number[] = [], bladeColors: number[] = [];
  const shadePositions: number[] = [], shadeUv: number[] = [], shadeStrength: number[] = [];
  const matrix = new THREE.Matrix4(), dummy = new THREE.Object3D(), point = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  const start = new THREE.Vector3(), end = new THREE.Vector3(), direction = new THREE.Vector3();
  const bone = new THREE.Color('#d5c29b'), oldBone = new THREE.Color('#a89983');
  const grassColors = ['#626149', '#777a50', '#77705d', '#635568', '#88816a'].map(c => new THREE.Color(c));
  const pebbleColors = ['#65505c', '#98745e', '#765b55'].map(c => new THREE.Color(c));
  const cylinder = new THREE.CylinderGeometry(1, 1, 1, 5).toNonIndexed();
  const stone = new THREE.IcosahedronGeometry(1, 0);
  const rockSites: { x: number; z: number; radius: number }[] = [];
  const placements: { kind: string; x: number; z: number; radius: number }[] = [];
  let emitProps = true;
  const append = (geometry: THREE.BufferGeometry, color: THREE.Color) => {
    if (!emitProps) return;
    dummy.updateMatrix(); const attribute = geometry.getAttribute('position');
    for (let i = 0; i < attribute.count; i++) {
      point.fromBufferAttribute(attribute, i).applyMatrix4(dummy.matrix);
      positions.push(point.x, point.y, point.z); color.toArray(colors, colors.length);
    }
  };
  const blob = (x: number, y: number, z: number, sx: number, sy: number, sz: number, color: THREE.Color) => {
    dummy.position.set(x, y, z); dummy.rotation.set(0, rng() * Math.PI, 0); dummy.scale.set(sx, sy, sz); append(stone, color);
  };
  const segment = (a: THREE.Vector3, b: THREE.Vector3, radius: number, color: THREE.Color) => {
    direction.subVectors(b, a); dummy.position.copy(a).add(b).multiplyScalar(0.5);
    dummy.quaternion.setFromUnitVectors(up, direction.clone().normalize()); dummy.scale.set(radius, direction.length(), radius); append(cylinder, color);
  };
  const shadow = (x: number, z: number, rx: number, rz: number, opacity: number, angle = 0) => {
    const cs = Math.cos(angle), sn = Math.sin(angle);
    for (const [u, v] of [[0, 0], [0, 1], [1, 0], [1, 0], [0, 1], [1, 1]]) {
      const dx = (u * 2 - 1) * rx, dz = (v * 2 - 1) * rz;
      shadePositions.push(x + dx * cs - dz * sn, bottom + 0.018, z + dx * sn + dz * cs);
      shadeUv.push(u, v); shadeStrength.push(opacity);
    }
  };
  // A low, offset penumbra anchors the existing perimeter boulders.
  for (let i = 0; i < backdrop.count; i++) {
    backdrop.getMatrixAt(i, matrix); matrix.decompose(dummy.position, dummy.quaternion, dummy.scale);
    const { x, z } = dummy.position, radius = Math.max(dummy.scale.x, dummy.scale.z);
    rockSites.push({ x, z, radius });
    shadow(x + radius * 0.3, z - radius * 0.13, radius * 1.5, radius * 1.05, 0.58, -0.35);
  }
  const clear = (x: number, z: number, radius: number) =>
    (Math.abs(x) > terrain.halfWidth + radius + 1 || Math.abs(z) > terrain.halfDepth + radius + 1)
    && Math.abs(x) < 120 - radius && Math.abs(z) < 120 - radius
    && rockSites.every(r => Math.hypot(x - r.x, z - r.z) > r.radius * 0.85 + radius)
    && reserved.every(r => Math.hypot(x - r.x, z - r.z) > r.radius + radius);
  const site = (radius: number): { x: number; z: number } | null => {
    for (let attempt = 0; attempt < 40; attempt++) {
      const side = Math.floor(rng() * 4), gap = radius + 2 + rng() ** 2 * 39;
      const x = side < 2 ? (rng() * 2 - 1) * (terrain.halfWidth + 28) : (side === 2 ? -1 : 1) * (terrain.halfWidth + gap);
      const z = side < 2 ? (side === 0 ? -1 : 1) * (terrain.halfDepth + gap) : (rng() * 2 - 1) * (terrain.halfDepth + 28);
      if (clear(x, z, radius)) return { x, z };
    }
    return null;
  };

  // Keep one alien grazer. Consume the original candidate stream so the existing
  // grass and pebble placements do not shift when the other fossils are removed.
  for (let i = 0; i < 18; i++) {
    emitProps = !placements.some(p => p.kind === 'bones');
    const size = 0.7 + rng() * 0.65, radius = size * 3.2, at = site(radius);
    if (!at) continue;
    const angle = rng() * Math.PI * 2, cs = Math.cos(angle), sn = Math.sin(angle);
    const local = (out: THREE.Vector3, x: number, y: number, z: number) => out.set(at.x + size * (x * cs - z * sn), bottom + y * size, at.z + size * (x * sn + z * cs));
    const color = i % 3 ? bone : oldBone;
    local(start, 0, 0.24, -1.8); local(end, 0, 0.24, 1.9); segment(start, end, 0.11 * size, color);
    const ribs = 5 + Math.floor(rng() * 2);
    for (let r = 0; r < ribs; r++) {
      const z = -1.4 + r * 0.55, width = 0.65 + Math.sin((r + 1) / (ribs + 1) * Math.PI) * 0.6;
      for (let k = 0; k < 6; k++) {
        // Occasional missing segments make the remains feel weathered and half buried.
        if (rng() < 0.12) continue;
        const a = k / 6 * Math.PI, b = (k + 1) / 6 * Math.PI;
        local(start, Math.cos(a) * width, 0.08 + Math.sin(a) * width, z);
        local(end, Math.cos(b) * width, 0.08 + Math.sin(b) * width, z);
        segment(start, end, size * 0.075, color);
      }
      local(point, 0, 0.28, z); blob(point.x, point.y, point.z, size * 0.19, size * 0.17, size * 0.18, oldBone);
    }
    local(point, 0, 0.25, 2.3); blob(point.x, point.y, point.z, size * 0.48, size * 0.3, size * 0.75, color);
    for (const side of [-1, 1]) {
      local(start, side * 0.32, 0.25, 2.2); local(end, side * 0.65, 0.14, 2.95); segment(start, end, size * 0.07, color);
      local(start, side * 1.7, 0.13, -0.9); local(end, side * 1.9, 0.16, 0.7); segment(start, end, size * 0.11, oldBone);
    }
    if (emitProps) {
      shadow(at.x + 0.45, at.z - 0.2, size * 1.9, size * 3.4, 0.46, angle);
      placements.push({ kind: 'bones', ...at, radius });
    }
  }
  emitProps = true;

  // Tufts grow in small islands, leaving broad expanses of bare sand between them.
  for (let patch = 0; patch < 135; patch++) {
    const at = site(2.5); if (!at) continue;
    const color = grassColors[Math.floor(rng() * grassColors.length)];
    for (let tuft = 0; tuft < 3 + Math.floor(rng() * 4); tuft++) {
      const x = at.x + (rng() - 0.5) * 3, z = at.z + (rng() - 0.5) * 3;
      const size = 0.6 + rng() * 0.8;
      for (let blade = 0; blade < 7; blade++) {
        const angle = rng() * Math.PI * 2, height = size * (0.6 + rng() * 0.75), width = 0.11 + rng() * 0.1;
        const dx = Math.cos(angle) * width, dz = Math.sin(angle) * width;
        const leanX = 0.18 + Math.sin(angle) * height * 0.4, leanZ = 0.08 + Math.cos(angle) * height * 0.4;
        const vertices = [x - dx, bottom + 0.02, z - dz, x + dx, bottom + 0.02, z + dz,
          x + leanX * 0.5, bottom + height * 0.65, z + leanZ * 0.5,
          x + dx, bottom + 0.02, z + dz, x + leanX, bottom + height, z + leanZ,
          x + leanX * 0.5, bottom + height * 0.65, z + leanZ * 0.5];
        blades.push(...vertices);
        for (let v = 0; v < 6; v++) {
          const light = vertices[v * 3 + 1] > bottom + height * 0.5 ? 1.3 : 0.72;
          bladeColors.push(color.r * light, color.g * light, color.b * light);
        }
      }
      shadow(x + 0.2, z - 0.08, size * 0.95, size * 0.7, 0.3);
    }
    placements.push({ kind: 'grass', ...at, radius: 2.5 });
  }
  for (let i = 0; i < 200; i++) {
    const at = site(1.2); if (!at) continue;
    const color = pebbleColors[Math.floor(rng() * pebbleColors.length)];
    for (let j = 0; j < 3; j++) {
      const size = 0.16 + rng() * 0.38, x = at.x + (rng() - 0.5), z = at.z + (rng() - 0.5);
      blob(x, bottom + size * 0.27, z, size, size * 0.5, size * 0.8, color);
      shadow(x + 0.1, z - 0.03, size * 1.5, size, 0.42);
    }
    placements.push({ kind: 'pebbles', ...at, radius: 1.2 });
  }
  const mesh = (vertices: number[], color: number[], material: THREE.Material, name: string) => {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(color, 3)); geometry.computeVertexNormals();
    const object = new THREE.Mesh(geometry, material); object.name = name; group.add(object); return object;
  };
  mesh(positions, colors, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, flatShading: true }), 'sand-bones-and-pebbles');
  const grassMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, side: THREE.DoubleSide });
  const time = { value: 0 }, reduced = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)'), began = performance.now();
  grassMaterial.onBeforeRender = () => { time.value = reduced?.matches ? 0 : (performance.now() - began) / 1000; };
  grassMaterial.onBeforeCompile = shader => {
    shader.uniforms.grassTime = time;
    shader.vertexShader = `uniform float grassTime;\n${shader.vertexShader}`.replace('#include <begin_vertex>', `#include <begin_vertex>
      float flex = max(0.0, position.y - ${bottom.toFixed(5)});
      float sway = sin(position.x * 0.42 + position.z * 0.23 - grassTime * 2.2) * flex * 0.15;
      transformed.x += sway; transformed.z += sway * 0.36;`);
  };
  grassMaterial.customProgramCacheKey = () => `pluto-sand-grass-${bottom.toFixed(5)}`;
  mesh(blades, bladeColors, grassMaterial, 'sand-grass');

  const shadeGeometry = new THREE.BufferGeometry();
  shadeGeometry.setAttribute('position', new THREE.Float32BufferAttribute(shadePositions, 3));
  shadeGeometry.setAttribute('uv', new THREE.Float32BufferAttribute(shadeUv, 2));
  shadeGeometry.setAttribute('shadowStrength', new THREE.Float32BufferAttribute(shadeStrength, 1));
  const shadeMaterial = new THREE.MeshBasicMaterial({ color: '#241d2b', transparent: true, opacity: 0.65, depthWrite: false });
  shadeMaterial.onBeforeCompile = shader => {
    shader.vertexShader = `attribute float shadowStrength; varying vec2 vShadeUv; varying float vShadeStrength;\n${shader.vertexShader}`
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvShadeUv = uv * 2.0 - 1.0; vShadeStrength = shadowStrength;');
    shader.fragmentShader = `varying vec2 vShadeUv; varying float vShadeStrength;\n${shader.fragmentShader}`
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.a *= (1.0 - smoothstep(0.08, 1.0, dot(vShadeUv, vShadeUv))) * vShadeStrength;');
  };
  shadeMaterial.customProgramCacheKey = () => 'pluto-sand-contact-shadows-v1';
  const shades = new THREE.Mesh(shadeGeometry, shadeMaterial); shades.name = 'sand-contact-shadows'; group.add(shades);
  cylinder.dispose(); stone.dispose();
  group.userData.placements = placements;
  world.add(group);
}
