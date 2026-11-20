(() => {
  const M = HangarModel, E = DirectEquipment, $ = id => document.getElementById(id), key = 'pluto-hangar-bottom-v1';
  const fmt = n => n.toLocaleString();
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
  let state = M.seed();
  try { const saved = JSON.parse(localStorage.getItem(key)); if (saved?.version === 1) state = saved; } catch { /* Optional storage. */ }
  let groups = [], focusId = `s${state.squads[0]?.id}`, cameraMode = 'formation', page = 'home';
  let assembly = null, candidate = null, newDraft = false, memberIndex = 0, itemId = 'sniper', toastTimer, swipe, suppressClick = false;
  let selectedIds = new Set(), walletReturn = 'home';
  const nodes = new Map(), boxes = new Map();
  const soldier = id => state.soldiers.find(s => s.id === id);
  const squadById = id => state.squads.find(s => s.id === id);
  const focused = () => groups.find(g => g.id === focusId);
  const currentSquad = () => squadById(focused()?.squadId);
  const activeSquad = () => assembly ? squadById(assembly) : currentSquad();
  const equipping = () => !assembly && cameraMode === 'formation' && currentSquad() && ['equip','catalog','item'].includes(page);
  const free = () => state.soldiers.filter(s => !state.squads.some(q => q.members.includes(s.id))).sort((a, b) => a.rank - b.rank || a.id - b.id);
  const color = id => ['#aacbe9','#b6d09c','#d4b1e2','#e6ba8e','#9ed7d2'][id % 5];
  const rankColor = r => ['#e6ca7a','#bfa4dc','#a4c7dc','#91b29a'][r];
  const save = () => { try { localStorage.setItem(key, JSON.stringify(state)); } catch { /* Session-only fallback. */ } };
  function toast(message) { $('toast').textContent = message; $('toast').style.display = 'block'; clearTimeout(toastTimer); toastTimer = setTimeout(() => $('toast').style.display = 'none', 2500); }
  function layout() {
    groups = state.squads.slice().sort((a,b)=>b.members.length-a.members.length||a.id-b.id).map(q => ({ id:`s${q.id}`, squadId:q.id, name:q.name || 'New squad', roster:M.members(state,q), color:color(q.id) }));
    // One row-major formation: highest ranks first, with stable ordering within ranks.
    groups.push({ id:'free', name:'Unassigned', roster:free(), color:'#94a6b9' });
    if (!groups.some(g => g.id === focusId)) focusId = groups[0].id;
    let x = 70; const live = new Set();
    for (const g of groups) {
      const columns = Math.max(4, Math.ceil(Math.sqrt(g.roster.length)));
      Object.assign(g,{ x,y:150,w:columns*42+30,h:columns*42+30 }); live.add(g.id);
      let box = boxes.get(g.id);
      if (!box) { box=document.createElement('div'); boxes.set(g.id,box); $('formations').append(box); }
      box.className=`formation ${g.squadId?'squad':''} ${g.id===focusId?'focus':''}`;
      Object.assign(box.style,{left:`${x}px`,top:`${g.y}px`,width:`${g.w}px`,height:`${g.h}px`}); box.style.setProperty('--color',g.color);
      box.innerHTML=`<button class="label" aria-label="Focus ${esc(g.name)}">${esc(g.name)}<small>${g.roster.length} soldiers</small></button>${!g.roster.length?'<div class="empty">'+(g.squadId?'New squad':'0 soldiers')+'</div>':''}`;
      box.onclick=()=>{ if(!equipping()) visit(g.id); };
      g.roster.forEach((s,i)=>{
        let node=nodes.get(s.id);
        if(!node){node=document.createElement('button');nodes.set(s.id,node);$('soldiers').append(node);node.onclick=e=>{e.stopPropagation();pickSoldier(s.id);};}
        const leader=state.squads.some(q=>q.leader===s.id);
        node.className=`soldier ${leader?'leader':''} ${candidate===s.id?'candidate':''} ${Object.values(s.gear).some(Boolean)?'equipped':''}`;
        node.style.setProperty('--color',g.squadId?g.color:rankColor(s.rank));
        node.style.left=`${x+19+i%columns*42}px`;node.style.top=`${g.y+19+Math.floor(i/columns)*42}px`;
        node.textContent=leader?'★':'•';node.title=`${s.name} · ${M.ranks[s.rank]}${leader?' · Leader':''}`;node.setAttribute('aria-label',node.title);
      });x+=g.w+95;
    }
    for(const[id,box]of boxes)if(!live.has(id)){box.remove();boxes.delete(id);}
    $('floor').style.width=`${Math.max(2200,x+100)}px`;
  }
  function aim(animate=true){
    const v=$('viewport'),g=focused();if(!g)return;
    const b=cameraMode==='army'?{x:35,y:75,w:groups.at(-1).x+groups.at(-1).w+50,h:Math.max(...groups.map(a=>a.h))+145}:{x:g.x-25,y:g.y-65,w:g.w+50,h:g.h+90};
    const z=Math.max(.01,Math.min(cameraMode==='army'?1:1.3,(v.clientWidth-24)/b.w,(v.clientHeight-12)/b.h));
    $('floor').style.transition=animate?'transform .45s ease':'none';
    $('floor').style.transform=`translate(${(v.clientWidth-b.w*z)/2-b.x*z}px,${(v.clientHeight-b.h*z)/2-b.y*z}px) scale(${z})`;
  }
  function visit(id){if(suppressClick)return;focusId=id;cameraMode='formation';candidate=null;memberIndex=0;selectedIds.clear();page='home';render();}
  function step(direction){const next=groups[groups.findIndex(g=>g.id===focusId)+direction];if(next){focusId=next.id;cameraMode='formation';candidate=null;memberIndex=0;selectedIds.clear();page='home';render();}}
  function pickSoldier(id){
    if(suppressClick)return;const g=groups.find(g=>g.roster.some(s=>s.id===id));
    if(cameraMode==='army'){visit(g.id);return;}
    if(equipping()){
      if(g.squadId!==currentSquad().id)return;
      if(selectedIds.has(id)) selectedIds.delete(id); else selectedIds.add(id);
      render();return;
    }
    if(assembly){
      if(g.squadId)return;
      const q=activeSquad();
      if(!q.leader){candidate=id;memberIndex=g.roster.findIndex(s=>s.id===id);render();}
      else{q.members.push(id);candidate=null;render();}
    }else if(g.squadId)visit(g.id);else{candidate=id;render();}
  }
  function showArmy(){cameraMode='army';candidate=null;selectedIds.clear();page='home';render();}
  function newSquad(){
    if(!free().length){toast('No unassigned soldiers');return;}
    const id=state.nextSquad++;state.squads.push({id,name:`Squad ${id}`,leader:null,members:[],plan:{sniper:0,rocket:0,jumpjet:0}});
    assembly=id;newDraft=true;candidate=null;memberIndex=0;focusId=`s${id}`;cameraMode='army';page='home';render();
  }
  function finishAssembly(){const q=activeSquad();if(!q.leader)return;focusId=`s${q.id}`;assembly=null;newDraft=false;candidate=null;cameraMode='formation';page='home';render();}
  function beginAdd(){if(!free().length){toast('No unassigned soldiers');return;}assembly=currentSquad().id;newDraft=false;visit('free');}
  function addMany(count){const q=activeSquad();if(!q?.leader||focused().squadId)return;count=Math.max(0,Math.floor(Number(count)||0));q.members.push(...free().slice(0,count).map(s=>s.id));render();}
  const button=(id,label,cls='',disabled=false)=>`<button id="${id}" class="${cls}" ${disabled?'disabled':''}>${label}</button>`;
  function title(text,extra='',back=false){$('panel-title').innerHTML=`${back?button('back','Back'):''}<div class="title"><h2>${esc(text)}</h2></div>${extra}`;}
  function pager(roster,selecting=false){
    memberIndex=Math.max(0,Math.min(memberIndex,roster.length-1));const s=roster[memberIndex];if(!s)return '<p>0 soldiers</p>';
    return `<div class="pager">${button('member-prev','Previous','',memberIndex===0)}<${selecting?'button':'div'} ${selecting?'id="select-candidate"':''} class="item"><strong>${s.id===activeSquad()?.leader?'★ ':''}${esc(s.name)}</strong><small>${M.ranks[s.rank]} · ${memberIndex+1} / ${roster.length}</small></${selecting?'button':'div'}>${button('member-next','Next','',memberIndex===roster.length-1)}</div>`;
  }
  function ranks(){return `<div class="rank-counts">${M.ranks.map((rank,r)=>{const n=free().filter(s=>s.rank===r).length;return n?`<span style="--color:${rankColor(r)}">${rank} ${n}</span>`:'';}).join('')}</div>`;}
  function render(){
    layout();const g=focused(),q=activeSquad(),index=groups.findIndex(g=>g.id===focusId);
    if(q&&!assembly)selectedIds=new Set([...selectedIds].filter(id=>q.members.includes(id)));
    $('wallet').textContent=`${fmt(state.credits)} cr`;
    $('view-mode').textContent=equipping()?`EQUIP · ${selectedIds.size} SELECTED`:cameraMode==='army'?'ENTIRE ARMY':g.squadId?'SQUAD VIEW':'UNASSIGNED';
    $('formation-name').textContent=cameraMode==='army'?`${state.soldiers.length} soldiers`:g.name;
    $('formation-info').textContent=cameraMode==='army'?`${state.squads.length} squads · ${free().length} unassigned`:`${g.roster.length} soldiers`;
    $('army').textContent=cameraMode==='army'?'Squad view':'Whole army';
    $('position').innerHTML=groups.map((g,i)=>`<span class="${i===index&&cameraMode!=='army'?'current':''}"></span>`).join('');
    $('tabs').innerHTML='';$('panel').innerHTML='';$('actions').innerHTML='';
    if(page==='wallet'||page==='reset'){renderWallet();}
    else if(assembly){renderAssembly(q,g);}
    else if(cameraMode==='army'){
      title('Army',`<small>${state.squads.length} squads</small>`);$('panel').innerHTML=ranks();$('actions').innerHTML=button('create','Create squad','primary',!free().length)+button('return-focus','Squad view');
    }else if(!g.squadId){
      title('Unassigned',`<small>${g.roster.length} soldiers</small>`);$('panel').innerHTML=candidate?`<div class="row"><strong>${esc(soldier(candidate).name)}</strong><small>${M.ranks[soldier(candidate).rank]}</small></div>`:ranks();$('actions').innerHTML=button('create','Create squad','primary',!free().length)+button('army-bottom','Whole army');
    }else renderSquad(q);
    bind();updateHighlights();save();requestAnimationFrame(()=>aim());
  }
  function renderAssembly(q,g){
    title(q.leader?'Add soldiers':'Choose leader',button('visit-assembly',`${q.members.length} in squad`));
    if(cameraMode==='army'||g.squadId){$('panel').innerHTML=`<div class="row"><strong>${esc(q.name)}</strong>${button('go-free','Unassigned')}</div>`;}
    else if(!q.leader){$('panel').innerHTML=pager(g.roster,true);}
    else{$('panel').innerHTML=`<div class="row"><strong>${free().length} unassigned</strong>${button('add5','Add 5','primary',!free().length)}</div>`;}
    $('actions').innerHTML=button('cancel-assembly',newDraft?'Cancel':'Back to squad')+(q.leader?button('finish','Done','primary'):button('assign-leader','Assign leader','primary',!candidate));
  }
  function renderSquad(q){
    if(page==='home'){
      title(q.name,`<small>${q.members.length} soldiers</small>`);$('panel').innerHTML=`<div class="menu">${button('equipment','Equip')}${button('members','Members')}${button('duplicate','Duplicate')}${button('manage','Manage')}</div>`;$('actions').innerHTML=button('create','New squad','',!free().length)+button('army-bottom','Done','primary');return;
    }
    if(page==='equip'){
      title('Equip soldiers',`<small id="selection-count">${selectedIds.size} selected</small>`,true);
      $('panel').innerHTML=`<div class="row selection-tools">${button('select-all','All')}${button('clear-selection','Clear','',!selectedIds.size)}<span class="detail">${q.members.length} in squad</span></div>`;
      $('actions').innerHTML=button('catalog','Choose equipment','primary')+button('equipment-done','Done');return;
    }
    if(page==='catalog'){
      title('Equipment',`<small>${selectedIds.size} selected</small>`,true);
      $('panel').innerHTML=`<div class="catalog">${E.items.map(item=>`<button data-item="${item.id}"><span>${item.name}</span><small>${M.members(state,q).filter(s=>s.gear[item.id]).length} equipped</small></button>`).join('')}</div>`;
      $('actions').innerHTML='';return;
    }
    if(page==='item'){
      const result=E.preview(state,q,selectedIds,itemId),item=result.item;
      const owners=M.members(state,q).filter(s=>s.gear[itemId]);
      title(item.name,`<small>${item.price} cr each</small>`,true);
      $('panel').innerHTML=`<div class="row"><span class="detail">${result.selected} selected · ${result.owned} equipped</span>${button('select-owners',`Select owners (${owners.length})`,'',!owners.length)}</div><div class="detail"><span class="give-key">${result.offered.length} to give</span> · <span class="shortfall">${result.unfilled.length} unfunded</span> · ${state.inventory?.[itemId]||0} in stock</div>`;
      $('actions').innerHTML=button('give',result.offered.length?`Give ${result.offered.length} · ${fmt(result.cost)} cr`:result.selected&&result.owned===result.selected?'Already equipped':result.selected?'Insufficient credits':'Select soldiers','primary',!result.offered.length)+button('remove-gear',`Remove (${result.owned})`,'',!result.owned);return;
    }
    if(page==='members'){
      title('Members',`<small>${q.members.length}</small>`,true);$('panel').innerHTML=pager(M.members(state,q));const s=M.members(state,q)[memberIndex];$('actions').innerHTML=button('add-members','Add soldiers','primary',!free().length)+button('remove-member','Remove','',!s||s.id===q.leader);return;
    }
    if(page==='manage'){
      title(q.name,'',true);$('panel').innerHTML=`<div class="menu">${button('rename','Rename')}${button('delete','Delete','danger')}</div>`;$('actions').innerHTML=button('equipment-done','Done','primary');return;
    }
    if(page==='duplicate'){
      const result=E.duplicatePreview(state,q);
      title('Duplicate squad',`<small>${q.members.length} soldiers</small>`,true);
      $('panel').innerHTML=`<div class="detail">${esc(q.name)} · ${result.affordable?'Same equipment assignments':'Soldiers only · No extra equipment'}</div><div class="detail ${result.missingSoldiers||!result.affordable?'shortfall':''}">${result.missingSoldiers?`Need ${result.missingSoldiers} more unassigned soldiers`:!result.affordable?`Equipment costs ${fmt(result.equipmentCost)} cr · Copying size only`:`${free().length} unassigned · Equipment: ${fmt(result.cost)} cr`}</div>`;
      $('actions').innerHTML=button('confirm-duplicate',result.affordable?`Duplicate · ${fmt(result.cost)} cr`:'Duplicate soldiers · Free','primary',Boolean(result.missingSoldiers))+button('equipment-done','Cancel');return;
    }
    if(page==='rename'){
      title('Squad name','',true);$('panel').innerHTML=`<input id="squad-name" aria-label="Squad name" maxlength="40" value="${esc(q.name)}">`;$('actions').innerHTML=button('save-name','Save','primary');return;
    }
    if(page==='delete'){
      title(`Delete ${q.name}?`,'',true);$('panel').innerHTML=`<p>${q.members.length} soldiers and their gear return to Unassigned.</p>`;$('actions').innerHTML=button('confirm-delete','Delete squad','danger')+button('equipment-done','Cancel');return;
    }
  }
  function updateHighlights(){
    const enabled=equipping(),q=currentSquad();
    const preview=enabled&&page==='item'?E.preview(state,q,selectedIds,itemId):null;
    const offered=new Set(preview?.offered||[]),unfilled=new Set(preview?.unfilled||[]);
    for(const [id,node] of nodes){
      node.classList.toggle('selected',Boolean(enabled&&selectedIds.has(id)));
      node.classList.toggle('owner',Boolean(enabled&&page==='item'&&q.members.includes(id)&&soldier(id).gear[itemId]));
      node.classList.toggle('will-receive',offered.has(id));node.classList.toggle('unfunded',unfilled.has(id));
      if(enabled&&q.members.includes(id))node.setAttribute('aria-pressed',String(selectedIds.has(id)));else node.removeAttribute('aria-pressed');
    }
    if($('selection-count'))$('selection-count').textContent=`${selectedIds.size} selected`;
    if(enabled)$('view-mode').textContent=`EQUIP · ${selectedIds.size} SELECTED`;
  }
  function renderWallet(){
    if(page==='reset'){title('Reset demo?','',true);$('panel').innerHTML='<p>Restore the starting squads and 7,600 credits.</p>';$('actions').innerHTML=button('confirm-reset','Reset','danger')+button('wallet-back','Cancel');return;}
    title('Demo credits','',true);$('panel').innerHTML=`<div class="row"><input class="fill" id="demo-credits" aria-label="Credit balance" type="number" min="0" max="99999999" value="${state.credits}">${button('topup','+ 5,000')}</div>`;$('actions').innerHTML=button('save-credits','Save','primary')+button('reset-demo','Reset demo');
  }
  function on(id,fn){if($(id))$(id).onclick=fn;}
  function go(next){page=next;memberIndex=0;render();}
  function bind(){
    on('back',()=>go(page==='reset'?'wallet':page==='wallet'?walletReturn:page==='item'?'catalog':page==='catalog'?'equip':['equip','members','manage','duplicate'].includes(page)?'home':'manage'));
    on('create',newSquad);on('return-focus',()=>visit(focusId));on('army-bottom',showArmy);
    on('equipment',()=>go('equip'));on('catalog',()=>go('catalog'));on('members',()=>go('members'));on('manage',()=>go('manage'));on('rename',()=>go('rename'));on('delete',()=>go('delete'));on('equipment-done',()=>go('home'));
    on('duplicate',()=>go('duplicate'));
    on('confirm-duplicate',()=>{const copy=E.duplicate(state,currentSquad());if(copy)visit(`s${copy.id}`);});
    on('add-members',beginAdd);on('finish',finishAssembly);on('visit-assembly',()=>visit(`s${assembly}`));on('go-free',()=>visit('free'));
    on('add5',()=>addMany(5));
    on('member-prev',()=>{memberIndex--;candidate=null;render();});on('member-next',()=>{memberIndex++;candidate=null;render();});
    on('select-candidate',()=>{candidate=focused().roster[memberIndex]?.id;render();});
    on('assign-leader',()=>{const q=activeSquad();if(!candidate||!free().some(s=>s.id===candidate))return;q.leader=candidate;q.members.push(candidate);candidate=null;render();});
    on('cancel-assembly',()=>{if(!newDraft){finishAssembly();return;}state.squads=state.squads.filter(s=>s.id!==assembly);assembly=null;newDraft=false;candidate=null;showArmy();});
    on('remove-member',()=>{const q=currentSquad(),s=M.members(state,q)[memberIndex];if(s&&s.id!==q.leader){q.members=q.members.filter(id=>id!==s.id);render();}});
    $('panel').querySelectorAll('[data-item]').forEach(b=>b.onclick=()=>{itemId=b.dataset.item;go('item');});
    on('select-all',()=>{selectedIds=new Set(currentSquad().members);render();});
    on('clear-selection',()=>{selectedIds.clear();render();});
    on('select-owners',()=>{selectedIds=new Set(M.members(state,currentSquad()).filter(s=>s.gear[itemId]).map(s=>s.id));render();});
    on('give',()=>{const result=E.give(state,currentSquad(),selectedIds,itemId);render();toast(`${result.offered.length} equipped · ${fmt(result.cost)} cr`);});
    on('remove-gear',()=>{const count=E.remove(state,currentSquad(),selectedIds,itemId);render();toast(`${count} returned to stock`);});
    on('save-name',()=>{currentSquad().name=$('squad-name').value.trim()||'Unnamed squad';go('manage');});
    on('confirm-delete',()=>{const id=currentSquad().id;state.squads=state.squads.filter(s=>s.id!==id);showArmy();});
    on('save-credits',()=>{state.credits=Math.max(0,Math.min(99999999,Math.floor(Number($('demo-credits').value)||0)));go(walletReturn);});
    on('topup',()=>{state.credits+=5000;render();});on('reset-demo',()=>go('reset'));on('wallet-back',()=>go('wallet'));
    on('confirm-reset',()=>{state=M.seed();assembly=null;newDraft=false;candidate=null;selectedIds.clear();focusId='s1';cameraMode='formation';go('home');});
  }
  $('wallet').onclick=()=>{if(page==='wallet')go(walletReturn);else{walletReturn=page;go('wallet');}};
  $('army').onclick=()=>cameraMode==='army'?visit(focusId):showArmy();
  const viewport=$('viewport');
  viewport.addEventListener('click',e=>{if(suppressClick){e.preventDefault();e.stopImmediatePropagation();}},true);
  viewport.onpointerdown=e=>{
    if(e.isPrimary===false||e.button!==0)return;
    swipe={x:e.clientX,y:e.clientY,dragging:false,selecting:Boolean(equipping()),initial:new Set(selectedIds)};suppressClick=false;
  };
  viewport.onpointermove=e=>{
    if(!swipe)return;
    const dx=e.clientX-swipe.x,dy=e.clientY-swipe.y;
    if(swipe.selecting){
      if(!swipe.dragging&&Math.hypot(dx,dy)<8)return;
      swipe.dragging=true;suppressClick=true;viewport.setPointerCapture(e.pointerId);
      const rect={x1:swipe.x,y1:swipe.y,x2:e.clientX,y2:e.clientY},bounds=viewport.getBoundingClientRect();
      const box=$('selection-box');box.hidden=false;
      Object.assign(box.style,{left:`${Math.min(rect.x1,rect.x2)-bounds.left}px`,top:`${Math.min(rect.y1,rect.y2)-bounds.top}px`,width:`${Math.abs(dx)}px`,height:`${Math.abs(dy)}px`});
      const points=currentSquad().members.map(id=>{const r=nodes.get(id).getBoundingClientRect();return{id,x:r.left+r.width/2,y:r.top+r.height/2};});
      selectedIds=new Set([...swipe.initial,...E.inRectangle(points,rect)]);updateHighlights();
    }else if(Math.abs(dx)>12&&Math.abs(dx)>Math.abs(dy)){
      swipe.dragging=true;suppressClick=true;viewport.setPointerCapture(e.pointerId);
    }
  };
  viewport.onpointerup=e=>{
    if(!swipe)return;
    const gesture=swipe;swipe=null;$('selection-box').hidden=true;
    if(gesture.selecting&&gesture.dragging)render();
    else if(gesture.dragging&&Math.abs(e.clientX-gesture.x)>40)step(e.clientX<gesture.x?1:-1);
    setTimeout(()=>{suppressClick=false;},0);
  };
  viewport.onpointercancel=()=>{if(swipe?.selecting&&swipe.dragging)selectedIds=swipe.initial;swipe=null;suppressClick=false;$('selection-box').hidden=true;render();};
  viewport.onkeydown=e=>{if(!equipping()&&(e.key==='ArrowLeft'||e.key==='ArrowRight')){e.preventDefault();step(e.key==='ArrowRight'?1:-1);}};
  new ResizeObserver(()=>aim(false)).observe(viewport);
  const unfinished=state.squads.find(q=>!q.leader);if(unfinished){assembly=unfinished.id;newDraft=true;cameraMode='army';focusId=`s${unfinished.id}`;}
  render();
})();
