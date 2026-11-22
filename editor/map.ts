import type { Level, Position } from '../src/content.ts';
import { enemyClearance, levelTerrain } from '../src/mission.ts';

export interface Marker { position: Position; label: string; action?: string; id?: string; enemy?: boolean; selected?: boolean }
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));

export function terrainMap(host: HTMLElement, level: Level, markers: Marker[], place?: (point: Position) => void) {
  const { terrain, navigation } = levelTerrain(level);
  const map = document.createElement('div');
  map.className = 'terrain-map';
  map.classList.toggle('placing', Boolean(place));
  const canvas = document.createElement('canvas');
  canvas.width = 480; canvas.height = 360;
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', `${terrain.name} battlefield, viewed from above`);
  const context = canvas.getContext('2d')!;
  const image = context.createImageData(canvas.width, canvas.height);
  const low = [34, 27, 59], high = terrain.archetype === 'ice' ? [169, 193, 213] : [197, 137, 155];
  const heightRange = Math.max(1, terrain.maxHeight - terrain.minHeight);
  for (let row = 0; row < canvas.height; row++) for (let col = 0; col < canvas.width; col++) {
    const x = (col / canvas.width * 2 - 1) * terrain.halfWidth;
    const z = (row / canvas.height * 2 - 1) * terrain.halfDepth;
    const height = terrain.heightAt(x, z);
    const slope = clamp((height - terrain.heightAt(x - terrain.dx * .5, z - terrain.dz * .5)) * 20, -35, 29);
    const cell = Math.min(terrain.rows - 1, Math.floor(row * terrain.rows / canvas.height)) * terrain.columns
      + Math.min(terrain.columns - 1, Math.floor(col * terrain.columns / canvas.width));
    const tone = (height - terrain.minHeight) / heightRange;
    const contour = Math.abs((height * 1.4) % 1) < .055 ? 12 : 0;
    const shade = slope + contour - (navigation.walkable[cell] ? 0 : 14)
      + ((row % 60 === 0 || col % 80 === 0) ? 11 : 0);
    const pixel = (row * canvas.width + col) * 4;
    for (let c = 0; c < 3; c++) image.data[pixel+c] = low[c] + (high[c]-low[c]) * tone + shade;
    image.data[pixel+3] = 255;
  }
  context.putImageData(image, 0, 0);
  context.fillStyle = '#322637b5';
  for (const rock of terrain.rocks) {
    context.beginPath();
    context.ellipse((rock.x / terrain.halfWidth + 1) * canvas.width / 2, (rock.z / terrain.halfDepth + 1) * canvas.height / 2,
      rock.radius * canvas.width / level.width, rock.radius * canvas.height / level.length, 0, 0, Math.PI * 2);
    context.fill();
  }
  // Free deployment: shade the no-deploy ground around each enemy group.
  for (const o of terrain.cover.objects) {
    const c = Math.cos(o.angle), s = Math.sin(o.angle);
    const low = Math.max(...o.pieces.map(p => p.y + p.height)) < 1.12;
    context.fillStyle = o.style === 'sectoid' ? '#bd5e59' : '#889d63';
    context.strokeStyle = low ? '#ffd36f' : '#fff0db'; context.lineWidth = 1.5;
    for (const p of o.pieces) if (p.solid) {
      const pc = Math.cos(o.angle + p.angle), ps = Math.sin(o.angle + p.angle);
      const x = o.x + p.x * c + p.z * s, z = o.z - p.x * s + p.z * c;
      context.beginPath();
      for (let corner = 0; corner < 4; corner++) {
        const a = (corner === 0 || corner === 3 ? -1 : 1) * p.width / 2, b = (corner < 2 ? -1 : 1) * p.depth / 2;
        const xx = ((x + a * pc + b * ps) / level.width + 0.5) * canvas.width, zz = ((z - a * ps + b * pc) / level.length + 0.5) * canvas.height;
        if (!corner) context.moveTo(xx, zz); else context.lineTo(xx, zz);
      }
      context.closePath(); context.fill(); context.stroke();
    }
  }
  context.strokeStyle = '#9fe8d3a0'; context.fillStyle = '#9fe8d3'; context.lineWidth = 1;
  for (const a of terrain.cover.anchors) {
    const x = (a.x / level.width + 0.5) * canvas.width, z = (a.z / level.length + 0.5) * canvas.height;
    context.beginPath(); context.moveTo(x, z); context.lineTo((a.peekX / level.width + 0.5) * canvas.width, (a.peekZ / level.length + 0.5) * canvas.height); context.stroke();
    context.beginPath(); context.arc(x, z, 1.5, 0, Math.PI * 2); context.fill();
  }
  if (level.spawnMode === 'free') for (const circle of enemyClearance(level)) {
    context.beginPath();
    context.ellipse(circle.x / 100 * canvas.width, circle.z / 100 * canvas.height,
      circle.radius * canvas.width / level.width, circle.radius * canvas.height / level.length, 0, 0, Math.PI * 2);
    context.fillStyle = '#ff7a5a2e'; context.fill();
    context.setLineDash([7, 5]); context.lineWidth = 2; context.strokeStyle = '#ffc1a3b0'; context.stroke(); context.setLineDash([]);
  }
  if (place) canvas.addEventListener('click', event => {
    const bounds = canvas.getBoundingClientRect();
    const percent = (offset: number, size: number) => clamp(Math.round(offset / size * 100), 3, 97);
    place({ x: percent(event.clientX - bounds.left, bounds.width), z: percent(event.clientY - bounds.top, bounds.height) });
  });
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
    map.append(pin);
  }
  host.replaceChildren(map);
}
