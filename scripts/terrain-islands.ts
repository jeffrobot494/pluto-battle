// Measures walkable ground cut off from the main (deployment) region across archetypes and seeds.
// Usage: node --experimental-strip-types --no-warnings scripts/terrain-islands.ts [seedsPerArchetype] [minCells]
import { prepareTerrain } from '../src/navigation.ts';
import { DEFAULT_TUNING } from '../src/tuning.ts';
import { ARCHETYPES } from '../src/terrain-archetypes.ts';

const seeds = Number(process.argv[2] ?? 12), minCells = Number(process.argv[3] ?? 6);
let totalMaps = 0, mapsWithIslands = 0, totalMs = 0;
for (const a of ARCHETYPES) {
  let maps = 0, withIslands = 0, islands = 0, islandCells = 0, walkCells = 0, repairs = 0, ms = 0, worst = '';
  for (let s = 0; s < seeds; s++) {
    const seed = 1 + s * 7907, t0 = performance.now();
    const { terrain, navigation: nav } = prepareTerrain(DEFAULT_TUNING, seed, a.id);
    ms += performance.now() - t0; repairs += terrain.repairs;
    const main = nav.regions[nav.nodeAt(0, DEFAULT_TUNING.frontline)], sizes = new Map<number, number>();
    for (let n = 0; n < nav.walkable.length; n++) if (nav.walkable[n]) { walkCells++; const r = nav.regions[n]; if (r !== main) sizes.set(r, (sizes.get(r) ?? 0) + 1); }
    const big = [...sizes.values()].filter(v => v >= minCells);
    maps++; if (big.length) { withIslands++; if (!worst) worst = `seed ${seed}: ${big.sort((x, y) => y - x).slice(0, 4).join(',')}`; }
    islands += big.length; islandCells += big.reduce((x, y) => x + y, 0);
  }
  totalMaps += maps; mapsWithIslands += withIslands; totalMs += ms;
  console.log(`${a.id.padEnd(11)} maps ${withIslands}/${maps} with islands, ${islands} islands, ${(100 * islandCells / walkCells).toFixed(1)}% walkable cut off, repairs/map ${(repairs / maps).toFixed(1)}, ${(ms / maps).toFixed(0)}ms/map  ${worst}`);
}
console.log(`TOTAL ${mapsWithIslands}/${totalMaps} maps with islands >= ${minCells} cells, ${(totalMs / totalMaps).toFixed(0)}ms/map`);
