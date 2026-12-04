// Rebuilds standalone.html: main.js bundled with three.js, plus every ship model embedded as base64, in one file
// that works offline, on a phone, and in sandboxed previews. Run it after changing main.js or re-exporting a ship:
//
//   node prototypes/main-menu-ship/build-standalone.mjs
//
// The ship files come from ship-files.js (the originals under art/), so the page always gets their latest export.
import { build } from 'esbuild';
import { readFile, writeFile, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { SHIP_FILES } from './ship-files.js';

const here = (path) => fileURLToPath(new URL(path, import.meta.url));

const bundle = await build({ entryPoints: [here('main.js')], bundle: true, format: 'esm', minify: true, write: false, logLevel: 'warning' });
const js = bundle.outputFiles[0].text.replaceAll('</script', '<\\/script');

const glbs = {};
for (const [key, file] of Object.entries(SHIP_FILES)) {
  const path = here(file);
  glbs[key] = (await readFile(path)).toString('base64');
  const info = await stat(path);
  console.log(`  ${key.padEnd(14)} ${file}  (${Math.round(info.size / 1024)} KB, saved ${info.mtime.toLocaleString()})`);
}

const html = (await readFile(here('index.html'), 'utf8')).replace(
  '<script type="module" src="./main.js"></script>',
  () => `<script>window.SHIP_GLBS=${JSON.stringify(glbs)};</script>\n  <script type="module">${js}</script>`,
);
if (!html.includes('window.SHIP_GLBS')) throw new Error('index.html no longer has the main.js script tag to replace');
await writeFile(here('standalone.html'), html);
console.log(`Wrote ${here('standalone.html')} (${Math.round(html.length / 1024)} KB)`);
