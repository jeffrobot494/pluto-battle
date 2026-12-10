import * as THREE from 'three';
import { ABILITY, PLASMA, ZONE_DONE, ZONE_FAILED, ZONE_FREE, ZONE_LINGER, ZONE_PENDING, type AbilityZones } from './abilities.ts';
import type { BattleSimulation } from './simulation.ts';
import type { BattleTimers } from './battle-timers.ts';

/**
 * Ability zone effects: a draped target ring, the plasma bolt and its blast, smoke, teleport columns and the drop pod.
 * Everything is derived from the zone pool and battle time, so pausing, replays and scrubbing all look right;
 * per-particle randomness is a hash of (zone id, particle, cycle), never Math.random.
 */
const RING_CAPACITY = 4096, PLASMA_CAPACITY = 1536, SMOKE_CAPACITY = 2048, SPARK_CAPACITY = 1536, COLUMN_CAPACITY = 64;
/** Seconds the drop pod takes to fall from the top of the screen. */
const POD_FALL = 0.55, POD_HEIGHT = 46;
/** Seconds the plasma bolt takes to come down before it lands, and how high it starts. */
const PLASMA_FALL = 0.7, PLASMA_HEIGHT = 60;
/** Seconds the bolt's column, fireball and flying sparks last after it lands. */
const PLASMA_COLUMN = 0.7, PLASMA_FIREBALL = 0.7, PLASMA_SPARKS = 48;
/** Glowing embers shed by the falling bolt, and how long each one lives. */
const PLASMA_EMBERS = 60, PLASMA_EMBER_LIFE = 0.7;
/** Seconds the little mushroom cloud lasts, and its puff counts (cap ring, stem). */
const MUSHROOM = 1.8, MUSHROOM_CAP = 22, MUSHROOM_STEM = 9;
const PLASMA_GREEN = new THREE.Color('#2dff45'), PLASMA_CORE = new THREE.Color('#b4ff9c'), PLASMA_WHITE = new THREE.Color('#f2fff0');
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
  /** Instance counts while `update` runs, shared with the per-ability helpers. */
  private ringCount = 0;
  private sparkCount = 0;
  private columnCount = 0;
  private smokeCount = 0;
  private ground: BattleSimulation['terrain'] | null = null;
  private groundAt(x: number, z: number) { return this.ground!.heightAt(x, z); }

  constructor(private readonly scene: THREE.Scene, private readonly timers: BattleTimers) {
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

  /**
   * The plasma bolt: a thick green column (PLASMA.boltRadius) with a white-hot core drives down onto its landing spot
   * as the zone resolves, shedding embers, then a fireball, shockwave and sparks burst out, a small mushroom cloud
   * rises and the ground glows. Returns the new plasma instance count.
   */
  private plasmaBolt(a: AbilityZones, n: number, time: number, fade: number, density: number, plasma: number) {
    const id = a.zoneId[n], x = a.impactX[n], z = a.impactZ[n], since = time - a.resolveAt[n], bolt = PLASMA.boltRadius;
    if (since < -PLASMA_FALL) return plasma;
    const ground = this.groundAt(x, z), base = PLASMA_GREEN;
    const tipAt = (s: number) => s < 0 ? ground + PLASMA_HEIGHT * (-s / PLASMA_FALL) ** 1.6 : ground;
    if (since < PLASMA_COLUMN && this.columnCount < COLUMN_CAPACITY - 2) {
      // Falling: the tip drops from the sky; landed: the column thins away, the outer halo first.
      const tip = tipAt(since), flicker = 0.85 + 0.15 * Math.sin(time * 90 + id);
      const thin = since < 0 ? 1 : (1 - since / PLASMA_COLUMN) ** 0.7, halo = since < 0 ? 1 : (1 - since / PLASMA_COLUMN) ** 2;
      this.dummy.rotation.set(0, time * 3, 0);
      this.dummy.position.set(x, tip, z); this.dummy.scale.set(bolt * 1.6 * halo, PLASMA_HEIGHT * 2, bolt * 1.6 * halo);
      this.put(this.columns, this.columnCount++, base, 0.25 * flicker);
      this.dummy.scale.set(bolt * thin, PLASMA_HEIGHT * 2, bolt * thin);
      this.put(this.columns, this.columnCount++, base, 0.75 * flicker);
      this.dummy.scale.set(bolt * 0.35 * thin, PLASMA_HEIGHT * 2, bolt * 0.35 * thin);
      this.put(this.columns, this.columnCount++, PLASMA_WHITE, 1.3 * flicker);
      if (since < 0 && plasma < PLASMA_CAPACITY - 1) {
        // A blazing head on the falling bolt.
        this.dummy.position.set(x, tip, z); this.dummy.rotation.set(0, 0, 0); this.dummy.scale.set(bolt * 1.25, bolt * 2, bolt * 1.25);
        this.put(this.plasma, plasma++, base, 1.1);
        this.dummy.scale.set(bolt * 0.6, bolt * 1.1, bolt * 0.6);
        this.put(this.plasma, plasma++, PLASMA_WHITE, 1.2);
      }
    }
    // Embers peel off the bolt's head as it falls, drifting outward and fading behind it.
    const embers = Math.round(PLASMA_EMBERS * density);
    for (let k = 0; k < embers && this.sparkCount < SPARK_CAPACITY; k++) {
      const born = -PLASMA_FALL + hash(id, k, 41) * PLASMA_FALL, age = since - born;
      if (age < 0 || age >= PLASMA_EMBER_LIFE) continue;
      const angle = hash(id, k, 42) * Math.PI * 2, out = bolt * (0.6 + hash(id, k, 43) * 0.6) + age * (2 + hash(id, k, 44) * 3);
      this.dummy.position.set(x + Math.cos(angle) * out, tipAt(born) + bolt * 0.5 - 4 * age * age, z + Math.sin(angle) * out);
      this.dummy.rotation.set(time * 7 + k, k, 0); this.dummy.scale.setScalar((0.12 + hash(id, k, 45) * 0.14) * (1 - age / PLASMA_EMBER_LIFE * 0.6));
      this.put(this.sparks, this.sparkCount++, k % 3 ? base : PLASMA_CORE, 1.4 * (1 - age / PLASMA_EMBER_LIFE));
    }
    if (since < 0) return plasma;
    plasma = this.mushroom(id, x, z, ground, since, bolt, density, plasma);
    // Fireball: swells past the blast radius, then fades from white-hot core to green.
    const p = clamp01(since / PLASMA_FIREBALL);
    if (p < 1 && plasma < PLASMA_CAPACITY - 1) {
      const size = bolt * (0.5 + 1.3 * Math.sqrt(p));
      this.dummy.rotation.set(0, id, 0);
      this.dummy.position.set(x, ground + size * 0.45, z); this.dummy.scale.set(size, size * 0.85, size);
      this.put(this.plasma, plasma++, base, 0.85 * (1 - p) ** 1.5);
      this.dummy.scale.setScalar(size * 0.55);
      this.put(this.plasma, plasma++, PLASMA_CORE, 0.7 * (1 - p) ** 2);
    }
    // Ground glow under the blast for the rest of the zone's life.
    if (plasma < PLASMA_CAPACITY) {
      const glow = fade * clamp01(1 - since / (a.endAt[n] - a.resolveAt[n] + ZONE_LINGER));
      this.dummy.position.set(x, ground + 0.06, z); this.dummy.rotation.set(0, 0, 0); this.dummy.scale.set(bolt * 1.15, 0.05, bolt * 1.15);
      this.put(this.plasma, plasma++, base, 0.45 * glow);
    }
    // Shockwave ring racing out across the ground.
    const w = clamp01(since / 0.5);
    if (w < 1) for (let s = 0; s < 48 && this.ringCount < RING_CAPACITY; s++) {
      const angle = s / 48 * Math.PI * 2, rr = bolt * (0.6 + w * 3), rx = x + Math.cos(angle) * rr, rz = z + Math.sin(angle) * rr;
      this.dummy.position.set(rx, this.groundAt(rx, rz) + 0.2, rz); this.dummy.rotation.set(0, -angle, 0);
      this.dummy.scale.set(0.45 * (1 - w) + 0.05, 1, Math.PI * 2 * rr / 48 * 1.05);
      this.put(this.rings, this.ringCount++, base, 1.1 * (1 - w));
    }
    // Sparks thrown out on ballistic arcs.
    const sparks = Math.round(PLASMA_SPARKS * density);
    for (let k = 0; k < sparks && this.sparkCount < SPARK_CAPACITY; k++) {
      const life = 0.5 + hash(id, k, 31) * 0.5;
      if (since >= life) continue;
      const angle = hash(id, k, 32) * Math.PI * 2, out = 4 + hash(id, k, 33) * 7, up = 3 + hash(id, k, 34) * 7;
      this.dummy.position.set(x + Math.cos(angle) * out * since, ground + 0.3 + up * since - 9 * since * since, z + Math.sin(angle) * out * since);
      this.dummy.rotation.set(time * 9 + k, k, 0); this.dummy.scale.setScalar(0.09 + hash(id, k, 35) * 0.08);
      this.put(this.sparks, this.sparkCount++, k % 3 ? base : PLASMA_CORE, 1.1 * (1 - since / life));
    }
    return plasma;
  }

  /**
   * A brief mushroom cloud over the blast: a stem of smoke rises with a rolling ring of puffs as its cap, lit from
   * inside by a green glow that cools away. Returns the new plasma instance count.
   */
  private mushroom(id: number, x: number, z: number, ground: number, since: number, bolt: number, density: number, plasma: number) {
    const p = since / MUSHROOM;
    if (p >= 1) return plasma;
    const rise = 1 - (1 - p) ** 3, top = ground + bolt * (0.8 + 2.6 * rise);
    const capRing = bolt * (0.35 + 0.75 * rise), roll = bolt * (0.3 + 0.25 * rise);
    const alpha = 0.85 * clamp01(since / 0.12) * clamp01((1 - p) / 0.45);
    const cap = Math.round(MUSHROOM_CAP * density), stem = Math.round(MUSHROOM_STEM * density);
    for (let k = 0; k < cap && this.smokeCount < SMOKE_CAPACITY; k++) {
      // Each puff sits on a torus and rolls outward-and-down over its surface as the cloud climbs.
      const angle = (k + hash(id, k, 51) * 0.6) / cap * Math.PI * 2, phi = hash(id, k, 52) * Math.PI * 2 + since * 3;
      const ring = capRing + Math.cos(phi) * roll, size = bolt * (0.4 + hash(id, k, 53) * 0.2) * (0.55 + 0.45 * rise);
      this.dummy.position.set(x + Math.cos(angle) * ring, top + Math.sin(phi) * roll * 0.7, z + Math.sin(angle) * ring);
      this.dummy.rotation.set(k, since * 0.6 + k, 0); this.dummy.scale.set(size, size * 0.8, size);
      this.dummy.updateMatrix(); this.smoke.setMatrixAt(this.smokeCount, this.dummy.matrix);
      this.smokeAlpha.setX(this.smokeCount++, alpha);
    }
    for (let k = 0; k < stem && this.smokeCount < SMOKE_CAPACITY; k++) {
      const f = (k + 0.5) / stem, angle = hash(id, k, 54) * Math.PI * 2, d = bolt * 0.12 * hash(id, k, 55);
      const size = bolt * (0.22 + 0.1 * f) * (0.6 + 0.4 * rise);
      this.dummy.position.set(x + Math.cos(angle) * d, ground + (top - ground) * f * 0.92, z + Math.sin(angle) * d);
      this.dummy.rotation.set(k, since + k, 0); this.dummy.scale.set(size, size * 1.3, size);
      this.dummy.updateMatrix(); this.smoke.setMatrixAt(this.smokeCount, this.dummy.matrix);
      this.smokeAlpha.setX(this.smokeCount++, alpha * 0.85);
    }
    // Glow inside the cap and up the stem: white-hot at first, cooling to green.
    if (plasma < PLASMA_CAPACITY - 1) {
      const heat = (1 - p) ** 2.5, hot = clamp01(1 - since / 0.4);
      this.color.copy(PLASMA_GREEN).lerp(PLASMA_WHITE, hot);
      this.dummy.rotation.set(0, id, 0);
      this.dummy.position.set(x, top, z); this.dummy.scale.set(capRing * 0.9, roll * 1.5, capRing * 0.9);
      this.dummy.updateMatrix(); this.plasma.setMatrixAt(plasma, this.dummy.matrix); this.plasma.setColorAt(plasma++, this.color.multiplyScalar(0.5 * heat));
      this.dummy.position.set(x, (ground + top) / 2, z); this.dummy.scale.set(bolt * 0.18, (top - ground) / 2, bolt * 0.18);
      this.put(this.plasma, plasma++, PLASMA_GREEN, 0.45 * heat);
    }
    return plasma;
  }

  /** Draws every live zone at battle `time`. `low` halves particle counts. Returns how many instances it drew. */
  update(sim: BattleSimulation, time: number, low: boolean) {
    const a = sim.abilities, ground = sim.terrain;
    let plasma = 0, pods = 0;
    this.ringCount = this.sparkCount = this.columnCount = this.smokeCount = 0; this.ground = ground;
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
      // Countdown to the moment the ability lands, in the middle of its aiming circle.
      if (pending) this.timers.show(cx, surface + 0.3, cz, a.resolveAt[n] - time);

      // Target ring: rotating dashes while pending (pulsing faster as it resolves), solid while active.
      const segments = Math.max(16, Math.min(96, Math.round(Math.PI * 2 * r / 0.55)));
      const spin = pending ? time * (0.5 + charge * 1.5) : 0, width = 0.12 + r * 0.008;
      let pulse = pending ? 0.55 + 0.45 * Math.sin(time * (6 + charge * 14)) ** 2 : 0.45;
      // Plasma's targeting circle has done its job once the bolt lands.
      if (kind === ABILITY.plasma && !pending && !failed) pulse *= clamp01(1 - (time - a.resolveAt[n]) / 0.4);
      for (let s = 0; s < segments && this.ringCount < RING_CAPACITY && pulse > 0; s++) {
        if (pending && s % 2) continue;
        const angle = spin + (s + 0.5) / segments * Math.PI * 2, x = cx + Math.cos(angle) * r, z = cz + Math.sin(angle) * r;
        this.dummy.position.set(x, ground.heightAt(x, z) + 0.14, z);
        this.dummy.rotation.set(0, -angle, 0);
        this.dummy.scale.set(width, 1, Math.PI * 2 * r / segments * (pending ? 0.8 : 1.02));
        this.put(this.rings, this.ringCount++, base, pulse * fade);
      }

      if (kind === ABILITY.plasma) {
        if (!failed) plasma = this.plasmaBolt(a, n, time, fade, density, plasma);
      } else if (kind === ABILITY.smoke && !pending && !failed) {
        // Billows out from the centre over the first second, then thins away during the linger.
        const grow = clamp01((time - a.resolveAt[n]) / 0.9), puffs = Math.round(Math.max(8, Math.min(170, area * 0.42)) * density);
        for (let k = 0; k < puffs && this.smokeCount < SMOKE_CAPACITY; k++) {
          const d = Math.sqrt(hash(id, k, 11)) * r * 0.92 * (0.35 + 0.65 * grow), angle = hash(id, k, 12) * Math.PI * 2;
          const sway = time * (0.25 + hash(id, k, 13) * 0.3) + k;
          const x = cx + Math.cos(angle) * d + Math.sin(sway) * 0.35, z = cz + Math.sin(angle) * d + Math.cos(sway * 0.8) * 0.35;
          const size = (0.9 + hash(id, k, 14) * 1.2) * (0.3 + 0.7 * grow) * (1 + (1 - fade) * 0.4);
          this.dummy.position.set(x, ground.heightAt(x, z) + 0.35 + hash(id, k, 15) * 1.1 + (1 - fade) * 0.8, z);
          this.dummy.rotation.set(k, sway * 0.2, 0); this.dummy.scale.set(size, size * 0.8, size);
          this.dummy.updateMatrix(); this.smoke.setMatrixAt(this.smokeCount, this.dummy.matrix);
          this.smokeAlpha.setX(this.smokeCount++, 0.32 * grow * fade);
        }
      } else if (kind === ABILITY.teleport && this.columnCount < COLUMN_CAPACITY) {
        // A faint flickering column charges up, flares on success, or turns red and collapses on failure.
        const flare = pending ? 0.12 + 0.25 * charge * (0.7 + 0.3 * Math.sin(time * 40)) : failed ? 0.9 * fade : 1.1 * Math.max(0, 1 - (time - a.resolveAt[n]) / (a.endAt[n] - a.resolveAt[n] + ZONE_LINGER));
        const height = failed ? 14 * fade * fade : 14;
        this.dummy.position.set(cx, surface - 0.5, cz); this.dummy.rotation.set(0, time * 0.6, 0); this.dummy.scale.set(r, height, r);
        this.put(this.columns, this.columnCount++, base, flare);
        if (!pending && !failed) {
          const motes = Math.round(Math.max(10, Math.min(120, area * 0.4)) * density);
          for (let k = 0; k < motes && this.sparkCount < SPARK_CAPACITY; k++) {
            const rise = (time - a.resolveAt[n]) * (4 + hash(id, k, 21) * 5) + hash(id, k, 22) * 3;
            const d = Math.sqrt(hash(id, k, 23)) * r, angle = hash(id, k, 24) * Math.PI * 2 + time * 0.8;
            const x = cx + Math.cos(angle) * d, z = cz + Math.sin(angle) * d;
            this.dummy.position.set(x, ground.heightAt(x, z) + rise, z); this.dummy.rotation.set(time * 3 + k, k, 0);
            this.dummy.scale.setScalar(0.07 + hash(id, k, 25) * 0.07);
            this.put(this.sparks, this.sparkCount++, base, flare * 1.4);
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
          if (p < 1) for (let s = 0; s < 48 && this.ringCount < RING_CAPACITY; s++) {
            const angle = s / 48 * Math.PI * 2, rr = 0.5 + p * (r + 2.5), x = cx + Math.cos(angle) * rr, z = cz + Math.sin(angle) * rr;
            this.dummy.position.set(x, ground.heightAt(x, z) + 0.2, z); this.dummy.rotation.set(0, -angle, 0);
            this.dummy.scale.set(0.35 * (1 - p) + 0.05, 1, Math.PI * 2 * rr / 48 * 1.05);
            this.put(this.rings, this.ringCount++, this.color.set('#fff1d6'), 1.2 * (1 - p));
          }
        }
      }
    }
    AbilityRenderer.upload(this.rings, this.ringCount); AbilityRenderer.upload(this.plasma, plasma); AbilityRenderer.upload(this.sparks, this.sparkCount);
    AbilityRenderer.upload(this.columns, this.columnCount); AbilityRenderer.upload(this.pods, pods); AbilityRenderer.upload(this.trails, pods);
    const smoke = this.smokeCount;
    AbilityRenderer.upload(this.smoke, smoke);
    if (smoke) { this.smokeAlpha.clearUpdateRanges(); this.smokeAlpha.addUpdateRange(0, smoke); this.smokeAlpha.needsUpdate = true; }
    return this.ringCount + plasma + smoke + this.sparkCount + this.columnCount + pods * 2;
  }
}
