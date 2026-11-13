import { parseModel, type Model, type WeightFile } from './ai/model.ts';
import { readSetting, writeSetting } from './settings-store.ts';
import type { TuningPage } from './tuning-panel.ts';

/** Per side: a weight file name from ai/weights, or null for the game's built-in soldier behaviour. */
export type SoldierAiChoice = [string | null, string | null];
export const SOLDIER_AI_KEY = 'pluto-battle-soldier-ai-v1';
const teams = ['Plutonians', 'Sectoids'];

/** Every weight file in ai/weights, bundled at build time and keyed by file name (e.g. "v2"). */
const files = import.meta.glob('../ai/weights/*.json', { eager: true, import: 'default' }) as Record<string, WeightFile>;
export const WEIGHTS: ReadonlyMap<string, Model> = new Map(Object.entries(files)
  .map(([path, file]) => { const name = path.split('/').pop()!.replace(/\.json$/, ''); return [name, parseModel(file, `ai/weights/${name}.json`)] as const; })
  .sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true })));

const same = (a: SoldierAiChoice, b: SoldierAiChoice) => a[0] === b[0] && a[1] === b[1];
export function loadSoldierAi(): SoldierAiChoice {
  try {
    const v = JSON.parse(readSetting(SOLDIER_AI_KEY) ?? 'null');
    if (Array.isArray(v) && v.length === 2) return v.map(n => (typeof n === 'string' && WEIGHTS.has(n) ? n : null)) as SoldierAiChoice;
  } catch { /* fall through to defaults */ }
  return [null, null];
}
export const modelsOf = (choice: SoldierAiChoice) => choice.map(n => (n ? WEIGHTS.get(n) ?? null : null)) as [Model | null, Model | null];

/** Developer setting: which controller drives each side's infantry. Shown as the "Soldier AI" tab of the tuning panel. */
export class SoldierAiTab implements TuningPage {
  readonly id = 'soldier-ai';
  readonly label = 'Soldier AI';
  readonly short = 'AI';
  readonly content: HTMLElement;
  onChange = () => {};
  private values: SoldierAiChoice;
  private active: SoldierAiChoice;

  constructor(values: SoldierAiChoice) {
    this.values = [...values]; this.active = [...values];
    const options = `<option value="">Built-in (legacy)</option>${[...WEIGHTS].map(([name, m]) => `<option value="${name}">Model ${name} · ${m.hash.slice(0, 8)}</option>`).join('')}`;
    this.content = document.createElement('div');
    this.content.className = 'soldier-ai-page';
    this.content.innerHTML = `
      <p class="tuning-page-note">Developer setting. Choose who controls each side's soldiers on foot: the game's built-in behaviour, or a trained model from <code>ai/weights</code>. Trucks and turrets are unchanged.</p>
      ${teams.map((team, n) => `<div class="tuning-control soldier-ai-control" data-search-row="soldier ai model weights controller legacy ${team.toLowerCase()}">
        <label for="soldier-ai-${n}">${team}<span class="tuning-restart" title="Applies when a new battle starts" aria-label="applies on new battle">↻</span></label>
        <select id="soldier-ai-${n}" data-side="${n}">${options}</select>
      </div>`).join('')}
      <p class="tuning-page-note">Models decide five times a second and score every option for danger and kill chance; open a scenario replay to inspect their decisions. Applies when a new battle starts and is saved in replays.</p>`;
    for (const select of this.content.querySelectorAll<HTMLSelectElement>('select[data-side]')) select.addEventListener('change', () => {
      this.values[Number(select.dataset.side)] = select.value || null;
      writeSetting(SOLDIER_AI_KEY, JSON.stringify(this.values));
      this.refresh();
    });
    this.refresh();
  }

  get choice(): SoldierAiChoice { return [...this.values]; }
  error() { return null; }
  pending() { return !same(this.values, this.active); }
  changed() { return this.values[0] !== null || this.values[1] !== null; }
  reset() { this.values = [null, null]; writeSetting(SOLDIER_AI_KEY, JSON.stringify(this.values)); this.refresh(); }
  /** `active` is what the running battle uses. */
  sync(active: SoldierAiChoice) { this.active = [...active]; this.refresh(); }
  private refresh() {
    for (const select of this.content.querySelectorAll<HTMLSelectElement>('select[data-side]')) {
      const n = Number(select.dataset.side);
      select.value = this.values[n] ?? '';
      select.closest('.tuning-control')!.classList.toggle('changed', this.values[n] !== this.active[n]);
    }
    this.onChange();
  }
}
