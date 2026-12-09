import type { CoverPiece } from './cover.ts';

/**
 * Biome cover props (see biomes.ts for which biome scatters which). Each is built from the same tapered boxes as the
 * shared cover, so the pieces drive collision, cover anchors and the merged render alike. Solid pieces are cover;
 * thin trim, crowns, lights and flames are visual only. All are indestructible, like rock.
 */
export const BIOME_COVER_KINDS = [
  'alien-tree', 'mushrooms',
  'radio-outpost', 'ice-crystal', 'ice-lattice',
  'crashed-ship', 'hoodoo', 'mining-rig', 'creature-bones',
  'smoking-crater', 'fungal-spires', 'dead-creature',
  'dome-house', 'dome-hut', 'meadow-tree', 'greenhouse', 'watch-post', 'meadow-rocks',
  // Mining outpost (Epsilon IV): placed by the level's authored cover, not scattered by any biome.
  'mining-hall', 'prefab-hut', 'drill-rig', 'ore-hauler', 'ore-heap', 'mine-shaft',
] as const;
export type BiomeCoverKind = typeof BIOME_COVER_KINDS[number];
export const BIOME_COVER_NAMES: Record<BiomeCoverKind, string> = {
  'alien-tree': 'Alien tree', mushrooms: 'Mushroom cluster',
  'radio-outpost': 'Buried radio outpost', 'ice-crystal': 'Ice crystal', 'ice-lattice': 'Ice lattice',
  'crashed-ship': 'Crashed ship', hoodoo: 'Hoodoo', 'mining-rig': 'Mining rig', 'creature-bones': 'Creature bones',
  'smoking-crater': 'Smoking crater', 'fungal-spires': 'Fungal spires', 'dead-creature': 'Dead creature shell',
  'dome-house': 'Dome house', 'dome-hut': 'Dome hut', 'meadow-tree': 'Meadow tree', greenhouse: 'Greenhouse', 'watch-post': 'Watch post', 'meadow-rocks': 'Lavender rocks',
  'mining-hall': 'Mining hall', 'prefab-hut': 'Prefab hut', 'drill-rig': 'Drill rig', 'ore-hauler': 'Ore hauler truck', 'ore-heap': 'Ore heap', 'mine-shaft': 'Mine shaft',
};
export const isBiomeCoverKind = (kind: string): kind is BiomeCoverKind => (BIOME_COVER_KINDS as readonly string[]).includes(kind);

const TURN = Math.PI * 2;

