import type { Level, Position } from '../src/content.ts';
import { levelMapPixels } from '../src/level-map.ts';
import { enemyClearance } from '../src/mission.ts';

export interface Marker { position: Position; label: string; action?: string; id?: string; enemy?: boolean; selected?: boolean }
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));

/** Map point (percent, kept 3-97 like placement) under a pointer. */
function mapPoint(element: Element, clientX: number, clientY: number): Position {
  const bounds = element.getBoundingClientRect();
  const percent = (offset: number, size: number) => clamp(Math.round(offset / size * 100), 3, 97);
  return { x: percent(clientX - bounds.left, bounds.width), z: percent(clientY - bounds.top, bounds.height) };
}

/** Lets an enemy pin be dragged to a new spot; a press that barely moves stays a click (selects the group). */
function draggable(pin: HTMLElement, map: HTMLElement, id: string, move: (id: string, point: Position) => void) {
  pin.classList.add('draggable');
  pin.addEventListener('pointerdown', down => {
    if (down.button !== 0) return;
    let dragging = false, point: Position | undefined;
    pin.setPointerCapture(down.pointerId);
    const onMove = (event: PointerEvent) => {
      if (!dragging && Math.hypot(event.clientX - down.clientX, event.clientY - down.clientY) < 5) return;
      dragging = true; pin.classList.add('dragging');
      point = mapPoint(map, event.clientX, event.clientY);
      pin.style.left = `${point.x}%`; pin.style.top = `${point.z}%`;
    };
    const onUp = () => {
      pin.removeEventListener('pointermove', onMove); pin.removeEventListener('pointerup', onUp); pin.removeEventListener('pointercancel', onUp);
      pin.classList.remove('dragging');
      if (!dragging || !point) return;
      // Swallow the click that follows the drag so it isn't also treated as a select.
      pin.addEventListener('click', event => { event.stopPropagation(); event.preventDefault(); }, { capture: true, once: true });
      move(id, point);
    };
    pin.addEventListener('pointermove', onMove); pin.addEventListener('pointerup', onUp); pin.addEventListener('pointercancel', onUp);
  });
}

export function terrainMap(host: HTMLElement, level: Level, markers: Marker[], place?: (point: Position) => void,
  moveGroup?: (id: string, point: Position) => void) {
  const map = document.createElement('div');
  map.className = 'terrain-map';
  map.classList.toggle('placing', Boolean(place));
  const canvas = document.createElement('canvas');
  canvas.width = 480; canvas.height = 360;
  // Ground, rocks and cover: the same picture the game's mission select shows (scripts/level-maps.ts), plus the grid.
  const { data, terrain } = levelMapPixels(level, canvas.width, canvas.height, { scale: 2, grid: true });
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', `${terrain.name} battlefield, viewed from above`);
  const context = canvas.getContext('2d')!;
  context.putImageData(new ImageData(data, canvas.width, canvas.height), 0, 0);
  // Editor only: cover anchors with their peek lines, and (free deployment) the no-deploy ground around each enemy group.
  context.strokeStyle = '#9fe8d3a0'; context.fillStyle = '#9fe8d3'; context.lineWidth = 1;
  for (const a of terrain.cover.anchors) {
    const x = (a.x / level.width + 0.5) * canvas.width, z = (a.z / level.length + 0.5) * canvas.height;
    context.beginPath(); context.moveTo(x, z); context.lineTo((a.peekX / level.width + 0.5) * canvas.width, (a.peekZ / level.length + 0.5) * canvas.height); context.stroke();
    context.beginPath(); context.arc(x, z, 1.5, 0, Math.PI * 2); context.fill();
  }
  // Each enemy formation's area, the selected group's brighter.
  const selected = markers.find(marker => marker.enemy && marker.selected)?.id;
  for (const group of level.groups) {
    const f = group.formation;
    if (!f) continue;
    const sx = canvas.width / level.width, sz = canvas.height / level.length;
    context.save();
    context.translate(group.position.x / 100 * canvas.width, group.position.z / 100 * canvas.height);
    context.scale(sx, sz);
    context.beginPath();
    if (f.shape === 'circle') context.arc(0, 0, f.radius, 0, Math.PI * 2);
    else { context.rotate(f.angle * Math.PI / 180); context.rect(-f.width / 2, -f.depth / 2, f.width, f.depth); }
    context.restore();
    context.fillStyle = group.id === selected ? '#ff7a5a40' : '#ff7a5a24'; context.fill();
    context.lineWidth = group.id === selected ? 2.5 : 1.5; context.strokeStyle = group.id === selected ? '#ffd9c8' : '#ffc1a3a0'; context.stroke();
  }
  if (level.spawnMode === 'free') for (const circle of enemyClearance(level)) {
    context.beginPath();
    context.ellipse(circle.x / 100 * canvas.width, circle.z / 100 * canvas.height,
      circle.radius * canvas.width / level.width, circle.radius * canvas.height / level.length, 0, 0, Math.PI * 2);
    context.fillStyle = '#ff7a5a2e'; context.fill();
    context.setLineDash([7, 5]); context.lineWidth = 2; context.strokeStyle = '#ffc1a3b0'; context.stroke(); context.setLineDash([]);
  }
  if (place) canvas.addEventListener('click', event => place(mapPoint(canvas, event.clientX, event.clientY)));
  map.append(canvas);
  for (const marker of markers) {
    const pin = marker.action ? document.createElement('button') : document.createElement('span');
    pin.className = 'terrain-marker';
    if (pin instanceof HTMLButtonElement) {
      pin.type = 'button'; pin.dataset.action = marker.action; pin.dataset.id = marker.id;
      pin.setAttribute('aria-pressed', String(Boolean(marker.selected)));
    }
    pin.classList.toggle('enemy', Boolean(marker.enemy));
    pin.classList.toggle('selected', Boolean(marker.selected));
    pin.style.left = `${marker.position.x}%`; pin.style.top = `${marker.position.z}%`;
    pin.textContent = marker.label;
    if (moveGroup && marker.enemy && marker.action && marker.id) draggable(pin, map, marker.id, moveGroup);
    map.append(pin);
  }
  host.replaceChildren(map);
}
