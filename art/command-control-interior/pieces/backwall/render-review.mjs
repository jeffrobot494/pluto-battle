// Portable local equivalent of art/viewer/ortho-render.py; uses repo Three.js and Playwright.
// Run from repo root: node art/command-control-interior/pieces/backwall/render-review.mjs
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { launchBattleBrowser } from '../../../../scripts/battle-browser.mjs';
const here = p => fileURLToPath(new URL(p, import.meta.url));
const source = `
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
const renderer = new THREE.WebGLRenderer({antialias:true,preserveDrawingBuffer:true});
renderer.setPixelRatio(1); renderer.outputColorSpace=THREE.SRGBColorSpace;
document.body.append(renderer.domElement);
const scene = new THREE.Scene(); scene.background=new THREE.Color(0x7a7a7a);
scene.add(new THREE.HemisphereLight(0xffffff,0x444455,1.6));
const key=new THREE.DirectionalLight(0xffffff,1.6);scene.add(key);
const F=(x,y,z)=>new THREE.Vector3(x,z,-y);
const colors={hull:0x3a3040,dark:0x1a1220,bronze:0xd77a1a};
const loader=new GLTFLoader();
async function model(b64){
 const g=await loader.parseAsync(Uint8Array.from(atob(b64),c=>c.charCodeAt(0)).buffer,'');
 g.scene.traverse(o=>{if(!o.isMesh)return;o.material=o.material.clone();o.material.flatShading=true;
 const m=o.material;
 if(colors[m.name]){m.color.set(colors[m.name]);m.roughness=.7;m.metalness=0;}
 if(m.name==='lime'){m.color.set(0);m.emissive.set(0xb8ff1a);m.emissiveIntensity=1;m.toneMapped=false;}
 if(m.name==='holo'){o.material=new THREE.MeshBasicMaterial({color:0xb8ff1a,transparent:true,opacity:.08,blending:THREE.AdditiveBlending,depthWrite:false,side:THREE.DoubleSide});}
 });return g.scene;
}
let wall;
function shot(root,v){
 const box=new THREE.Box3().setFromObject(root),c=box.getCenter(new THREE.Vector3());
 const cam=new THREE.OrthographicCamera(-1,1,1,-1,.1,500);
 cam.up.copy(F(...v.up));cam.position.copy(c).add(F(...v.dir).normalize().multiplyScalar(80));cam.lookAt(c);cam.updateMatrixWorld();
 let mx=0,my=0;
 for(let i=0;i<8;i++){const q=new THREE.Vector3(i&1?box.max.x:box.min.x,i&2?box.max.y:box.min.y,i&4?box.max.z:box.min.z).applyMatrix4(cam.matrixWorldInverse);mx=Math.max(mx,Math.abs(q.x));my=Math.max(my,Math.abs(q.y));}
 const a=v.w/v.h,hh=Math.max(my,mx/a)*1.08;
 Object.assign(cam,{left:-hh*a,right:hh*a,top:hh,bottom:-hh});cam.updateProjectionMatrix();
 renderer.setSize(v.w,v.h);key.position.copy(cam.position).add(F(.5,.3,1));
 renderer.render(scene,cam);return renderer.domElement.toDataURL('image/png');
}
window.review=async(b64,views,room64)=>{
 wall=await model(b64);scene.add(wall);
 const shots=views.map(v=>shot(wall,v));
 let tris=0;const materials=[];wall.traverse(o=>{if(o.isMesh){tris+=(o.geometry.index?.count??o.geometry.attributes.position.count)/3;materials.push(o.material.name);}});
 if(room64){const room=await model(room64);scene.remove(wall);wall.position.copy(F(0,-23.8,4.95));room.add(wall);scene.add(room);shots.push(shot(room,{dir:[0,-1.1,1.2],up:[0,0,1],w:1200,h:760}));}
 return {shots,tris,materials};
};
window.ready=true;
`;
const js=(await build({stdin:{contents:source,resolveDir:process.cwd()},bundle:true,format:'iife',write:false})).outputFiles[0].text;
const panels=JSON.parse(await readFile(here('sheet-panels.json'),'utf8'));
const views=panels.map(p=>({...p,w:p.box[2]-p.box[0],h:p.box[3]-p.box[1]}));
const browser=await launchBattleBrowser(['--use-angle=swiftshader','--enable-unsafe-swiftshader']);
try{
 const page=await browser.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.setContent('<html><body style="margin:0"></body></html>');
 await page.addScriptTag({content:js});await page.waitForFunction(()=>window.ready);
 const result=await page.evaluate(([b,v,r])=>window.review(b,v,r),[
  (await readFile(here('backwall.glb'))).toString('base64'),views,
  (await readFile(here('../../model/_preview/room-crew.glb'))).toString('base64')]);
 for(let i=0;i<result.shots.length;i++)await writeFile(here(i<views.length?'render-'+views[i].name+'.png':'room-fit-preview.png'),Buffer.from(result.shots[i].split(',')[1],'base64'));
 console.log(JSON.stringify({triangles:result.tris,materials:result.materials,errors}));
 if(errors.length)process.exitCode=1;
}finally{await browser.close();}
