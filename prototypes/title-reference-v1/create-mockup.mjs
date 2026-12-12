import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { launchBattleBrowser } from '../../scripts/battle-browser.mjs';

const out = resolve('prototypes/title-reference-v1');
await mkdir(out, { recursive: true });
// Original vector lettering, visually interpreted from the supplied reference.
// Each glyph is geometry, so the deliverable has no font dependency.
const glyphs = {
 P: 'M0 60V0H62L70 8V29L62 37H18V60ZM18 13V24H51V13Z',
 L: 'M0 0H18V46H70V60H0Z',
 U: 'M0 0H18V46H52V0H70V52L62 60H8L0 52Z',
 T: 'M0 0H70V14H44V60H26V14H0Z',
 O: 'M8 0H62L70 8V52L62 60H8L0 52V8ZM18 14V46H52V14Z',
 N: 'M0 60V0H18L52 36V0H70V60H52L18 24V60Z',
 I: 'M0 0H20V60H0Z',
 A: 'M0 60L23 0H47L70 60H51L46 46H23L18 60ZM28 33H41L35 14Z',
 C: 'M8 0H62L70 8V20H52V14H18V46H52V40H70V52L62 60H8L0 52V8Z',
 S: 'M8 0H62L70 8V18H52V13H18V23H62L70 31V52L62 60H8L0 52V42H18V47H52V37H8L0 29V8Z',
};
function row(word, y) {
 const spacing = 17;
 const width = [...word].reduce((sum, c) => sum + (c === 'I' ? 20 : 70) + spacing, -spacing);
 let x = 0;
 const letters = [...word].map(c => {
  const path = `<path transform="translate(${x} 0)" d="${glyphs[c]}"/>`;
  x += (c === 'I' ? 20 : 70) + spacing;
  return path;
 }).join('');
 return `<g transform="translate(62 ${y}) scale(${876 / width} 1.5)"><g transform="skewX(-9)" fill-rule="evenodd">${letters}</g></g>`;
}
const mark = `<path d="M300 181C384 29 615 29 700 181C604 57 398 57 300 181Z"/><circle cx="578" cy="77" r="35"/><path d="M447 106L477 97L468 120L448 127Z"/>`;
const rule = `<path d="M77 463H174V466H77ZM191 462H483L496 458L509 462H807V468H509L496 472L483 468H191ZM824 463H923V466H824Z"/>`;
const logoBody = `<g fill="#72bd34">${mark}</g><g fill="#dfcfb1">${row('PLUTONIAN', 215)}${row('TACTICS', 333)}</g><g fill="#72bd34">${rule}</g>`;
const logo = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 510" role="img" aria-labelledby="title"><title id="title">Plutonian Tactics</title>${logoBody}</svg>`;
await writeFile(resolve(out, 'plutonian-tactics-logo.svg'), logo);
await writeFile(resolve(out, 'planet-symbol.svg'), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="280 30 440 170" role="img" aria-labelledby="title"><title id="title">Plutonian orbital planet symbol</title><g fill="#72bd34">${mark}</g></svg>`);

const browser = await launchBattleBrowser();
try {
 const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, reducedMotion: 'reduce' });
 const root = resolve('artifacts/visual-reference-build');
 await context.route('http://title-mockup.local/**', route => {
  const pathname = decodeURIComponent(new URL(route.request().url()).pathname);
  const file = resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname));
  return file.startsWith(root + sep) && existsSync(file) ? route.fulfill({ path: file }) : route.fulfill({ status: 404, body: '' });
 });
 const page = await context.newPage();
 await page.goto('http://title-mockup.local/?frontend=ship');
 await page.locator('[data-start]').waitFor({ timeout: 60000 });
 await page.waitForFunction(() => !document.querySelector('#boot'), { timeout: 60000 });
 await page.evaluate(svg => {
  const old = document.querySelector('.ship-title');
  old.innerHTML = svg;
  old.setAttribute('aria-label', 'Plutonian Tactics');
  const style = document.createElement('style');
  style.textContent = `.ship-title{position:absolute!important;top:8.2vh;left:5%;width:90%;margin:0!important;filter:drop-shadow(0 3px 2px #08030acc)}.ship-title svg{width:100%;height:auto;display:block}.ship-title-start{box-shadow:0 0 14px #b8ff1a33!important}`;
  document.head.append(style);
 }, logo);
 await page.screenshot({ path: resolve(out, 'title-screen.png'), animations: 'disabled' });
 // Also deliver a large, transparent raster preview of the all-vector logo.
 const preview = await context.newPage();
 await preview.setViewportSize({ width: 1200, height: 612 });
 await preview.setContent(`<style>html,body{margin:0;background:transparent}svg{width:1200px;display:block}</style>${logo}`);
 await preview.screenshot({ path: resolve(out, 'plutonian-tactics-logo.png'), omitBackground: true });
 await preview.setContent(`<style>body{margin:0;background:#201426;display:grid;place-items:center;height:100vh}img{width:90%}</style><img src="data:image/svg+xml;base64,${Buffer.from(logo).toString('base64')}">`);
 await preview.screenshot({ path: resolve(out, 'logo-preview.png') });
 console.log('Saved title-screen.png, transparent logo SVG/PNG, planet-symbol.svg, and logo-preview.png');
} finally { await browser.close(); }

await writeFile(resolve(out, 'README.md'), `# Title reference mockup\n\nConcept only; the game source and deployment are unchanged.\n\n- Reference: C:/Users/jeffr/Downloads/title-reference.png (user supplied).\n- Direction: two stacked, similarly wide lines; angular extended ivory lettering with a slight forward lean; green planet/horizon emblem and underline.\n- Lettering is original SVG path geometry interpreted from the image, not an identified commercial font.\n- planet-symbol.svg and plutonian-tactics-logo.svg are transparent, resolution-independent assets with no fonts or external dependencies.\n- title-screen.png is a portrait mockup rendered in the existing local title scene, using the previously built visual-reference fixture; it is not a shipped screen.\n- Recreate with node prototypes/title-reference-v1/create-mockup.mjs (requires artifacts/visual-reference-build).\n`);
