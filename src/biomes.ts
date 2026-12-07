import type { BiomeCoverKind } from './cover.ts';
import type { TerrainPalette } from './terrain-archetypes.ts';

/**
 * Biome config: the one place a battlefield's look is chosen. A level names its biome (`Level.biome`); without one
 * it takes the biome its terrain archetype belongs to (`ARCHETYPE_BIOME`). Everything here is read automatically by
 * any level set to the biome: palette (ground, rocks, sky, fog, lights), extra procedural cover kinds and the enemy look.
 */
export interface EnemyLook {
  /** Capsule tint of the enemy team (team 1). */
  body: string;
  /** Bright visor, so enemies read at a glance. */
  visor: string;
  /** Long clawed hands wrapped round the rifle (visual only). */
  claws?: string;
}
export interface Biome {
  id: string; name: string;
  /** Replaces the terrain archetype's palette. Absent: the archetype's own palette is kept. */
  palette?: TerrainPalette;
  /** Cover kinds scattered alongside the shared kinds (cover.ts COVER_KINDS). Listing a kind twice doubles its share. */
  cover: readonly BiomeCoverKind[];
  /** Absent: the default enemy look (soldier-model.ts). */
  enemy?: EnemyLook;
}

const jungle: Biome = {
  id: 'jungle', name: 'Green jungle',
  palette: {
    low: '#24402c', high: '#557f3c', cliff: '#2e4a36', ramp: '#638c47', rocks: ['#33523c', '#3f6146', '#2a4331', '#4c6e4d'],
    sky: '#7aa38c', hemiSky: '#dcf7cf', hemiGround: '#1d3324', sun: '#f1ffd2', sunIntensity: 3, skirt: '#1b2f22', backdrop: '#2f5539', strata: 0.3,
  },
  cover: ['alien-tree', 'alien-tree', 'mushrooms', 'mushrooms'],
  // Crimson-magenta is green's complement: it stands out on the jungle floor and is far from the player's near-black.
  enemy: { body: '#b4416a', visor: '#ffe23d', claws: '#eadcb8' },
};

/** The three existing biomes keep their archetype palettes; their props, enemy looks and skies plug in here. */
export const BIOMES: readonly Biome[] = [
  { id: 'blasted', name: 'Purple blasted land', cover: [] },
  { id: 'canyon', name: 'Red canyon', cover: [] },
  { id: 'snow', name: 'Snow', cover: [] },
  jungle,
];
export const biomeById = (id: string | undefined) => BIOMES.find(b => b.id === id);

/** Which biome each terrain archetype belongs to when a level names none. */
export const ARCHETYPE_BIOME: Readonly<Record<string, string>> = {
  canyon: 'canyon', mesas: 'canyon', badlands: 'canyon', valley: 'canyon', escarpment: 'canyon',
  ice: 'snow',
  terraces: 'blasted', craters: 'blasted', massif: 'blasted', blades: 'blasted', fortress: 'blasted',
};
export const levelBiome = (level: { terrain: string; biome?: string }) =>
  biomeById(level.biome) ?? biomeById(ARCHETYPE_BIOME[level.terrain]) ?? BIOMES[0];
