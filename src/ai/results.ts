/**
 * The model results library (ai/results/results.json): a fixed battery of army sweeps for every model in ai/weights,
 * kept up to date by scripts/ai-results.ts (and scripts/ai-watch.ts, which reruns it when a model or the code changes).
 * This file holds the battery, the stored types, and the summary of each model's behaviour that the results page and
 * ai/results/summary.md show. DOM-free and Node-free, so the page can import it.
 */
import type { WeaponName } from './scenario.ts';

/** Bump when the battery or what an entry records changes: every entry then reruns. */
export const BATTERY_VERSION = 3;
/** v3: run at the play tuning (health 20, rifle range 18); wounded below 40% health. */
export const BATTERY = { maps: 'tune', time: 90, seed: 201, wounded: 8, wallClock: 180, tuning: { health: 20, range: 18 } } as const;
/** A battle where fewer than this share of all soldiers died in 90 s is a stall: the sides never really fought. */
export const STALL_SHARE = 0.2;

export interface Condition { key: string; label: string; perTeam: number; weapons: WeaponName[]; every: number }
export const CONDITIONS: Condition[] = [
  { key: '30-rifles', label: '30 v 30, rifles', perTeam: 30, weapons: [], every: 1 },
  { key: '30-snipers', label: '30 v 30, 1 in 7 snipers', perTeam: 30, weapons: ['sniper'], every: 7 },
  { key: '100-rifles', label: '100 v 100, rifles', perTeam: 100, weapons: [], every: 1 },
  { key: '100-snipers', label: '100 v 100, 1 in 7 snipers', perTeam: 100, weapons: ['sniper'], every: 7 },
];

/** One matchup: `a` (a model name) against `b` (another model, 'legacy' for the built-in AI, or 'self' for a mirror). */
export interface Matchup { a: string; b: string }
/** Every model against the built-in AI, itself and each other model (each pair once). */
export function matchups(models: string[]): Matchup[] {
  const list: Matchup[] = [];
  for (const a of models) list.push({ a, b: 'legacy' }, { a, b: 'self' });
  models.forEach((a, n) => { for (const b of models.slice(n + 1)) list.push({ a, b }); });
  return list;
}
export const entryKey = (m: Matchup, condition: string) => `${m.a}~${m.b}~${condition}`;

/** One side's behaviour summed over an entry's battles. */
export interface SideSummary {
  dead: number; survivors: number; woundedSaved: number; woundedLost: number; hits: number;
  decisions: number; kinds: Record<string, number>;
  /** Means over the battles that made contact. */
  cohesion: number | null; advance: number | null; cohesionLater: number | null;
  /** Mean share of the guns in reach in the 20 s after contact: above 0.5 = it outgunned the enemy where it fought. */
  gunShare: number | null;
}
export interface Entry extends Matchup {
  condition: string; battery: number; codeKey: string; aHash: string; bHash: string; finishedAt: string; wallSeconds: number;
  runs: number; wins: number; losses: number; draws: number; stalls: number; timedOut: number;
  /** Mean seconds to the first hit, over battles with one. */
  firstContact: number | null; meanSeconds: number;
  sideA: SideSummary; sideB: SideSummary;
  /** label → digest, so a rerun can show it is the same fight. */
  digests: Record<string, string>;
}
export interface ResultsFile {
  format: 'pluto-ai-results'; battery: number;
  /** What the entries must match to be current: each model's hash and the code key. */
  current: { codeKey: string; models: Record<string, string> };
  status: { running: boolean; pid?: number; startedAt: string | null; updatedAt: string; pending: string[]; message: string };
  entries: Record<string, Entry>;
}

const hashOf = (file: ResultsFile, side: string, a: string) => side === 'legacy' ? 'legacy' : side === 'self' ? file.current.models[a] : file.current.models[side];
/** An entry is current when it was measured on today's battery, code and weights. */
export function isCurrent(file: ResultsFile, e: Entry) {
  return e.battery === BATTERY_VERSION && e.codeKey === file.current.codeKey && e.aHash === file.current.models[e.a] && e.bHash === hashOf(file, e.b, e.a);
}
/** The status a refresh is in: one that has not written for a minute has died. */
export const refreshRunning = (file: ResultsFile, now = Date.now()) => file.status.running && now - Date.parse(file.status.updatedAt) < 60_000;

