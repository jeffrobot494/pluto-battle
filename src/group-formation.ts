/**
 * Enemy group formations: an area (circle or rotated rectangle, in world units) the group's soldiers spread out to fill.
 * A group without one deploys packed around its marker (mission.ts `deploy`).
 *
 * The group is split into units: truck crews (3), walker crews (2) and single soldiers. Each unit gets one evenly spaced
 * point of the area, and a crew stands together on it, so its vehicle has open ground beside the crew. Cover and rocks are
 * the navigation grid's business: soldiers only stand on walkable nodes, the nearest free ones to their point.
 */
export type GroupFormation = { shape: 'circle'; radius: number } | { shape: 'rect'; width: number; depth: number; angle: number };
export const FORMATION_SHAPES = ['circle', 'rect'] as const;
/** Largest radius, width or depth (world units); the biggest battlefield is 100 × 130. */
export const MAX_FORMATION_SIZE = 130;

const integer = (value: unknown, min: number, max: number) => typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
export function validFormation(value: unknown): value is GroupFormation {
  if (!value || typeof value !== 'object') return false;
  const f = value as Record<string, unknown>;
  if (f.shape === 'circle') return integer(f.radius, 1, MAX_FORMATION_SIZE);
  return f.shape === 'rect' && integer(f.width, 1, MAX_FORMATION_SIZE) && integer(f.depth, 1, MAX_FORMATION_SIZE) && integer(f.angle, 0, 179);
}

/** The local frame of a rectangle: `along` runs with its width. Angle is degrees clockwise on the map. */
function axes(f: GroupFormation) {
  const a = f.shape === 'rect' ? f.angle * Math.PI / 180 : 0;
  return { cos: Math.cos(a), sin: Math.sin(a) };
}

/** True when (x, z) lies inside the formation centred on (cx, cz), grown by `pad` world units. */
export function insideFormation(f: GroupFormation, cx: number, cz: number, x: number, z: number, pad = 0) {
  const dx = x - cx, dz = z - cz;
  if (f.shape === 'circle') return dx * dx + dz * dz <= (f.radius + pad) ** 2;
  const { cos, sin } = axes(f), along = dx * cos + dz * sin, across = -dx * sin + dz * cos;
  return Math.abs(along) <= f.width / 2 + pad && Math.abs(across) <= f.depth / 2 + pad;
}

/** `count` evenly spread points (world units) filling the formation; one point sits at the centre. */
export function formationPoints(f: GroupFormation, count: number, cx: number, cz: number) {
  const points: { x: number; z: number }[] = [];
  if (count <= 1) return count ? [{ x: cx, z: cz }] : points;
  if (f.shape === 'circle') {
    // Sunflower spiral: equal area per point, no rings or gaps.
    const golden = Math.PI * (3 - Math.sqrt(5));
    for (let k = 0; k < count; k++) {
      const r = f.radius * Math.sqrt((k + 0.5) / count), a = k * golden;
      points.push({ x: cx + Math.sin(a) * r, z: cz + Math.cos(a) * r });
    }
    return points;
  }
  // A grid whose cells are as square as the rectangle allows; a short last row is centred.
  const rows = Math.max(1, Math.round(Math.sqrt(count * f.depth / f.width))), columns = Math.ceil(count / rows);
  const { cos, sin } = axes(f), cellW = f.width / columns, cellD = f.depth / rows;
  for (let k = 0; k < count; k++) {
    const row = Math.floor(k / columns), inRow = row === rows - 1 ? count - row * columns : columns;
    const along = (k % columns - (inRow - 1) / 2) * cellW, across = (row - (rows - 1) / 2) * cellD;
    points.push({ x: cx + along * cos - across * sin, z: cz + along * sin + across * cos });
  }
  return points;
}

/**
 * Circles (centre offsets and radius, world units) covering the formation grown by `margin`: the player's no-deploy
 * ground. A rectangle is a row of overlapping circles along its longer side, so a long thin line stays thin.
 */
export function formationCircles(f: GroupFormation, margin: number) {
  if (f.shape === 'circle') return [{ dx: 0, dz: 0, radius: f.radius + margin }];
  const long = Math.max(f.width, f.depth), short = Math.min(f.width, f.depth), n = Math.max(1, Math.ceil(long / short));
  const { cos, sin } = axes(f), step = long / n, radius = Math.hypot(step, short) / 2 + margin;
  return Array.from({ length: n }, (_, i) => {
    const offset = (i - (n - 1) / 2) * step;
    // Along the width when it is the long side, else across.
    return f.width >= f.depth ? { dx: offset * cos, dz: offset * sin, radius } : { dx: -offset * sin, dz: offset * cos, radius };
  });
}

/** A new formation for the editor, sized to give `count` soldiers about 3 u each. */
export function defaultFormation(shape: GroupFormation['shape'], count: number): GroupFormation {
  const side = Math.max(4, Math.round(Math.sqrt(count) * 3));
  return shape === 'circle' ? { shape, radius: Math.max(2, Math.round(side / 2)) } : { shape, width: side, depth: side, angle: 0 };
}

/**
 * Unit sizes in soldier order for a group of `count`: truck crews of three (the first `trucks` soldiers, as mission.ts
 * `crewsFor` takes them), then walker pairs (the next `walkers` soldiers), then single soldiers.
 */
export function formationUnits(count: number, trucks: number, walkers: number) {
  const units: number[] = [];
  for (let i = 0; i < trucks; i += 3) units.push(Math.min(3, trucks - i));
  const pairs = Math.floor(Math.min(walkers, count - trucks) / 2);
  for (let i = 0; i < pairs; i++) units.push(2);
  for (let i = trucks + pairs * 2; i < count; i++) units.push(1);
  return units;
}

/**
 * The starting facing (radians, `atan2(dx, dz)` like soldier `facing`) of a rectangle formation: square to its long
 * side, toward the side nearer `toward` (where the player starts). Circles have no front: undefined keeps the team's.
 */
export function formationFacing(f: GroupFormation, cx: number, cz: number, toward: { x: number; z: number }) {
  if (f.shape !== 'rect') return undefined;
  const a = f.angle * Math.PI / 180;
  let nx = -Math.sin(a), nz = Math.cos(a);
  const dot = nx * (toward.x - cx) + nz * (toward.z - cz);
  // With the player straight along the line, face down the map, the enemy's usual front.
  if (dot < 0 || dot === 0 && (nz < 0 || nz === 0 && nx < 0)) { nx = -nx; nz = -nz; }
  return Math.atan2(nx, nz);
}
