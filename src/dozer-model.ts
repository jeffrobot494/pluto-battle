import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { DOZER_BASE_HULL, DOZER_SCALE } from './vehicle-types.ts';

/**
 * Placeholder dozer until the real model is built (art/MODELING.md): a chassis box, an engine hood, an open cab
 * roof on two posts over the driver's seat, a front blade and four wheels. One merged mesh
 * with linear vertex colors, so it draws as one instanced call and takes the team tint like the truck. +Z is forward; Y=0 is ground contact.
 */
export function dozerGeometry() {
  const { halfWidth: w, halfLength: l, bottom, top } = DOZER_BASE_HULL;
  const part = (geometry: THREE.BufferGeometry, hex: string, x: number, y: number, z: number) => {
    geometry.translate(x, y, z);
    const color = new THREE.Color(hex), count = geometry.getAttribute('position').count, colors = new Float32Array(count * 3);
    for (let n = 0; n < count; n++) colors.set([color.r, color.g, color.b], n * 3);
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    return geometry.index ? geometry.toNonIndexed() : geometry;
  };
  const deck = 0.62, wheel = 0.3, wheelWidth = 0.22;
  const hood = 1.02, roof = 0.06;
  const parts = [
    part(new THREE.BoxGeometry(w * 1.6, deck - bottom, l * 1.55), '#e0a526', 0, (bottom + deck) / 2, -0.02),
    part(new THREE.BoxGeometry(w * 1.25, hood - deck, l * 0.72), '#d39a22', 0, (deck + hood) / 2, 0.47),
    part(new THREE.BoxGeometry(w * 1.5, roof, l * 0.75), '#d39a22', 0, top - roof / 2, -0.5),
    part(new THREE.BoxGeometry(w * 2, 0.5, 0.12), '#8c8f94', 0, 0.36, l - 0.06),
  ];
  for (const side of [-1, 1]) parts.push(part(new THREE.BoxGeometry(0.06, top - deck, 0.06), '#3a3d42', side * w * 0.7, (deck + top) / 2, -0.85));
  for (const side of [-1, 1]) for (const z of [-l * 0.55, l * 0.5]) {
    parts.push(part(new THREE.CylinderGeometry(wheel, wheel, wheelWidth, 14).rotateZ(Math.PI / 2), '#2b2b2e', side * (w - wheelWidth / 2), wheel, z));
  }
  const merged = mergeGeometries(parts)!;
  merged.scale(DOZER_SCALE, DOZER_SCALE, DOZER_SCALE);
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  return merged;
}
