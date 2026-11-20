const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const context=vm.createContext({});
for(const path of ['../squad-hangar/model.js','equipment-model.js'])vm.runInContext(fs.readFileSync(`${__dirname}/${path}`,'utf8'),context);
const M=context.HangarModel,E=context.DirectEquipment;
const ids=a=>Array.from(a);

test('the same explicit half receives two items, without touching the other half',()=>{
  const state=M.seed(),q=state.squads[0],half=new Set(q.members.slice(0,25));state.credits=20000;
  E.give(state,q,half,'sniper');E.give(state,q,half,'jumpjet');
  for(const s of M.members(state,q)){
    assert.equal(Boolean(s.gear.sniper),half.has(s.id));
    assert.equal(Boolean(s.gear.jumpjet),half.has(s.id));
  }
  assert.equal(half.size,25);assert.equal(state.credits,11250);
});
test('two disjoint selections receive non-overlapping loadouts',()=>{
  const state=M.seed(),q=state.squads[0];state.credits=20000;
  E.give(state,q,q.members.slice(0,25),'sniper');E.give(state,q,q.members.slice(25),'shotgun');
  const roster=M.members(state,q);
  assert.equal(roster.filter(s=>s.gear.sniper).length,25);
  assert.equal(roster.filter(s=>s.gear.shotgun).length,25);
  assert.equal(roster.filter(s=>s.gear.sniper&&s.gear.shotgun).length,0);
});
test('partial purchase preview identifies exactly the 38 recipients before spending',()=>{
  const state=M.seed(),q=state.squads[0],selection=new Set(q.members);
  const before=JSON.stringify(state),preview=E.preview(state,q,selection,'sniper');
  assert.equal(JSON.stringify(state),before);
  assert.equal(preview.offered.length,38);assert.equal(preview.unfilled.length,12);
  const result=E.give(state,q,selection,'sniper');
  assert.deepEqual(ids(result.offered),ids(preview.offered));
  assert.equal(state.credits,0);assert.equal(selection.size,50);
  state.credits=5000;
  const followup=E.give(state,q,selection,'sniper');
  assert.equal(followup.offered.length,12);assert.equal(followup.cost,2400);
  assert.equal(E.give(state,q,selection,'sniper').cost,0);
});
test('removal returns gear to stock for free reassignment to different soldiers',()=>{
  const state=M.seed(),q=state.squads[0];
  E.give(state,q,q.members.slice(0,10),'shotgun');const balance=state.credits;
  assert.equal(E.remove(state,q,q.members.slice(0,10),'shotgun'),10);
  assert.equal(state.credits,balance);assert.equal(state.inventory.shotgun,10);
  state.credits=0;
  const result=E.give(state,q,q.members.slice(10,20),'shotgun');
  assert.equal(result.cost,0);assert.equal(result.fromStock,10);assert.equal(state.inventory.shotgun,0);
  assert.equal(M.members(state,q).filter(s=>s.gear.shotgun).length,10);
});
test('recipients cannot escape their squad and existing equipment is never billed again',()=>{
  const state=M.seed(),q=state.squads[0];
  E.give(state,q,[1,2,51,240],'jumpjet');
  assert.equal(state.credits,7300);assert.equal(Boolean(state.soldiers[239].gear.jumpjet),false);
  assert.equal(E.give(state,q,[1,2],'jumpjet').cost,0);
});
test('rectangle selection works in either drag direction and excludes points outside the area',()=>{
  const points=[{id:1,x:10,y:20},{id:2,x:30,y:40},{id:3,x:50,y:60}];
  assert.deepEqual(ids(E.inRectangle(points,{x1:35,y1:45,x2:5,y2:15})),[1,2]);
  assert.deepEqual(ids(E.inRectangle(points,{x1:5,y1:15,x2:35,y2:45})),[1,2]);
});
test('duplicate creates five distinct squads of 20 with new leaders and matching overlapping gear',()=>{
  const state=M.seed(),source=state.squads[0];source.members=source.members.slice(0,20);state.credits=100000;
  E.give(state,source,source.members.slice(0,10),'shotgun');E.give(state,source,source.members.slice(0,10),'jumpjet');
  const squads=[source];
  for(let i=0;i<4;i++){
    const before=state.credits,preview=E.duplicatePreview(state,source),copy=E.duplicate(state,source);
    assert.ok(copy);assert.equal(copy.members.length,20);assert.ok(copy.members.includes(copy.leader));
    assert.equal(before-state.credits,preview.cost);
    for(let j=0;j<20;j++){
      const s=state.soldiers.find(s=>s.id===copy.members[j]);
      assert.equal(Boolean(s.gear.shotgun),j<10);assert.equal(Boolean(s.gear.jumpjet),j<10);
    }
    squads.push(copy);
  }
  assert.equal(new Set(squads.flatMap(q=>Array.from(q.members))).size,100);
  assert.equal(new Set(squads.map(q=>q.leader)).size,5);
  assert.equal(new Set(squads.map(q=>q.name)).size,5);
});
test('unaffordable equipment creates a free size-only copy and returns existing gear to stock',()=>{
  const state=M.seed(),q=state.squads[0];E.give(state,q,[1],'sniper');state.credits=0;
  state.soldiers.find(s=>s.id===75).gear.jumpjet=true;
  state.inventory={rocket:3};
  const preview=E.duplicatePreview(state,q);
  assert.equal(preview.affordable,false);assert.equal(preview.cost,0);assert.equal(preview.equipmentCost,200);
  const copy=E.duplicate(state,q);
  assert.ok(copy);assert.equal(copy.members.length,q.members.length);assert.equal(state.credits,0);
  assert.equal(M.members(state,copy).some(s=>Object.values(s.gear).some(Boolean)),false);
  assert.equal(state.inventory.jumpjet,1);assert.equal(state.inventory.rocket,3);
  assert.equal(state.soldiers.find(s=>s.id===1).gear.sniper,true);
});
test('duplicate refuses insufficient soldiers without changing the army',()=>{
  const state=M.seed(),q=state.squads[0];
  state.credits=100000;state.squads[1].members=state.soldiers.filter(s=>!q.members.includes(s.id)).map(s=>s.id);
  const full=JSON.stringify(state);assert.equal(E.duplicate(state,q),null);assert.equal(JSON.stringify(state),full);
});