export function biomeProp(kind: BiomeCoverKind, state: number, pieces: CoverPiece[]) {
  const add = (x: number, y: number, z: number, width: number, height: number, depth: number, color: string,
    taper = 1, angle = 0, solid = true, material: CoverPiece['material'] = 'stone') => {
    pieces.push({ x, y, z, width, height, depth, material, taper, angle, solid, reflective: false, color });
  };
  /** An octagonal frustum (inradius r at the base) from four boxes: their union is exactly the octagon. */
  const octagon = (x: number, y: number, z: number, r: number, height: number, color: string, taper = 1, solid = true,
    material: CoverPiece['material'] = 'stone', spin = 0) => {
    for (let k = 0; k < 4; k++) add(x, y, z, r * 2 * Math.tan(Math.PI / 8), height, r * 2, color, taper, spin + k * Math.PI / 4, solid, material);
  };
  /** Zenobian dome: a cream drum with a lime band under a faceted dome, a dark doorway in a porch facing local -z. */
  const dome = (r: number, antenna: boolean) => {
    const cream = '#ece5d3', shade = '#d9d0bb';
    octagon(0, 0, 0, r, 0.5 * r, cream, 0.98);
    octagon(0, 0.5 * r, 0, r * 0.98, 0.24 * r, '#8fd13a', 0.95);
    octagon(0, 0.74 * r, 0, r * 0.93, 0.34 * r, cream, 0.86);
    octagon(0, 1.08 * r, 0, r * 0.8, 0.27 * r, shade, 0.72);
    octagon(0, 1.35 * r, 0, r * 0.58, 0.18 * r, cream, 0.55);
    octagon(0, 1.53 * r, 0, r * 0.32, 0.07 * r, shade, 0.6, false);
    add(0, 0, -r * 0.92, r * 0.72, r * 0.62, r * 0.5, cream, 0.92);
    add(0, 0, -r * 1.17, r * 0.4, r * 0.45, 0.03, '#2c2a2b', 1, 0, false);
    if (antenna) {
      add(0, 1.6 * r, 0, 0.12, 0.75, 0.12, '#45434a', 1, 0, false, 'frame');
      add(0, 1.6 * r + 0.75, 0, 0.16, 0.16, 0.16, '#b8ff4a', 1, 0, false, 'accent');
      add(0, 1.6 * r + 0.91, 0, 0.1, 0.22, 0.1, '#45434a', 0.6, 0, false, 'frame');
    }
  };
  if (state === 2) { add(0, 0, 0, 1, 0.2, 1, '#3a3127', 0.6, 0.3, false); return pieces; }
  switch (kind) {
    case 'alien-tree': {
      // Buttress roots flare from a thick twisted trunk that opens into a goblet crown (wider at the top), with a
      // spike and glowing seed pods on its rim. Only the trunk and roots are solid; the crown sits above every soldier.
      for (let k = 0; k < 3; k++) add(0, 0, 0, 2.3, 0.6, 0.32, '#3b3226', 0.35, k * Math.PI / 3);
      add(0, 0, 0, 1.15, 2.2, 1.15, '#4a3c2d', 0.72, 0.4);
      add(0, 2.2, 0, 0.83, 0.9, 0.83, '#54432f', 0.85, 0.95, false);
      add(0, 3.05, 0, 0.75, 1, 0.75, '#2d6b3b', 3.1, 0.2, false);
      add(0, 4.05, 0, 2.35, 0.32, 2.35, '#4fa04c', 0.72, 0.2, false);
      add(0, 4.37, 0, 0.55, 1.1, 0.55, '#3b8644', 0.08, 0.6, false);
      for (let k = 0; k < 5; k++) {
        const a = k * TURN / 5 + 0.3;
        add(Math.cos(a) * 0.9, 4.33, Math.sin(a) * 0.9, 0.22, 0.24, 0.22, '#e4ff5c', 0.55, a, false, 'accent');
      }
      break;
    }
    case 'mushrooms':
      // Three mushrooms: pale stems under wide teal caps with glowing spots.
      for (const [x, z, stem, high, cap, spin] of [[-0.2, -0.15, 0.48, 1.3, 1.75, 0.2], [0.95, 0.45, 0.34, 0.85, 1.2, 0.9], [-0.95, 0.6, 0.24, 0.5, 0.8, 0.5]]) {
        add(x, 0, z, stem, high, stem, '#d6cfb4', 0.8, spin);
        add(x, high, z, cap, cap * 0.26, cap, '#2b9c94', 0.38, spin);
        add(x, high + cap * 0.26, z, cap * 0.32, 0.05, cap * 0.32, '#b9ff6a', 1, spin, false, 'accent');
      }
      break;
    case 'radio-outpost':
      // A prefab hut sunk to its windows in drifted snow, with a dish mast and a red beacon.
      add(0, 0, 0, 2.6, 1.15, 1.7, '#aeb9c6', 0.92);
      add(0, 1.15, 0, 2.3, 0.22, 1.45, '#5f6b7a', 0.85);
      add(0.3, 0.6, -0.87, 1.5, 0.16, 0.03, '#26303c', 1, 0, false);
      add(-0.2, 0, 0.95, 3.2, 0.8, 1.1, '#eef3fa', 0.45);
      add(1.6, 0, -0.1, 1.1, 0.6, 1.6, '#e6edf6', 0.4, 0.3);
      add(-0.9, 1.37, 0.1, 0.09, 2.3, 0.09, '#4d5764', 0.6, 0, false);
      add(-0.9, 2.55, 0.1, 0.75, 0.08, 0.75, '#d3dae2', 0.6, 0.5, false);
      add(-0.9, 3.67, 0.1, 0.14, 0.14, 0.14, '#ff3b2e', 1, 0, false, 'accent');
      break;
    case 'ice-crystal':
      // One huge shard with two smaller ones on a frozen mound, and a few glowing splinters.
      add(0, 0, 0, 1.9, 0.4, 1.6, '#d6e8f5', 0.7, 0.3);
      add(0, 0, 0, 1.05, 3.5, 1.05, '#8fd3f2', 0.06, Math.PI / 4);
      add(0.65, 0, 0.35, 0.65, 2.1, 0.65, '#a9e1fa', 0.05, 0.2);
      add(-0.6, 0, -0.3, 0.55, 1.6, 0.55, '#78c0e6', 0.05, 1.1);
      add(0.85, 0, -0.55, 0.22, 0.7, 0.22, '#c8f6ff', 0.1, 0.4, false, 'accent');
      add(-0.75, 0, 0.55, 0.18, 0.5, 0.18, '#c8f6ff', 0.1, 0.9, false, 'accent');
      break;
    case 'ice-lattice':
      // A natural formation that repeats one motif: pillars of stacked squares, each turned 45° from the one below,
      // on a checkerboard, with low stepped pyramids in the other squares. The centre pillar is the tallest.
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
        const x = i * 1.05, z = j * 1.05;
        if ((i + j) % 2 === 0) {
          const levels = i === 0 && j === 0 ? 6 : 4;
          for (let k = 0; k < levels; k++) add(x, k * 0.48, z, 0.9 * (1 - 0.12 * k), 0.48, 0.9 * (1 - 0.12 * k), k % 2 ? '#e2f1ff' : '#a9c9ec', 0.86, k % 2 ? Math.PI / 4 : 0);
        } else add(x, 0, z, 0.75, 0.6, 0.75, '#c3dcf5', 0.3, Math.PI / 4);
      }
      break;
    case 'crashed-ship':
      // A fighter nose-down in the sand: hull, cockpit hump, one wing buried and one jutting up, a scorched engine.
      add(0, 0, 0, 1.7, 1, 4.6, '#8a8d96', 0.8);
      add(0, 0, 2.6, 1.3, 0.75, 1, '#9fa3ab', 0.35);
      add(0, 1, -0.4, 0.9, 0.5, 1.6, '#5d6470', 0.7);
      add(0, 1.37, -0.15, 0.45, 0.06, 0.7, '#7fe0ff', 1, 0, false, 'accent');
      add(1.5, 0, -0.6, 2.2, 0.3, 1.3, '#6f737c', 0.6, 0.25);
      add(-1.25, 0, -0.9, 0.2, 1.9, 1.2, '#6f737c', 0.5, 0.15);
      add(0, 0.2, -2.6, 1.2, 0.7, 0.7, '#3a3230', 0.85);
      add(0, 0.38, -2.97, 0.6, 0.34, 0.04, '#ff8a2a', 1, 0, false, 'accent');
      add(-0.3, 0, 1.9, 2.6, 0.5, 1.7, '#bf8763', 0.4, 0.2);
      break;
    case 'hoodoo':
      // Two banded rock pillars with hard cap rocks on a talus skirt.
      add(0, 0, 0, 1.5, 0.5, 1.4, '#7a3b31', 0.8, 0.3);
      add(0, 0.5, 0, 1.05, 1.2, 1, '#a5634a', 0.75, 0.1);
      add(0, 1.7, 0, 0.8, 0.5, 0.8, '#c98b64', 1.2, 0.5);
      add(0, 2.2, 0, 0.95, 1, 0.9, '#94523d', 0.6, 0.9);
      add(0, 3.2, 0, 1.25, 0.35, 1.15, '#5b302c', 0.85, 0.3);
      add(1.25, 0, 0.7, 0.8, 1.6, 0.75, '#a5634a', 0.55, 0.6);
      add(1.25, 1.6, 0.7, 0.7, 0.25, 0.65, '#5b302c', 0.9, 0.2);
      break;
    case 'mining-rig':
      // An abandoned drill derrick on its platform, with an ore hopper and a tipped cart.
      add(0, 0, 0, 2.4, 0.5, 2, '#5c4a3a', 0.95);
      for (const [sx, sz] of [[-0.85, -0.7], [0.85, -0.7], [-0.85, 0.7], [0.85, 0.7]]) add(sx, 0.5, sz, 0.16, 2.6, 0.16, '#b08a2e');
      add(0, 3.1, 0, 1.9, 0.15, 0.16, '#b08a2e', 1, 0, false);
      add(0, 3.1, 0, 0.16, 0.15, 1.6, '#b08a2e', 1, 0, false);
      add(0, 1.8, 0, 1.9, 0.12, 0.16, '#8c6c22', 1, 0, false);
      add(0, 0.5, 0, 0.22, 3.2, 0.22, '#3c3f44', 1, 0, false);
      add(0, 3.3, 0, 0.16, 0.16, 0.16, '#ffb02a', 1, 0, false, 'accent');
      add(-1.65, 0, 0.2, 0.9, 1.4, 1.2, '#7d6a4f', 0.85, 0.1);
      add(1.55, 0, -0.4, 0.8, 0.6, 1.1, '#8a5a3a', 1.1, 0.2);
      break;
    case 'creature-bones':
      // A bleached ribcage half sunk in the sand: spine, five pairs of ribs and a horned skull.
      add(0, 0, -0.3, 2.1, 0.25, 3.2, '#bf8763', 0.5);
      add(0, 0, 0, 0.45, 0.35, 4.2, '#d9ccb0', 0.7);
      for (let k = 0; k < 5; k++) for (const side of [-1, 1]) add(side * 0.75, 0, -1.6 + k * 0.8, 0.22, 1.9 - Math.abs(k - 2) * 0.3, 0.28, '#ece2c9', 0.35, side * 0.15);
      add(0, 0, 2.5, 1, 0.75, 1.1, '#e4d8bd', 0.6);
      for (const side of [-1, 1]) add(side * 0.35, 0.6, 2.65, 0.12, 0.7, 0.12, '#f4ecd8', 0.2, 0, false);
      break;
    case 'smoking-crater': {
      // A ring of charred rim rocks round a glowing pit, with flames along the rim. The simulation puffs Smoke
      // Screen over it on the biome's timer (biomes.ts CRATER_SMOKE).
      const R = 1.7, rocks = 6;
      for (let k = 0; k < rocks; k++) {
        const a = k * TURN / rocks, c = Math.cos(a), s = Math.sin(a), b = a + Math.PI / rocks;
        add(c * R, 0, s * R, 1.05, 0.55, 0.65, k % 2 ? '#3a2a35' : '#2c2129', 0.55, -(a + Math.PI / 2));
        add(c * R, 0.35, s * R, 0.34, 0.9, 0.34, '#ff6a1a', 0.1, a, false, 'flame');
        add(Math.cos(b) * R, 0, Math.sin(b) * R, 0.26, 0.6, 0.26, '#ffcc33', 0.1, b, false, 'flame');
      }
      add(0, 0.01, 0, 2.3, 0.04, 2.3, '#5a1208', 1, 0, false, 'accent');
      add(0, 0.02, 0, 2.3, 0.04, 2.3, '#5a1208', 1, Math.PI / 4, false, 'accent');
      add(0, 0.03, 0, 1.2, 0.04, 1.2, '#ff4a12', 1, Math.PI / 8, false, 'accent');
      break;
    }
    case 'fungal-spires':
      // Three twisted spires of stacked, turning segments with glowing tips.
      for (const [x, z, k0] of [[0, 0, 1], [0.85, 0.3, 0.7], [-0.7, -0.45, 0.8]]) {
        for (let k = 0; k < 4; k++) add(x, k * 0.75 * k0, z, 0.75 * k0 * (1 - 0.18 * k), 0.8 * k0, 0.75 * k0 * (1 - 0.18 * k), k % 2 ? '#8a4a86' : '#6a3670', 0.7, k * 0.5 + x);
        add(x, 3 * k0, z, 0.24 * k0, 0.6 * k0, 0.24 * k0, '#ff7af0', 0.1, 0, false, 'accent');
      }
      break;
    case 'dead-creature':
      // The empty shell of something huge: a segmented carapace, its head, and legs splayed across the ground.
      for (let k = 0; k < 5; k++) add(0, 0, -2 + k, 3 - Math.abs(k - 2) * 0.5, 1.6 - Math.abs(k - 2) * 0.35, 1.05, k % 2 ? '#4d3a55' : '#5e4767', 0.55);
      add(0, 0, 3, 1.3, 0.9, 1, '#3f2f47', 0.5);
      add(0, 0.4, 3.52, 0.5, 0.18, 0.04, '#9dff6a', 1, 0, false, 'accent');
      for (let k = 0; k < 3; k++) for (const side of [-1, 1]) add(side * 2.2, 0, -1.2 + k * 1.2, 1.8, 0.28, 0.22, '#2f2433', 0.6, side * (0.3 - 0.25 * k));
      break;
    case 'dome-house':
      // The village's big dome, with an antenna and its green light; see the Zenobia campaign preview.
      dome(1.55, true);
      break;
    case 'dome-hut':
      dome(1.1, false);
      break;
    case 'meadow-tree': {
      // A forked brown trunk under a broad, flat-topped crown of chunky lime blobs. Trunk and root flare are solid;
      // the crown sits above every soldier.
      octagon(0, 0, 0, 0.5, 0.35, '#6b4a30', 0.65);
      octagon(0, 0, 0, 0.3, 1.6, '#7a5636', 0.7);
      for (const [x, z, spin] of [[0.35, 0.1, 0.3], [-0.3, -0.2, 1.1], [0, 0.32, 2]]) add(x, 1.35, z, 0.22, 0.95, 0.22, '#7a5636', 0.6, spin, false);
      const blob = (x: number, y: number, z: number, r: number, color: string, top: string) => {
        octagon(x, y, z, r * 0.6, r * 0.38, '#4f8a16', 1.6, false, 'stone', 0.2);
        octagon(x, y + r * 0.38, z, r * 0.96, r * 0.42, color, 0.55, false, 'stone', 0.2);
        octagon(x, y + r * 0.8, z, r * 0.53, r * 0.12, top, 0.5, false, 'stone', 0.2);
      };
      blob(0, 2.05, 0, 1.55, '#72b61a', '#88c926');
      blob(1.25, 1.85, 0.35, 1.05, '#69aa18', '#7fc022');
      blob(-1.15, 1.9, -0.4, 1.1, '#78bb1e', '#8ecf2a');
      blob(0.1, 1.95, -1.1, 0.9, '#66a618', '#7cbd22');
      break;
    }
    case 'greenhouse':
      // A low cream-walled growing house under a hipped roof of lime glass panels, ribbed in cream.
      add(0, 0, 0, 3, 0.65, 2, '#ece5d3', 0.97);
      add(0, 0.65, 0, 3.1, 0.95, 2.1, '#9ad83f', 0.28);
      add(0, 0.65, 0, 0.12, 0.98, 2.16, '#e2dac6', 0.1, 0, false);
      for (const x of [-0.75, 0.75]) add(x, 0.65, 0, 0.1, 0.78, 2.14, '#e2dac6', 0.12, 0, false);
      add(0, 0.12, -1.01, 0.6, 0.48, 0.03, '#2c2a2b', 1, 0, false);
      break;
    case 'watch-post':
      // The village's one defence: a tapered cream tower with a lime band and a dark lookout slit, a pillared lookout
      // under a wide pyramid roof, and an antenna with a green light.
      add(0, 0, 0, 2.1, 1.9, 2.1, '#ece5d3', 0.78);
      add(0, 1.9, 0, 1.66, 0.38, 1.66, '#8fd13a', 0.96);
      add(0, 1.3, -0.86, 0.9, 0.18, 0.04, '#2c2a2b', 1, 0, false);
      for (const [x, z] of [[-0.68, -0.68], [0.68, -0.68], [-0.68, 0.68], [0.68, 0.68]]) add(x, 2.28, z, 0.18, 0.85, 0.18, '#5b4632', 1, 0, false);
      add(0, 3.13, 0, 2.3, 0.18, 2.3, '#e2dac6', 0.95, 0, false);
      add(0, 3.31, 0, 2.2, 0.5, 2.2, '#ece5d3', 0.25, 0, false);
      add(0, 3.81, 0, 0.14, 0.9, 0.14, '#45434a', 1, 0, false, 'frame');
      add(0, 4.25, 0, 0.2, 0.2, 0.2, '#b8ff4a', 1, 0, false, 'accent');
      break;
    case 'meadow-rocks':
      // Low faceted lavender rocks in the grass: crouching cover.
      add(-0.55, 0, 0, 1.5, 0.78, 1.2, '#a88bcf', 0.55, 0.3);
      add(0.75, 0, 0.15, 1.15, 0.6, 1, '#9478bd', 0.5, -0.4);
      add(0.05, 0, -0.55, 0.8, 0.42, 0.7, '#bba0e0', 0.5, 0.9);
      break;
    // Mining outpost: charcoal prefab buildings with lime windows (the Epsilon IV preview art), yellow haul trucks.
    case 'mining-hall': {
      // A long hall on a slab under a hipped roof, a roof vent, an antenna mast with a lime band, a lime window strip
      // and a door on each long side, and a pipe stub out of one end.
      add(0, 0, 0, 5.8, 0.25, 3.9, '#3a3540', 0.97);
      add(0, 0.25, 0, 5.2, 2, 3.4, '#4b4652', 0.98);
      add(0, 2.25, 0, 5.5, 0.8, 3.7, '#38343f', 0.7);
      add(0.6, 3.05, 0, 1.6, 0.35, 1, '#2b2830', 0.8, 0, false);
      add(-1.5, 3.05, 0, 0.14, 2.1, 0.14, '#2b2830', 0.8, 0, false);
      add(-1.5, 4.1, 0, 0.26, 0.4, 0.26, '#b8ff1a', 1, 0, false, 'accent');
      add(-1.5, 5.15, 0, 0.12, 0.12, 0.12, '#b8ff1a', 1, 0, false, 'accent');
      for (const side of [-1, 1]) {
        for (const x of [0.3, 1.15, 2]) add(x, 1.2, side * 1.71, 0.65, 0.42, 0.06, '#b8ff1a', 1, 0, false, 'accent');
        add(-1.4, 0.25, side * 1.71, 0.95, 1.45, 0.06, '#1e1b22', 1, 0, false);
      }
      add(3.05, 0.55, 0.7, 0.9, 0.34, 0.34, '#2b2830', 1, 0, false);
      add(3.05, 0.55, -0.6, 0.9, 0.34, 0.34, '#2b2830', 1, 0, false);
      break;
    }
    case 'prefab-hut':
      // A small crew hut: hipped roof, one lime window and a door each side.
      add(0, 0, 0, 2.5, 0.2, 2.2, '#3a3540', 0.97);
      add(0, 0.2, 0, 2.2, 1.55, 1.9, '#4b4652', 0.98);
      add(0, 1.75, 0, 2.4, 0.6, 2.1, '#38343f', 0.66);
      for (const side of [-1, 1]) {
        add(0.45, 0.95, side * 0.96, 0.6, 0.38, 0.05, '#b8ff1a', 1, 0, false, 'accent');
        add(-0.5, 0.2, side * 0.96, 0.7, 1.15, 0.05, '#1e1b22', 1, 0, false);
      }
      break;
    case 'drill-rig':
      // The preview's mining arm: a tracked base and turret, a mast and boom reaching out, and a drill head with a
      // lime band driving its bit into the ground. Only the base is solid; the boom and drill stand clear above it.
      for (const side of [-1, 1]) add(-0.7, 0, side * 0.8, 2.7, 0.55, 0.55, '#1f1c21', 0.9);
      add(-0.7, 0.55, 0, 2.2, 0.9, 1.8, '#4b4652', 0.9);
      add(-0.7, 1.45, 0, 1.4, 0.8, 1.3, '#38343f', 0.85);
      add(-0.35, 2.25, 0, 0.5, 1.35, 0.5, '#4b4652', 1, 0, false);
      add(-0.35, 3.45, 0, 0.75, 0.6, 0.75, '#38343f', 1, 0, false);
      add(0.9, 3.55, 0, 2.3, 0.42, 0.42, '#4b4652', 1, 0, false);
      add(2.2, 3.2, 0, 0.75, 0.8, 0.75, '#38343f', 1, 0, false);
      add(2.2, 1.85, 0, 0.62, 1.35, 0.62, '#4b4652', 1, 0, false);
      add(2.2, 2.25, 0, 0.7, 0.36, 0.7, '#b8ff1a', 1, 0, false, 'accent');
      add(2.2, 0, 0, 0.2, 1.9, 0.2, '#8a8790', 0.4, 0, false);
      add(2.2, 0, 0, 1.2, 0.25, 1.2, '#7a4a3e', 0.45, 0.4, false);
      add(-2.15, 0.3, 0.35, 0.8, 0.28, 0.28, '#2b2830', 1, 0, false);
      break;
    case 'ore-hauler':
      // A yellow mining dump truck, nose to +z: four big tyres, the cab on one corner over the engine deck, and a
      // high bed heaped with ore.
      for (const sx of [-1, 1]) for (const sz of [-1.25, 1.35]) add(sx * 1.05, 0, sz, 0.55, 1.15, 1.15, '#1f1c21', 0.9);
      add(0, 0.4, 0, 1.6, 0.55, 3.9, '#2b2830');
      add(0, 0.95, 1.55, 2.2, 0.65, 0.95, '#c8962e', 0.95);
      add(-0.6, 1.6, 1.6, 0.85, 0.75, 0.8, '#d6a33a', 0.9);
      add(-0.6, 1.95, 2.01, 0.7, 0.3, 0.04, '#26303c', 1, 0, false);
      for (const sx of [-0.75, 0.75]) add(sx, 1.05, 2.04, 0.26, 0.16, 0.04, '#b8ff1a', 1, 0, false, 'accent');
      add(0, 0.95, -0.6, 2.3, 1.1, 2.9, '#c8962e', 1.06);
      add(0, 2.05, 1.05, 2.3, 0.1, 0.55, '#b0832a', 1, 0, false);
      add(0, 2.05, -0.6, 2, 0.5, 2.5, '#5d5566', 0.45, 0.2, false);
      add(0.3, 2.3, -0.9, 0.22, 0.2, 0.22, '#b8ff1a', 0.5, 0.5, false, 'accent');
      break;
    case 'ore-heap':
      // A heap of grey-violet ore by the dig, glinting lime where the seam shows.
      add(0, 0, 0, 3, 0.75, 2.3, '#5d5566', 0.5, 0.15);
      add(0.25, 0.7, 0.1, 1.5, 0.45, 1.1, '#6d6476', 0.45, 0.7);
      add(-1.05, 0, 0.75, 1.3, 0.5, 1, '#4c4554', 0.5, 1);
      for (const [x, y, z] of [[0.7, 0.45, -0.75], [-0.5, 0.55, -0.45], [0.2, 1.05, 0.2]]) add(x, y, z, 0.22, 0.2, 0.22, '#b8ff1a', 0.5, x, false, 'accent');
      break;
    case 'mine-shaft': {
      // The preview's dig: a black shaft (a flat solid disc, so soldiers walk round it but see and shoot across) in
      // stepped rings of spoil, a headframe with a hanging ore bucket standing in it, rim rocks for cover, and a
      // tracked drill rig on the +x rim whose boom reaches over the hole and drives its bit down into it.
      const R = 3.9;
      // Stepped rings darken toward the black middle, like benches down a pit; from the rim inward the ground is solid.
      const rings = [[R + 1.1, '#7d4636', false], [R + 0.5, '#5a3029', false], [R, '#3a2220', true], [R - 0.8, '#1f1312', true], [R - 1.6, '#030203', true]] as const;
      rings.forEach(([r, c, solid], i) => { for (let k = 0; k < 8; k++) add(0, 0, 0, r * 2 * 0.94, 0.06 + i * 0.04, r * 2 * 0.94, c, 1, k * Math.PI / 16, solid, i > 2 ? 'accent' : 'stone'); });
      for (let k = 0; k < 5; k++) {
        const a = Math.PI * 0.35 + k * Math.PI * 1.3 / 4, d = R + 1.05;
        add(Math.cos(a) * d, 0, Math.sin(a) * d, 1.2, 0.75, 0.8, k % 2 ? '#6b3a32' : '#7d4636', 0.55, -a);
      }
      // Headframe: four legs, a deck and a sheave wheel, with a cable and an ore bucket over the shaft.
      for (const [lx, lz] of [[-1.9, -0.9], [-1.9, 0.9], [-0.3, -0.9], [-0.3, 0.9]]) add(lx, 0.14, lz, 0.18, 4.4, 0.18, '#3b3742', 1, 0, false);
      add(-1.1, 2.4, 0, 1.9, 0.12, 1.95, '#3b3742', 1, 0, false);
      add(-1.1, 4.5, 0, 2.1, 0.3, 2.1, '#4b4652', 1, 0, false);
      add(-1.1, 4.8, 0, 0.9, 0.9, 0.2, '#2b2830', 0.7, 0, false);
      add(-1.1, 5.05, 0.12, 0.3, 0.3, 0.06, '#b8ff1a', 1, 0, false, 'accent');
      add(-1.1, 1.6, 0, 0.05, 2.9, 0.05, '#1e1b22', 1, 0, false);
      add(-1.1, 0.9, 0, 0.75, 0.7, 0.75, '#c8962e', 1.15, 0.3, false);
      // Drill rig on the rim, its boom over the shaft.
      for (const side of [-1, 1]) add(5.1, 0, side * 0.8, 2.2, 0.55, 0.55, '#1f1c21', 0.9);
      add(5.1, 0.55, 0, 1.8, 0.9, 1.9, '#4b4652', 0.9);
      add(5.1, 1.45, 0, 1.3, 0.8, 1.3, '#38343f', 0.85);
      add(4.8, 2.25, 0, 0.5, 1.5, 0.5, '#4b4652', 1, 0, false);
      add(4.8, 3.6, 0, 0.75, 0.6, 0.75, '#38343f', 1, 0, false);
      add(3.05, 3.7, 0, 3.3, 0.42, 0.42, '#4b4652', 1, 0, false);
      add(1.4, 3.3, 0, 0.75, 0.85, 0.75, '#38343f', 1, 0, false);
      add(1.4, 1.9, 0, 0.62, 1.4, 0.62, '#4b4652', 1, 0, false);
      add(1.4, 2.3, 0, 0.7, 0.36, 0.7, '#b8ff1a', 1, 0, false, 'accent');
      add(1.4, 0.14, 0, 0.2, 1.8, 0.2, '#8a8790', 0.4, 0, false);
      break;
    }
  }
  return pieces;
}
