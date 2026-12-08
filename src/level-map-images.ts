import maps from '../content/level-maps.json';
import { publicUrl, safe } from './campaign-views.ts';

/** Level id → its overhead map PNG under public/, written by scripts/level-maps.ts whenever the levels change. */
const LEVEL_MAPS: Record<string, string> = maps;

/** The mission select screen's battlefield thumbnail; empty when the level has no saved map yet. */
export function levelMapImage(level: { id: string; name: string }) {
  const file = LEVEL_MAPS[level.id];
  if (!file || !/^level-maps\/[\w-]{1,120}\.png$/.test(file)) return '';
  return `<img class="mission-map" src="${safe(publicUrl(file))}" alt="${safe(level.name)} battlefield, viewed from above" decoding="async">`;
}
