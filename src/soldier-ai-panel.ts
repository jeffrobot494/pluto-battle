import type { Model } from './ai/model.ts';
import { WEIGHTS, aiModel, modelLabel } from './ai-catalog.ts';
import { readSetting, writeSetting } from './settings-store.ts';
import type { TuningPage } from './tuning-panel.ts';

/** Per side: a weight file name from ai/weights (null = the game's built-in soldier behaviour), and weapon skills on/off. */
export interface SoldierAiChoice { models: [string | null, string | null]; skills: [boolean, boolean] }
export const SOLDIER_AI_KEY = 'pluto-battle-soldier-ai-v1';
export const SOLDIER_SKILLS_KEY = 'pluto-battle-soldier-skills-v1';
const teams = ['Plutonians', 'Sectoids'];

const copy = (c: SoldierAiChoice): SoldierAiChoice => ({ models: [...c.models], skills: [...c.skills] });
const same = (a: SoldierAiChoice, b: SoldierAiChoice) => a.models[0] === b.models[0] && a.models[1] === b.models[1] && a.skills[0] === b.skills[0] && a.skills[1] === b.skills[1];
export const builtInAi = (): SoldierAiChoice => ({ models: [null, null], skills: [false, false] });
export function loadSoldierAi(): SoldierAiChoice {
  const choice = builtInAi();
  try {
    const v = JSON.parse(readSetting(SOLDIER_AI_KEY) ?? 'null');
    if (Array.isArray(v) && v.length === 2) choice.models = v.map(n => (typeof n === 'string' && WEIGHTS.has(n) ? n : null)) as SoldierAiChoice['models'];
    const s = JSON.parse(readSetting(SOLDIER_SKILLS_KEY) ?? 'null');
    if (Array.isArray(s) && s.length === 2) choice.skills = s.map(on => on === true) as SoldierAiChoice['skills'];
  } catch { /* fall through to defaults */ }
  return choice;
}
/** The models to install: skills only count on a side that runs a model. */
export const modelsOf = (choice: SoldierAiChoice) => choice.models.map((n, side) => (n ? aiModel(n, choice.skills[side]) : null)) as [Model | null, Model | null];
export const skillsOf = (choice: SoldierAiChoice) => choice.skills.map((on, side) => on && !!choice.models[side]) as [boolean, boolean];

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
    this.values = copy(values); this.active = copy(values);
    const options = `<option value="">Built-in (legacy)</option>${[...WEIGHTS].map(([name, m]) => `<option value="${name}">${modelLabel(name)} · ${m.hash.slice(0, 8)}</option>`).join('')}`;
    const restart = '<span class="tuning-restart" title="Applies when a new battle starts" aria-label="applies on new battle">↻</span>';
    this.content = document.createElement('div');
    this.content.className = 'soldier-ai-page';
    this.content.innerHTML = `
      <p class="tuning-page-note">Developer setting. Choose who controls each side's soldiers on foot: the game's built-in behaviour, or a trained model from <code>ai/weights</code>. Trucks and turrets are unchanged.</p>
      ${teams.map((team, n) => `<div class="tuning-control soldier-ai-control" data-search-row="soldier ai model weights controller legacy ${team.toLowerCase()}">
        <label for="soldier-ai-${n}">${team}${restart}</label>
        <select id="soldier-ai-${n}" data-side="${n}">${options}</select>
      </div>
      <div class="tuning-control soldier-ai-control" data-search-row="soldier ai weapon skills sniper rocket ${team.toLowerCase()}">
        <label for="soldier-skills-${n}">${team}: weapon skills${restart}</label>
        <input id="soldier-skills-${n}" type="checkbox" data-skills="${n}"/>
      </div>`).join('')}
      <p class="tuning-page-note">Weapon skills (<code>ai/skills</code>): each soldier uses the skill for every weapon it carries, such as keeping its distance with a sniper rifle or saving its rocket for a crowd. Models only; the built-in behaviour has no skills.</p>
      <p class="tuning-page-note">Models decide five times a second and score every option for danger and kill chance; open a scenario replay to inspect their decisions. Applies when a new battle starts and is saved in replays.</p>`;
    for (const select of this.content.querySelectorAll<HTMLSelectElement>('select[data-side]')) select.addEventListener('change', () => {
      this.values.models[Number(select.dataset.side)] = select.value || null;
      this.save();
    });
    for (const box of this.content.querySelectorAll<HTMLInputElement>('input[data-skills]')) box.addEventListener('change', () => {
      this.values.skills[Number(box.dataset.skills)] = box.checked;
      this.save();
    });
    this.refresh();
  }

  get choice(): SoldierAiChoice { return copy(this.values); }
  error() { return null; }
  pending() { return !same(this.values, this.active); }
  changed() { return !same(this.values, builtInAi()); }
  reset() { this.values = builtInAi(); this.save(); }
  /** `active` is what the running battle uses. */
  sync(active: SoldierAiChoice) { this.active = copy(active); this.refresh(); }
  private save() {
    writeSetting(SOLDIER_AI_KEY, JSON.stringify(this.values.models));
    writeSetting(SOLDIER_SKILLS_KEY, JSON.stringify(this.values.skills));
    this.refresh();
  }
  private refresh() {
    for (const select of this.content.querySelectorAll<HTMLSelectElement>('select[data-side]')) {
      const n = Number(select.dataset.side);
      select.value = this.values.models[n] ?? '';
      select.closest('.tuning-control')!.classList.toggle('changed', this.values.models[n] !== this.active.models[n]);
    }
    for (const box of this.content.querySelectorAll<HTMLInputElement>('input[data-skills]')) {
      const n = Number(box.dataset.skills);
      box.checked = this.values.skills[n];
      box.disabled = !this.values.models[n];
      box.title = box.disabled ? 'Pick a model for this side: the built-in behaviour has no weapon skills.' : '';
      box.closest('.tuning-control')!.classList.toggle('changed', this.values.skills[n] !== this.active.skills[n]);
    }
    this.onChange();
  }
}
