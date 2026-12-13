import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const here = new URL('./',import.meta.url);
const repo = new URL('../../../',import.meta.url);
const file = (name) => fileURLToPath(new URL(name,here));
const htmlFile = file('viewer.html');
execFileSync(process.execPath,[fileURLToPath(new URL('art/viewer/make-viewer.mjs',repo)),
  file('mouth-cockpit.glb'),htmlFile,'Plutonian dropship · Mouth cockpit'],{stdio:'inherit'});

let page = await readFile(htmlFile,'utf8');
const source = page.match(/<script type="module">([\s\S]*?)<\/script>/)?.[1];
if (!source) throw new Error('Project viewer is missing its module');
const script = source
  .replace('new THREE.Vector3(-0.9, 0.7, -1.3)','new THREE.Vector3(0.83, -0.43, 1.52)')
  .replace('new THREE.PerspectiveCamera(40,','new THREE.PerspectiveCamera(33,')
  .replace("n === 'holo' || n === 'plume' || n === 'glass'","n === 'holo' || n === 'plume'")
  .replace('0x2b2a2e','0x652b75')
  .replace('scene.add(grid);','scene.add(grid); grid.visible = false;')
  .replace("if (game && GAME[n]) GAME[n](m);","if (game && GAME[n]) GAME[n](m); if (m.transparent) m.depthWrite = false;");
const bundle = await build({
  stdin:{contents:script,resolveDir:fileURLToPath(repo),loader:'js'},
  bundle:true,format:'iife',platform:'browser',target:'es2022',minify:true,write:false,
});
page = page.replace(/<script type="importmap">[\s\S]*?<\/script>/,'')
  .replace(/<script type="module">[\s\S]*?<\/script>/,() => '<script>'+bundle.outputFiles[0].text.replace(/<\/script/gi,'<\\/script')+'</script>')
  .replace('id="game" aria-pressed="true"','id="game" aria-pressed="false"');
await writeFile(htmlFile,page.replace(/[ \t]+$/gm, ''));
