// Saves every level's overhead map (src/level-map.ts) as a PNG in public/level-maps/ and lists them in
// content/level-maps.json, which the mission select screen reads. Nobody runs this by hand: the editor and game dev
// servers run it when content/library.json changes (scripts/level-maps-plugin.ts), and `npm run build` runs it first.
// Usage: node --experimental-strip-types --no-warnings scripts/level-maps.ts
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
import type { Level } from '../src/content.ts';
import { levelMapPixels } from '../src/level-map.ts';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT_DIR = path.join(ROOT, 'public/level-maps');
const MANIFEST = path.join(ROOT, 'content/level-maps.json');
/** The longer side, in pixels: twice the menu's display size, for sharp phone screens. */
const LONG_SIDE = 320;

/** An 8-bit RGB PNG; each row uses the Up filter, which suits smooth height shading. */
function png(width: number, height: number, rgba: Uint8ClampedArray) {
  const stride = width * 3, raw = Buffer.alloc((stride + 1) * height);
  for (let row = 0; row < height; row++) {
    raw[row * (stride + 1)] = 2;
    for (let col = 0; col < width; col++) for (let c = 0; c < 3; c++) {
      const i = (row * width + col) * 4 + c, above = row ? rgba[i - width * 4] : 0;
      raw[row * (stride + 1) + 1 + col * 3 + c] = (rgba[i] - above) & 255;
    }
  }
  const chunk = (type: string, data: Buffer) => {
    const head = Buffer.alloc(8); head.writeUInt32BE(data.length); head.write(type, 4, 'ascii');
    const tail = Buffer.alloc(4); tail.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])) >>> 0);
    return Buffer.concat([head, data, tail]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

const library = JSON.parse(await readFile(path.join(ROOT, 'content/library.json'), 'utf8')) as { levels: Level[] };
const defaults = (JSON.parse(await readFile(path.join(ROOT, 'content/tuning-defaults.json'), 'utf8')) as { values?: object }).values ?? {};
await mkdir(OUT_DIR, { recursive: true });
const existing = new Set(await readdir(OUT_DIR));
const manifest: Record<string, string> = {};
let written = 0;
for (const level of library.levels) {
  if (!/^[\w-]{1,100}$/.test(level.id)) continue;
  try {
    const aspect = level.width / level.length;
    const width = Math.round(aspect >= 1 ? LONG_SIDE : LONG_SIDE * aspect), height = Math.round(aspect >= 1 ? LONG_SIDE / aspect : LONG_SIDE);
    const { data } = levelMapPixels(level, width, height, { scale: 2, defaults });
    const bytes = png(width, height, data);
    // The name carries a content hash, so a changed map never shows from a stale cache.
    const file = `${level.id}-${createHash('sha256').update(bytes).digest('hex').slice(0, 10)}.png`;
    if (!existing.has(file)) { await writeFile(path.join(OUT_DIR, file), bytes); written++; }
    manifest[level.id] = `level-maps/${file}`;
  } catch (error) {
    console.warn(`level-maps: ${level.name} has no map: ${error instanceof Error ? error.message : error}`);
  }
}
const used = new Set(Object.values(manifest).map(file => path.basename(file)));
const stale = [...existing].filter(file => file.endsWith('.png') && !used.has(file));
await Promise.all(stale.map(file => unlink(path.join(OUT_DIR, file))));
const text = `${JSON.stringify(manifest, null, 2)}\n`;
if (text !== await readFile(MANIFEST, 'utf8').catch(() => '')) await writeFile(MANIFEST, text);
console.log(`level-maps: ${Object.keys(manifest).length} maps, ${written} new, ${stale.length} removed.`);
