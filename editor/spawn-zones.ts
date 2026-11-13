import type { Level } from '../src/content.ts';
import { claimZones, enemyClearance, freeSpawnNodes, insideClearance, zoneCapacity, type SpawnZone } from '../src/mission.ts';
import { terrainMap } from './map.ts';
import { markersFor } from './views.ts';

/** Drawn zones grow with hold time (world units): about 4u, ~120 soldiers, after one second. */
const growth = (seconds: number) => 0.8 + 2.5 * seconds + seconds * seconds;

export interface ZoneDrawer { reserve(): number; clearing(): boolean; setClearing(on: boolean): void; dispose(): void }

/**
 * Free deployment on the brief map: press and hold outside the enemy circles to grow a spawn zone, which takes soldiers
 * from the reserve as it grows; in clearing mode a tap on a zone returns its soldiers. Edits `zones` in place.
 */
export function zoneDrawer(host: HTMLElement, level: Level, army: number, zones: SpawnZone[], notify: (message: string) => void): ZoneDrawer {
  terrainMap(host, level, markersFor(level));
  const map = host.querySelector<HTMLElement>('.terrain-map')!;
  const overlay = document.createElement('canvas'), labels = document.createElement('div');
  overlay.width = 480; overlay.height = 360; overlay.className = 'zone-overlay';
  overlay.setAttribute('aria-label', 'Spawn zones. Press and hold to draw a zone.');
  labels.className = 'zone-labels';
  map.append(overlay, labels);
  const context = overlay.getContext('2d')!, free = freeSpawnNodes(level), circles = enemyClearance(level);
  const events = new AbortController(), on = { signal: events.signal };
  let clearing = false, frame = 0;
  let hold: { pointer: number; x: number; z: number; px: number; pz: number; at: number; radius: number; count: number; limit: number; claimed: Set<number> } | undefined;

  const reserve = () => army - zones.reduce((sum, zone) => sum + zone.count, 0);
  const world = (px: number, pz: number) => ({ x: (px / 50 - 1) * level.width / 2, z: (pz / 50 - 1) * level.length / 2 });
  function percent(event: PointerEvent) {
    const bounds = overlay.getBoundingClientRect();
    const clamp = (n: number) => Math.max(0, Math.min(100, n));
    return { px: clamp((event.clientX - bounds.left) / bounds.width * 100), pz: clamp((event.clientY - bounds.top) / bounds.height * 100) };
  }
  function circle(px: number, pz: number, radius: number, fill: string, stroke: string) {
    context.beginPath();
    context.ellipse(px / 100 * overlay.width, pz / 100 * overlay.height, radius * overlay.width / level.width, radius * overlay.height / level.length, 0, 0, Math.PI * 2);
    context.fillStyle = fill; context.fill(); context.lineWidth = 2; context.strokeStyle = stroke; context.stroke();
  }
  function label(px: number, pz: number, text: string) {
    const tag = document.createElement('span');
    tag.className = 'terrain-marker'; tag.style.left = `${px}%`; tag.style.top = `${pz}%`; tag.textContent = text;
    labels.append(tag);
  }
  function draw() {
    context.clearRect(0, 0, overlay.width, overlay.height);
    labels.replaceChildren();
    zones.forEach(zone => {
      circle(zone.x, zone.z, zone.radius, clearing ? '#ffc1a333' : '#c9ef9733', clearing ? '#ffc1a3' : '#c9ef97');
      label(zone.x, zone.z, String(zone.count));
    });
    if (hold) { circle(hold.px, hold.pz, hold.radius, '#c9ef9755', '#f4ffe6'); label(hold.px, hold.pz, String(hold.count)); }
  }
  function grow(now: number) {
    if (!hold || !overlay.isConnected) return;
    const target = Math.min(hold.limit, growth((now - hold.at) / 1000)), left = reserve();
    // Grow toward the target in small steps, stopping where the zone first holds the whole reserve.
    while (hold.radius < target && hold.count < left) {
      hold.radius = Math.min(target, hold.radius + .1);
      hold.count = Math.min(left, zoneCapacity(free, hold.x, hold.z, hold.radius, hold.claimed));
    }
    draw();
    if (hold.radius < hold.limit && hold.count < left) frame = requestAnimationFrame(grow);
  }

  overlay.addEventListener('pointerdown', event => {
    if (!event.isPrimary || hold) return;
    event.preventDefault();
    const { px, pz } = percent(event), { x, z } = world(px, pz);
    if (clearing) {
      let index = zones.length - 1;
      for (; index >= 0; index--) { const c = world(zones[index].x, zones[index].z); if ((c.x - x) ** 2 + (c.z - z) ** 2 <= zones[index].radius ** 2) break; }
      if (index < 0) { notify('Tap inside a spawn zone to clear it.'); return; }
      const [removed] = zones.splice(index, 1);
      clearing = false; draw();
      notify(`${removed.count} soldiers returned to the reserve.`);
      return;
    }
    if (insideClearance(level, x, z, circles)) { notify('Too close to the enemy. Draw zones outside the red circles.'); return; }
    if (!reserve()) { notify('Every soldier is deployed. Clear a zone to free some.'); return; }
    // The zone may not grow into an enemy circle.
    const limit = Math.min(...circles.map(c => { const w = world(c.x, c.z); return Math.hypot(w.x - x, w.z - z) - c.radius; }), Infinity);
    hold = { pointer: event.pointerId, x, z, px, pz, at: performance.now(), radius: 0, count: 0, limit, claimed: claimZones(level, free, zones) };
    overlay.setPointerCapture(event.pointerId);
    frame = requestAnimationFrame(grow);
  }, on);
  const finish = (commit: boolean) => (event: PointerEvent) => {
    if (!hold || event.pointerId !== hold.pointer) return;
    cancelAnimationFrame(frame);
    if (commit) grow(performance.now());
    const done = hold; hold = undefined;
    cancelAnimationFrame(frame);
    if (commit && done.count > 0) {
      zones.push({ x: done.px, z: done.pz, radius: done.radius, count: done.count });
      notify(`Zone of ${done.count} soldiers placed.`);
    } else if (commit) notify('No open ground there. Try another spot.');
    draw();
  };
  overlay.addEventListener('pointerup', finish(true), on);
  overlay.addEventListener('pointercancel', finish(false), on);
  overlay.addEventListener('contextmenu', event => event.preventDefault(), on);
  draw();

  return {
    reserve,
    clearing: () => clearing,
    setClearing(value) { clearing = value; draw(); },
    dispose() { cancelAnimationFrame(frame); events.abort(); },
  };
}
