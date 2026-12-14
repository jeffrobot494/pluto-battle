import * as THREE from 'three';
import { WEAPON_ID } from './config.ts';
import { soldierGunColor, soldierGunGeometry, soldierGunMaterial, sniperBodyGeometry, sniperBodyMaterial, sniperLensGeometry, sniperLensMaterial } from './soldier-model.ts';
import { setGunScale } from './soldier-pose.ts';
import type { BattleSimulation } from './simulation.ts';
import type { TransferableWeapon, WeaponPickup } from './battle-assets.ts';

export class BattleAssetRenderer {
  private readonly root = new THREE.Group();
  private readonly props = new Map<string, { group: THREE.Group; count: number; label?: THREE.Sprite }>();
  private readonly gun = soldierGunGeometry();
  private readonly sniper = sniperBodyGeometry();
  private readonly lens = sniperLensGeometry();
  private readonly sniperMaterial = sniperBodyMaterial();
  private readonly lensMaterial = sniperLensMaterial();
  private readonly rack = new THREE.BoxGeometry(1.15, .28, .70);
  private readonly rackMaterial = new THREE.MeshStandardMaterial({ color: '#474054', roughness: .87, flatShading: true });
  private readonly materials = new Map<TransferableWeapon, THREE.MeshStandardMaterial>();
  private sim?: BattleSimulation;
  private revision = -1;

  constructor(scene: THREE.Scene) { scene.add(this.root); }
  private makeProp(pickup: WeaponPickup, sim: BattleSimulation) {
    const { kind, rack, x, z } = pickup, group = new THREE.Group(), slot = WEAPON_ID[kind];
    group.position.set(x, sim.terrain.heightAt(x, z), z);
    let material = this.materials.get(kind);
    if (!material) { material = soldierGunMaterial(); material.color.copy(soldierGunColor(slot)); this.materials.set(kind, material); }
    const gun = new THREE.Group();
    gun.add(kind === 'sniper' ? new THREE.Mesh(this.sniper, this.sniperMaterial) : new THREE.Mesh(this.gun, material));
    if (kind === 'sniper') gun.add(new THREE.Mesh(this.lens, this.lensMaterial));
    setGunScale(gun.scale, slot, 1.25);
    gun.rotation.y = Math.PI * .32;
    gun.position.y = rack ? .37 : .12;
    group.add(gun);
    let label: THREE.Sprite | undefined;
    if (rack) {
      const base = new THREE.Mesh(this.rack, this.rackMaterial);
      base.position.y = .15; group.add(base);
      label = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthWrite: false }));
      label.position.y = .93; label.scale.set(.78, .39, 1); group.add(label);
    }
    this.root.add(group);
    return { group, count: 0, label };
  }
  update(sim: BattleSimulation) {
    const assets = sim.battleAssets;
    if (sim === this.sim && (assets?.revision ?? -1) === this.revision) return;
    if (this.sim !== sim) this.clear();
    this.sim = sim; this.revision = assets?.revision ?? -1;
    for (const [id, prop] of this.props) if (!assets?.pickups.has(id)) {
      this.dropProp(prop); this.props.delete(id);
    }
    for (const [id, pickup] of assets?.pickups ?? []) {
      let prop = this.props.get(id);
      if (!prop) { prop = this.makeProp(pickup, sim); this.props.set(id, prop); }
      if (prop.label && prop.count !== pickup.count) {
        const canvas = document.createElement('canvas');
        canvas.width = 128; canvas.height = 64;
        const context = canvas.getContext('2d')!;
        context.fillStyle = '#101505'; context.fillRect(5, 7, 118, 50);
        context.strokeStyle = '#b8ff1a'; context.strokeRect(5, 7, 118, 50);
        context.fillStyle = '#efffd0'; context.font = 'bold 33px system-ui'; context.textAlign = 'center';
        context.fillText(`×${pickup.count}`, 64, 45, 110);
        prop.label.material.map?.dispose();
        prop.label.material.map = new THREE.CanvasTexture(canvas);
        prop.label.material.needsUpdate = true;
      }
      prop.count = pickup.count;
    }
  }
  private dropProp(prop: { group: THREE.Group; label?: THREE.Sprite }) {
    this.root.remove(prop.group);
    prop.label?.material.map?.dispose();
    prop.label?.material.dispose();
  }
  private clear() {
    for (const prop of this.props.values()) this.dropProp(prop);
    this.props.clear();
  }
  dispose() {
    this.clear(); this.root.removeFromParent();
    for (const geometry of [this.rack, this.gun, this.sniper, this.lens]) geometry.dispose();
    for (const material of [this.rackMaterial, this.sniperMaterial, this.lensMaterial, ...this.materials.values()]) material.dispose();
  }
}
