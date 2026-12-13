import * as THREE from 'three';
import { CONFIG, TEAM_COLORS } from './config.ts';
import type { BattleSimulation } from './simulation.ts';
import { GUNNER, TRUCK } from './vehicle-types.ts';

/** A celebration sound: `x` is the world position it comes from, for panning. */
export type CelebrationSound = (id: 'laser' | 'firework', x: number, y: number, z: number) => void;

const MAX_SHOOTERS = 32, MAX_FIREWORKS = 8, SPARKS = 26, TRAIL = 6;
const SHOT_LIFE = 0.12, LAUNCH = 0.85, BURST = 1.6;
const FIREWORK_COLORS = ['#ffe066', '#ff6bd6', '#6be8ff', '#9dff6b', '#ffffff', '#ff9a4d'].map(c => new THREE.Color(c));
const sectoidColor = new THREE.Color(TEAM_COLORS[1]);

/** Stable pseudo-random value in [0, 1) for a pair of integers. */
function hash(a: number, b: number) {
  const n = Math.sin(a * 12.9898 + b * 78.233) * 43758.5453;
  return n - Math.floor(n);
}

interface Shooter { slot: number; vehicle: number; yaw: number; pitch: number; from: number; fromPitch: number; turnedAt: number; nextShot: number }
interface Firework { x: number; y: number; z: number; height: number; at: number; color: THREE.Color; popped: boolean }

/**
 * The winners' celebration once a battle ends. Purely visual: it reads the simulation but never changes it,
 * so results and replays are untouched. Times are real seconds (performance.now() / 1000).
 */
export class Celebration {
  private readonly shooters: Shooter[] = [];
  private readonly bySlot = new Map<number, Shooter>();
  private readonly byVehicle = new Map<number, Shooter>();
  private readonly fireworks: Firework[] = [];
  /** Survivors on foot, for firework launch spots. */
  private readonly winners: number[] = [];
  private readonly shots: { x: number; y: number; z: number; dx: number; dy: number; dz: number; length: number; at: number }[] = [];
  private nextFirework: number;
  private readonly beams: THREE.InstancedMesh;
  private readonly glows: THREE.InstancedMesh;
  private readonly flashes: THREE.InstancedMesh;
  private readonly sparks: THREE.InstancedMesh;
  private readonly dummy = new THREE.Object3D();
  private readonly color = new THREE.Color();
  private readonly direction = new THREE.Vector3();
  private readonly axis = new THREE.Vector3(0, 0, 1);

