import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

function coloredGeometry(draw: (add: (shape: THREE.BufferGeometry, color: string) => void) => void) {
  const parts: THREE.BufferGeometry[] = [];
  draw((shape, color) => {
    const { r, g, b } = new THREE.Color(color), values = new Float32Array(shape.getAttribute('position').count * 3);
    for (let i = 0; i < values.length; i += 3) { values[i] = r; values[i + 1] = g; values[i + 2] = b; }
    shape.setAttribute('color', new THREE.BufferAttribute(values, 3));
    const part = shape.index ? shape.toNonIndexed() : shape;
    parts.push(part);
    if (part !== shape) shape.dispose();
  });
  const merged = mergeGeometries(parts)!;
  for (const part of parts) part.dispose();
  return merged;
}

/** Local +Z is forward. The backpack fits the soldier's body pose and falls with it. */
export function jumpjetGeometry() {
  return coloredGeometry(add => {
    add(new THREE.BoxGeometry(0.25, 0.34, 0.15).translate(0, 0.07, -0.29), '#465160');
    add(new THREE.BoxGeometry(0.15, 0.11, 0.02).translate(0, 0.16, -0.37), '#e7aa60');
    for (const side of [-1, 1]) {
      const x = 0.18 * side;
      add(new THREE.CylinderGeometry(0.062, 0.071, 0.3, 7).translate(x, 0.01, -0.31), '#889aa2');
      add(new THREE.CylinderGeometry(0.057, 0.084, 0.09, 7).translate(x, -0.165, -0.31), '#343440');
      add(new THREE.CylinderGeometry(0.041, 0.055, 0.013, 7).translate(x, -0.215, -0.31), '#ec8249');
    }
  });
}
