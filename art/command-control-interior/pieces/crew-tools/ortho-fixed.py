# usage: python3 ortho-render.py model.glb views.json out_prefix
# views.json: [{"name":"front","dir":[x,y,z] (Forma coords, from target toward camera),"up":[x,y,z] Forma,"w":W,"h":H,"ortho":true}]
# Writes out_prefix-<name>.png, each view framed to the model's bounds, game material colours, flat grey background.
import asyncio, sys, json, base64
from playwright.async_api import async_playwright
glb, views, out = sys.argv[1], json.load(open(sys.argv[2])), sys.argv[3]
import os, subprocess, shutil
# three.js: $THREE_DIR, else installed once into ~/.cache/ortho-three (npm, three@0.160.0).
T = os.environ.get('THREE_DIR') or os.path.expanduser('~/.cache/ortho-three/node_modules/three')
if not os.path.exists(os.path.join(T, 'build/three.module.js')):
    d = os.path.expanduser('~/.cache/ortho-three'); os.makedirs(d, exist_ok=True)
    subprocess.run(['npm', 'i', '--silent', '--prefix', d, 'three@0.160.0'], check=True)
T = T.rstrip('/') + '/'
CHROME = next((c for c in ['/usr/bin/google-chrome', '/usr/bin/chromium', shutil.which('chromium') or ''] if c and os.path.exists(c)), None)
PAGE = os.path.join(os.path.expanduser('~/.cache'), 'ortho-page.html')
html = """<!DOCTYPE html><html><body style="margin:0;background:#777"><canvas id=c></canvas>
<script type=importmap>{"imports":{"three":"file://%sbuild/three.module.js","three/addons/":"file://%sexamples/jsm/"}}</script>
<script type=module>
import * as THREE from 'three'; import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
const r=new THREE.WebGLRenderer({canvas:document.getElementById('c'),antialias:true,preserveDrawingBuffer:true});
r.outputColorSpace=THREE.SRGBColorSpace;
const s=new THREE.Scene(); s.background=new THREE.Color(0x7a7a7a);
s.add(new THREE.HemisphereLight(0xffffff,0x444455,1.6)); const k=new THREE.DirectionalLight(0xffffff,1.6); s.add(k);
const LIME=0xb8ff1a;
const G={hull:m=>{m.color.set(0x2b2a2e);m.roughness=.7;m.metalness=0},dark:m=>{m.color.set(0x1a1220);m.roughness=.9;m.metalness=0},
bronze:m=>{m.color.set(0xd77a1a);m.roughness=.6;m.metalness=0},lime:m=>{m.color.set(0);m.emissive.set(LIME);m.emissiveIntensity=1;m.toneMapped=false}};
const f=(x,y,z)=>new THREE.Vector3(x,z,-y); // Forma -> glTF
window.go=async(b64,views)=>{
 const buf=Uint8Array.from(atob(b64),c=>c.charCodeAt(0)).buffer;
 const g=await new GLTFLoader().parseAsync(buf,''); s.add(g.scene);
 g.scene.traverse(o=>{if(o.isMesh){o.material=o.material.clone();o.material.flatShading=true;if(o.material.name==='holo'){o.material=new THREE.MeshBasicMaterial({color:LIME,transparent:true,opacity:0.08,blending:THREE.AdditiveBlending,depthWrite:false,side:THREE.DoubleSide});}else G[o.material.name]?.(o.material);}});
 const box=new THREE.Box3().setFromObject(g.scene), c=box.getCenter(new THREE.Vector3());
 const pts=[];for(let i=0;i<8;i++)pts.push(new THREE.Vector3(i&1?box.max.x:box.min.x,i&2?box.max.y:box.min.y,i&4?box.max.z:box.min.z));
 const res=[];
 for(const v of views){
  r.setSize(v.w,v.h,false); const d=f(...v.dir).normalize(), up=f(...v.up); const cc=v.center?f(...v.center):c;
  const cam=new THREE.OrthographicCamera(-1,1,1,-1,-100,100); cam.up.copy(up); cam.position.copy(cc).add(d.clone().multiplyScalar(20)); cam.lookAt(cc); cam.updateMatrixWorld();
  const inv=cam.matrixWorldInverse; let mx=0,my=0; for(const p of pts){const q=p.clone().applyMatrix4(inv).sub(c.clone().applyMatrix4(inv));mx=Math.max(mx,Math.abs(q.x));my=Math.max(my,Math.abs(q.y));}
  const a=v.w/v.h, hh=v.hh?v.hh:Math.max(my,mx/a)*1.08; cam.left=-hh*a;cam.right=hh*a;cam.top=hh;cam.bottom=-hh;cam.near=0.1;cam.far=100;cam.updateProjectionMatrix();
  k.position.copy(cam.position).add(f(0.5,0.3,1)); r.render(s,cam); res.push(r.domElement.toDataURL('image/png'));}
 return res;};
document.body.dataset.ready=1;
</script></body></html>""" % (T, T)
open(PAGE,'w').write(html)
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(**({'executable_path': CHROME} if CHROME else {}), args=['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--allow-file-access-from-files'])
        pg = await b.new_page(); errs=[]
        pg.on('pageerror', lambda e: errs.append(str(e)))
        await pg.goto('file://' + PAGE); await pg.wait_for_selector('body[data-ready="1"]', timeout=30000)
        urls = await pg.evaluate('([b,v])=>go(b,v)', [base64.b64encode(open(glb,'rb').read()).decode(), views])
        for v,u in zip(views,urls): open(f"{out}-{v['name']}.png",'wb').write(base64.b64decode(u.split(',')[1]))
        if errs: print(errs)
        await b.close()
asyncio.run(main())
