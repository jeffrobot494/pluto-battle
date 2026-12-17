import type { Level } from './content.ts';
import type { TuningDefaults } from './tuning.ts';
import { levelTerrain } from './mission.ts';

/**
 * A level's battlefield seen from above, as RGBA pixels: height shading with contours, unwalkable ground darkened,
 * rocks and cover pieces (low cover outlined in yellow). x runs across the level's width, rows down its length.
 *
 * Plain pixels, no canvas, so the same picture is drawn by the level editor (editor/map.ts, which adds its markers on
 * top) and by scripts/level-maps.ts, which saves one PNG per level for the mission select screen. Building the terrain
 * takes up to ~300 ms a level, too slow for a menu tap, which is why the game shows the saved images.
 */
export interface LevelMapOptions {
  /** Samples per pixel along each axis; 2 smooths the edges of rocks and cover. */
  scale?: number;
  /** The editor's placement grid: a line every 80 pixels across and 60 down. */
  grid?: boolean;
  biomeColors?: boolean;
  /** Saved tuning defaults (content/tuning-defaults.json): the soldier radius shapes which ground is walkable. */
  defaults?: TuningDefaults;
}

const ROCK = [50, 38, 55], ROCK_ALPHA = 0xb5 / 255;
const COVER = { sectoid: [189, 94, 89], other: [136, 157, 99] };
const OUTLINE = { low: [255, 211, 111], high: [255, 240, 219] };
const LINE_WIDTH = 1.5;

export function levelMapPixels(level: Level, width: number, height: number, options: LevelMapOptions = {}) {
  const scale = Math.max(1, Math.round(options.scale ?? 1)), sw = width * scale, sh = height * scale;
  const { terrain, navigation } = levelTerrain(level, options.defaults);
  const samples = new Float32Array(sw * sh * 3);
  const rgb = (hex: string) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
  const palette = options.biomeColors && terrain.palette;
  const low = palette ? rgb(palette.low) : [34, 27, 59], high = palette ? rgb(palette.high) : terrain.archetype === 'ice' ? [169, 193, 213] : [197, 137, 155];
  const heightRange = Math.max(1, terrain.maxHeight - terrain.minHeight);
  for (let row = 0; row < sh; row++) for (let col = 0; col < sw; col++) {
    const px = col / scale, py = row / scale;
    const x = (px / width * 2 - 1) * terrain.halfWidth, z = (py / height * 2 - 1) * terrain.halfDepth;
    const h = terrain.heightAt(x, z);
    const slope = Math.max(-35, Math.min(29, (h - terrain.heightAt(x - terrain.dx * .5, z - terrain.dz * .5)) * 20));
    const cell = Math.min(terrain.rows - 1, Math.floor(py * terrain.rows / height)) * terrain.columns
      + Math.min(terrain.columns - 1, Math.floor(px * terrain.columns / width));
    const tone = (h - terrain.minHeight) / heightRange;
    const contour = Math.abs((h * 1.4) % 1) < .055 ? 12 : 0;
    const gridLine = options.grid && (Math.floor(py) % 60 === 0 || Math.floor(px) % 80 === 0) ? 11 : 0;
    const shade = slope + contour - (navigation.walkable[cell] ? 0 : 14) + gridLine;
    const i = (row * sw + col) * 3;
    for (let c = 0; c < 3; c++) samples[i + c] = Math.max(0, Math.min(255, low[c] + (high[c] - low[c]) * tone + shade));
  }
  const paint = (row: number, col: number, color: number[], alpha: number) => {
    const i = (row * sw + col) * 3;
    for (let c = 0; c < 3; c++) samples[i + c] += (color[c] - samples[i + c]) * alpha;
  };
  // World metres to sample pixels; the level is stretched to fill the picture, as in the editor.
  const toX = (x: number) => (x / level.width + 0.5) * sw, toY = (z: number) => (z / level.length + 0.5) * sh;
  const span = (lo: number, hi: number, size: number) => [Math.max(0, Math.floor(lo)), Math.min(size - 1, Math.ceil(hi))];

  for (const rock of terrain.rocks) {
    const cx = toX(rock.x), cy = toY(rock.z), rx = rock.radius * sw / level.width, ry = rock.radius * sh / level.length;
    const [c0, c1] = span(cx - rx, cx + rx, sw), [r0, r1] = span(cy - ry, cy + ry, sh);
    for (let row = r0; row <= r1; row++) for (let col = c0; col <= c1; col++) {
      const dx = (col + .5 - cx) / rx, dy = (row + .5 - cy) / ry;
      if (dx * dx + dy * dy <= 1) paint(row, col, ROCK, ROCK_ALPHA);
    }
  }

  // Each solid cover piece is a rotated rectangle: filled, with an outline LINE_WIDTH pixels wide centred on its edge.
  const half = LINE_WIDTH * scale / 2;
  for (const o of terrain.cover.objects) {
    const c = Math.cos(o.angle), s = Math.sin(o.angle);
    const lowCover = Math.max(...o.pieces.map(p => p.y + p.height)) < 1.12;
    const fill = o.style === 'sectoid' ? COVER.sectoid : COVER.other, outline = lowCover ? OUTLINE.low : OUTLINE.high;
    for (const p of o.pieces) if (p.solid) {
      const pc = Math.cos(o.angle + p.angle), ps = Math.sin(o.angle + p.angle);
      const x = o.x + p.x * c + p.z * s, z = o.z - p.x * s + p.z * c;
      const corners = [0, 1, 2, 3].map(corner => {
        const a = (corner === 0 || corner === 3 ? -1 : 1) * p.width / 2, b = (corner < 2 ? -1 : 1) * p.depth / 2;
        return [toX(x + a * pc + b * ps), toY(z - a * ps + b * pc)];
      });
      // Inward edge normals, whichever way round the corners wind.
      const area = corners.reduce((sum, [ax, ay], i) => { const [bx, by] = corners[(i + 1) % 4]; return sum + ax * by - bx * ay; }, 0);
      const edges = corners.map(([ax, ay], i) => {
        const [bx, by] = corners[(i + 1) % 4], length = Math.hypot(bx - ax, by - ay) || 1, sign = area > 0 ? 1 : -1;
        return { ax, ay, nx: -(by - ay) / length * sign, ny: (bx - ax) / length * sign };
      });
      const xs = corners.map(p => p[0]), ys = corners.map(p => p[1]);
      const [c0, c1] = span(Math.min(...xs) - half, Math.max(...xs) + half, sw), [r0, r1] = span(Math.min(...ys) - half, Math.max(...ys) + half, sh);
      for (let row = r0; row <= r1; row++) for (let col = c0; col <= c1; col++) {
        let inside = Infinity;
        for (const e of edges) inside = Math.min(inside, (col + .5 - e.ax) * e.nx + (row + .5 - e.ay) * e.ny);
        if (inside >= half) paint(row, col, fill, 1);
        else if (inside >= -half) paint(row, col, outline, 1);
      }
    }
  }

  const data = new Uint8ClampedArray(width * height * 4), weight = 1 / (scale * scale);
  for (let row = 0; row < height; row++) for (let col = 0; col < width; col++) {
    const out = (row * width + col) * 4;
    for (let c = 0; c < 3; c++) {
      let sum = 0;
      for (let dy = 0; dy < scale; dy++) for (let dx = 0; dx < scale; dx++) sum += samples[((row * scale + dy) * sw + col * scale + dx) * 3 + c];
      data[out + c] = Math.round(sum * weight);
    }
    data[out + 3] = 255;
  }
  return { width, height, data, terrain };
}
