// Pilot view at desktop aspects (16:9, 21:9, 4:3), where the side bays show: previews/pilot-wide-*.png.
import { chromium } from 'playwright';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = fileURLToPath(new URL('./', import.meta.url));
const repository = fileURLToPath(new URL('../../../', import.meta.url));
const out = join(here, 'previews', 'pilot-wide');
const browser = await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',args:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
const page = await browser.newPage({viewport:{width:1200,height:800}});
page.on('pageerror',e=>console.error(e.message));
await page.route('http://cockpit.local/**',async(route)=>{
  const path = new URL(route.request().url()).pathname;
  if(path.startsWith('/three/')) await route.fulfill({path:join(repository,'node_modules',path)});
  else if (path === '/piece/mouth-cockpit.glb') await route.fulfill({path:join(here,'mouth-cockpit.glb'),contentType:'model/gltf-binary'});
  else if(path === '/') await route.fulfill({path:join(here,'render.html'),contentType:'text/html'});
  else await route.abort();
});
await page.goto('http://cockpit.local/?model=mouth-cockpit.glb');
await page.waitForFunction(()=>window.asset,{timeout:15000});
for (const [n,w,h] of [['169',1600,900],['219',2100,900],['43',1200,900]]) {
  const d = await page.evaluate(v=>window.renderView(v),{name:'pilot',w,h,interiorOnly:true});
  await writeFile(out+'-'+n+'.png',Buffer.from(d.split(',')[1],'base64'));
}
await browser.close();