  constructor(private readonly scene: THREE.Scene, readonly sim: BattleSimulation, readonly winner: 0 | 1, readonly start: number, private readonly sound: CelebrationSound) {
    const f = sim.vehicles;
    const gunners: number[] = [];
    for (let i = 0; i < sim.used; i++) {
      if (sim.hp[i] <= 0 || sim.team[i] !== winner) continue;
      if (f.ride[i] < 0) this.winners.push(i);
      else if (f.role[i] === GUNNER) gunners.push(f.ride[i]);
    }
    if (winner === 1) {
      // A random subset fires, so a huge army stays affordable; gunners turn their turrets skyward too.
      const pool = [...this.winners.map(slot => ({ slot, vehicle: -1 })), ...gunners.map(vehicle => ({ slot: -1, vehicle }))];
      for (let n = pool.length - 1; n > 0; n--) { const k = Math.floor(Math.random() * (n + 1)); [pool[n], pool[k]] = [pool[k], pool[n]]; }
      for (const { slot, vehicle } of pool.slice(0, MAX_SHOOTERS)) {
        const yaw = vehicle >= 0 ? f.turretYaw[vehicle] : sim.facing[slot], pitch = vehicle >= 0 ? f.turretPitch[vehicle] : sim.aimPitch[slot];
        const shooter: Shooter = { slot, vehicle, yaw, pitch, from: yaw, fromPitch: pitch, turnedAt: start, nextShot: start + 0.1 + Math.random() * 0.6 };
        this.shooters.push(shooter);
        if (vehicle >= 0) this.byVehicle.set(vehicle, shooter); else this.bySlot.set(slot, shooter);
      }
    }
    this.nextFirework = start + 0.15;
    const box = new THREE.BoxGeometry(1, 1, 1);
    const additive = (opacity: number) => new THREE.MeshBasicMaterial({ transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
    this.beams = this.mesh(box, new THREE.MeshBasicMaterial({ depthWrite: false, toneMapped: false }), MAX_SHOOTERS * 2);
    this.glows = this.mesh(box, additive(0.16), MAX_SHOOTERS * 2);
    this.flashes = this.mesh(new THREE.OctahedronGeometry(1, 0), additive(0.85), MAX_SHOOTERS * 2);
    this.sparks = this.mesh(new THREE.OctahedronGeometry(1, 0), additive(0.95), MAX_FIREWORKS * (SPARKS + TRAIL));
    this.beams.renderOrder = this.glows.renderOrder = this.flashes.renderOrder = this.sparks.renderOrder = 3;
  }

  private mesh(geometry: THREE.BufferGeometry, material: THREE.Material, capacity: number) {
    const mesh = new THREE.InstancedMesh(geometry, material, capacity);
    mesh.count = 0; mesh.frustumCulled = false; mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.scene.add(mesh);
    return mesh;
  }

  /** 1 at first, settling to 0.3 after several seconds, so the scene stays lively behind the results without being frantic. */
  intensity(now: number) { return 0.3 + 0.7 * Math.exp(-Math.max(0, now - this.start - 5) / 4); }

  /** A hop: `key` seeds the rhythm; some cycles are skipped as the party winds down. */
  private hop(key: number, now: number, height: number) {
    const t = now - this.start, period = 0.5 + hash(key, 1) * 0.22, offset = hash(key, 2) * period;
    const cycle = Math.floor((t + offset) / period), phase = (t + offset) / period - cycle;
    if (t < 0 || hash(key, cycle + 7) > this.intensity(now) || phase > 0.62) return 0;
    const q = phase / 0.62;
    return height * (0.8 + hash(key, 3) * 0.4) * 4 * q * (1 - q);
  }

  /** Height a soldier on foot jumps right now. */
  soldierLift(slot: number, now: number) { return this.winner === 0 && this.sim.team[slot] === 0 ? this.hop(slot, now, 0.34) : 0; }
  /** Height a truck (and its crew) bounces right now. */
  vehicleLift(vehicle: number, now: number) { return this.winner === 0 && this.sim.vehicles.team[vehicle] === 0 ? this.hop(10000 + vehicle, now, 0.16) : 0; }

  private aim(shooter: Shooter, now: number) {
    const k = Math.min(1, (now - shooter.turnedAt) / 0.14), ease = k * k * (3 - 2 * k);
    let turn = shooter.yaw - shooter.from; turn -= Math.round(turn / (Math.PI * 2)) * Math.PI * 2;
    return { yaw: shooter.from + turn * ease, pitch: shooter.fromPitch + (shooter.pitch - shooter.fromPitch) * ease };
  }
  /** Facing and gun pitch for a celebrating soldier on foot, or null to keep its own. */
  soldierAim(slot: number, now: number) { const shooter = this.bySlot.get(slot); return shooter ? this.aim(shooter, now) : null; }
  /** Turret yaw and pitch for a celebrating truck, or null to keep its own. */
  turretAim(vehicle: number, now: number) { const shooter = this.byVehicle.get(vehicle); return shooter ? this.aim(shooter, now) : null; }

  /** Advances shots and fireworks and draws them. Call once per rendered frame. */
  update(now: number) {
    const sim = this.sim, f = sim.vehicles, intensity = this.intensity(now);
    for (const shooter of this.shooters) {
      const alive = shooter.vehicle >= 0 ? f.hp[shooter.vehicle] > 0 : sim.hp[shooter.slot] > 0;
      if (!alive || now < shooter.nextShot) continue;
      const aim = this.aim(shooter, now);
      if (now - shooter.turnedAt >= 0.14) {
        // Aimed and steady: fire, then swing to a new odd angle for the next shot.
        this.fire(shooter, aim.yaw, aim.pitch, now);
        shooter.from = aim.yaw; shooter.fromPitch = aim.pitch;
        shooter.yaw = aim.yaw + (Math.random() - 0.5) * 2.6; shooter.pitch = 0.6 + Math.random() * 0.85;
        shooter.turnedAt = now + 0.08;
        shooter.nextShot = now + (0.3 + Math.random() * 0.9) / intensity;
      }
    }
    if (this.winner === 0 && this.winners.length && now >= this.nextFirework) {
      if (this.fireworks.length < MAX_FIREWORKS) {
        const slot = this.winners[Math.floor(Math.random() * this.winners.length)];
        if (sim.hp[slot] > 0) this.fireworks.push({ x: sim.x[slot] + (Math.random() - 0.5) * 3, y: sim.y[slot] + 0.6, z: sim.z[slot] + (Math.random() - 0.5) * 3,
          height: 7 + Math.random() * 5, at: now, color: FIREWORK_COLORS[Math.floor(Math.random() * FIREWORK_COLORS.length)], popped: false });
      }
      this.nextFirework = now + (0.25 + Math.random() * 0.55) / intensity;
    }
    this.draw(now);
  }

  private fire(shooter: Shooter, yaw: number, pitch: number, now: number) {
    const sim = this.sim, f = sim.vehicles;
    const dx = Math.sin(yaw) * Math.cos(pitch), dy = Math.sin(pitch), dz = Math.cos(yaw) * Math.cos(pitch);
    let x: number, y: number, z: number;
    if (shooter.vehicle >= 0) {
      const v = shooter.vehicle, gun = TRUCK.turret, sn = Math.sin(f.yaw[v]), cs = Math.cos(f.yaw[v]);
      x = f.x[v] + gun.x * cs + gun.z * sn + dx * gun.barrel; y = f.y[v] + gun.y + dy * gun.barrel; z = f.z[v] - gun.x * sn + gun.z * cs + dz * gun.barrel;
    } else {
      // The muzzle: off the right shoulder, at the gun's height, along the aim.
      const i = shooter.slot, size = sim.radius[i] / CONFIG.soldier.radius, sn = Math.sin(yaw), cs = Math.cos(yaw);
      x = sim.x[i] + 0.2 * size * cs + sn * 0.34 * size + dx * 0.35; y = sim.y[i] + 0.69 + dy * 0.35; z = sim.z[i] - 0.2 * size * sn + cs * 0.34 * size + dz * 0.35;
    }
    if (this.shots.length >= MAX_SHOOTERS * 2) this.shots.shift();
    this.shots.push({ x, y, z, dx, dy, dz, length: 14 + Math.random() * 10, at: now });
    this.sound('laser', x, y, z);
  }

  private draw(now: number) {
    const dummy = this.dummy;
    while (this.shots.length && now - this.shots[0].at > SHOT_LIFE) this.shots.shift();
    let beams = 0, flashes = 0;
    for (const shot of this.shots) {
      const age = now - shot.at, width = 0.06 * (1 - age / SHOT_LIFE * 0.5), half = shot.length / 2;
      dummy.position.set(shot.x + shot.dx * half, shot.y + shot.dy * half, shot.z + shot.dz * half);
      dummy.quaternion.setFromUnitVectors(this.axis, this.direction.set(shot.dx, shot.dy, shot.dz));
      dummy.scale.set(width, width, shot.length); dummy.updateMatrix();
      this.beams.setMatrixAt(beams, dummy.matrix); this.beams.setColorAt(beams, sectoidColor);
      dummy.scale.set(width * 3.5, width * 3.5, shot.length); dummy.updateMatrix();
      this.glows.setMatrixAt(beams, dummy.matrix); this.glows.setColorAt(beams++, sectoidColor);
      if (age < 0.07) {
        dummy.position.set(shot.x, shot.y, shot.z); dummy.rotation.set(0, age * 30, Math.PI / 4);
        dummy.scale.setScalar(0.16 * (1 - age / 0.07)); dummy.updateMatrix();
        this.flashes.setMatrixAt(flashes, dummy.matrix); this.flashes.setColorAt(flashes++, sectoidColor);
      }
    }
    let sparks = 0;
    for (let n = this.fireworks.length - 1; n >= 0; n--) {
      const fw = this.fireworks[n], age = now - fw.at;
      if (age > LAUNCH + BURST) { this.fireworks.splice(n, 1); continue; }
      if (age < LAUNCH) {
        // The rocket climbs, slowing near the top, trailing a short tail of embers.
        for (let k = 0; k < TRAIL; k++) {
          const t = Math.max(0, age - k * 0.035) / LAUNCH, rise = fw.height * (1 - (1 - t) ** 2);
          dummy.position.set(fw.x + Math.sin(t * 9 + n) * 0.08, fw.y + rise, fw.z); dummy.rotation.set(0, 0, 0);
          dummy.scale.setScalar(0.09 * (1 - k / TRAIL)); dummy.updateMatrix();
          this.sparks.setMatrixAt(sparks, dummy.matrix); this.sparks.setColorAt(sparks++, this.color.set('#ffd9a0').multiplyScalar(1 - k / TRAIL));
        }
        continue;
      }
      if (!fw.popped) { fw.popped = true; this.sound('firework', fw.x, fw.y + fw.height, fw.z); }
      // Sparks fly out on a sphere, slow under drag, fall, flicker and fade.
      const t = age - LAUNCH, fade = 1 - t / BURST, reach = 3.2 * (1 - Math.exp(-t * 3));
      for (let k = 0; k < SPARKS; k++) {
        const up = 1 - 2 * (k + 0.5) / SPARKS, around = k * 2.399 + n, ring = Math.sqrt(1 - up * up);
        dummy.position.set(fw.x + Math.cos(around) * ring * reach, fw.y + fw.height + up * reach - 1.4 * t * t, fw.z + Math.sin(around) * ring * reach);
        dummy.rotation.set(around, t * 6, 0);
        const flicker = 0.75 + 0.25 * Math.sin(now * 40 + k * 3.1);
        dummy.scale.setScalar(0.11 * Math.max(0, fade) ** 0.6); dummy.updateMatrix();
        this.sparks.setMatrixAt(sparks, dummy.matrix); this.sparks.setColorAt(sparks++, this.color.copy(fw.color).multiplyScalar(Math.max(0, fade) * flicker * 1.6));
      }
    }
    this.beams.count = this.glows.count = beams; this.flashes.count = flashes; this.sparks.count = sparks;
    for (const mesh of [this.beams, this.glows, this.flashes, this.sparks]) {
      if (!mesh.count) continue;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  }

  dispose() {
    for (const mesh of [this.beams, this.glows, this.flashes, this.sparks]) {
      this.scene.remove(mesh); mesh.dispose(); mesh.geometry.dispose(); (mesh.material as THREE.Material).dispose();
    }
  }
}
