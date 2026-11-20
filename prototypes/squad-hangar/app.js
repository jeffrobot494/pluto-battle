(() => {
  const M = HangarModel, $ = id => document.getElementById(id), key = 'pluto-squad-hangar-prototype-v1';
  let state = M.seed();
  try { const saved = JSON.parse(localStorage.getItem(key)); if (saved?.version === 1) state = saved; } catch { /* Also works without storage. */ }
  let selected = null, mode = 'overview', draft = null, groups = [], camera = { x: 30, y: 100, z: 1 }, toastTimer;
  const nodes = new Map();
  const fmt = n => n.toLocaleString();
  const escape = s => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const squad = () => state.squads.find(s => s.id === selected);
  const soldier = id => state.soldiers.find(s => s.id === id);
  const color = id => ['#a4c4e2','#b9c9a1','#d0b6db','#e5b88f','#a6d3ce'][id % 5];
  const unassigned = () => state.soldiers.filter(s => !state.squads.some(q => q.members.includes(s.id)));
  function save() { try { localStorage.setItem(key, JSON.stringify(state)); } catch { /* Session-only fallback. */ } }
  function toast(message) { $('toast').textContent = message; $('toast').style.display = 'block'; clearTimeout(toastTimer); toastTimer = setTimeout(() => $('toast').style.display = 'none', 6000); }
  function applyCamera(animate = false) {
    $('floor').style.transition = animate ? 'transform .5s ease' : 'none';
    $('floor').style.transform = `translate(${camera.x}px,${camera.y}px) scale(${camera.z})`;
  }
  function fit(group) {
    const v = $('viewport');
    const bounds = group || { x: 30, y: 70, w: Math.max(600, ...groups.map(g => g.x + g.w)) + 35, h: Math.max(380, ...groups.map(g => g.y + g.h)) + 50 };
    const z = Math.min(group ? 2 : 1.15, (v.clientWidth - 70) / bounds.w, (v.clientHeight - 110) / bounds.h);
    camera = { z: Math.max(.18, z), x: (v.clientWidth - bounds.w * z) / 2 - bounds.x * z, y: (v.clientHeight - bounds.h * z) / 2 - bounds.y * z + 12 };
    applyCamera(true);
  }
  function layout() {
    let x = 55;
    groups = [];
    for (const q of state.squads) groups.push({ id: `s${q.id}`, squadId: q.id, name: q.name || 'New squad', roster: q.members.map(soldier), color: color(q.id) });
    for (let rank = 0; rank < M.ranks.length; rank++) {
      const roster = unassigned().filter(s => s.rank === rank);
      if (roster.length) groups.push({ id: `r${rank}`, name: `${M.ranks[rank]}s`, roster, color: '#8895a5' });
    }
    $('formations').replaceChildren();
    for (const g of groups) {
      const side = Math.max(4, Math.ceil(Math.sqrt(g.roster.length)));
      Object.assign(g, { x, y: 145, w: side * 30 + 28, h: side * 30 + 28 });
      const box = document.createElement('div');
      box.className = `formation ${g.squadId ? 'squad' : ''} ${g.squadId === selected ? 'selected' : ''}`;
      Object.assign(box.style, { left: `${x}px`, top: `${g.y}px`, width: `${g.w}px`, height: `${g.h}px` });
      box.style.setProperty('--color', g.color);
      const label = document.createElement('button'); label.className = 'label';
      label.innerHTML = `${escape(g.name)}<small>${g.roster.length} soldiers · ${g.squadId ? 'squad' : 'unassigned'}</small>`;
      label.onclick = e => { e.stopPropagation(); groupClick(g); }; box.append(label);
      if (!g.roster.length) box.insertAdjacentHTML('beforeend', '<div class="empty-label">Squad assembly area<br>Choose a leader</div>');
      box.onclick = () => groupClick(g); $('formations').append(box);
      g.roster.forEach((s, i) => {
        let node = nodes.get(s.id);
        if (!node) {
          node = document.createElement('button'); node.className = 'soldier'; node.dataset.id = s.id;
          node.onclick = e => { e.stopPropagation(); soldierClick(s.id); };
          nodes.set(s.id, node); $('soldiers').append(node);
        }
        const leader = state.squads.some(q => q.leader === s.id);
        node.className = `soldier ${leader ? 'leader' : ''}`;
        node.style.setProperty('--color', g.color);
        node.style.left = `${x + 17 + (i % side) * 30}px`; node.style.top = `${g.y + 17 + Math.floor(i / side) * 30}px`;
        const gear = M.items.filter(item => s.gear[item.id]).map(item => item.name).join(', ');
        node.title = `${s.name} · ${M.ranks[s.rank]}${leader ? ' · Leader' : ''}${gear ? ` · ${gear}` : ''}`;
        node.setAttribute('aria-label', node.title);
        node.innerHTML = `${leader ? '★' : '•'}${gear ? '<span class="gear-dot"></span>' : ''}`;
      });
      x += g.w + 65;
    }
    $('floor').style.width = `${Math.max(2200, x + 100)}px`;
    $('army-count').textContent = `${state.soldiers.length} soldiers · ${state.squads.length} squads · ${unassigned().length} unassigned`;
  }
  function groupClick(g) {
    if (mode === 'leader' || mode === 'add') { if (!g.squadId) toast('Click an individual soldier, or use the rank buttons in the panel.'); return; }
    if (g.squadId) { selected = g.squadId; mode = 'edit'; render(); fit(groups.find(a => a.squadId === selected)); }
  }
  function soldierClick(id) {
    const assigned = state.squads.find(q => q.members.includes(id));
    if (mode === 'leader' || mode === 'add') {
      if (assigned) { toast('That soldier is already in a squad. Choose an unassigned soldier.'); return; }
      const q = squad(); q.members.push(id);
      if (mode === 'leader') { q.leader = id; mode = 'add'; toast(`${soldier(id).name} is the leader. Now click more unassigned soldiers.`); }
      render(); return;
    }
    if (assigned) groupClick({ squadId: assigned.id });
    else toast(`${soldier(id).name} · ${M.ranks[soldier(id).rank]}. Create a squad or select “Add soldiers” first.`);
  }
  function overview() {
    return `<div class="eyebrow">ARMY OVERVIEW</div><h1>Squad management</h1><p>Squads stand first, followed by unassigned soldiers grouped by rank. Select a squad on the floor or below.</p>${state.squads.map(q => `<button class="squad-card" style="--color:${color(q.id)}" data-select="${q.id}"><strong>${escape(q.name)}</strong><small>${q.members.length} soldiers · ${escape(soldier(q.leader)?.name || 'No leader')}</small></button>`).join('')}<div class="block"><strong>Try the budget problem</strong><p>Longshot has 50 soldiers requesting sniper rifles. At 200 credits each, the starting 7,600 credits equips 38.</p><small>Change the balance above to explore other budgets.</small></div><h2>Prototype rules</h2><p>Every soldier has a free laser rifle. Extra equipment percentages are independent and may overlap on the same soldier.</p><p>Purchases randomly choose recipients without that item. Purchased gear stays with the soldier. Lowering a percentage keeps owned gear; it does not refund credits.</p><p>Changes save in this browser. Reset demo restores the starting army.</p>`;
  }
  function editor(q) {
    const leader = soldier(q.leader), rows = M.summary(state, q), cost = rows.reduce((sum, r) => sum + r.cost, 0);
    return `<div class="eyebrow">${mode === 'leader' ? 'STEP 1 / CHOOSE LEADER' : mode === 'add' ? 'ASSEMBLE SQUAD' : 'SQUAD LOADOUT'}</div><input class="name-input" id="squad-name" aria-label="Squad name" maxlength="40" value="${escape(q.name)}"><div class="muted">${q.members.length} soldiers · Leader: ${leader ? escape(leader.name) : 'choose on the floor'}</div>
    ${mode === 'leader' || mode === 'add' ? `<div class="block"><strong>${mode === 'leader' ? 'Click an unassigned soldier to lead.' : 'Click unassigned soldiers to add them.'}</strong><p>Soldiers run into the squad’s reserved area. Its formation expands as you add members.</p>${mode === 'add' ? `<div class="muted">Quick add (individual selection also works):</div>${M.ranks.map((rank, i) => `<div class="row" style="margin-top:8px"><span>${rank}s (${unassigned().filter(s => s.rank === i).length})</span><button data-add-rank="${i}" ${!unassigned().some(s => s.rank === i) ? 'disabled' : ''}>Add up to 5</button></div>`).join('')}` : ''}</div><div class="actions"><button class="primary" id="finish-add" ${!q.leader ? 'disabled' : ''}>Done adding soldiers</button>${draft ? '<button id="cancel-create">Cancel</button>' : ''}</div>` : `<div class="actions"><button id="add-members">Add soldiers</button><button id="deploy">Deploy squad</button></div>`}
    <h2>Equipment percentages</h2><p>Target share of this squad. Adjusting a slider costs nothing; purchase the missing gear below.</p>
    ${rows.map(r => `<div class="equipment"><div class="row"><label for="pct-${r.id}">${r.name}</label><output id="out-${r.id}">${q.plan[r.id]}%</output></div><input id="pct-${r.id}" type="range" min="0" max="100" step="1" data-item="${r.id}" value="${q.plan[r.id]}"><div class="detail" id="detail-${r.id}"></div></div>`).join('')}
    <div id="purchase-summary"></div><button class="primary wide" id="purchase" ${!cost ? 'disabled' : ''}>Purchase equipment</button><p class="muted">Purchase order: sniper rifles, rockets, then jumpjets. If credits run out, partial orders are filled. No repeat charges for gear already owned. Rocket launchers are one-time use in battle.</p>
    <div class="actions"><button id="done" ${!q.leader ? 'disabled' : ''}>Done</button><button class="danger" id="delete">Delete squad</button></div>
    <details><summary>Members / remove soldiers</summary><p>The leader stays assigned. Other soldiers return to their rank group with their gear.</p><div class="member-list">${M.members(state, q).map(s => `<div class="member-row"><span>${s.id === q.leader ? '★ ' : ''}${escape(s.name)} · ${M.ranks[s.rank]}</span>${s.id !== q.leader ? `<button data-remove="${s.id}">Remove</button>` : '<small>Leader</small>'}</div>`).join('')}</div></details>`;
  }
  function updatePurchase() {
    const q = squad(); if (!q) return;
    const rows = M.summary(state, q), cost = rows.reduce((n, r) => n + r.cost, 0);
    for (const r of rows) {
      $(`out-${r.id}`).textContent = `${q.plan[r.id]}%`;
      $(`detail-${r.id}`).innerHTML = `${r.price} cr each · Target ${r.target} · Equipped ${r.owned}<br><span class="${r.missing ? 'shortfall' : 'good'}">${r.missing ? `Need ${r.missing} more · ${fmt(r.cost)} cr` : r.owned > r.target ? `${r.owned - r.target} above target · owned gear retained` : 'Target met'}</span>`;
    }
    $('purchase-summary').innerHTML = `<div class="block"><div class="row"><strong>Missing gear total</strong><strong>${fmt(cost)} cr</strong></div><div class="muted">Available: ${fmt(state.credits)} cr</div>${cost > state.credits ? `<div class="notice" style="margin-top:10px">${fmt(cost - state.credits)} credits short. Purchase will fill only what you can afford; the remaining targets stay unchanged.</div>` : ''}</div>`;
    $('purchase').disabled = !rows.some(r => r.missing && r.price <= state.credits);
  }
  function render() {
    layout(); $('credits').value = state.credits;
    $('create').disabled = mode === 'leader' || mode === 'add';
    $('instruction').textContent = mode === 'leader' ? '1. Choose a leader: click any unassigned soldier. A space has been reserved for your new squad.' : mode === 'add' ? '2. Add members: click unassigned soldiers. Click Done adding soldiers when ready.' : selected ? 'Adjust equipment targets, then purchase missing gear. Done returns to the whole army.' : 'Select a squad to inspect its loadout, or create a new squad.';
    const q = squad(); $('panel').innerHTML = q ? editor(q) : overview();
    $('panel').querySelectorAll('[data-select]').forEach(b => b.onclick = () => groupClick({ squadId: Number(b.dataset.select) }));
    if (q) {
      $('squad-name').oninput = e => { q.name = e.target.value; save(); const label = $('formations').querySelector('.selected .label'); if (label) label.firstChild.textContent = q.name || 'New squad'; };
      $('panel').querySelectorAll('[data-item]').forEach(input => input.oninput = () => { q.plan[input.dataset.item] = Number(input.value); updatePurchase(); save(); });
      $('panel').querySelectorAll('[data-add-rank]').forEach(b => b.onclick = () => { q.members.push(...unassigned().filter(s => s.rank === Number(b.dataset.addRank)).slice(0, 5).map(s => s.id)); render(); });
      $('panel').querySelectorAll('[data-remove]').forEach(b => b.onclick = () => { q.members = q.members.filter(id => id !== Number(b.dataset.remove)); render(); });
      if ($('add-members')) $('add-members').onclick = () => { mode = 'add'; render(); fit(); };
      if ($('finish-add')) $('finish-add').onclick = finishAdding;
      if ($('cancel-create')) $('cancel-create').onclick = () => deleteSquad(true);
      if ($('deploy')) $('deploy').onclick = deploy;
      $('done').onclick = () => { draft = null; selected = null; mode = 'overview'; render(); fit(); };
      $('delete').onclick = () => deleteSquad(false);
      $('purchase').onclick = () => { const result = M.purchase(state, q); render(); toast(`Purchased ${result.bought} items for ${fmt(result.spent)} credits.${result.missing ? ` ${result.missing} items still missing — add credits and purchase again.` : ' Loadout targets met.'}`); };
      updatePurchase();
    }
    save();
  }
  function finishAdding() { draft = null; mode = 'edit'; render(); fit(groups.find(g => g.squadId === selected)); }
  function deleteSquad(cancel) {
    const q = squad();
    if (!cancel && !confirm(`Delete ${q.name}? All ${q.members.length} soldiers and their equipment return to the unassigned rank groups. No credits are refunded.`)) return;
    state.squads = state.squads.filter(s => s.id !== q.id); selected = null; draft = null; mode = 'overview'; render(); fit(); toast(cancel ? 'Squad creation cancelled; soldiers returned.' : 'Squad deleted; soldiers and equipment returned to rank groups.');
  }
  function deploy() {
    const q = squad(), rows = M.summary(state, q), missing = rows.reduce((n, r) => n + r.missing, 0);
    $('deployment-content').innerHTML = `<div class="eyebrow">DEPLOYMENT PREVIEW / NO BATTLE SIMULATED</div><h1>${escape(q.name)}</h1><p>Deploy all ${q.members.length} soldiers as one group, led by ${escape(soldier(q.leader).name)}. They bring their purchased gear automatically.</p>${missing ? `<div class="notice">${missing} requested items are missing. This preview uses the gear actually purchased.</div>` : '<div class="block good">All loadout targets are met.</div>'}<table><thead><tr><th>Equipment</th><th>Target</th><th>Deploying with</th></tr></thead><tbody><tr><td>Laser rifle (free)</td><td>${q.members.length}</td><td>${q.members.length}</td></tr>${rows.map(r => `<tr><td>${r.name}</td><td>${r.target}</td><td>${r.owned}</td></tr>`).join('')}</tbody></table><h2>Realtime equipment still fits</h2><p>Pre-equipped soldiers start ready. Realtime handouts can still deliver jumpjets at the right moment or supply fresh one-use rockets. This prototype previews deployment; it does not run a battle or consume equipment.</p><details><summary>See who received what</summary><div class="member-list">${M.members(state, q).map(s => `<div class="member-row"><span>${escape(s.name)}</span><span>${M.items.filter(i => s.gear[i.id]).map(i => i.name).join(', ') || 'Laser rifle only'}</span></div>`).join('')}</div></details>`;
    $('deployment').showModal();
  }
  $('create').onclick = () => {
    if (!unassigned().length) { toast('No unassigned soldiers remain. Remove members from an existing squad first.'); return; }
    const id = state.nextSquad++; state.squads.push({ id, name: `Squad ${id}`, leader: null, members: [], plan: { sniper: 0, rocket: 0, jumpjet: 0 } });
    selected = id; draft = id; mode = 'leader'; render(); fit();
  };
  $('credits').onchange = e => { state.credits = Math.max(0, Math.min(99999999, Math.floor(Number(e.target.value) || 0))); render(); };
  $('topup').onclick = () => { state.credits += 5000; render(); toast('Added 5,000 demo credits.'); };
  $('reset').onclick = () => { if (!confirm('Reset squads, equipment and credits to the demo starting state?')) return; state = M.seed(); selected = null; draft = null; mode = 'overview'; render(); fit(); };
  $('close-deployment').onclick = () => $('deployment').close();
  $('fit').onclick = () => fit();
  function zoom(factor, px = $('viewport').clientWidth / 2, py = $('viewport').clientHeight / 2) {
    const z = Math.max(.18, Math.min(3, camera.z * factor));
    camera.x = px - (px - camera.x) * z / camera.z; camera.y = py - (py - camera.y) * z / camera.z; camera.z = z; applyCamera();
  }
  $('zoomin').onclick = () => zoom(1.25); $('zoomout').onclick = () => zoom(.8);
  const viewport = $('viewport'); let drag;
  viewport.addEventListener('wheel', e => { e.preventDefault(); const r = viewport.getBoundingClientRect(); zoom(Math.exp(-e.deltaY * .001), e.clientX - r.left, e.clientY - r.top); }, { passive: false });
  viewport.onpointerdown = e => { if (e.target.closest('button,.formation')) return; drag = { px: e.clientX, py: e.clientY, x: camera.x, y: camera.y }; viewport.setPointerCapture(e.pointerId); viewport.classList.add('dragging'); };
  viewport.onpointermove = e => { if (!drag) return; camera.x = drag.x + e.clientX - drag.px; camera.y = drag.y + e.clientY - drag.py; applyCamera(); };
  viewport.onpointerup = viewport.onpointercancel = () => { drag = null; viewport.classList.remove('dragging'); };
  window.addEventListener('resize', () => fit());
  // An unfinished creation remains recoverable after refresh as an editable empty squad.
  const unfinished = state.squads.find(q => !q.leader);
  if (unfinished) { selected = unfinished.id; draft = unfinished.id; mode = 'leader'; }
  render(); requestAnimationFrame(() => fit());
})();
