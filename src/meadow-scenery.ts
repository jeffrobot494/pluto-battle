import * as THREE from 'three';
import { random } from './random.ts';
import type { Terrain } from './terrain.ts';

/**
 * Render-only countryside outside the playable rectangle (biomes.ts `scenery: 'meadow'`): rolling green mounds,
 * broad-crowned trees, bushes, lavender rocks, a faceted turquoise pond and a few white domes, after the Zenobia
 * campaign preview. Lavender land breaks up the green as it does on the field: grass-topped buttes with lavender
 * cliffs, lavender rocky hills among the green ones and patches of bare lavender ground. Two batched draws; nothing
 * here touches collision.
 */
export function addMeadowScenery(world: THREE.Group, terrain: Terrain, bottom: number, backdrop: THREE.InstancedMesh) {
  const rng = random(terrain.seed ^ 0x3e2d0c1), group = new THREE.Group();
  group.name = 'meadow-scenery';
  const positions: number[] = [], colors: number[] = [];
  const dummy = new THREE.Object3D(), point = new THREE.Vector3(), matrix = new THREE.Matrix4(), tint = new THREE.Color();
  const blobGeometry = new THREE.IcosahedronGeometry(1, 0);
  const trunkGeometry = new THREE.CylinderGeometry(0.75, 1, 1, 6).toNonIndexed();
  const domeGeometry = new THREE.SphereGeometry(1, 10, 4, 0, Math.PI * 2, 0, Math.PI / 2).toNonIndexed();
  const bandGeometry = new THREE.CylinderGeometry(1, 1, 1, 10, 1, true).toNonIndexed();
  const discGeometry = new THREE.CircleGeometry(1, 9).toNonIndexed();
  const doorGeometry = new THREE.BoxGeometry(0.6, 1, 1).toNonIndexed();
  const palette = (...hex: string[]) => hex.map(c => new THREE.Color(c));
  const leaves = palette('#84c622', '#78bb1e', '#94d42c', '#8acb24'), bushes = palette('#5a9c1c', '#66a920', '#4f8c18');
  const mounds = palette('#72b31e', '#84c226', '#64a41a'), rocks = palette('#a88bcf', '#9478bd', '#bba0e0');
  const bark = new THREE.Color('#6f4d31'), cream = new THREE.Color('#ece5d3'), lime = new THREE.Color('#8fd13a'), door = new THREE.Color('#2c2a2b');
  const shade = new THREE.Color('#4f8a25');
  // The field's cliff lavender (biomes.ts countryside palette) and its lime tops, for the land beyond it.
  const cliffs = palette('#8f7ab8', '#9a84c4', '#8370ab', '#a48fce'), tops = palette('#74b512', '#6aa912', '#7fbf1a');
  const bare = palette('#9b88c2', '#8d79b5', '#a593cc');
  const append = (geometry: THREE.BufferGeometry, color: THREE.Color, jitter = 0.06) => {
    dummy.updateMatrix(); const attribute = geometry.getAttribute('position');
    for (let i = 0; i < attribute.count; i++) {
      // One tint per triangle keeps the facets reading as flat low-poly planes.
      if (i % 3 === 0) tint.copy(color).multiplyScalar(1 - jitter + rng() * jitter * 2);
      point.fromBufferAttribute(attribute, i).applyMatrix4(dummy.matrix);
      positions.push(point.x, point.y, point.z); tint.toArray(colors, colors.length);
    }
  };
  const place = (x: number, y: number, z: number, sx: number, sy: number, sz: number, spin = rng() * Math.PI * 2) => {
    dummy.position.set(x, y, z); dummy.rotation.set(0, spin, 0); dummy.scale.set(sx, sy, sz);
  };
  const flat = (x: number, z: number, radius: number, color: THREE.Color, lift = 0.02, base = bottom, stretch = 1) => {
    dummy.position.set(x, base + lift, z); dummy.rotation.set(-Math.PI / 2, 0, rng() * Math.PI); dummy.scale.set(radius * stretch, radius, 1);
    append(discGeometry, color, 0.03);
  };

  // The perimeter boulders (backdrop) are pressed down into low, broad rolling hills: most stay the palette's green,
  // about a third become taller lavender rocky knolls. Instance colours multiply the material's, so it goes white.
  const taken: { x: number; z: number; radius: number }[] = [];
  const hillMaterial = backdrop.material as THREE.MeshStandardMaterial, grass = hillMaterial.color.clone();
  hillMaterial.color.set('#ffffff');
  for (let i = 0; i < backdrop.count; i++) {
    backdrop.getMatrixAt(i, matrix); matrix.decompose(dummy.position, dummy.quaternion, dummy.scale);
    const size = Math.max(dummy.scale.x, dummy.scale.z), rocky = rng() < 0.35;
    dummy.rotation.set(0, rng() * Math.PI * 2, 0);
    dummy.scale.set(size * 1.5, size * (rocky ? 0.75 : 0.45), size * 1.2);
    dummy.position.y = bottom - size * 0.12; dummy.updateMatrix(); backdrop.setMatrixAt(i, dummy.matrix);
    backdrop.setColorAt(i, tint.copy(rocky ? cliffs[i % cliffs.length] : grass).multiplyScalar(0.94 + rng() * 0.12));
    taken.push({ x: dummy.position.x, z: dummy.position.z, radius: size * 1.1 });
  }
  backdrop.instanceMatrix.needsUpdate = true; if (backdrop.instanceColor) backdrop.instanceColor.needsUpdate = true;
  backdrop.computeBoundingSphere();
  const clear = (x: number, z: number, radius: number) =>
    (Math.abs(x) > terrain.halfWidth + radius + 1 || Math.abs(z) > terrain.halfDepth + radius + 1)
    && Math.abs(x) < 120 - radius && Math.abs(z) < 120 - radius
    && taken.every(r => Math.hypot(x - r.x, z - r.z) > r.radius + radius);
  const site = (radius: number, reach = 40): { x: number; z: number } | null => {
    for (let attempt = 0; attempt < 40; attempt++) {
      const side = Math.floor(rng() * 4), gap = radius + 2 + rng() ** 2 * reach;
      const x = side < 2 ? (rng() * 2 - 1) * (terrain.halfWidth + 28) : (side === 2 ? -1 : 1) * (terrain.halfWidth + gap);
      const z = side < 2 ? (side === 0 ? -1 : 1) * (terrain.halfDepth + gap) : (rng() * 2 - 1) * (terrain.halfDepth + 28);
      if (clear(x, z, radius)) { taken.push({ x, z, radius }); return { x, z }; }
    }
    return null;
  };

  // A pond on each long side, close enough to the field to be seen from the battle camera.
  const water: number[] = [], waterColors: number[] = [];
  const deep = new THREE.Color('#14a7a6'), light = new THREE.Color('#38c9bd');
  for (let p = 0; p < 2; p++) {
    const radius = 6 + rng() * 3, at = site(radius + 1.5, 10); if (!at) continue;
    const sides = 11, edge = Array.from({ length: sides }, (_, k) => radius * (0.8 + rng() * 0.35));
    const corner = (k: number, scale: number, y: number) => {
      const a = k / sides * Math.PI * 2;
      return [at.x + Math.cos(a) * edge[k % sides] * scale * 1.25, y, at.z + Math.sin(a) * edge[k % sides] * scale];
    };
    for (let k = 0; k < sides; k++) {
      // A sandy-green bank, then the faceted water a little inside it.
      const bank = [at.x, bottom + 0.03, at.z, ...corner(k + 1, 1.18, bottom + 0.03), ...corner(k, 1.18, bottom + 0.03)];
      positions.push(...bank); for (let v = 0; v < 3; v++) shade.toArray(colors, colors.length);
      // Two triangles per wedge, each its own shade of turquoise, give the water the preview's facets.
      const centre = [at.x, bottom + 0.07, at.z], a = corner(k, 1, bottom + 0.07), b = corner(k + 1, 1, bottom + 0.07);
      const half = [(a[0] + b[0]) / 2 * 0.45 + at.x * 0.55, bottom + 0.07, (a[2] + b[2]) / 2 * 0.45 + at.z * 0.55];
      for (const tri of [[...centre, ...half, ...a], [...centre, ...b, ...half], [...half, ...b, ...a]]) {
        water.push(...tri);
        tint.copy(deep).lerp(light, rng());
        for (let v = 0; v < 3; v++) tint.toArray(waterColors, waterColors.length);
      }
    }
    for (let r = 0; r < 3; r++) {
      const a = rng() * Math.PI * 2, d = radius * (0.9 + rng() * 0.3), size = 0.8 + rng() * 1.2;
      place(at.x + Math.cos(a) * d * 1.25, bottom + size * 0.25, at.z + Math.sin(a) * d, size * 1.3, size * 0.8, size);
      append(blobGeometry, rocks[r % rocks.length]);
    }
  }

  const tree = (x: number, z: number, size: number, base = bottom) => {
    place(x, base + size * 0.9, z, size * 0.22, size * 1.8, size * 0.22); append(trunkGeometry, bark);
    const crown = 1 + Math.floor(rng() * 3);
    place(x, base + size * 2.15, z, size * 1.25, size * 0.78, size * 1.1); append(blobGeometry, leaves[0]);
    for (let k = 0; k < crown; k++) {
      const a = rng() * Math.PI * 2;
      place(x + Math.cos(a) * size * 0.95, base + size * (1.85 + rng() * 0.3), z + Math.sin(a) * size * 0.95, size * 0.85, size * 0.6, size * 0.8);
      append(blobGeometry, leaves[1 + k % 3]);
    }
    flat(x + size * 0.4, z - size * 0.2, size * 1.6, shade, 0.02, base);
  };
  // Buttes: grass-topped blocks of land with faceted lavender cliffs in stepped strata, like the field's plateaus.
  const triangle = (a: number[], b: number[], c: number[], color: THREE.Color, jitter = 0.05) => {
    positions.push(...a, ...b, ...c); tint.copy(color).multiplyScalar(1 - jitter + rng() * jitter * 2);
    for (let v = 0; v < 3; v++) tint.toArray(colors, colors.length);
  };
  const butte = (x: number, z: number, radius: number, height: number) => {
    const sides = 9 + Math.floor(rng() * 5), bands = 3, stretch = 0.75 + rng() * 0.5, turn = rng() * Math.PI;
    const edge = Array.from({ length: sides }, () => 0.78 + rng() * 0.3);
    // Rings from the foot (sunk below the skirt) to the rim, each band stepped a little inward.
    const rings = Array.from({ length: bands + 1 }, (_, j) => {
      const y = j === 0 ? bottom - 0.6 : bottom + height * (j / bands) * (0.9 + (j < bands ? rng() * 0.15 : 0.1));
      const inset = 1 - j * 0.07;
      return Array.from({ length: sides }, (_, k) => {
        const a = k / sides * Math.PI * 2, r = radius * edge[k] * inset * (j && j < bands ? 0.95 + rng() * 0.1 : 1);
        const u = Math.cos(a) * r * stretch, w = Math.sin(a) * r;
        return [x + u * Math.cos(turn) - w * Math.sin(turn), y, z + u * Math.sin(turn) + w * Math.cos(turn)];
      });
    });
    for (let j = 0; j < bands; j++) {
      const band = cliffs[(j + Math.floor(rng() * cliffs.length)) % cliffs.length];
      for (let k = 0; k < sides; k++) {
        const l0 = rings[j][k], l1 = rings[j][(k + 1) % sides], u0 = rings[j + 1][k], u1 = rings[j + 1][(k + 1) % sides];
        triangle(l0, u0, l1, band, 0.08); triangle(l1, u0, u1, band, 0.08);
      }
    }
    const rim = rings[bands], centre = [x, rim[0][1] + radius * 0.06, z], top = tops[Math.floor(rng() * tops.length)];
    for (let k = 0; k < sides; k++) triangle(centre, rim[(k + 1) % sides], rim[k], top, 0.04);
    // Fallen lavender rock at the foot, bare ground around it, and a tree or two on top of the larger buttes.
    for (let r = 0; r < 4; r++) {
      const a = rng() * Math.PI * 2, d = radius * (0.95 + rng() * 0.25), size = 0.7 + rng() * 1.4;
      place(x + Math.cos(a) * d, bottom + size * 0.25, z + Math.sin(a) * d, size * 1.3, size * 0.8, size);
      append(blobGeometry, cliffs[r % cliffs.length]);
    }
    flat(x, z, radius * 1.2, bare[Math.floor(rng() * bare.length)], 0.1, bottom, 1.1 + rng() * 0.3);
    const crown = rim[0][1] + radius * 0.03;
    for (let t = 0; t < (radius > 8 ? 2 : radius > 6 ? 1 : 0); t++) {
      const a = rng() * Math.PI * 2, d = radius * rng() * 0.35;
      tree(x + Math.cos(a) * d, z + Math.sin(a) * d, 1 + rng() * 0.6, crown);
    }
  };
  for (let i = 0; i < 12; i++) {
    const radius = 5 + rng() * 7, at = site(radius * 1.4, 60); if (!at) continue;
    butte(at.x, at.z, radius, 5 + rng() * 9);
  }
  // Patches of bare lavender ground scattered through the grass.
  for (let i = 0; i < 18; i++) {
    const radius = 2.5 + rng() * 5, at = site(radius, 45); if (!at) continue;
    // Overlapping ovals give each patch a ragged edge rather than a round puddle. Layers sit well apart (and above the
    // tree shade): the battle camera's depth buffer can't separate flat discs a few millimetres apart from far away.
    for (let k = 0; k < 3; k++) {
      const r = radius * (k ? 0.45 + rng() * 0.25 : 0.7);
      flat(at.x + (rng() - 0.5) * radius, at.z + (rng() - 0.5) * radius, r, bare[(i + k) % bare.length], 0.1 + k * 0.08, bottom, 1.3 + rng() * 0.8);
    }
  }

  // Broad mounds give the flat skirt the preview's rolling hills.
  for (let i = 0; i < 26; i++) {
    const size = 6 + rng() * 9, at = site(size * 0.7, 45); if (!at) continue;
    place(at.x, bottom - size * 0.35, at.z, size * 1.5, size * 0.55, size);
    append(blobGeometry, mounds[i % mounds.length], 0.04);
  }
  for (let i = 0; i < 60; i++) {
    const size = 1.1 + rng() * 0.9, at = site(size * 2, 38); if (at) tree(at.x, at.z, size);
  }
  for (let i = 0; i < 90; i++) {
    const at = site(1.4, 40); if (!at) continue;
    for (let k = 0; k < 1 + Math.floor(rng() * 3); k++) {
      const size = 0.5 + rng() * 0.6;
      place(at.x + (rng() - 0.5) * 2, bottom + size * 0.35, at.z + (rng() - 0.5) * 2, size * 1.2, size * 0.8, size);
      append(blobGeometry, bushes[k % bushes.length]);
    }
  }
  for (let i = 0; i < 24; i++) {
    const size = 0.6 + rng() * 1.3, at = site(size * 1.3, 40); if (!at) continue;
    place(at.x, bottom + size * 0.3, at.z, size * 1.3, size * 0.8, size);
    append(blobGeometry, rocks[i % rocks.length]);
  }
  // A few domes: a hamlet just beyond the battlefield.
  for (let i = 0; i < 5; i++) {
    const r = 1.3 + rng() * 0.9, at = site(r * 1.8, 14); if (!at) continue;
    place(at.x, bottom, at.z, r, r * 0.95, r); append(domeGeometry, cream, 0.04);
    place(at.x, bottom + r * 0.12, at.z, r * 1.02, r * 0.22, r * 1.02); append(bandGeometry, lime, 0.02);
    const a = rng() * Math.PI * 2;
    place(at.x + Math.cos(a) * r * 0.85, bottom + r * 0.28, at.z + Math.sin(a) * r * 0.85, r * 0.42, r * 0.56, r * 0.42, -a + Math.PI / 2);
    append(doorGeometry, door, 0);
    flat(at.x + r * 0.3, at.z - r * 0.15, r * 1.35, shade);
  }

  const mesh = (vertices: number[], color: number[], material: THREE.Material, name: string) => {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(color, 3)); geometry.computeVertexNormals();
    const object = new THREE.Mesh(geometry, material); object.name = name; group.add(object);
  };
  mesh(positions, colors, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, flatShading: true }), 'meadow-props');
  if (water.length) mesh(water, waterColors, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.35, metalness: 0.05, flatShading: true }), 'meadow-pond');
  for (const g of [blobGeometry, trunkGeometry, domeGeometry, bandGeometry, discGeometry, doorGeometry]) g.dispose();
  world.add(group);
}
