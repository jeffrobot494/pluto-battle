// Verify that entry/exit reaches the open ceiling without intersecting the hull or room.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MAP_CAMERA, mapRoomCamera, roomEntryPosition, createModelInterior } from './room-view.js';
const load = async path => {
  const bytes = await readFile(path);
  return (await new GLTFLoader().parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '')).scene;
};
const ship = await load('art/mothership-v6-model/mothership-v6.glb');
const room = await load('art/command-control-interior/model/cc-room.glb');
ship.updateMatrixWorld(true); room.updateMatrixWorld(true);
const replaced = new Set();
ship.getObjectByName('rooms').getObjectByName('command-control').traverse(o => { if (o.isMesh) replaced.add(o); });
const interior = createModelInterior(room, ship, replaced);
const clearance = new THREE.Box3().setFromObject(ship).max.y + 7;
const obstacles = [];
for (const root of [ship, room]) root.traverse(o => {
  if (!o.isMesh || replaced.has(o) || o.material.transparent || ['plume', 'plumecore', 'holo'].includes(o.material.name)) return;
  const material = o.material.clone(); material.side = THREE.DoubleSide;
  const clone = new THREE.Mesh(o.geometry, material); clone.matrixWorld.copy(o.matrixWorld); obstacles.push(clone);
});
const ray = new THREE.Raycaster(), delta = new THREE.Vector3();
const offsets = [[0,0,0], [.2,0,0], [-.2,0,0], [0,.2,0], [0,-.2,0], [0,0,.2], [0,0,-.2]].map(v => new THREE.Vector3(...v));
let paths = 0;
for (let origin = 0; origin < 8; origin++) for (let angle = 0; angle < 36; angle++) {
  const azimuth = angle * Math.PI / 18;
  const limit = interior.maxCameraRadius(azimuth, 22.7);
  for (const radius of [MAP_CAMERA.minRadius, Math.min(MAP_CAMERA.radius, limit), limit]) {
    const end = mapRoomCamera({ floorY: 22.7 }, azimuth, MAP_CAMERA.lookHeight, radius).position;
    const start = new THREE.Vector3(Math.sin(origin * Math.PI / 4) * 300, [-60, -30, 30, 100][origin % 4], Math.cos(origin * Math.PI / 4) * 300);
    const points = Array.from({ length: 41 }, (_, i) => roomEntryPosition(start, end, i / 40, clearance));
    for (let i = 1; i < points.length; i++) {
      delta.copy(points[i]).sub(points[i - 1]); ray.far = delta.length(); delta.normalize();
      for (const offset of offsets) {
        ray.set(points[i - 1].clone().add(offset), delta);
        assert.equal(ray.intersectObjects(obstacles, false).length, 0, `clear ceiling route: orbit=${angle}, radius=${radius}, leg=${i}`);
      }
    }
    paths++;
  }
}
console.log(`PASS: ${paths} entry/exit paths clear ship and room geometry, including zoom extremes and 0.2 m camera clearance.`);
