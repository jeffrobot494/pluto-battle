// Read-only editor capture: API GETs are served from disk; every write is rejected.
import { build } from 'vite';
import { launchBattleBrowser } from './battle-browser.mjs';
import { readFile,writeFile,mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { resolve,sep,dirname } from 'node:path';
const bundle=resolve('artifacts/visual-reference-editor-build'),out=resolve('docs/visual-reference');
await build({configFile:false,root:resolve('editor'),publicDir:resolve('public'),base:'./',mode:'browser-test',define:{'import.meta.env.DEV':'true',__BUILD_ID__:JSON.stringify('visual-reference-editor')},build:{outDir:bundle,target:'es2022'},esbuild:{target:'es2022'}});
const browser=await launchBattleBrowser(),captures=[],failures=[],errors=[];
try{
 const ctx=await browser.newContext({viewport:{width:1280,height:900},reducedMotion:'reduce'});
 await ctx.route('http://visual-editor.local/**',async route=>{
  const req=route.request(),path=new URL(req.url()).pathname;
  if(req.method()!=='GET')return route.fulfill({status:403,body:'Documentation capture rejects writes'});
  const api={'/api/library':'content/library.json','/api/game-settings':'content/game-settings.json','/api/tuning-defaults':'content/tuning-defaults.json'};
  if(api[path])return route.fulfill({contentType:'application/json',body:await readFile(api[path],'utf8')});
  const file=resolve(bundle,'.'+(path==='/'?'/index.html':path));
  return file.startsWith(bundle+sep)&&existsSync(file)?route.fulfill({path:file}):route.fulfill({status:404,body:''});
 });
 const page=await ctx.newPage();page.setDefaultTimeout(10000);page.on('pageerror',e=>errors.push(e.message));
 const shot=async(file,note)=>{await page.waitForTimeout(600);await mkdir(dirname(resolve(out,file)),{recursive:true});await page.screenshot({path:resolve(out,file),animations:'disabled'});captures.push({file,note,url:'editor (read-only routed APIs)',viewport:page.viewportSize()});console.log('CAPTURE',file);};
 await page.goto('http://visual-editor.local/');await page.locator('[data-action="test-level"]').waitFor();await shot('screens/editor/level-editor.png','Actual development level editor; read-only file API.');
 const library=JSON.parse(await readFile('content/library.json','utf8')),published=new Set(library.campaigns.filter(c=>c.published).flatMap(c=>c.levels));
 for(const level of library.levels.filter(l=>!published.has(l.id))){try{await page.locator('[data-field="active-level"]').selectOption(level.id);await shot(`screens/editor/levels/${level.id}.png`,'Editor-only authored level overview: '+level.name);await page.locator('[data-action="test-level"]:enabled').click();await page.waitForFunction(()=>window.__mission?.deploying);await shot(`battlefields/levels/${level.id}.png`,'Editor playtest of unpublished/unassigned level: '+level.name);await page.locator('[data-deploy-back]').click();await page.locator('[data-field="active-level"]').waitFor();}catch(e){failures.push({name:level.name,error:e.message});break;}}
 for(const name of ['Campaign editor','Game settings']){try{await page.getByRole('button',{name,exact:true}).click();await shot('screens/editor/'+name.toLowerCase().replaceAll(' ','-')+'.png','Development-only '+name+'.');if(name==='Game settings'){for(const tab of ['profiles','ranks','abilities']){await page.locator(`[data-action="settings-tab"][data-id="${tab}"]`).click();await shot(`screens/editor/settings-${tab}.png`,'Actual editor game-settings '+tab+' page.');}}}catch(e){failures.push({name,error:e.message});}}
 // Exact SVG glyphs extracted from canonical source; this sheet is a documentation layout, not a game screen.
 const upgrades=await readFile('src/upgrades.ts','utf8'),ui=await readFile('src/ui-icons.ts','utf8');
 const icons=[...Array.from(upgrades.matchAll(/id: '([^']+)'[^\n]*color: '([^']+)'[^\n]*\n\s*icon: '([^']+)'/g),m=>({name:m[1],color:m[2],path:m[3],fill:false})),...Array.from(ui.matchAll(/export const (\w+_ICON) = '([^']+)'/g),m=>({name:m[1],color:'#b8ff1a',path:m[2],fill:!['SOLDIER_ICON','CREDITS_ICON'].includes(m[1])}))];
 await page.setContent(`<html><body style="margin:0;background:#101b12;color:#efffd0;font:16px system-ui;padding:32px"><h1>Canonical game icons</h1><p>Source glyphs from src/upgrades.ts and src/ui-icons.ts; documentation sheet.</p><div style="display:grid;grid-template-columns:repeat(5,1fr);gap:20px">${icons.map(i=>`<div style="padding:16px;border:1px solid #395460;text-align:center;color:${i.color}"><svg width="72" height="72" viewBox="0 0 20 20" ${i.fill?'':'fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"'}>${i.path}</svg><p>${i.name}</p></div>`).join('')}</div></body></html>`);await shot('icons/canonical-glyphs.png','Exact canonical SVGs rendered as a labeled documentation sheet, not game UI.');
}catch(e){failures.push({name:'editor capture',error:e.message});console.log(e.message);}finally{await writeFile(resolve(out,'editor-capture-manifest.json'),JSON.stringify({capturedAt:new Date().toISOString(),captures,failures,errors},null,2)+'\n');await browser.close();}
