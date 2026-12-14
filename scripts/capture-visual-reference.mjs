// Standalone documentation capture. Never deploy the capture build (DEV tools are included).
import { build } from 'vite';
import { launchBattleBrowser } from './battle-browser.mjs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { resolve, sep, dirname } from 'node:path';
import { execFileSync } from 'node:child_process';
const out = resolve('docs/visual-reference'), bundle = resolve('artifacts/visual-reference-build');
const origin = 'http://visual-reference.local';
await mkdir(out,{recursive:true});
if (!process.env.VISUAL_SKIP_BUILD) await build({configFile:false,base:'./',mode:'browser-test',define:{'import.meta.env.DEV':'true',__BUILD_ID__:JSON.stringify('visual-reference-local')},build:{outDir:bundle,target:'es2022'},esbuild:{target:'es2022'}});
const browser=await launchBattleBrowser(), captures=[], failures=[], errors=[];
const phases=(process.env.VISUAL_PHASES??'menus,levels,details,refine,enemies,vehicles,tanks,explosions,supplement,variants,sandbox').split(',');
const library=JSON.parse(await readFile('content/library.json','utf8'));
let ctx,page;
async function context(width=390,height=844) {
 ctx=await browser.newContext({viewport:{width,height},hasTouch:width<600,isMobile:width<600,deviceScaleFactor:1,reducedMotion:'reduce'});
 ctx.setDefaultTimeout(12000);
 await ctx.route(origin+'/**',route=>{
  if(route.request().method()!=='GET')return route.fulfill({status:403,body:'Documentation capture rejects writes'});
  const pathname=decodeURIComponent(new URL(route.request().url()).pathname);
  const file=resolve(bundle,'.'+(pathname==='/'?'/index.html':pathname));
  return file.startsWith(bundle+sep)&&existsSync(file)?route.fulfill({path:file}):route.fulfill({status:404,body:''});
 });
 page=await ctx.newPage();page.on('pageerror',e=>errors.push(e.message));return page;
}
const wait=async(ms=650)=>page.waitForTimeout(ms);
async function shot(file,note,extra={}) {
 await wait();await mkdir(dirname(resolve(out,file)),{recursive:true});
 const canvasOnly=/^(weapons|vehicles|units|effects|battlefields\/structures)\//.test(file);
 if(canvasOnly){const data=await page.evaluate(()=>{const r=window.__battle.renderer;r.webgl.render(r.scene,r.camera);return r.webgl.domElement.toDataURL('image/png').split(',')[1];});await writeFile(resolve(out,file),Buffer.from(data,'base64'));}
 else await page.screenshot({path:resolve(out,file),animations:'disabled'});
 captures.push({file,note,captureKind:canvasOnly?'unmodified game renderer canvas export (HTML HUD excluded)':'viewport screenshot',url:page.url().replace(origin,''),viewport:page.viewportSize(),...extra});console.log('CAPTURE',file);
}
const click=async name=>page.getByRole('button',{name,exact:true}).click();
async function command(value){await page.keyboard.press('Backquote');await page.getByRole('textbox',{name:'Command',exact:true}).fill(value);await page.getByRole('textbox',{name:'Command',exact:true}).press('Enter');await wait(200);await page.locator('.pdc [data-close]').click();}
async function enter(){await page.goto(origin+'/?frontend=ship');await page.locator('[data-start]').waitFor({timeout:60000});await page.waitForFunction(()=>!document.querySelector('#boot'));await click('Start');await page.locator('[data-go="campaign"]').waitFor({timeout:30000});await wait();}
async function enterSquadFixture() {
 await page.goto(origin+'/?frontend=buttons&squads');
 await page.getByRole('button',{name:'Squads',exact:true}).waitFor();
 await page.waitForFunction(()=>!document.querySelector('#boot'));
 await command('all');await click('Squads');
 await page.waitForFunction(()=>window.__hangar&&document.querySelector('.squad-hangar')?.getAttribute('aria-busy')==='false');
}
async function attempt(name,fn){try{await fn();}catch(e){failures.push({name,error:e.message});console.log('GAP',name,e.message.slice(0,180));}}
try{
 if(phases.includes('menus')){
 await context();
 await page.goto(origin+'/?frontend=ship');await page.locator('[data-start]').waitFor({timeout:60000});await page.waitForFunction(()=>!document.querySelector('#boot'));
 await shot('screens/title.png','Current ship title; portrait standalone.');
 await click('Start');await page.locator('[data-go="campaign"]').waitFor({timeout:30000});
 await shot('screens/main-menu.png','Command and Control main menu.');
 await click('Settings');await shot('screens/settings.png','Audio controls and simulator entry. Host-only install action absent.');
 await click('Reset profile');await shot('ui-components/reset-confirmation.png','Actual reset confirmation; cancelled after capture.');await click('Keep profile');await click('Back');
 await click('Armory');await shot('screens/armory-new-player.png','Fresh profile; credit packs unavailable standalone.');
 await page.locator('[data-unlock]').last().scrollIntoViewIfNeeded();await shot('screens/armory-abilities.png','Scrolled Armory ability offers, icons and disabled prices.');await click('Back');
 await click('Attack');await shot('screens/campaigns-locked.png','Initial campaign list with progression gates.');await click('Back');
 await command('all');await command('complete all');await click('Attack');await shot('screens/campaigns-completed.png','Dev-prepared completed planets; actual completed-state UI.');await click('Back');await command('reopen all');
 await command('complete Epsilon');await click('Attack');await shot('screens/campaigns-unlocked.png','Starter completed through dev preparation; later planets available.');await click('Back');await command('reopen Epsilon');await click('Attack');await page.locator('[data-campaign]').first().click();await shot('screens/mission-select.png','Mission list with its automatically selected first ready mission.');await page.locator('[data-mission]').first().click();await shot('screens/mission-details.png','Selected mission map, briefing, Simulate and Live actions.');
 await page.locator('[data-launch="simulate"]').click();await page.waitForFunction(()=>window.__mission?.deploying);await page.waitForFunction(()=>!document.querySelector('.ship-cover[data-on]'));await wait(700);
 await shot('screens/deployment-empty.png','Actual starter level; no troops placed.');
 const first=library.levels.find(l=>l.id===library.campaigns.find(c=>c.name.includes('Epsilon')).levels[0]);
 const place=async level=>{for(const dx of [0,-5,5,-10,10]){const p=await page.evaluate(({x,z})=>{const{sim,renderer}=window.__mission;const wx=sim.grid.halfWidth*(x/50-1),wz=sim.grid.halfDepth*(z/50-1);const p=renderer.worldScreen(wx,sim.terrain.heightAt(wx,wz),wz);const r=renderer.webgl.domElement.getBoundingClientRect();return{x:r.left+p.x,y:r.top+p.y};},{x:level.spawn.x+dx,z:level.spawn.z});await page.mouse.click(p.x,p.y);await wait(180);}};
 await place(first);await shot('screens/deployment-placed.png','Placed troop groups, remove controls and category tiles.');
 await page.locator('[data-deploy]:enabled').click();await page.waitForFunction(()=>window.__mission&&!window.__mission.deploying);await shot('screens/battle-hud.png','Simulated mission running with ability rail.');
 await page.locator('[data-pause]').click();await shot('screens/battle-paused.png','Paused battlefield.');await page.locator('#battle-app [data-back]').click();await shot('screens/battle-menu.png','Paused mission menu and control-style selector.');await page.locator('[data-resume]').click();
 await command('win');await page.getByRole('heading',{name:'Victory',exact:true}).waitFor();await shot('screens/results-victory-simulated.png','Real results UI after dev win; simulated battle.');
 await attempt('results defeat',async()=>{await click('Retry');await page.waitForFunction(()=>window.__mission?.deploying);await place(first);await page.locator('[data-deploy]:enabled').click();await command('lose');await page.getByRole('heading',{name:'Defeat',exact:true}).waitFor();await shot('screens/results-defeat-simulated.png','Real defeat UI after dev loss.');});
 await ctx.close();await context();await enterSquadFixture();await shot('screens/squads-unassigned.png','Max-rank dev army in the actual hangar.');
 const choose=async()=>{const p=await page.evaluate(()=>{const s=window.__hangar;const soldier=s.layout.formations.find(f=>f.id==='unassigned').slots[0];const p=s.camera.position.clone().set(soldier.x,.75,soldier.z).project(s.camera),r=s.renderer.domElement.getBoundingClientRect();return{x:r.left+(p.x+1)*r.width/2,y:r.top+(1-p.y)*r.height/2};});await page.mouse.click(p.x,p.y);await wait(250);};
 await click('New squad');await shot('screens/squads-choose-leader.png','New squad leader selection.');await choose();for(let i=0;i<8;i++)await choose();await shot('screens/squads-recruit.png','Assembling a squad by direct soldier selection.');await click('Done');await shot('screens/squads-selected.png','Selected squad, compact bottom menu.');
 await click('Equip');await shot('screens/squads-equipment.png','Unlocked equipment and vehicles.');
 await attempt('squad equipment selection',async()=>{await page.locator('[data-action="item-sniper"]').click();const p=await page.evaluate(()=>{const s=window.__hangar,soldier=s.formation.slots[0],p=s.camera.position.clone().set(soldier.x,.75,soldier.z).project(s.camera),r=s.renderer.domElement.getBoundingClientRect();return{x:r.left+(p.x+1)*r.width/2,y:r.top+(1-p.y)*r.height/2};});await page.mouse.click(p.x,p.y);await shot('screens/squads-equipped.png','Actual squad carrying a sniper rifle; direct recipient selection.');});
 await page.keyboard.press('Escape');await click('Manage');await shot('screens/squads-manage.png','Squad management actions.');await click('Delete');await shot('ui-components/squad-delete-confirmation.png','Squad delete confirmation, cancelled.');await page.keyboard.press('Escape');
 await ctx.close();await context(1280,800);await enter();await shot('screens/main-menu-desktop.png','Desktop main menu with centered portrait UI.');await ctx.close();
 }
 // All authored levels, including editor-only/unpublished levels, are inventoried separately.
 if(phases.includes('levels')){
 await context();await enter();await command('all');await click('Attack');
 for(const campaign of library.campaigns.filter(c=>c.published).sort((a,b)=>Number(b.name.includes('Epsilon'))-Number(a.name.includes('Epsilon')))){
  await page.locator(`[data-campaign="${campaign.id}"]`).click();
  for(const id of campaign.levels){const level=library.levels.find(l=>l.id===id);await attempt('level '+level.name,async()=>{await page.locator(`[data-mission="${id}"]`).click();await page.locator('[data-launch="simulate"]').click();await page.waitForFunction(()=>window.__mission?.deploying);await page.waitForFunction(()=>!document.querySelector('.ship-cover[data-on]'));await shot(`battlefields/levels/${id}.png`,level.name,{levelId:id,biome:level.biome,terrain:level.terrain,seed:level.seed});await page.locator('[data-deploy-back]').click();await page.locator(`[data-mission="${id}"]`).waitFor();});}
  await click('Back');await click('Back');await command('complete Epsilon');await click('Attack');
 }
 await ctx.close();
 }
 if(phases.includes('details')){
 await context(1000,800);
 const sandbox=async()=>{await page.goto(origin+'/?sandbox=1&flat=1&terrain=74319');await page.waitForFunction(()=>window.__battle?.ready);await page.evaluate(()=>{const g=window.__battle;g.setPaused(true);g.restart(12,74319,74319);g.setPaused(true);g.sim.weaponsEnabled=false;});};
 const focus=async(point,d=5,back=false)=>page.evaluate(({point,d,back})=>{const r=window.__battle.renderer;r.controls.enableDamping=false;r.controls.minDistance=.1;r.controls.target.set(point.x,point.y??.6,point.z);r.camera.position.set(point.x+d*.65,(point.y??.6)+d*.45,point.z+d*(back?-1:1));r.controls.update();},{point,d,back});
 await sandbox();await shot('screens/sandbox-desktop.png','Unrestricted development sandbox, paused.');
 for(const [name,selector] of [['tuning','#tuning-toggle'],['audio','#sound-panel summary']])await attempt(name,async()=>{await page.locator(selector).click();await shot(`ui-components/sandbox-${name}.png`,'Actual sandbox '+name+' panel.');await page.locator(selector).click();});
 await attempt('tuning tabs',async()=>{await page.locator('#tuning-toggle').click();const tabs=await page.locator('#tuning-panel [role="tab"]').count();for(let i=0;i<tabs;i++){const tab=page.locator('#tuning-panel [role="tab"]').nth(i);await tab.click();await shot(`ui-components/tuning-${String(i).padStart(2,'0')}.png`,await tab.getAttribute('title'));}await page.locator('#tuning-toggle').click();});
 for(const [name,weapon] of [['rifle',0],['heavy-laser',1],['sniper',2],['shotgun',3],['rocket',4],['jumpjets',6]])await attempt('weapon '+name,async()=>{await sandbox();const point=await page.evaluate(weapon=>{const g=window.__battle;g.restart(1,74319,74319);const s=g.sim;s.weaponsEnabled=false;const id=s.id[0];s.queue({type:'upgrade',ids:[id],weapon});g.step(1);s.facing[0]=0;return{x:s.x[0],z:s.z[0]};},weapon);await focus(point,3);await shot(`weapons/${name}.png`,name==='heavy-laser'?'Developer-only heavy laser slot; not sold in player UI.':'Actual infantry attachment: '+name);});
 for(const [name,type] of [['truck',0],['walker',1],['dozer',2]])await attempt('vehicle '+name,async()=>{await sandbox();const point=await page.evaluate(type=>{const g=window.__battle;g.restart(type===1?2:type===0?3:1,74319,74319);g.setPaused(true);const s=g.sim;s.weaponsEnabled=false;s.vehicles.crewRank.fill(10);const ids=Array.from(s.id.slice(0,type===1?2:type===0?3:1));s.queue({type:'deployVehicleCrew',vehicle:type,ids});g.step(30);if(!s.vehicles.count)throw Error('Vehicle did not deploy');return{x:s.vehicles.x[0],y:type===1?1.6:.6,z:s.vehicles.z[0]};},type);await focus(point,name==='walker'?7:4);await shot(`vehicles/${name}-front.png`,'Actual vehicle and crew, front oblique; dev-prepared.');await focus(point,name==='walker'?7:4,true);await shot(`vehicles/${name}-rear.png`,'Actual vehicle, rear oblique.');});
 for(const biome of ['default','blasted','canyon','snow','jungle','countryside'])await attempt('enemy '+biome,async()=>{await page.goto(origin+`/?sandbox=1&flat=1&terrain=74319${biome==='default'?'':'&biome='+biome}`);await page.waitForFunction(()=>window.__battle?.ready);const point=await page.evaluate(()=>{const g=window.__battle;g.setPaused(true);g.restart(1,74319,74319);g.setPaused(true);const s=g.sim,i=Array.from(s.team.slice(0,s.used)).findIndex(t=>t===1);s.facing[i]=0;return{x:s.x[i],z:s.z[i]};});await focus(point,3);await shot(`units/enemy-${biome}.png`,'Actual enemy model for '+biome+'; camera closeup.');});
 for(let rank=1;rank<=10;rank++){await sandbox();const point=await page.evaluate(rank=>{const g=window.__battle;g.restart(1,74319,74319);g.setPaused(true);g.sim.weaponsEnabled=false;g.sim.facing[0]=0;g.renderer.setSoldierRanks(g.sim,id=>id===g.sim.id[0]?rank:1);return{x:g.sim.x[0],z:g.sim.z[0]};},rank);await focus(point,rank>=8?4:3);await shot(`units/plutonian-rank-${String(rank).padStart(2,'0')}.png`,'Actual canonical rank geometry, rank '+rank+'; renderer prepared for documentation.');}
 const coverText=await readFile('src/biome-props.ts','utf8');const kinds=['boulder','spire','barricade','cargo','wall','wreck',...Array.from(coverText.split('export const BIOME_COVER_KINDS = [')[1].split('] as const')[0].matchAll(/'([\w-]+)'/g),m=>m[1])];
 for(const [i,kind]of kinds.entries())await attempt('prop '+kind,async()=>{await sandbox();await page.evaluate(kind=>{const g=window.__battle;g.sim.terrain.cover.clear();g.sim.terrain.cover.add({id:1,kind,style:'human',x:0,z:0,angle:0,version:1});g.renderer.update(g.sim,1,g.sim.time);},kind);await focus({x:0,y:1,z:0},kind==='mine-shaft'||kind==='mining-hall'?16:kind==='hoodoo'||kind==='alien-tree'?13:9);await shot(`battlefields/structures/${kind}.png`,'Actual shared/biome prop isolated on flat development terrain.');});
 for(const kind of ['boulder','spire','barricade','cargo','wall','wreck'])await attempt('sectoid cover '+kind,async()=>{await sandbox();await page.evaluate(kind=>{const g=window.__battle;g.sim.terrain.cover.clear();g.sim.terrain.cover.add({id:1,kind,style:'sectoid',x:0,z:0,angle:0,version:1});g.renderer.update(g.sim,1,g.sim.time);},kind);await focus({x:0,y:1,z:0},9);await shot(`battlefields/structures/sectoid-${kind}.png`,'Actual Sectoid shared cover variant.');});
 for(const ability of ['plasma','smoke','teleport','reinforce'])await attempt('effect '+ability,async()=>{await sandbox();const point=await page.evaluate(ability=>{const g=window.__battle,s=g.sim;const point={x:s.x[0],z:s.z[0]};s.hp.fill(1e6);s.queue({type:'ability',ability,teams:1,...point,radius:4,drop:[{team:0,tag:1,inventory:1}]});g.step(1);return point;},ability);await focus(point,13);await shot(`effects/${ability}-target.png`,'Actual pending '+ability+' ability.');await page.evaluate(()=>window.__battle.step(90));await shot(`effects/${ability}-active.png`,'Actual '+ability+' at simulation tick 91; timing-specific.');});
 await attempt('explosion',async()=>{await sandbox();const point=await page.evaluate(()=>{const g=window.__battle,s=g.sim;const p={x:s.x[0],y:s.y[0],z:s.z[0]};s.queue({type:'explode',...p,radius:4,damage:35,impulse:10});g.step(4);if(!s.totalExplosions)throw Error('Explosion rejected');return p;});await focus(point,10);await shot('effects/explosion-airborne.png','Actual explosion and physical impulse at tick 4.');await page.evaluate(()=>window.__battle.step(80));await shot('effects/casualties.png','After explosion, tick 84.');});
 await ctx.close();
 }
 if(phases.includes('vehicles')){
 await context(1000,800);
 for(const[name,type,count,y,d]of[['truck',0,3,.6,4],['walker',1,2,1.6,7],['dozer',2,1,.9,5.4]]){
  await page.goto(origin+'/?sandbox=1&flat=1&terrain=74319');
  await page.waitForFunction(()=>window.__battle?.ready);
  const p=await page.evaluate(({type,count,y})=>{
   const g=window.__battle;
   g.setPaused(true);g.restart(count,74319,74319);g.setPaused(true);
   const s=g.sim;s.weaponsEnabled=false;s.vehicles.crewRank.fill(10);
   s.queue({type:'deployVehicleCrew',vehicle:type,ids:Array.from(s.id.slice(0,count))});g.step(30);
   if(s.vehicles.count!==1)throw Error('Expected one vehicle');
   return{x:s.vehicles.x[0],y,z:s.vehicles.z[0],yaw:s.vehicles.yaw[0]};
  },{type,count,y});
  for(const rear of[false,true]){
   await page.evaluate(({p,d,rear})=>{
    const r=window.__battle.renderer,a=p.yaw+.5+(rear?Math.PI:0);
    r.controls.minDistance=.1;r.controls.enableDamping=false;r.controls.target.set(p.x,p.y,p.z);
    r.camera.position.set(p.x+Math.sin(a)*d,p.y+d*.45,p.z+Math.cos(a)*d);r.controls.update();
   },{p,d,rear});
   await shot(`vehicles/${name}-${rear?'rear':'front'}.png`,'Actual '+name+', '+(rear?'rear':'front')+' oblique relative to hull yaw; staged crew.');
  }
 }
 await ctx.close();
 }
 if(phases.includes('tanks')){
  await context(1000,800);
  for(const [name,type,height,distance] of [['zenobian-tank',3,.75,4.5],['sectoid-tank',4,.95,5.4],['terran-tank',5,1.15,6.4]]){
   await attempt(name,async()=>{
    await page.goto(origin+'/?sandbox=1&flat=1&terrain=74319');
    await page.waitForFunction(()=>window.__battle?.ready);
    await page.evaluate(type=>{
     const g=window.__battle;g.restart(1,74319,74319);g.setPaused(true);
     if(!g.sim.vehicles.spawnEmpty(0,0,0,type,{localId:'capture'}))throw Error('The authored tank did not spawn.');
     g.renderer.update(g.sim,1,g.sim.time);
     if(g.renderer.vehicleMeshes[type].body.count!==1||g.renderer.vehicleMeshes[type].turret.count!==1)throw Error('Missing body or turret instance.');
    },type);
    for(const rear of [false,true]){
     await page.evaluate(({height,distance,rear})=>{
      const {renderer:r,sim}=window.__battle,a=.5+(rear?Math.PI:0);
      r.controls.minDistance=.1;r.controls.enableDamping=false;r.controls.target.set(0,height,0);
      r.camera.position.set(Math.sin(a)*distance,height+distance*.42,Math.cos(a)*distance);r.controls.update();
      r.camera.updateMatrixWorld();
      const p=r.worldScreen(0,height,0),rect=r.webgl.domElement.getBoundingClientRect();
      if(!p||r.pickVehicle(p.x+rect.left,p.y+rect.top,sim)!==0)throw Error('The hull could not be picked at its center.');
     },{height,distance,rear});
     await shot(`vehicles/${name}-${rear?'rear':'front'}.png`,'Actual capture-only '+name+', '+(rear?'rear':'front')+' oblique. Empty hull staged in the ordinary battle renderer.');
    }
   });
  }
  await ctx.close();
 }
 if(phases.includes('explosions')){
 await context(1000,800);await page.goto(origin+'/?sandbox=1&flat=1&terrain=74319');await page.waitForFunction(()=>window.__battle?.ready);const p=await page.evaluate(()=>{const g=window.__battle;g.setPaused(true);g.restart(12,74319,74319);g.setPaused(true);const s=g.sim,p={x:s.x[0],y:s.y[0],z:s.z[0]};s.weaponsEnabled=false;s.queue({type:'explode',...p,radius:4,damage:35,impulse:10});g.step(4);if(s.totalExplosions!==1)throw Error('Explosion rejected');return p;});await page.evaluate(p=>{const r=window.__battle.renderer;r.controls.enableDamping=false;r.controls.minDistance=.1;r.controls.target.set(p.x,p.y+1,p.z);r.camera.position.set(p.x+7,p.y+6,p.z+9);r.controls.update();},p);await shot('effects/explosion-airborne.png','Actual accepted fireball/impulse, tick 4; valid 3D blast point.');await page.evaluate(()=>window.__battle.step(80));await shot('effects/casualties.png','Actual explosion aftermath at tick 84 (35 damage is nonlethal to a full-health soldier).');await ctx.close();
 }
 if(phases.includes('enemies')){
 await context(1000,800);
 for(const biome of ['default','blasted','canyon','snow','jungle','countryside']){await page.goto(origin+'/?sandbox=1&flat=1&terrain=74319');await page.waitForFunction(()=>window.__battle?.ready);const p=await page.evaluate(biome=>{const g=window.__battle;g.setPaused(true);g.restart(1,74319,74319);g.setPaused(true);const s=g.sim,i=Array.from(s.team.slice(0,s.used)).findIndex(t=>t===1);s.facing[i]=0;s.terrain.biome=biome==='default'?null:biome;g.renderer.terrain=null;g.renderer.update(s,1,s.time);return{x:s.x[i],y:.6,z:s.z[i]};},biome);await page.evaluate(p=>{const r=window.__battle.renderer;r.controls.minDistance=.1;r.controls.enableDamping=false;r.controls.target.set(p.x,p.y,p.z);r.camera.position.set(p.x+1.6,p.y+1.2,p.z+3);r.controls.update();},p);await shot(`units/enemy-${biome}.png`,'Actual '+biome+' enemy; flat documentation stage with canonical biome enemy dressing applied by the game renderer.');}
 await ctx.close();
 }
 if(phases.includes('refine')){
 await context(1000,800);
 const setup=async(count=4)=>{await page.goto(origin+'/?sandbox=1&flat=1&terrain=74319');await page.waitForFunction(()=>window.__battle?.ready);await page.evaluate(count=>{const g=window.__battle;g.setPaused(true);g.restart(count,74319,74319);g.setPaused(true);g.sim.weaponsEnabled=false;g.sim.speedScale.fill(0);},count);};
 const frame=async(p,d=12,yaw=0)=>page.evaluate(({p,d,yaw})=>{const r=window.__battle.renderer;r.controls.enableDamping=false;r.controls.minDistance=.1;r.controls.target.set(p.x,p.y??.7,p.z);r.camera.position.set(p.x+Math.sin(yaw+.5)*d,(p.y??.7)+d*.4,p.z+Math.cos(yaw+.5)*d);r.controls.update();},{p,d,yaw});
 for(const[name,weapon]of[['rifle',0],['heavy-laser',1],['sniper',2],['shotgun',3],['rocket',4],['jumpjets',6]]){await setup(1);const p=await page.evaluate(weapon=>{const g=window.__battle,s=g.sim;s.queue({type:'upgrade',ids:[s.id[0]],weapon});g.step(1);return{x:s.x[0],z:s.z[0],yaw:s.facing[0]};},weapon);await frame(p,3,weapon===6?p.yaw+Math.PI:p.yaw);await shot(`weapons/${name}.png`,'Actual '+name+' attachment; isolated soldier, '+(weapon===6?'rear':'front oblique')+' camera. '+(weapon===1?'Developer-only slot.':''));}
 for(const ability of ['plasma','smoke','teleport','reinforce']){await setup();const p=await page.evaluate(ability=>{const g=window.__battle,s=g.sim,p={x:s.x[0],z:s.z[0]};s.hp.fill(1e6);s.queue({type:'ability',ability,teams:1,...p,radius:4,drop:[{team:0,tag:1,inventory:1}]});g.step(1);return p;},ability);await frame(p,14);await shot(`effects/${ability}-target.png`,'Actual pending '+ability+' targeting state.');const resolved=await page.evaluate(ability=>{const g=window.__battle,s=g.sim;const steps=Math.ceil(s.tuning[ability+'Delay']*60)+(ability==='smoke'?60:6);g.step(steps);return{tick:s.tick,time:s.time,zoneState:Array.from(s.abilities.state).filter(v=>v!==0)};},ability);await shot(`effects/${ability}-active.png`,'Actual '+ability+' after configured resolution delay; smoke sampled at +1 sec, other abilities +0.1 sec.',{simulation:resolved});}
 await setup();const p=await page.evaluate(()=>{const g=window.__battle,s=g.sim,p={x:s.x[0],z:s.z[0]};s.damage(s.id[0],10);g.step(1);return p;});await frame(p,4);await shot('effects/hit-expression.png','Actual damage feedback shortly after a nonlethal hit.');await page.evaluate(()=>{const g=window.__battle;g.sim.damage(g.sim.id[0],1e9);g.step(40);});await shot('effects/death-corpse.png','Actual lethal damage and corpse pose, 40 ticks later.');
 for(const[name,weapon]of[['laser-projectiles',0],['rocket-flight',4]]){await setup(4);await page.evaluate(weapon=>{const g=window.__battle,s=g.sim;s.weaponsEnabled=true;for(let i=0;i<s.used;i++){s.x[i]=(i%4-1.5)*1.5;s.z[i]=s.team[i]===0?5:-5;s.previousX[i]=s.x[i];s.previousZ[i]=s.z[i];s.hp[i]=1e6;}s.queue({type:'equip',ids:Array.from(s.id.slice(0,s.used)),weapon});for(let i=0;i<180;i++){g.step(1);if(weapon===4?s.totalRockets>0:s.totalShots>0)break;}g.step(2);},weapon);await frame({x:0,z:0},18);await shot(`effects/${name}.png`,'Actual fired '+name+' in a staged two-army encounter.');}
 await setup();await page.evaluate(()=>{const g=window.__battle;g.step(60);g.watchReplay(g.lastReplay);g.setPaused(true);});await shot('screens/replay.png','Actual standalone sandbox replay controls.');
 await ctx.close();
 }
 if(phases.includes('variants')){
 await context();await page.goto(origin+'/?frontend=buttons');await page.getByRole('heading',{name:'Plutonian Tactics',exact:true}).waitFor();await shot('screens/buttons/main-menu.png','Actual alternate plain button frontend, intended for automated checks.');await click('Campaign');await shot('screens/buttons/campaigns.png','Plain button frontend campaign list.');await click('Armory');await shot('screens/buttons/armory.png','Plain button frontend Armory.');await ctx.close();
 await context(1280,800);await page.goto(origin+'/?sandbox=1&terrain=74319');await page.waitForFunction(()=>window.__battle?.ready);await page.evaluate(()=>window.__battle.setPaused(true));await page.keyboard.press('d');await shot('ui-components/sandbox-diagnostics.png','Actual developer diagnostics opened by its supported D shortcut.');await page.keyboard.press('d');await page.evaluate(()=>window.__battle.openSoldierList(true));await shot('ui-components/soldier-list.png','Actual sandbox soldier list.');await page.evaluate(()=>{window.__battle.openSoldierList(false);window.__battle.selectSoldier(window.__battle.sim.id[0]);});await shot('ui-components/soldier-card.png','Actual soldier inspection card.');await ctx.close();
 }
 if(phases.includes('supplement')){
 await context();await enter();await command('all');await click('Settings');await click('Combat simulator');await page.waitForFunction(()=>window.__battle?.ready);await shot('screens/simulator-ready.png','Player-facing simulator opened from Settings, before Start simulation.');await click('Start simulation');await shot('screens/simulator-running.png','Player-facing simulator running with unlocked equipment.');await click('Back to menu');await click('Back');
 await enterSquadFixture();await click('New squad');
 const choose=async()=>{const p=await page.evaluate(()=>{const s=window.__hangar;const soldier=s.layout.formations.find(f=>f.id==='unassigned').slots[0];const p=s.camera.position.clone().set(soldier.x,.75,soldier.z).project(s.camera),r=s.renderer.domElement.getBoundingClientRect();return{x:r.left+(p.x+1)*r.width/2,y:r.top+(1-p.y)*r.height/2};});await page.mouse.click(p.x,p.y);await wait(200);};await choose();for(let i=0;i<5;i++)await choose();await click('Done');
 await click('Equip');await page.locator('[data-action="item-sniper"]').click();const p=await page.evaluate(()=>{const s=window.__hangar,soldier=s.formation.slots[0],p=s.camera.position.clone().set(soldier.x,.75,soldier.z).project(s.camera),r=s.renderer.domElement.getBoundingClientRect();return{x:r.left+(p.x+1)*r.width/2,y:r.top+(1-p.y)*r.height/2};});await page.mouse.click(p.x,p.y);await shot('screens/squads-equipped.png','Direct recipient equipped with a sniper rifle.');await page.keyboard.press('Escape');
 await click('Manage');for(const action of ['Add','Remove','Leader','Duplicate']){await click(action);await shot(`screens/squads-${action.toLowerCase()}.png`,'Actual squad '+action+' subpage; cancelled after capture.');await page.keyboard.press('Escape');if(action==='Add')await click('Manage');}
 await page.keyboard.press('Escape');await page.locator('.hangar-formation-label:not([hidden])').first().click();await shot('ui-components/squad-rename.png','Actual squad rename input; cancelled.');await page.keyboard.press('Escape');await page.locator('.hangar-corner.hangar-back').click();await page.locator('[data-go="campaign"]').waitFor();
 await click('Attack');await page.locator('[data-campaign]').first().click();await page.locator('[data-launch="live"]').click();await page.waitForFunction(()=>window.__mission?.deploying);await page.waitForFunction(()=>!document.querySelector('.ship-cover[data-on]'));
 const level=library.levels.find(l=>l.id===library.campaigns.find(c=>c.name.includes('Epsilon')).levels[0]);const point=await page.evaluate(({x,z})=>{const{sim,renderer}=window.__mission,wx=sim.grid.halfWidth*(x/50-1),wz=sim.grid.halfDepth*(z/50-1),p=renderer.worldScreen(wx,sim.terrain.heightAt(wx,wz),wz),r=renderer.webgl.domElement.getBoundingClientRect();return{x:r.left+p.x,y:r.top+p.y};},level.spawn);await page.mouse.click(point.x,point.y);await page.locator('[data-deploy]:enabled').click();await page.locator('[data-pause]').click();await page.locator('#battle-app [data-back]').click();await shot('screens/battle-retreat-warning.png','Live battle menu with permanent-loss retreat warning.');await page.locator('[data-resume]').click();await command('win');await page.getByRole('heading',{name:'Victory',exact:true}).waitFor();await shot('screens/results-victory-live.png','Live victory and campaign reward, produced with dev win.');console.log('LIVE BUTTONS',await page.locator('[data-result] button').allTextContents());
 await attempt('campaign victory',async()=>{const button=page.getByRole('button',{name:/Accept victory|Continue/,exact:false}).first();await button.click();await page.getByRole('heading',{name:'Campaign victory',exact:true}).waitFor();await shot('screens/campaign-victory.png','Accepted live victory in one-mission Epsilon campaign.');});await ctx.close();
 }
 if(phases.includes('sandbox')){
 await context(1000,800);
 for(const map of ['canyon','terraces','craters','massif','valley','mesas','blades','ice','badlands','fortress','escarpment'])await attempt('terrain '+map,async()=>{
  await page.goto(origin+`/?sandbox=1&map=${map}&terrain=74319`);await page.waitForFunction(()=>window.__battle?.ready);await page.evaluate(()=>{window.__battle.setPaused(true);window.__battle.restart(25,74319,74319);window.__battle.setPaused(true);});await shot(`battlefields/terrain/${map}.png`,'Sandbox archetype; fixed seed 74319, 25 per side.');
 });
 for(const biome of ['blasted','canyon','snow','jungle','countryside'])await attempt('biome '+biome,async()=>{const map=biome==='snow'?'ice':biome==='canyon'?'canyon':'craters';await page.goto(origin+`/?sandbox=1&map=${map}&biome=${biome}&terrain=74319`);await page.waitForFunction(()=>window.__battle?.ready);await page.evaluate(()=>window.__battle.setPaused(true));await shot(`battlefields/biomes/${biome}.png`,'Sandbox biome dressing and enemy variant; compatible archetype, seed 74319.');});
 await ctx.close();
 }
} catch(e){failures.push({name:'capture interrupted',error:e.message});console.log('INTERRUPTED',e.message);if(page&&!page.isClosed()){console.log(await page.locator('body').innerText());await page.screenshot({path:'artifacts/visual-reference-failure.png'});}}
finally {
 const previous=JSON.parse(await readFile(resolve(out,'capture-manifest.json'),'utf8').catch(()=>'{"captures":[]}'));
 await writeFile(resolve(out,'capture-manifest.json'),JSON.stringify({capturedAt:new Date().toISOString(),commit:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),mode:'isolated standalone browser-test bundle with DEV enabled; no gameplay source edits',captures:[...previous.captures.filter(c=>!captures.some(n=>n.file===c.file)),...captures],failures,errors},null,2)+'\n');
 await browser.close();
}
