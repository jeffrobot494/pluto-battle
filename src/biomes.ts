import type { BiomeCoverKind, CoverKind } from './cover.ts';
import { archetypeById, type TerrainPalette } from './terrain-archetypes.ts';
import type { EnemyShape } from './soldier-model.ts';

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
  /** Body shape (soldier-model.ts); absent = the standard capsule. */
  shape?: EnemyShape;
}
export interface Biome {
  id: string; name: string;
  /** Replaces the terrain archetype's palette. Absent: the archetype's own palette is kept. */
  palette?: TerrainPalette;
  /** Without `palette`: the archetype whose palette this biome brings to other terrain shapes (see levelPalette). */
  paletteFrom?: string;
  /** Cover kinds scattered alongside the shared kinds (cover.ts COVER_KINDS). Listing a kind twice doubles its share. */
  cover: readonly BiomeCoverKind[];
  /** Absent: the default enemy look (soldier-model.ts). */
  enemy?: EnemyLook;
  /** Most props of a kind one map gets. */
  maxPerKind?: Partial<Record<BiomeCoverKind, number>>;
  /** Background: a gradient from `top` (screen top) to `horizon`, and the fog colour distant ground fades into.
   * Absent: the palette's flat sky colour. */
  sky?: { top: string; horizon: string; fog: string };
  /** Smoking craters' timer; absent = CRATER_SMOKE. */
  craterSmoke?: CraterSmoke;
  /** Which shared cover kinds (cover.ts COVER_KINDS) the biome scatters with its own; absent = all of them. */
  sharedCover?: readonly CoverKind[];
  /** Render-only dressing outside the battlefield: 'meadow' = trees, bushes, a pond and domes (meadow-scenery.ts).
   * Absent: the terrain's own (Zenovia's sandy basin on canyon and fortress maps). */
  scenery?: SceneryKind;
}
/** Render-only dressing outside the battlefield (terrain-renderer.ts): 'meadow' (meadow-scenery.ts) or 'mining', the
 * sandy basin with a mining outpost's workings (sand-scenery.ts, mining-scenery.ts). */
export const SCENERY_KINDS = ['meadow', 'mining'] as const;
export type SceneryKind = typeof SCENERY_KINDS[number];
/**
 * Smoking craters puff the Smoke Screen ability's smoke over themselves: `lasts` seconds out of every `every`, the
 * first after `first` seconds; neighbouring craters are staggered by `stagger`. Smoke blocks sight and fire exactly
 * as the ability does.
 */
export interface CraterSmoke { every: number; lasts: number; radius: number; first: number; stagger: number }
export const CRATER_SMOKE: CraterSmoke = { every: 25, lasts: 8, radius: 4, first: 10, stagger: 7 };

const jungle: Biome = {
  id: 'jungle', name: 'Green jungle',
  palette: {
    low: '#24402c', high: '#557f3c', cliff: '#2e4a36', ramp: '#638c47', rocks: ['#33523c', '#3f6146', '#2a4331', '#4c6e4d'],
    sky: '#7aa38c', hemiSky: '#dcf7cf', hemiGround: '#1d3324', sun: '#f1ffd2', sunIntensity: 3, skirt: '#1b2f22', backdrop: '#2f5539', strata: 0.3,
  },
  cover: ['alien-tree', 'alien-tree', 'mushrooms', 'mushrooms'],
  // Crimson-magenta is green's complement: it stands out on the jungle floor and is far from the player's near-black.
  enemy: { body: '#b4416a', visor: '#ffe23d', claws: '#eadcb8' },
  // Deep canopy green above a humid, misty horizon.
  sky: { top: '#16302a', horizon: '#86ad96', fog: '#7aa38c' },
};

/** Zenobia IV, the peaceful world of the campaign preview: lime rolling grass, lavender rocks and a lilac sky, with
 * white dome houses, greenhouses, a watch post and broad-crowned trees. */
