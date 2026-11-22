import fs from 'node:fs';
import inspector from 'node:inspector';
fs.mkdirSync('artifacts', { recursive: true });
import { BattleSimulation } from '../src/simulation.ts';
function summarize(profile) {
 const nodes=new Map(profile.nodes.map(n=>[n.id,{...n,self:0,total:0}]));
 for(const n of nodes.values())for(const c of n.children??[])nodes.get(c).parent=n.id;
 let duration=0;
 for(let k=0;k<profile.samples.length;k++){
  const dt=profile.timeDeltas[k]??1000;duration+=dt;
  let n=nodes.get(profile.samples[k]);n.self+=dt;
  while(n){n.total+=dt;n=nodes.get(n.parent);}
 }
 return [...nodes.values()].filter(n=>n.self||n.total).map(n=>({name:n.callFrame.functionName||'(anonymous)',file:n.callFrame.url.split('/').slice(-2).join('/'),line:n.callFrame.lineNumber+1,selfPct:100*n.self/duration,totalPct:100*n.total/duration})).sort((a,b)=>b.selfPct-a.selfPct).slice(0,35);
}
const sim=new BattleSimulation(500);sim.hp.fill(1e9,0,sim.used);
for(let n=0;n<600;n++)sim.step();
const session=new inspector.Session();session.connect();
const post=(method,args={})=>new Promise((resolve,reject)=>session.post(method,args,(err,data)=>err?reject(err):resolve(data)));
await post('Profiler.enable');await post('Profiler.setSamplingInterval',{interval:1000});await post('Profiler.start');
for(let n=0;n<1800;n++)sim.step();
const {profile}=await post('Profiler.stop');session.disconnect();
fs.writeFileSync('artifacts/simulation-profile.cpuprofile',JSON.stringify(profile));
console.log('SIMULATION',JSON.stringify(summarize(profile),null,2));
const {chromium}=await import('playwright');
const candidate=process.env.USERPROFILE+'/AppData/Local/ms-playwright/chromium-1169/chrome-win/chrome.exe';
const browser=await chromium.launch({executablePath:process.env.BATTLE_CHROMIUM??(fs.existsSync(candidate)?candidate:undefined),args:['--use-angle=d3d11','--force_high_performance_gpu','--disable-frame-rate-limit','--disable-gpu-vsync']});
try {
 const page=await browser.newPage({viewport:{width:1440,height:1000}});
 await page.goto(process.env.BATTLE_URL??'http://127.0.0.1:5193/?sandbox=1&flat=1');await page.waitForFunction(()=>window.__battle?.ready);
 await page.evaluate(()=>{const g=window.__battle;g.restart(500,74319,189423);g.setPaused(true);g.sim.hp.fill(1e9,0,g.sim.used);g.step(600);g.renderer.setQuality('low');g.renderer.adapt=()=>{};g.setPaused(false);});
 await page.waitForTimeout(2000);
 const cdp=await page.context().newCDPSession(page);
 await cdp.send('Performance.enable');
 const before=await cdp.send('Performance.getMetrics');
 await cdp.send('Profiler.enable');await cdp.send('Profiler.setSamplingInterval',{interval:1000});await cdp.send('Profiler.start');
 await page.waitForTimeout(10000);
 const {profile:browserProfile}=await cdp.send('Profiler.stop');
 const after=await cdp.send('Performance.getMetrics');
 const start=Object.fromEntries(before.metrics.map(m=>[m.name,m.value]));
 const metrics=Object.fromEntries(after.metrics.filter(m=>/Duration|Count|Heap|Nodes/.test(m.name)).map(m=>[m.name,m.value-(start[m.name]??0)]));
 const output={metrics,profile:summarize(browserProfile),timings:await page.evaluate(()=>window.__battle.performance())};
 fs.writeFileSync('artifacts/browser-profile.cpuprofile',JSON.stringify(browserProfile));
 fs.writeFileSync('artifacts/battle-profile-summary.json',JSON.stringify({simulation:summarize(profile),browser:output},null,2));
 console.log('BROWSER',JSON.stringify(output,null,2));
} finally {await browser.close();}
