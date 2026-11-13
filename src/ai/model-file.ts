/** Node-only weight loading (kept apart from model.ts so the browser bundle has no fs import). */
import { readFile } from 'node:fs/promises';
import { parseModel, type Model } from './model.ts';

export async function loadModel(path: string): Promise<Model> {
  return parseModel(JSON.parse(await readFile(path, 'utf8')), path.replace(/\\/g, '/'));
}
