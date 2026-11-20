/* Explicit recipients, reusable stock, and deterministic partial purchase previews. */
globalThis.DirectEquipment = (() => {
  const items = [
    { id: 'sniper', name: 'Sniper rifle', price: 200 },
    { id: 'shotgun', name: 'Shotgun', price: 100 },
    { id: 'rocket', name: 'Rocket launcher', price: 120 },
    { id: 'jumpjet', name: 'Jumpjets', price: 150 },
  ];
  function recipients(state, squad, selected) {
    const ids = new Set(selected);
    return squad.members.filter(id => ids.has(id)).map(id => state.soldiers.find(s => s.id === id)).filter(Boolean);
  }
  function preview(state, squad, selected, itemId) {
    const item = items.find(i => i.id === itemId);
    if (!item) throw new Error('Unknown equipment');
    const roster = recipients(state, squad, selected);
    const missing = roster.filter(s => !s.gear[itemId]).map(s => s.id);
    const stock = Math.max(0, Math.floor(state.inventory?.[itemId] || 0));
    const fromStock = Math.min(stock, missing.length);
    const bought = Math.min(missing.length - fromStock, Math.floor(state.credits / item.price));
    const offered = missing.slice(0, fromStock + bought);
    return { item, selected: roster.length, owned: roster.length - missing.length, missing, offered,
      unfilled: missing.slice(offered.length), fromStock, bought, cost: bought * item.price };
  }
  function give(state, squad, selected, itemId) {
    const result = preview(state, squad, selected, itemId);
    state.inventory ||= {};
    state.inventory[itemId] = (state.inventory[itemId] || 0) - result.fromStock;
    state.credits -= result.cost;
    result.offered.forEach(id => { state.soldiers.find(s => s.id === id).gear[itemId] = true; });
    return result;
  }
  function remove(state, squad, selected, itemId) {
    const roster = recipients(state, squad, selected).filter(s => s.gear[itemId]);
    roster.forEach(s => { delete s.gear[itemId]; });
    state.inventory ||= {};
    state.inventory[itemId] = (state.inventory[itemId] || 0) + roster.length;
    return roster.length;
  }
  function inRectangle(points, rect) {
    const left = Math.min(rect.x1, rect.x2), right = Math.max(rect.x1, rect.x2);
    const top = Math.min(rect.y1, rect.y2), bottom = Math.max(rect.y1, rect.y2);
    return points.filter(p => p.x >= left && p.x <= right && p.y >= top && p.y <= bottom).map(p => p.id);
  }
  function duplicatePreview(state, source) {
    const assigned = new Set(state.squads.flatMap(q => q.members));
    const available = state.soldiers.filter(s => !assigned.has(s.id)).sort((a,b) => a.rank-b.rank || a.id-b.id);
    const members = available.slice(0, source.members.length).map(s => s.id);
    const missingSoldiers = source.members.length - members.length;
    const assignments = items.map(item => ({ itemId:item.id, ids:source.members.flatMap((id,index) =>
      state.soldiers.find(s => s.id===id)?.gear[item.id] && members[index] ? [members[index]] : []) }));
    // Calculate the complete copy's cost, including stock and already-owned gear.
    const simulated = JSON.parse(JSON.stringify(state)); simulated.credits = Number.MAX_SAFE_INTEGER;
    const temporary = { members };
    let cost = 0;
    for (const assignment of assignments) cost += give(simulated, temporary, assignment.ids, assignment.itemId).cost;
    const affordable = cost <= state.credits;
    return { members, assignments, missingSoldiers, equipmentCost:cost, cost:affordable?cost:0, affordable };
  }
  function duplicate(state, source) {
    const result = duplicatePreview(state, source);
    if (result.missingSoldiers || !result.members.length) return null;
    const base = source.name.replace(/ copy \d+$/, '');
    let suffix = 1;
    while (state.squads.some(q => q.name===`${base} copy ${suffix}`)) suffix++;
    const leaderIndex = Math.max(0, source.members.indexOf(source.leader));
    const squad = { id:state.nextSquad++, name:`${base} copy ${suffix}`, members:result.members, leader:result.members[leaderIndex] };
    state.squads.push(squad);
    if (result.affordable) {
      for (const assignment of result.assignments) give(state, squad, assignment.ids, assignment.itemId);
    } else {
      // A size-only copy carries no extra gear. Preserve any recruited soldiers'
      // purchased equipment by returning it to stock rather than discarding it.
      for (const item of items) remove(state, squad, squad.members, item.id);
    }
    return squad;
  }
  return { items, recipients, preview, give, remove, inRectangle, duplicatePreview, duplicate };
})();
