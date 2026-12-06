// Build the repository viewer, then embed Three.js so this review works offline.
import { execFileSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
const here=p=>fileURLToPath(new URL(p,import.meta.url));
execFileSync(process.execPath,['art/viewer/make-viewer.mjs',here('backwall.glb'),here('viewer.html'),'Command & Control — back wall'],{stdio:'inherit'});
let html=await readFile(here('viewer.html'),'utf8');
const source=html.match(/<script type="module">([\s\S]*?)<\/script>/)[1]
 .replace('new THREE.Vector3(-0.9, 0.7, -1.3)','new THREE.Vector3(0.2, 0.35, 1.3)');
const js=(await build({stdin:{contents:source,resolveDir:process.cwd()},bundle:true,format:'iife',minify:true,write:false})).outputFiles[0].text;
html=html.replace(/<script type="importmap">[\s\S]*?<\/script>/,'')
 .replace(/<script type="module">[\s\S]*?<\/script>/,()=>'<script>'+js.replaceAll('</script','<\\/script')+'</script>');
await writeFile(here('viewer.html'),html);
console.log('Saved offline viewer');