const countryside: Biome = {
  id: 'countryside', name: 'Green countryside',
  palette: {
    low: '#347510', high: '#74b512', cliff: '#8f7ab8', ramp: '#e0c088', rocks: ['#a88bcf', '#9478bd', '#bba0e0', '#8a70b0'],
    sky: '#b8aae6', hemiSky: '#f2f0dc', hemiGround: '#3a6414', sun: '#fff4dc', sunIntensity: 2.8, skirt: '#5a9c18', backdrop: '#6eae1c', strata: 0.12,
  },
  cover: ['dome-house', 'dome-house', 'dome-hut', 'dome-hut', 'dome-hut', 'meadow-tree', 'meadow-tree', 'meadow-tree', 'greenhouse', 'watch-post', 'meadow-rocks', 'meadow-rocks'],
  maxPerKind: { 'dome-house': 4, 'dome-hut': 5, greenhouse: 2, 'watch-post': 1 },
  // Only the shared kinds a peaceful village would have: crates and a few hasty barricades.
  sharedCover: ['cargo', 'barricade'],
  scenery: 'meadow',
  // Zenobians are cream like their domes, with a violet visor: bright on the grass and far from the player's black.
  enemy: { body: '#eee4cc', visor: '#a24dff' },
  // A soft lilac sky over a pale, hazy horizon.
  sky: { top: '#7f6fd6', horizon: '#ddd3f6', fog: '#cfc4ee' },
};

/** The three original biomes keep their terrain archetypes' palettes. */
export const BIOMES: readonly Biome[] = [
  { id: 'blasted', name: 'Purple blasted land', paletteFrom: 'craters', cover: ['smoking-crater', 'smoking-crater', 'smoking-crater', 'fungal-spires', 'dead-creature', 'dead-creature'], maxPerKind: { 'smoking-crater': 4, 'dead-creature': 3 }, craterSmoke: CRATER_SMOKE,
    // Mustard-gold is the complement of the lavender ground; a magenta visor and a head spike.
    enemy: { body: '#c99a2e', visor: '#ff3de8', shape: 'spiked' },
    // Bruised violet dusk over a smoky lilac horizon.
    sky: { top: '#2b1a3c', horizon: '#8f7896', fog: '#88728f' } },
  { id: 'canyon', name: 'Red canyon', paletteFrom: 'canyon', cover: ['crashed-ship', 'crashed-ship', 'crashed-ship', 'hoodoo', 'mining-rig', 'creature-bones', 'creature-bones'],
    // Deep teal against the red rock, with a hot amber visor; broader, stockier bodies.
    enemy: { body: '#23757c', visor: '#ffb21e', shape: 'stocky' },
    // Dust-red high sky fading to a hot, hazy horizon.
    sky: { top: '#5e2a2c', horizon: '#c9876e', fog: '#b98070' } },
  { id: 'snow', name: 'Snow', paletteFrom: 'ice', cover: ['radio-outpost', 'radio-outpost', 'ice-crystal', 'ice-lattice', 'ice-lattice'],
    // Burnt orange reads hard against white and pale blue; a cyan visor; boxy bodies.
    enemy: { body: '#c4481f', visor: '#36f0ff', shape: 'boxy' },
    // Cold steel-blue sky over a white, misty horizon.
    sky: { top: '#3f5b8c', horizon: '#c9d6e8', fog: '#b4c3d9' } },
  jungle,
  countryside,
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

/**
 * The palette to draw a level with in place of its archetype's own; undefined keeps the archetype's palette.
 * A biome with its own palette always uses it. A biome a level names explicitly brings its colours (`paletteFrom`)
 * to any terrain shape, so a snow level on canyon terrain is white; a terrain that already belongs to the biome keeps
 * its own palette, and levels without a biome are unchanged.
 */
export function levelPalette(level: { terrain: string; biome?: string }): TerrainPalette | undefined {
  const biome = levelBiome(level);
  if (biome.palette) return biome.palette;
  if (!biomeById(level.biome) || ARCHETYPE_BIOME[level.terrain] === biome.id || !biome.paletteFrom) return undefined;
  return archetypeById(biome.paletteFrom)?.palette;
}