// ---- Model profiles --------------------------------------------------------------------------------------------

/** One model's results from its own side of every matchup it played under one condition. */
export interface Record3 { wins: number; losses: number; draws: number }
export interface Profile {
  name: string; hash: string;
  /** Against the built-in AI: the common yardstick for every model. */
  legacy: { record: Record3; deathsPerBattle: number; woundedSavedShare: number | null; firstContact: number | null } | null;
  /** Its own mirror: does a battle between two copies actually happen? */
  mirror: { stalls: number; runs: number; deathsPerBattle: number } | null;
  /** Over all its battles (all opponents): how it fights. */
  style: { advance: number | null; cohesion: number | null; cohesionLater: number | null; kinds: Record<string, number>; decisions: number };
  /** Its share of guns in reach after contact: against the built-in AI, and against the other models. */
  guns: { legacy: number | null; models: number | null };
  /** Head-to-head against other models, all battles together. */
  versusModels: Record3;
  /** Plain-language traits, from comparing the models with each other. */
  traits: string[];
  /** Entries for this model that are missing or out of date. */
  missing: number;
}

const add = (r: Record3, w: number, l: number, d: number) => { r.wins += w; r.losses += l; r.draws += d; };
const mean = (xs: number[]) => xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;

/** Profiles for every model in `file.current.models`, from current entries under `condition`. */
export function profiles(file: ResultsFile, condition = '30-rifles'): Profile[] {
  const models = Object.keys(file.current.models).sort();
  const current = Object.values(file.entries).filter(e => e.condition === condition && isCurrent(file, e));
  const list: Profile[] = models.map(name => {
    const mine = current.filter(e => e.a === name || e.b === name);
    // This model's side and the other side of an entry.
    const sides = mine.map(e => e.a === name ? { e, me: e.sideA, them: e.sideB, w: e.wins, l: e.losses } : { e, me: e.sideB, them: e.sideA, w: e.losses, l: e.wins });
    const vsLegacy = sides.find(s => s.e.b === 'legacy' && s.e.a === name), mirror = sides.find(s => s.e.b === 'self' && s.e.a === name);
    const kinds: Record<string, number> = {};
    let decisions = 0;
    const advance: number[] = [], cohesion: number[] = [], later: number[] = [], gunsModels: number[] = [];
    for (const s of sides) {
      decisions += s.me.decisions;
      for (const [k, n] of Object.entries(s.me.kinds)) kinds[k] = (kinds[k] ?? 0) + n;
      if (s.me.advance !== null) advance.push(s.me.advance);
      if (s.me.cohesion !== null) cohesion.push(s.me.cohesion);
      if (s.me.cohesionLater != null) later.push(s.me.cohesionLater);
      if (s.e.b !== 'legacy' && s.e.b !== 'self' && s.me.gunShare != null) gunsModels.push(s.me.gunShare);
      // A mirror's other side is the same model; count it too.
      if (s.e.b === 'self') { if (s.them.advance !== null) advance.push(s.them.advance); if (s.them.cohesion !== null) cohesion.push(s.them.cohesion); if (s.them.cohesionLater != null) later.push(s.them.cohesionLater); }
    }
    const versusModels = { wins: 0, losses: 0, draws: 0 };
    for (const s of sides) if (s.e.b !== 'legacy' && s.e.b !== 'self') add(versusModels, s.w, s.l, s.e.draws);
    const expected = models.length + 1;
    return {
      name, hash: file.current.models[name],
      legacy: vsLegacy ? {
        record: { wins: vsLegacy.e.wins, losses: vsLegacy.e.losses, draws: vsLegacy.e.draws },
        deathsPerBattle: vsLegacy.me.dead / vsLegacy.e.runs,
        woundedSavedShare: vsLegacy.me.woundedSaved + vsLegacy.me.woundedLost ? vsLegacy.me.woundedSaved / (vsLegacy.me.woundedSaved + vsLegacy.me.woundedLost) : null,
        firstContact: vsLegacy.e.firstContact,
      } : null,
      mirror: mirror ? { stalls: mirror.e.stalls, runs: mirror.e.runs, deathsPerBattle: (mirror.me.dead + mirror.them.dead) / mirror.e.runs } : null,
      style: { advance: mean(advance), cohesion: mean(cohesion), cohesionLater: mean(later), kinds, decisions },
      guns: { legacy: vsLegacy?.me.gunShare ?? null, models: mean(gunsModels) },
      versusModels, traits: [], missing: Math.max(0, expected - sides.length),
    };
  });
  describe(list);
  return list;
}

