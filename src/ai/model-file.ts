/** Node-only weight loading (kept apart from model.ts so the browser bundle has no fs import). */
import { readFile } from 'node:fs/promises';
import { parseModel, withSkills, type Model, type SkillFile, type WeightFile } from './model.ts';

/** Reads a JSON file, tolerating the byte-order mark Windows editors and PowerShell add. */
export async function readJson(path: string): Promise<unknown> {
  const text = await readFile(path, 'utf8');
  return JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
}

/** Loads a weight file, optionally with skills attached (paths, or bare names looked up in ai/skills/). */
export async function loadModel(path: string, skills: string[] = []): Promise<Model> {
  const base = await readJson(path) as WeightFile;
  const files = await Promise.all(skills.map(s => readJson(/[\\/.]/.test(s) ? s : `ai/skills/${s}.json`) as Promise<SkillFile>));
  return parseModel(withSkills(base, files), path.replace(/\\/g, '/'));
}
