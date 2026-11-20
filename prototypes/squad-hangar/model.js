/* Pure prototype rules. No connection to game saves or credits. */
globalThis.HangarModel = (() => {
  const items = [
    { id: 'sniper', name: 'Sniper rifle', price: 200 },
    { id: 'rocket', name: 'Rocket launcher', price: 120 },
    { id: 'jumpjet', name: 'Jumpjets', price: 150 },
  ];
  const ranks = ['Captain', 'Sergeant', 'Corporal', 'Private'];
  function seed() {
    const soldiers = Array.from({ length: 240 }, (_, i) => ({ id: i + 1, name: `${['Ash','Vega','Nova','Jax','Orion','Pax','Mika','Sol'][i % 8]} ${String(i + 1).padStart(3, '0')}`, rank: i < 8 ? 0 : i < 40 ? 1 : i < 100 ? 2 : 3, gear: {} }));
    const squads = [
      { id: 1, name: 'Longshot', leader: 1, members: soldiers.slice(0, 50).map(s => s.id), plan: { sniper: 100, rocket: 0, jumpjet: 0 } },
      { id: 2, name: 'Breach team', leader: 51, members: soldiers.slice(50, 74).map(s => s.id), plan: { sniper: 0, rocket: 25, jumpjet: 50 } },
    ];
    squads[1].members.forEach((id, i) => { if (i < 6) soldiers[id - 1].gear.rocket = true; if (i < 12) soldiers[id - 1].gear.jumpjet = true; });
    return { version: 1, credits: 7600, soldiers, squads, nextSquad: 3 };
  }
  const members = (state, squad) => state.soldiers.filter(s => squad.members.includes(s.id));
  function summary(state, squad) {
    const roster = members(state, squad);
    return items.map(item => {
      const target = Math.round(roster.length * squad.plan[item.id] / 100);
      const owned = roster.filter(s => s.gear[item.id]).length;
      const missing = Math.max(0, target - owned);
      return { ...item, target, owned, missing, cost: missing * item.price };
    });
  }
  function purchase(state, squad, random = Math.random) {
    let spent = 0, bought = 0;
    for (const row of summary(state, squad)) {
      const candidates = members(state, squad).filter(s => !s.gear[row.id]);
      for (let i = candidates.length - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1));
        [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
      }
      const count = Math.min(row.missing, Math.floor(state.credits / row.price));
      candidates.slice(0, count).forEach(s => { s.gear[row.id] = true; });
      state.credits -= count * row.price; spent += count * row.price; bought += count;
    }
    return { spent, bought, missing: summary(state, squad).reduce((n, row) => n + row.missing, 0) };
  }
  return { items, ranks, seed, members, summary, purchase };
})();