const pct = (x: number) => `${Math.round(100 * x)}%`;
/** Traits: what stands out about each model next to the others. Thresholds keep near-ties out. */
function describe(list: Profile[]) {
  const rank = (get: (p: Profile) => number | null | undefined, gap: number, high: string, low: string, fmt: (v: number) => string) => {
    const have = list.filter(p => get(p) != null);
    if (have.length < 2) return;
    const sorted = [...have].sort((a, b) => get(b)! - get(a)!), top = sorted[0], bottom = sorted[sorted.length - 1];
    if (get(top)! - get(sorted[1])! >= gap) top.traits.push(`${high} (${fmt(get(top)!)})`);
    if (get(sorted[sorted.length - 2])! - get(bottom)! >= gap) bottom.traits.push(`${low} (${fmt(get(bottom)!)})`);
  };
  for (const p of list) {
    if (p.mirror && p.mirror.stalls / p.mirror.runs >= 0.5) p.traits.push(`Two of it barely fight: ${p.mirror.stalls} of ${p.mirror.runs} mirror battles stalled`);
    const v = p.versusModels, n = v.wins + v.losses + v.draws;
    if (n && v.wins / n >= 0.6) p.traits.push(`Beats the other models (${v.wins}-${v.losses}-${v.draws})`);
    else if (n && v.losses / n >= 0.6) p.traits.push(`Loses to the other models (${v.wins}-${v.losses}-${v.draws})`);
    else if (n && v.draws / n >= 0.5) p.traits.push(`Mostly draws with the other models (${v.wins}-${v.losses}-${v.draws})`);
  }
  rank(p => p.style.advance, 0.1, 'Pushes furthest forward before contact', 'Hangs back the most before contact', v => `${pct(v)} of the way to the middle`);
  rank(p => p.style.cohesion, 0.05, 'Arrives most bunched together', 'Arrives most strung out', v => `${pct(v)} within 5 u of its front`);
  rank(p => p.style.cohesionLater, 0.05, 'Stays most together once fighting', 'Strings out most once fighting', v => `${pct(v)} within 5 u of its front 10 s after contact`);
  rank(p => p.guns.models, 0.03, 'Brings the most guns to bear against other models', 'Brings the fewest guns to bear against other models', v => `${pct(v)} of the guns in reach`);
  rank(p => p.legacy?.deathsPerBattle, 1, 'Loses the most soldiers against the built-in AI', 'Loses the fewest soldiers against the built-in AI', v => `${v.toFixed(1)} per battle`);
  rank(p => p.legacy?.woundedSavedShare, 0.1, 'Saves the most wounded', 'Saves the fewest wounded', pct);
}

// ---- Text summary (ai/results/summary.md) ------------------------------------------------------------------------

/** One cell of the head-to-head grid, from `row`'s side: "9-5-2", "stall 16/16" for a mirror, or "" when not measured. */
export function cell(file: ResultsFile, row: string, col: string, condition: string): { text: string; current: boolean; score: number | null } {
  const e = file.entries[entryKey({ a: row, b: col }, condition)] ?? file.entries[entryKey({ a: col, b: row }, condition)];
  if (!e) return { text: '', current: false, score: null };
  const mine = e.a === row, w = mine ? e.wins : e.losses, l = mine ? e.losses : e.wins;
  const text = col === 'self' ? `${e.stalls}/${e.runs} stalled` : `${w}-${l}-${e.draws}`;
  return { text, current: isCurrent(file, e), score: col === 'self' ? null : (w - l) / e.runs };
}

