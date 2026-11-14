import * as THREE from 'three';
import { ABILITY, ZONE_DONE, ZONE_FAILED, ZONE_FREE, ZONE_LINGER, ZONE_PENDING } from './abilities.ts';
import type { BattleSimulation } from './simulation.ts';

/**
 * Ability zone effects: a draped target ring, falling plasma, smoke, teleport columns and the drop pod.
 * Everything is derived from the zone pool and battle time, so pausing, replays and scrubbing all look right;
 * per-particle randomness is a hash of (zone id, particle, cycle), never Math.random.
 */
const RING_CAPACITY = 4096, PLASMA_CAPACITY = 1536, SMOKE_CAPACITY = 2048, SPARK_CAPACITY = 1536, COLUMN_CAPACITY = 64;
/** Seconds the drop pod takes to fall from the top of the screen. */
const POD_FALL = 0.55, POD_HEIGHT = 46;
/** Seconds one plasma ball takes to fall. */
const PLASMA_FALL = 0.32, PLASMA_HEIGHT = 13;
const COLORS = [new THREE.Color('#8dff6a'), new THREE.Color('#d8d3e0'), new THREE.Color('#7af0ff'), new THREE.Color('#e3e6ee')];
const FAILED = new THREE.Color('#ff5a5a');
const UP = new THREE.Vector3(0, 1, 0);

/** Deterministic hash → [0, 1). */
function hash(a: number, b: number, c = 0) {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x27d4eb2f, 0xc2b2ae35) ^ Math.imul(c + 0x165667b1, 0x27d4eb2f);
  h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d); h ^= h >>> 12; h = Math.imul(h, 0x297a2d39); h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

export class AbilityRenderer {
  private readonly rings: THREE.InstancedMesh;
  private readonly plasma: THREE.InstancedMesh;
  private readonly smoke: THREE.InstancedMesh;
  private readonly smokeAlpha: THREE.InstancedBufferAttribute;
  private readonly sparks: THREE.InstancedMesh;
  private readonly columns: THREE.InstancedMesh;
  private readonly pods: THREE.InstancedMesh;
  private readonly trails: THREE.InstancedMesh;
  private readonly dummy = new THREE.Object3D();
  private readonly color = new THREE.Color();
  private readonly direction = new THREE.Vector3();

  constructor(private readonly scene: THREE.Scene) {
    const additive = () => new THREE.MeshBasicMaterial({ transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, side: THREE.DoubleSide });
    this.rings = this.instances(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), additive(), RING_CAPACITY, 3);
    this.plasma = this.instances(new THREE.SphereGeometry(1, 10, 8), additive(), PLASMA_CAPACITY, 4);
    this.sparks = this.instances(new THREE.OctahedronGeometry(1, 0), additive(), SPARK_CAPACITY, 4);
    this.columns = this.instances(new THREE.CylinderGeometry(1, 1, 1, 40, 1, true).translate(0, 0.5, 0), additive(), COLUMN_CAPACITY, 3);
    this.trails = this.instances(new THREE.SphereGeometry(1, 10, 8).translate(0, 1, 0), additive(), COLUMN_CAPACITY, 3);
    this.pods = this.instances(new THREE.CapsuleGeometry(0.8, 1.9, 6, 14), new THREE.MeshLambertMaterial({ color: '#8d9099' }), COLUMN_CAPACITY, 1);

