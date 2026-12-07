import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseLibrary } from '../src/content.ts';
import { levelTerrain } from '../src/mission.ts';
import { BIOMES, biomeById, levelBiome } from '../src/biomes.ts';
import { BIOME_COVER_KINDS } from '../src/cover.ts';

const LIBRARY = parseLibrary(readFileSync(new URL('../content/library.json', import.meta.url), 'utf8'));

test('the jungle level gets its palette and scatters trees and mushrooms that work as cover', () => {
  const level = LIBRARY.levels.find(l => l.biome === 'jungle');
  assert.ok(level, 'some level uses the jungle biome');
  const { terrain } = levelTerrain(level);
  assert.equal(terrain.biome, 'jungle');
  assert.equal(terrain.palette, biomeById('jungle')!.palette);
  for (const kind of BIOME_COVER_KINDS) {
    const props = terrain.cover.objects.filter(o => o.kind === kind);
    assert.ok(props.length > 0, `${kind} placed`);
    assert.ok(props.some(o => terrain.cover.anchors.some(a => a.object === o.id)), `${kind} has cover positions`);
  }
});

test('levels without a biome keep their archetype palette and only shared cover', () => {
  for (const level of LIBRARY.levels.filter(l => !l.biome).slice(0, 3)) {
    const { terrain } = levelTerrain(level);
    assert.notEqual(levelBiome(level).id, 'jungle');
    assert.ok(terrain.cover.objects.every(o => !(BIOME_COVER_KINDS as readonly string[]).includes(o.kind)));
  }
  assert.ok(BIOMES.some(b => b.id === 'jungle'));
});