export const KIND_ORDER = ['advance', 'cover', 'reposition', 'holdShoot', 'holdIdle', 'backAway', 'fallBack', 'toLine'];
export function mix(kinds: Record<string, number>, top = 4) {
  const total = Object.values(kinds).reduce((a, b) => a + b, 0);
  return Object.entries(kinds).sort((a, b) => b[1] - a[1]).slice(0, top).map(([k, n]) => `${k} ${Math.round(100 * n / total)}%`).join(', ');
}

export function summaryMarkdown(file: ResultsFile, tags: Record<string, string> = {}): string {
  const models = Object.keys(file.current.models).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const all = Object.values(file.entries), current = all.filter(e => isCurrent(file, e)).length;
  const out = [
    '# Model results (generated by scripts/ai-results.ts; do not edit)', '',
    `Battery v${BATTERY_VERSION}: every model against the built-in AI, itself and each other model, on the ${BATTERY.maps} maps from both sides (16 battles per cell), ${BATTERY.time} s limit.`,
    `Code key ${file.current.codeKey.slice(0, 12)}. ${current} of ${models.length * (models.length + 3) / 2 * CONDITIONS.length} cells current${refreshRunning(file) ? `; refresh running, ${file.status.pending.length} cells pending` : ''}.`,
    'Cells read from the row model\'s side: wins-losses-draws on survivors. "stalled" = battles where under 20% of soldiers died. Cells marked * are out of date.', '',
    '## Profiles (30 v 30, rifles)', '',
  ];
  for (const p of profiles(file)) {
    out.push(`### ${p.name}${tags[p.name] ? ` (${tags[p.name]})` : ''} ${p.hash.slice(0, 8)}`);
    if (p.missing) out.push(`- ${p.missing} matchups not measured yet`);
    for (const t of p.traits) out.push(`- ${t}`);
    if (p.legacy) out.push(`- vs built-in: ${p.legacy.record.wins}-${p.legacy.record.losses}-${p.legacy.record.draws}, ${p.legacy.deathsPerBattle.toFixed(1)} dead per battle, wounded saved ${p.legacy.woundedSavedShare === null ? '-' : Math.round(100 * p.legacy.woundedSavedShare) + '%'}, first contact ${p.legacy.firstContact ?? '-'} s`);
    if (p.mirror) out.push(`- mirror: ${p.mirror.stalls}/${p.mirror.runs} stalled, ${p.mirror.deathsPerBattle.toFixed(1)} dead per battle`);
    out.push(`- guns in reach after contact: ${p.guns.legacy === null ? '-' : Math.round(100 * p.guns.legacy) + '%'} vs built-in, ${p.guns.models === null ? '-' : Math.round(100 * p.guns.models) + '%'} vs other models`);
    out.push(`- style: advance at contact ${p.style.advance === null ? '-' : Math.round(100 * p.style.advance) + '%'}, cohesion ${p.style.cohesion === null ? '-' : Math.round(100 * p.style.cohesion) + '%'} at contact, ${p.style.cohesionLater === null ? '-' : Math.round(100 * p.style.cohesionLater) + '%'} 10 s later; decisions ${mix(p.style.kinds, 6)}`, '');
  }
  const cols = ['legacy', 'self', ...models];
  for (const c of CONDITIONS) {
    out.push(`## ${c.label}`, '', `| | ${cols.map(x => x === 'legacy' ? 'built-in' : x === 'self' ? 'mirror' : x).join(' | ')} |`, `|---|${cols.map(() => '---').join('|')}|`);
    for (const r of models) out.push(`| **${r}** | ${cols.map(col => { if (col === r) return ''; const x = cell(file, r, col, c.key); return x.text ? `${x.text}${x.current ? '' : '*'}` : '·'; }).join(' | ')} |`);
    out.push('');
  }
  return out.join('\n');
}
