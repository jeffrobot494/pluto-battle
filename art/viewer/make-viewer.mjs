// Makes a one-file 3D viewer page for a model: the GLB is embedded, three.js comes from the jsDelivr CDN.
//   node art/viewer/make-viewer.mjs <model.glb> <out.html> ["Title"]
// The page orbits, zooms and pans, shows the triangle count, and applies the game's material colours
// (hull, dark, bronze, lime, holo, glass). Dropping another .glb on the page shows that one instead.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const [glb, out, title = 'Model viewer'] = process.argv.slice(2);
if (!glb || !out) { console.error('usage: node make-viewer.mjs <model.glb> <out.html> ["Title"]'); process.exit(1); }
const tpl = readFileSync(fileURLToPath(new URL('viewer.html', import.meta.url)), 'utf8');
const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const html = tpl.replaceAll('__TITLE__', () => esc(title)).replace('__GLB__', () => readFileSync(glb).toString('base64'));
writeFileSync(out, html);
console.log(`${out}: ${Math.round(html.length / 1024)} KB`);