    // Smoke fades with a per-puff alpha so it stays translucent rather than additive.
    const smokeGeometry = new THREE.IcosahedronGeometry(1, 1);
    this.smokeAlpha = new THREE.InstancedBufferAttribute(new Float32Array(SMOKE_CAPACITY), 1).setUsage(THREE.DynamicDrawUsage);
    smokeGeometry.setAttribute('aAlpha', this.smokeAlpha);
    const smokeMaterial = new THREE.MeshLambertMaterial({ color: '#d5d0da', transparent: true, depthWrite: false });
    smokeMaterial.onBeforeCompile = shader => {
      shader.vertexShader = 'attribute float aAlpha; varying float vAlpha;\n' + shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvAlpha = aAlpha;');
      shader.fragmentShader = 'varying float vAlpha;\n' + shader.fragmentShader.replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.a *= vAlpha;');
    };
    smokeMaterial.customProgramCacheKey = () => 'pluto-ability-smoke-v1';
    this.smoke = this.instances(smokeGeometry, smokeMaterial, SMOKE_CAPACITY, 2);
    this.smoke.instanceColor = null;
  }

  private instances(geometry: THREE.BufferGeometry, material: THREE.Material, capacity: number, renderOrder: number) {
    const mesh = new THREE.InstancedMesh(geometry, material, capacity);
    mesh.count = 0; mesh.frustumCulled = false; mesh.renderOrder = renderOrder;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.scene.add(mesh);
    return mesh;
  }
  private static upload(mesh: THREE.InstancedMesh, count: number) {
    mesh.count = count;
    if (!count) return;
    mesh.instanceMatrix.clearUpdateRanges(); mesh.instanceMatrix.addUpdateRange(0, count * 16); mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) { mesh.instanceColor.clearUpdateRanges(); mesh.instanceColor.addUpdateRange(0, count * 3); mesh.instanceColor.needsUpdate = true; }
  }
  private put(mesh: THREE.InstancedMesh, index: number, color: THREE.Color, scale: number) {
    this.dummy.updateMatrix(); mesh.setMatrixAt(index, this.dummy.matrix);
    mesh.setColorAt(index, this.color.copy(color).multiplyScalar(scale));
  }

  /** Draws every live zone at battle `time`. `low` halves particle counts. Returns how many instances it drew. */
  update(sim: BattleSimulation, time: number, low: boolean) {
    const a = sim.abilities, ground = sim.terrain;
    let rings = 0, plasma = 0, smoke = 0, sparks = 0, columns = 0, pods = 0;
    const density = low ? 0.5 : 1;
    if (a.used) for (let n = 0; n < a.capacity; n++) {
      const state = a.state[n];
      if (state === ZONE_FREE) continue;
      const kind = a.kind[n], id = a.zoneId[n], cx = a.x[n], cz = a.z[n], r = a.radius[n], area = Math.PI * r * r;
      const failed = state === ZONE_FAILED, base = failed ? FAILED : COLORS[kind];
      const until = failed ? a.resolveAt[n] : a.endAt[n];
      // 1 while the zone lives, then fading out over the linger.
      const fade = state === ZONE_DONE || failed ? clamp01(1 - (time - until) / ZONE_LINGER) : 1;
      const pending = state === ZONE_PENDING, charge = pending ? clamp01((time - a.startAt[n]) / Math.max(0.01, a.resolveAt[n] - a.startAt[n])) : 1;
      const surface = ground.heightAt(cx, cz);

      // Target ring: rotating dashes while pending (pulsing faster as it resolves), solid while active.
      const segments = Math.max(16, Math.min(96, Math.round(Math.PI * 2 * r / 0.55)));
      const spin = pending ? time * (0.5 + charge * 1.5) : 0, width = 0.12 + r * 0.008;
      const pulse = pending ? 0.55 + 0.45 * Math.sin(time * (6 + charge * 14)) ** 2 : 0.45;
      for (let s = 0; s < segments && rings < RING_CAPACITY; s++) {
        if (pending && s % 2) continue;
        const angle = spin + (s + 0.5) / segments * Math.PI * 2, x = cx + Math.cos(angle) * r, z = cz + Math.sin(angle) * r;
        this.dummy.position.set(x, ground.heightAt(x, z) + 0.14, z);
        this.dummy.rotation.set(0, -angle, 0);
        this.dummy.scale.set(width, 1, Math.PI * 2 * r / segments * (pending ? 0.8 : 1.02));
        this.put(this.rings, rings++, base, pulse * fade);
      }

      if (kind === ABILITY.plasma && !pending && !failed) {
        // Balls start falling just before the zone resolves so the first ones land as the damage starts.
        const balls = Math.round(Math.max(6, Math.min(90, area * 0.3)) * density);
        for (let k = 0; k < balls && plasma < PLASMA_CAPACITY - 1; k++) {
          const period = 0.5 + hash(id, k, 1) * 0.45, offset = hash(id, k, 2) * period;
          const since = time - (a.resolveAt[n] - PLASMA_FALL) + offset, cycle = Math.floor(since / period), u = since - cycle * period;
          const start = time - u;
          if (start < a.resolveAt[n] - PLASMA_FALL - 1e-6 || start > a.endAt[n] - PLASMA_FALL) continue;
          const d = Math.sqrt(hash(id, k, cycle * 7 + 3)) * r * 0.97, angle = hash(id, k, cycle * 7 + 4) * Math.PI * 2;
          const x = cx + Math.cos(angle) * d, z = cz + Math.sin(angle) * d, y0 = ground.heightAt(x, z);
          const size = 0.13 + hash(id, k, cycle * 7 + 5) * 0.2;
          if (u < PLASMA_FALL) {
            const p = u / PLASMA_FALL, drift = (1 - p) * 2.2;
            this.direction.set(0.17, -1, 0.1).normalize();
            this.dummy.position.set(x - drift * 0.17 * PLASMA_HEIGHT / 2.2, y0 + (1 - p) * PLASMA_HEIGHT + size, z - drift * 0.1 * PLASMA_HEIGHT / 2.2);
            this.dummy.quaternion.setFromUnitVectors(UP, this.direction);
            this.dummy.scale.set(size, size * 3.2, size);
            this.put(this.plasma, plasma++, base, 1.4);
          } else if (u < PLASMA_FALL + 0.22) {
            const p = (u - PLASMA_FALL) / 0.22;
            this.dummy.position.set(x, y0 + 0.08, z); this.dummy.rotation.set(0, 0, 0);
            this.dummy.scale.set(size * (1.5 + p * 5), size * (1.2 - p), size * (1.5 + p * 5));
            this.put(this.plasma, plasma++, base, 1.1 * (1 - p));
          }
        }
      } else if (kind === ABILITY.smoke && !pending && !failed) {
        // Billows out from the centre over the first second, then thins away during the linger.
        const grow = clamp01((time - a.resolveAt[n]) / 0.9), puffs = Math.round(Math.max(8, Math.min(170, area * 0.42)) * density);
        for (let k = 0; k < puffs && smoke < SMOKE_CAPACITY; k++) {
          const d = Math.sqrt(hash(id, k, 11)) * r * 0.92 * (0.35 + 0.65 * grow), angle = hash(id, k, 12) * Math.PI * 2;
          const sway = time * (0.25 + hash(id, k, 13) * 0.3) + k;
          const x = cx + Math.cos(angle) * d + Math.sin(sway) * 0.35, z = cz + Math.sin(angle) * d + Math.cos(sway * 0.8) * 0.35;
          const size = (0.9 + hash(id, k, 14) * 1.2) * (0.3 + 0.7 * grow) * (1 + (1 - fade) * 0.4);
          this.dummy.position.set(x, ground.heightAt(x, z) + 0.35 + hash(id, k, 15) * 1.1 + (1 - fade) * 0.8, z);
          this.dummy.rotation.set(k, sway * 0.2, 0); this.dummy.scale.set(size, size * 0.8, size);
          this.dummy.updateMatrix(); this.smoke.setMatrixAt(smoke, this.dummy.matrix);
          this.smokeAlpha.setX(smoke++, 0.32 * grow * fade);
        }
      } else if (kind === ABILITY.teleport && columns < COLUMN_CAPACITY) {
        // A faint flickering column charges up, flares on success, or turns red and collapses on failure.
        const flare = pending ? 0.12 + 0.25 * charge * (0.7 + 0.3 * Math.sin(time * 40)) : failed ? 0.9 * fade : 1.1 * Math.max(0, 1 - (time - a.resolveAt[n]) / (a.endAt[n] - a.resolveAt[n] + ZONE_LINGER));
        const height = failed ? 14 * fade * fade : 14;
        this.dummy.position.set(cx, surface - 0.5, cz); this.dummy.rotation.set(0, time * 0.6, 0); this.dummy.scale.set(r, height, r);
        this.put(this.columns, columns++, base, flare);
        if (!pending && !failed) {
          const motes = Math.round(Math.max(10, Math.min(120, area * 0.4)) * density);
          for (let k = 0; k < motes && sparks < SPARK_CAPACITY; k++) {
            const rise = (time - a.resolveAt[n]) * (4 + hash(id, k, 21) * 5) + hash(id, k, 22) * 3;
            const d = Math.sqrt(hash(id, k, 23)) * r, angle = hash(id, k, 24) * Math.PI * 2 + time * 0.8;
            const x = cx + Math.cos(angle) * d, z = cz + Math.sin(angle) * d;
            this.dummy.position.set(x, ground.heightAt(x, z) + rise, z); this.dummy.rotation.set(time * 3 + k, k, 0);
            this.dummy.scale.setScalar(0.07 + hash(id, k, 25) * 0.07);
            this.put(this.sparks, sparks++, base, flare * 1.4);
          }
        }
      } else if (kind === ABILITY.reinforce && pods < COLUMN_CAPACITY) {
        const left = a.resolveAt[n] - time;
        if (pending && left < POD_FALL) {
          // Plunges from above the camera's view, accelerating, with a burning streak behind it.
          const p = 1 - left / POD_FALL, y = surface + 1.4 + POD_HEIGHT * (1 - p) ** 1.4;
          this.dummy.position.set(cx + (1 - p) * 3, y, cz - (1 - p) * 1.5);
          this.direction.set(-3, -POD_HEIGHT, 1.5).normalize().negate();
          this.dummy.quaternion.setFromUnitVectors(UP, this.direction);
          this.dummy.scale.setScalar(1);
          this.dummy.updateMatrix(); this.pods.setMatrixAt(pods, this.dummy.matrix); this.pods.setColorAt(pods, this.color.set('#ffffff'));
          this.dummy.scale.set(0.75, 4 + p * 4, 0.75);
          this.put(this.trails, pods++, this.color.set('#ffc27a'), 0.9);
        } else if (!pending && !failed) {
          // Shockwave as the pod bursts; the blast itself is the simulation's explosion.
          const p = clamp01((time - a.resolveAt[n]) / 0.6);
          if (p < 1) for (let s = 0; s < 48 && rings < RING_CAPACITY; s++) {
            const angle = s / 48 * Math.PI * 2, rr = 0.5 + p * (r + 2.5), x = cx + Math.cos(angle) * rr, z = cz + Math.sin(angle) * rr;
            this.dummy.position.set(x, ground.heightAt(x, z) + 0.2, z); this.dummy.rotation.set(0, -angle, 0);
            this.dummy.scale.set(0.35 * (1 - p) + 0.05, 1, Math.PI * 2 * rr / 48 * 1.05);
            this.put(this.rings, rings++, this.color.set('#fff1d6'), 1.2 * (1 - p));
          }
        }
      }
    }
    AbilityRenderer.upload(this.rings, rings); AbilityRenderer.upload(this.plasma, plasma); AbilityRenderer.upload(this.sparks, sparks);
    AbilityRenderer.upload(this.columns, columns); AbilityRenderer.upload(this.pods, pods); AbilityRenderer.upload(this.trails, pods);
    AbilityRenderer.upload(this.smoke, smoke);
    if (smoke) { this.smokeAlpha.clearUpdateRanges(); this.smokeAlpha.addUpdateRange(0, smoke); this.smokeAlpha.needsUpdate = true; }
    return rings + plasma + smoke + sparks + columns + pods * 2;
  }
}
