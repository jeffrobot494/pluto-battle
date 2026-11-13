/** Node-only weight loading (kept apart from model.ts so the browser bundle has no fs import). */
import { readFile } from 'node:fs/promises';
import { parseModel, type Model } from './model.ts';

/** Reads a JSON file, tolerating the byte-order mark Windows editors and PowerShell add. */
export async function readJson(path: string): Promise<unknown> {
  const text = await readFile(path, 'utf8');
  return JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
}

export async function loadModel(path: string): Promise<Model> {
  return parseModel(await readJson(path), path.replace(/\\/g, '/'));
}
