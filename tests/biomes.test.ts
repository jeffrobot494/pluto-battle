import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseLibrary } from '../src/content.ts';
import { levelTerrain } from '../src/mission.ts';
import { ARCHETYPE_BIOME, BIOMES, CRATER_SMOKE, biomeById, levelBiome } from '../src/biomes.ts';
import { archetypeById } from '../src/terrain-archetypes.ts';
import { playerMission } from '../src/campaign.ts';
import { BattleSimulation } from '../src/simulation.ts';
import { CONFIG } from '../src/config.ts';
import { BIOME_COVER_KINDS } from '../src/cover.ts';

const LIBRARY = parseLibrary(readFileSync(new URL('../content/library.json', import.meta.url), 'utf8'));

test('the jungle level gets its palette and scatters trees and mushrooms that work as cover', () => {
  const level = LIBRARY.levels.find(l => l.biome === 'jungle');
  assert.ok(level, 'some level uses the jungle biome');
  const { terrain } = levelTerrain(level);
  assert.equal(terrain.biome, 'jungle');
  assert.equal(terrain.palette, biomeById('jungle')!.palette);
  for (const kind of new Set(biomeById('jungle')!.cover)) {
    const props = terrain.cover.objects.filter(o => o.kind === kind);
    assert.ok(props.length > 0, `${kind} placed`);
    assert.ok(props.some(o => terrain.cover.anchors.some(a => a.object === o.id)), `${kind} has cover positions`);
  }
});

test('levels without a biome keep their archetype palette and take their archetype biome', () => {
  for (const level of LIBRARY.levels.filter(l => l.biome !== 'jungle').slice(0, 3).map(l => ({ ...l, biome: undefined }))) {
    const { terrain } = levelTerrain(level), biome = levelBiome(level);
    assert.notEqual(biome.id, 'jungle');
    assert.equal(terrain.biome, biome.id);
    assert.equal(biome.palette, undefined, 'original biomes keep the archetype palette');
    assert.ok(terrain.cover.objects.every(o => !(BIOME_COVER_KINDS as readonly string[]).includes(o.kind) || (biome.cover as readonly string[]).includes(o.kind)));
  }
  assert.ok(BIOMES.some(b => b.id === 'jungle'));
});

test('a smoking crater puffs Smoke Screen smoke over itself on its biome timer', () => {
  const sim = new BattleSimulation(0);
  sim.tuning.speed = 0;
  sim.terrain.cover.add({ id: 1, kind: 'smoking-crater', style: 'human', x: 0, z: 0, angle: 0, version: 1 });
  const inside = sim.byId.get(sim.spawn(0, 0, 0)!)!, outside = sim.byId.get(sim.spawn(1, 12, 0)!)!;
  for (const i of [inside, outside]) { sim.nextFire[i] = 1e9; sim.nextSearch[i] = 1e9; }
  const run = (seconds: number) => { for (let n = Math.round(seconds / CONFIG.step); n > 0; n--) sim.step(); };
  run(CRATER_SMOKE.first - 1);
  assert.equal(sim.abilities.smoked[inside], 0, 'clear before the first puff');
  run(2);
  assert.equal(sim.abilities.smoked[inside], 1, 'smoke covers the crater');
  assert.equal(sim.abilities.smoked[outside], 0, 'and only the crater');
  run(CRATER_SMOKE.lasts);
  assert.equal(sim.abilities.smoked[inside], 0, 'the smoke clears');
  run(CRATER_SMOKE.every - CRATER_SMOKE.lasts);
  assert.equal(sim.abilities.smoked[inside], 1, 'and comes back next period');
});

test('every campaign level gets its biome props, with cover positions', () => {
  const seen = new Map<string, number>();
  for (const level of LIBRARY.levels) {
    const { terrain } = levelTerrain(level), biome = levelBiome(level);
    const props = terrain.cover.objects.filter(o => (biome.cover as readonly string[]).includes(o.kind));
    assert.ok(props.length > 0, `${level.name} (${biome.id}) has biome props`);
    assert.ok(props.some(o => terrain.cover.anchors.some(a => a.object === o.id)), `${level.name} biome props give cover`);
    for (const o of props) seen.set(o.kind, (seen.get(o.kind) ?? 0) + 1);
  }
  if (process.env.BIOME_COUNTS) console.log(Object.fromEntries(seen));
});

test('a biome chosen for a level brings its colours to any terrain shape; matching terrain keeps its own', () => {
  const base = { ...LIBRARY.levels.find(l => l.terrain === 'canyon')!, appearance: undefined };
  assert.equal(levelTerrain({ ...base, biome: 'snow' }).terrain.palette, archetypeById('ice')!.palette);
  assert.equal(levelTerrain({ ...base, terrain: 'mesas', biome: 'canyon' }).terrain.palette, archetypeById('mesas')!.palette);
  assert.equal(levelTerrain({ ...base, terrain: 'ice', biome: 'blasted' }).terrain.palette, archetypeById('craters')!.palette);
});

test('levels with a biome ignore the campaign colours; other levels still take them', () => {
  const campaign = LIBRARY.campaigns.find(c => c.appearance)!;
  const level = { ...LIBRARY.levels.find(l => campaign.levels.includes(l.id))!, biome: undefined, appearance: undefined };
  assert.deepEqual(playerMission(level, campaign).appearance, campaign.appearance);
  assert.equal(playerMission({ ...level, biome: 'snow' }, campaign).appearance, undefined);
});

test('every shipped level names a biome; one matching its landform keeps the landform palette', () => {
  for (const level of LIBRARY.levels) {
    assert.ok(biomeById(level.biome), `${level.name} names a biome`);
    if (level.biome === ARCHETYPE_BIOME[level.terrain]) assert.equal(levelTerrain({ ...level, appearance: undefined }).terrain.palette, archetypeById(level.terrain)!.palette, level.name);
  }
});

test('Zenobia Landing is green countryside: its palette, a dome village with trees, only crates and barricades shared', () => {
  const level = LIBRARY.levels.find(l => l.name === 'Zenobia Landing')!, biome = biomeById('countryside')!;
  assert.equal(level.biome, 'countryside');
  assert.equal(level.appearance, undefined, 'hand-set colours would hide the biome palette');
  const { terrain } = levelTerrain(level);
  assert.equal(terrain.palette, biome.palette);
  for (const kind of ['dome-house', 'dome-hut', 'meadow-tree'] as const) {
    const props = terrain.cover.objects.filter(o => o.kind === kind);
    assert.ok(props.length > 0, `${kind} placed`);
    assert.ok(props.some(o => terrain.cover.anchors.some(a => a.object === o.id)), `${kind} gives cover`);
  }
  const allowed = new Set<string>([...biome.cover, ...biome.sharedCover!]);
  assert.ok(terrain.cover.objects.every(o => allowed.has(o.kind)), 'no wrecks, walls or spires in the village');
});
