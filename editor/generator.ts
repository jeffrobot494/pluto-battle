import { ARCHETYPES } from '../src/terrain-archetypes.ts';
import { BIOMES } from '../src/biomes.ts';
import { COVER_NAMES, COVER_KINDS } from '../src/cover.ts';
import { levelMapPixels } from '../src/level-map.ts';
import { recipientCount } from '../src/equipment.ts';
import { makeId, type Library, type Level } from '../src/content.ts';
import type { TuningDefaults } from '../src/tuning.ts';
import { html } from './views.ts';
import { asSide, battleDate, generate, seeded, total, type Controls } from './generate.ts';
import './generator.css';

const sides = ['A', 'B'] as const;
const btn = (action: string, text: string, primary = false) => `<button data-gen="${action}" class="${primary ? 'primary' : ''}">${text}</button>`;
export function generator(library: Library, defaults: TuningDefaults, change: () => void, save: () => void, open: (level: Level) => void, play: (level: Level) => void) {
  let c = { ...seeded(74319), a: 150, b: 180, size: 96 };
  let draft: Level, zoom = 1, date = '', savedId = '', pending = false;
  let image: HTMLCanvasElement | undefined;
  const schedule = library.schedule ?? {};
  const group = (s: 'A' | 'B') => s === 'A' ? draft.daily!.friendly : draft.groups;
  function mount(host: HTMLElement) {
    const now = new Date(), today = battleDate(now);
    const msg = (s: string) => { host.querySelector('output')!.textContent = s; };
    const range = (label: string, k: keyof Controls, min = 0, max = 100) => `<label>${label}<input type="range" data-k="${k}" min="${min}" max="${max}" value="${c[k]}"><input type="number" aria-label="${label}" data-k="${k}" min="${min}" max="${max}" value="${c[k]}"></label>`;
    const select = (label: string, k: keyof Controls, opts: readonly { id: string; name: string }[]) => `<label>${label}<select data-k="${k}">${opts.map(o => `<option value="${o.id}" ${c[k] === o.id ? 'selected' : ''}>${html(o.name)}</option>`).join('')}</select></label>`;
    let next = true;
    const days = Array.from({ length: 8 }, (_, i) => {
      const key = battleDate(now, i), item = schedule[key], first = i > 0 && !item && next;
      if (first) next = false;
      const thumb = item?.daily?.thumbnail;
      const label = new Date(key + 'T12:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
      return `<div class="day ${first ? 'next' : ''} ${key === date ? 'picked' : ''}">
        <span>${label}</span>${thumb ? `<img width="40" height="30" alt="" src="${html(thumb)}">` : '<i></i>'}${item ? btn('load' + key, html(item.name)) : '<span>Empty</span>'}
        ${i === 0 ? '<small>Today · locked</small>' : item ? btn('remove' + key, '×') : `${first ? '<small>Next open</small>' : ''}${btn('add' + key, '＋')}`}</div>`;
    }).join('');
    host.innerHTML = `<section class="editor-panel controls"><h2>Generation settings</h2>
      Seed<div class="pair"><input aria-label="Seed" data-k="seed" type="number" min="0" max="4294967295" value="${c.seed}">${btn('roll', '⚄ Randomize')}</div>
      ${range('Map size', 'size', 64, 200)}${range('Army size A', 'a', 25, 1000)}${range('Army size B', 'b', 25, 1000)}
      ${range('Vehicle density %', 'vehicles')}${range('Vehicle strength %', 'strength')}${range('Weapon density %', 'weapons')}
      <h3>Terrain</h3>${select('Landform', 'terrain', ARCHETYPES)}${select('Biome', 'biome', BIOMES)}
      <h3>Battlefield cover</h3>${range('Density %', 'density')}
      ${select('Cover style', 'style', [{ id: 'human', name: 'Human' }, { id: 'sectoid', name: 'Sectoid' }])}
      ${select('Cover piece', 'piece', COVER_KINDS.map((id, i) => ({ id, name: COVER_NAMES[c.style][i] })))}
      ${c.terrain === 'hills' ? range('Hills %', 'hills', 0, 75) : ''}
      <output aria-live="polite">${pending ? 'Generate to apply changes.' : ''}</output>${btn('generate', '⟳  Generate', true)}</section>
      <section class="editor-panel center">
      <div class="title"><input aria-label="Battle name" maxlength="60" value="${html(draft.name)}"><span>✎</span></div>
      <div>${html(draft.description)}</div>
      <div class="preview"><div class="zoom">${btn('out', '−')}${btn('in', '＋')}</div><div class="viewport"></div></div>
      <table><thead><tr><th>Side</th><th>Troops</th><th>Vehicles</th><th>Laser rifles</th><th>Snipers</th><th>Rockets</th></tr></thead>
      <tbody>${sides.map(s => {
      const gs = group(s), count = total(gs);
      const num = (key: 'sniper' | 'rocket') => gs.reduce((a, g) => a + recipientCount(g.count, g.equipment[key]), 0);
      return `<tr><td><b class="${s}">${s}</b></td><td>${count}</td><td>${draft.emptyVehicles?.filter(v => v.id.startsWith(s)).length}</td><td>${count - num('sniper') - num('rocket')}</td><td>${num('sniper')}</td><td>${num('rocket')}</td></tr>`;
    }).join('')}</tbody></table>
      <div class="pair">${btn('A', '▶  Play as A')}${btn('B', '▶  Play as B')}</div>
      <div class="pair">${btn('open', '↗  Open in Level Editor')}${btn('save', 'Save level', true)}</div></section>
      <aside><section class="editor-panel"><h2>Daily Battle schedule</h2>Goes live at 7:00 AM Pacific<div class="days">${days}</div></section>
      <section class="editor-panel limits"><h2>Casualty thresholds</h2><span data-name>${html(draft.name)}</span>
      <p>Win to earn 1 star. Lose fewer troops to earn more.</p>
      <table><thead><tr><th>Max losses</th><th>Side A</th><th>Side B</th></tr></thead><tbody>
      ${[0, 1].map(i => `<tr><th>${i + 2} stars <em>${'★'.repeat(i + 2)}</em></th>${sides.map(s => `<td><input type="number" min="0" max="100" data-limit="${s}${i}" aria-label="${s} ${i + 2} stars" value="${draft.daily!.limits[s][i]}">%<small>≤ ${Math.floor(total(group(s)) * draft.daily!.limits[s][i] / 100)} troops</small></td>`).join('')}</tr>`).join('')}
      </tbody></table><p>Maximum losses as a percentage of each side’s starting troops. Limits are inclusive.</p>
      ${date && date > today ? btn('update', 'Update ' + date, true) : ''}
      ${library.levels.some(l => l.daily) ? `<select aria-label="Saved generated levels" data-saved><option value="">Load saved level…</option>${library.levels.filter(l => l.daily).map(l => `<option value="${l.id}">${html(l.name)}</option>`).join('')}</select>` : ''}</section></aside>`;
    image ??= preview(draft, defaults);
    host.querySelector('.viewport')!.append(image);
    image.style.width = zoom * 100 + '%';
    image.style.height = zoom * 100 + '%';
    host.oninput = e => {
      const f = e.target as HTMLInputElement;
      if (f.type === 'range') (f.nextElementSibling as HTMLInputElement).value = f.value;
    };
    host.onchange = e => {
      const f = e.target as HTMLInputElement, k = f.dataset.k;
      const number = () => Math.min(+f.max, Math.max(+f.min, Math.round(+f.value)));
      if (k) {
        if (k === 'seed') {
          const { seed, a, b, size } = seeded(number());
          c = { ...c, seed, a, b, size };
          for (const key of ['a', 'b', 'size', 'seed'] as const) {
            host.querySelectorAll<HTMLInputElement>(`[data-k="${key}"]`).forEach(el => el.value = String(c[key]));
          }
          pending = true; msg('Generate to apply changes.'); return;
        }
        Object.assign(c, { [k]: f.tagName === 'SELECT' ? f.value : number() });
        pending = true;
        if (f.type === 'number' || f.type === 'range') {
          host.querySelectorAll<HTMLInputElement>(`[data-k="${k}"]`).forEach(el => el.value = String(number()));
          msg('Generate to apply changes.'); return;
        }
      } else if (f.dataset.limit) {
        const [s, i] = f.dataset.limit, limits = draft.daily!.limits[s as 'A' | 'B'];
        const value = number();
        if (+i ? value > limits[0] : value < limits[1]) { f.value = String(limits[+i]); msg('3-star losses must be at or below 2-star losses.'); return; }
        limits[+i] = value;
        f.value = String(value);
        f.nextElementSibling!.textContent = '≤ ' + Math.floor(total(group(s as 'A' | 'B')) * value / 100) + ' troops';
        return;
      } else if (f.hasAttribute('data-saved')) {
        if (!f.value) return;
        load(library.levels.find(l => l.id === f.value)!, '');
      } else {
        draft.name = f.value.trim() || draft.name; f.value = draft.name;
        host.querySelector('[data-name]')!.textContent = draft.name; return;
      }
      mount(host);
    };
    host.onclick = e => {
      const a = (e.target as Element).closest('button')?.dataset.gen;
      if (!a) return;
      try {
        if (a === 'roll' || a === 'generate') {
          if (a === 'roll') { const { seed, a, b, size } = seeded(crypto.getRandomValues(new Uint32Array(1))[0]); c = { ...c, seed, a, b, size }; }
          pending = true; const next = generate(c, defaults);
          if (next.seed === draft.seed) next.daily!.limits = structuredClone(draft.daily!.limits);
          draft = next; image = undefined; zoom = 1; date = savedId = ''; pending = false;
        } else if (a === 'in' || a === 'out') zoom = Math.min(4, Math.max(1, zoom + (a === 'in' ? .5 : -.5)));
        else if (a.startsWith('load')) load(schedule[a.slice(4)], a.slice(4));
        else if (a.startsWith('remove')) {
          const key = a.slice(6);
          if (key <= battleDate() || !confirm('Remove ' + key + ' from the schedule?')) return;
          delete schedule[key]; if (date === key) date = ''; change(); save();
        } else if (pending) { msg('Generate to apply changes first.'); return; }
        else if (a === 'A' || a === 'B') { play(asSide(draft, a)); return; }
        else if (a === 'open' || a === 'save') {
          const copy = structuredClone(draft);
          copy.id = savedId || makeId(); savedId = copy.id;
          const i = library.levels.findIndex(l => l.id === copy.id);
          if (i < 0) library.levels.push(copy); else library.levels[i] = copy;
          change(); if (a === 'open') { open(copy); return; } save();
        } else {
          const key = a === 'update' ? date : a.slice(3);
          if (key <= battleDate()) { msg('This date is locked.'); return; }
          const thumb = document.createElement('canvas');
          thumb.width = 80; thumb.height = 60;
          thumb.getContext('2d')!.drawImage(image!, 0, 0, 80, 60);
          const snapshot = structuredClone(draft);
          snapshot.daily!.thumbnail = thumb.toDataURL('image/jpeg', .75);
          library.schedule = schedule; schedule[key] = snapshot; date = key; change(); save();
        }
        mount(host);
      } catch (err) { msg(String(err)); }
    };
  }
  function load(l: Level, key: string) {
    draft = structuredClone(l); date = key; savedId = key ? '' : l.id; image = undefined; zoom = 1; pending = false;
    const { vehicles, strength, weapons, style, piece } = l.daily!;
    c = {
      seed: l.seed, size: l.width, terrain: l.terrain, biome: l.biome!, a: total(group('A')), b: total(group('B')), vehicles, strength, weapons, style, piece,
      density: Math.round((l.cover?.density ?? 0) * 100), hills: Math.round((l.cover?.hills ?? .25) * 100)
    };
  }
  return (host: HTMLElement) => {
    try {
      draft ??= generate(c, defaults);
      mount(host);
    } catch (error) {
      host.textContent = String(error);
    }
  };
}

function preview(level: Level, defaults: TuningDefaults) {
  const canvas = document.createElement('canvas');
  canvas.width = 960; canvas.height = 720;
  const ctx = canvas.getContext('2d')!;
  const pixels = levelMapPixels(level, 960, 720, { defaults, biomeColors: true });
  const frame = ctx.createImageData(960, 720);
  frame.data.set(pixels.data); ctx.putImageData(frame, 0, 0);
  for (const side of sides) {
    const tint = side === 'A' ? '#d8ff65' : '#ff8069';
    ctx.strokeStyle = '#241728'; ctx.lineWidth = 2;
    for (const v of level.emptyVehicles ?? []) {
      if (!v.id.startsWith(side)) continue;
      const x = 960 * (.5 + v.x / level.width), y = 720 * (.5 + v.z / level.length);
      ctx.fillStyle = '#30293b'; ctx.fillRect(x - 9, y - 12, 18, 24);
      ctx.fillStyle = tint; ctx.fillRect(x - 5, y - 8, 10, 16);
    }
    const groups = side === 'A' ? level.daily!.friendly : level.groups;
    for (const g of groups) {
      const x = g.position.x * 9.6, y = g.position.z * 7.2, cols = Math.ceil(Math.sqrt(g.count)), gap = Math.min(10, 92 / cols);
      for (let j = 0; j < g.count; j++) {
        const a = x + (j % cols - cols / 2) * gap, b = y + (Math.floor(j / cols) - cols / 2) * gap * .8;
        ctx.fillStyle = tint; ctx.beginPath(); ctx.arc(a, b, gap * .42, 0, 2 * Math.PI); ctx.fill(); ctx.stroke();
      }
    }
    if (groups.length) {
      const x = Math.max(24, Math.min(...groups.map(g => g.position.x)) * 9.6 - 58), y = groups[0].position.z * 7.2 + 47;
      ctx.save(); ctx.translate(0, Math.max(0, 70 - y));
      ctx.fillStyle = tint; ctx.fillRect(x - 18, y - 68, 36, 29); ctx.strokeRect(x - 18, y - 68, 36, 29);
      ctx.fillStyle = '#241728'; ctx.font = 'bold 22px Segoe UI'; ctx.fillText(side, x - 8, y - 46); ctx.restore();
    }
  }
  return canvas;
}
