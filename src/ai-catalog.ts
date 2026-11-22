/**
 * The soldier AI models and weapon skills bundled with the game (ai/weights, ai/skills), with a short tag per model so
 * people can tell them apart. Browser only: the files are bundled at build time.
 */
import { parseModel, withSkills, type Model, type SkillFile, type WeightFile } from './ai/model.ts';

const weightFiles = import.meta.glob('../ai/weights/*.json', { eager: true, import: 'default' }) as Record<string, WeightFile>;
const skillFiles = import.meta.glob('../ai/skills/*.json', { eager: true, import: 'default' }) as Record<string, SkillFile>;
const fileName = (path: string) => path.split('/').pop()!.replace(/\.json$/, '');

/** Every weight file in ai/weights, keyed by file name (e.g. "v2"), in version order. */
export const WEIGHTS: ReadonlyMap<string, Model> = new Map(Object.entries(weightFiles)
  .map(([path, file]) => { const name = fileName(path); return [name, parseModel(file, `ai/weights/${name}.json`)] as const; })
  .sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true })));

/** Every weapon skill in ai/skills. A model "with skills" carries all of them. */
export const SKILLS: readonly SkillFile[] = Object.values(skillFiles);

/** What each model is like, in a few words. Kept here rather than in the weight files, so their hashes never change. */
export const MODEL_TAGS: Readonly<Record<string, string>> = {
  v4: 'wounded fall back',
  v5: 'disciplined army, mixed squads',
  v6: 'disciplined army',
  v7: 'cover fighter',
};
// v1-v3 were retired to ai/weights/retired/ (not bundled): v4 plays the "intelligent but uncoordinated" tier better.

/** "v4 – wounded fall back", or just the name for an untagged model. */
export const modelLabel = (name: string) => MODEL_TAGS[name] ? `${name} – ${MODEL_TAGS[name]}` : name;

const skilled = new Map<string, Model>();
/** The named model, with every weapon skill attached when `skills` is set; null for an unknown name. */
export function aiModel(name: string, skills: boolean): Model | null {
  const base = WEIGHTS.get(name);
  if (!base || !skills || !SKILLS.length) return base ?? null;
  let model = skilled.get(name);
  if (!model) skilled.set(name, model = parseModel(withSkills(base.file, [...SKILLS]), base.path));
  return model;
}
