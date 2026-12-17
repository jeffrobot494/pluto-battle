// Collision for the Command & Control room, where the player walks as a Plutonian soldier (bridge-player.js).
//
// The soldier is a circle of BODY_RADIUS on the floor plan (x, z in the ship model's space, metres). The room's solid
// things are hand-authored 2D footprints in FOOTPRINTS, measured from art/command-control-interior/model/cc-room.glb
// (with the Armory and Hangar consoles where station-screens.js placeFrontStations moves them); tests/bridge-collision
// checks the table against the model, so a console moved in the model fails a test until the table follows it.
//
// The battle world's collision (src/world-collision.ts) is for terrain, cover and vehicles; this room has none of those,
// so it has its own module. Pure: no DOM and no rendering.
//
// Footprint kinds:
// - `circle` { x, z, r }: solid.
// - `box` { x0, x1, z0, z1 }: solid, axis aligned.
// - `polygon` { points }: solid, convex, points in order.
// - `walls` { points, closed }: a thin wall along a polyline that blocks from either side. The room's outline is one
//   (the player is inside it); the command dais is another, left open where its steps come down, so the same walls keep
//   the player off the dais from the floor and keep him from stepping off its edge from on top.

export const FLOOR_Y = 22.7; // the room floor, model space
export const BODY_RADIUS = 0.41; // the standing crew soldier: 1.4 x the battle soldier
export const BODY_HEIGHT = 1.57;
export const EYE_HEIGHT = 1.23; // visor height above whatever he stands on (0.88 x 1.4)
export const DAIS_HEIGHT = 0.68;

// The dais steps, from the dais top down to the floor: the height above the floor and where (z) each step ends. The
// walkable corridor down them is |x| <= STEP_CORRIDOR for the body's centre (the steps are about 1 m wide between their
// rails, too narrow for the 0.82 m body to slide about on); its walls flare out at the bottom (DAIS walls below) so the
// way back up is easy to find.
export const STEPS = [{ z: 19.95, from: 0.68, to: 0.46 }, { z: 20.25, from: 0.46, to: 0.23 }, { z: 20.55, from: 0.23, to: 0 }];
const STEP_EASE = 0.2; // each step's height change is eased over this length (m)
const STAIR_ZONE = { x: 0.75, z0: 19.6, z1: 20.8 }; // where the ground follows the steps
export const STEP_CORRIDOR = 0.3;

const RAIL_X = 0.71; // the steps' bronze rails; the corridor's walls (STEP_CORRIDOR + BODY_RADIUS)
const DAIS_EDGE = [[-0.95, 20.62], [-RAIL_X, 20.32], [-RAIL_X, 20.05], [-1.2, 20.05], [-1.75, 19.45], [-1.75, 18.95], [-1.15, 18.2],
  [1.15, 18.2], [1.75, 18.95], [1.75, 19.45], [1.2, 20.05], [RAIL_X, 20.05], [RAIL_X, 20.32], [0.95, 20.62]];
/** The dais top's outline, closed across the head of the steps (for "is this point up on the dais"). */
const DAIS_TOP = [[-RAIL_X, 20.05], [-1.2, 20.05], [-1.75, 19.45], [-1.75, 18.95], [-1.15, 18.2], [1.15, 18.2], [1.75, 18.95], [1.75, 19.45], [1.2, 20.05], [RAIL_X, 20.05]];

/** The room's floor outline: the walls and windows stand on it (the window band leans outward above). */
export const ROOM_OUTLINE = [[-10.1, 18.2], [10.1, 18.2], [10.1, 27.85], [8.55, 29.4], [-8.55, 29.4], [-10.1, 27.85]];

// `source`: the model nodes a footprint stands for (tests/bridge-collision checks the footprint against them).
export const FOOTPRINTS = [
  { id: 'room', kind: 'walls', closed: true, points: ROOM_OUTLINE, source: ['floor/ccfl_slab_hull'] },
  { id: 'projector', kind: 'circle', x: 0, z: 24.41, r: 2.75, source: ['projector'] },
  { id: 'dais', kind: 'walls', closed: false, points: DAIS_EDGE, source: ['command/cccm_dais_hull'] },
  // The two wing consoles either side of the commander's chair, on the dais.
  { id: 'wing-left', kind: 'polygon', points: [[0.4, 19.34], [1.2, 18.77], [1.49, 19.19], [0.68, 19.77]], source: ['command/cccm_wingbase_hull'] },
  { id: 'wing-right', kind: 'polygon', points: [[-0.4, 19.34], [-0.68, 19.77], [-1.49, 19.19], [-1.2, 18.77]], source: ['command/cccm_wingbase_hull'] },
  { id: 'commander', kind: 'box', x0: -0.55, x1: 0.82, z0: 18.2, z1: 19.2, source: ['commander', 'command/cccm_chair_hull'] },
  // Each workstation is its console and, apart from it, its chair with the seated operator: a player beside the chair
  // (the standing spots below) is clear of both.
  { id: 'armory-console', kind: 'box', x0: 2.31, x1: 5.19, z0: 27.78, z1: 29.1, source: ['workstation2'], parts: 'console' },
  { id: 'armory-chair', kind: 'box', x0: 3.31, x1: 4.19, z0: 26.86, z1: 27.74, source: ['workstation2'], parts: 'chair' },
  { id: 'hangar-console', kind: 'box', x0: -5.19, x1: -2.31, z0: 27.78, z1: 29.1, source: ['workstation1'], parts: 'console' },
  { id: 'hangar-chair', kind: 'box', x0: -4.36, x1: -3.01, z0: 26.63, z1: 27.91, source: ['workstation1', 'operator1'], parts: 'chair' },
  { id: 'settings-console', kind: 'box', x0: 8.63, x1: 9.95, z0: 21.56, z1: 24.44, source: ['workstation4'], parts: 'console' },
  { id: 'settings-chair', kind: 'box', x0: 7.49, x1: 8.78, z0: 22.26, z1: 23.61, source: ['workstation4', 'operator4'], parts: 'chair' },
  { id: 'income-console', kind: 'box', x0: -9.95, x1: -8.63, z0: 21.56, z1: 24.44, source: ['workstation3'], parts: 'console' },
  { id: 'income-chair', kind: 'box', x0: -8.72, x1: -7.47, z0: 22.39, z1: 23.74, source: ['workstation3', 'operator3'], parts: 'chair' },
  { id: 'mapwatcher', kind: 'circle', x: 2.65, z: 21.9, r: BODY_RADIUS, source: ['mapwatcher'] },
];

/** Where the player starts: the end of the dive in, on the command dais in front of the commander, facing the windows. */
export const SPAWN = { x: 0, z: 19.81 };
/** What the arrival looks at (model x and z, height above the floor): the middle of the map. */
export const SPAWN_LOOK = { x: 0, y: 2.35, z: 24.41 };

/** Workstation standing spots (feet) beside each chair, and the screen centre to face (height above the floor). */
export const STATIONS = {
  armory: { spots: [[4.95, 26.54], [2.55, 26.54]], screen: [3.75, 1.57, 28.64] },
  hangar: { spots: [[-4.95, 26.54], [-2.55, 26.54]], screen: [-3.75, 1.57, 28.64] },
  settings: { spots: [[7.39, 24.2], [7.39, 21.8]], screen: [9.49, 1.57, 23.0] },
  income: { spots: [[-7.39, 24.2], [-7.39, 21.8]], screen: [-9.49, 1.57, 23.0] },
};

const smooth = (x) => { const t = Math.min(1, Math.max(0, x)); return t * t * (3 - 2 * t); };

function pointInPolygon(x, z, points) {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [xi, zi] = points[i], [xj, zj] = points[j];
    if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

/** Height of the ground above the floor at (x, z): the dais top, its steps (eased), or the floor. */
export function groundAt(x, z) {
  if (Math.abs(x) < STAIR_ZONE.x && z > STAIR_ZONE.z0 && z < STAIR_ZONE.z1) {
    let h = DAIS_HEIGHT;
    for (const step of STEPS) h -= (step.from - step.to) * smooth((z - step.z) / STEP_EASE + 0.5);
    return Math.max(0, h);
  }
  return pointInPolygon(x, z, DAIS_TOP) ? DAIS_HEIGHT : 0;
}

// Closest point on segment a-b to p.
function closestOnSegment(px, pz, ax, az, bx, bz, out) {
  const dx = bx - ax, dz = bz - az, len2 = dx * dx + dz * dz;
  const t = len2 ? Math.min(1, Math.max(0, ((px - ax) * dx + (pz - az) * dz) / len2)) : 0;
  out.x = ax + dx * t; out.z = az + dz * t;
  return out;
}
const segmentsOf = (points, closed) => {
  const out = [];
  for (let i = 0; i < points.length - (closed ? 0 : 1); i++) out.push([...points[i], ...points[(i + 1) % points.length]]);
  return out;
};
const boxPoints = (f) => [[f.x0, f.z0], [f.x1, f.z0], [f.x1, f.z1], [f.x0, f.z1]];

// Every footprint as plain geometry: circles, and segments with the solid polygon each belongs to (or none for walls).
function compile(footprints) {
  const circles = [], polygons = [], walls = [];
  for (const f of footprints) {
    if (f.kind === 'circle') circles.push({ x: f.x, z: f.z, r: f.r, id: f.id });
    else if (f.kind === 'walls') for (const s of segmentsOf(f.points, f.closed)) walls.push(s);
    else {
      const points = f.kind === 'box' ? boxPoints(f) : f.points;
      polygons.push({ id: f.id, points, segments: segmentsOf(points, true) });
    }
  }
  return { circles, polygons, walls };
}
const STATIC = compile(FOOTPRINTS);
const tmp = { x: 0, z: 0 };

/**
 * The deepest overlap between a body at (x, z) and the room (plus `circles`, moving bodies { x, z, r }): the push
 * { x, z } that clears it, or null when the body is clear. `radius` defaults to BODY_RADIUS.
 */
function deepestPush(x, z, circles, radius) {
  let best = null, depth = 1e-6;
  const consider = (px, pz, d) => { if (d > depth) { depth = d; best = { x: px, z: pz }; } };
  for (const s of STATIC.walls) {
    closestOnSegment(x, z, s[0], s[1], s[2], s[3], tmp);
    const dx = x - tmp.x, dz = z - tmp.z, d = Math.hypot(dx, dz);
    if (d < radius) {
      if (d > 1e-9) consider(dx / d * (radius - d), dz / d * (radius - d), radius - d);
      else { const nx = -(s[3] - s[1]), nz = s[2] - s[0], n = Math.hypot(nx, nz); consider(nx / n * radius, nz / n * radius, radius); }
    }
  }
  for (const c of [...STATIC.circles, ...circles]) {
    const dx = x - c.x, dz = z - c.z, d = Math.hypot(dx, dz), reach = c.r + radius;
    if (d < reach) {
      if (d > 1e-9) consider(dx / d * (reach - d), dz / d * (reach - d), reach - d);
      else consider(reach, 0, reach);
    }
  }
  for (const p of STATIC.polygons) {
    const inside = pointInPolygon(x, z, p.points);
    let near = null, nearD = Infinity;
    for (const s of p.segments) {
      closestOnSegment(x, z, s[0], s[1], s[2], s[3], tmp);
      const d = Math.hypot(x - tmp.x, z - tmp.z);
      if (d < nearD) { nearD = d; near = { x: tmp.x, z: tmp.z }; }
    }
    if (inside) {
      // Out through the nearest edge, then a body's radius beyond it.
      const dx = near.x - x, dz = near.z - z, d = Math.hypot(dx, dz) || 1e-9;
      consider(dx / d * (d + radius), dz / d * (d + radius), d + radius);
    } else if (nearD < radius) {
      const dx = x - near.x, dz = z - near.z;
      consider(dx / nearD * (radius - nearD), dz / nearD * (radius - nearD), radius - nearD);
    }
  }
  return best;
}

/** True if a body at (x, z) touches nothing and is inside the room. */
export function isFree(x, z, circles = [], radius = BODY_RADIUS) {
  return pointInPolygon(x, z, ROOM_OUTLINE) && !deepestPush(x, z, circles, radius);
}

/**
 * Move a body that may overlap something to a free point: pushed out of what it touches (so a move into a wall at an
 * angle slides along it), or, if pushing can't clear it, to the nearest free point found by a widening search.
 */
export function resolve(x, z, circles = [], radius = BODY_RADIUS) {
  const x0 = x, z0 = z;
  for (let i = 0; i < 8 && pointInPolygon(x, z, ROOM_OUTLINE); i++) {
    const push = deepestPush(x, z, circles, radius);
    if (!push) return { x, z };
    x += push.x * 1.0001; z += push.z * 1.0001;
  }
  // Pushed out of the room, or still stuck after a few pushes (deep inside something, or wedged in a corner).
  return isFree(x, z, circles, radius) ? { x, z } : nearestFree(x0, z0, circles, radius);
}

/** The nearest free point to (x, z): rings of candidates, 5 cm apart, until one is clear. */
export function nearestFree(x, z, circles = [], radius = BODY_RADIUS) {
  if (isFree(x, z, circles, radius)) return { x, z };
  for (let ring = 1; ring < 400; ring++) {
    const r = ring * 0.05, n = Math.max(8, Math.round(2 * Math.PI * r / 0.05));
    let best = null;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * 2 * Math.PI, cx = x + Math.cos(a) * r, cz = z + Math.sin(a) * r;
      if (isFree(cx, cz, circles, radius)) { best = { x: cx, z: cz }; break; }
    }
    if (best) return best;
  }
  return { ...SPAWN };
}

/**
 * Move a body from (x, z) by (dx, dz), in substeps of at most `substep` metres so nothing thin can be skipped, pushing
 * it out of whatever it meets (it slides along walls hit at an angle). Returns the new { x, z }.
 */
export function move(x, z, dx, dz, circles = [], substep = 0.1) {
  const steps = Math.max(1, Math.ceil(Math.hypot(dx, dz) / substep));
  let p = { x, z };
  for (let i = 0; i < steps; i++) p = resolve(p.x + dx / steps, p.z + dz / steps, circles);
  return p;
}

// ---- Paths: a small grid search over the static footprints, for the walk to a workstation or back to the spawn. ----
const GRID = { x0: -10.1, z0: 18.2, step: 0.1, nx: 203, nz: 113 };
let freeGrid = null;
function gridFree() {
  if (freeGrid) return freeGrid;
  freeGrid = new Uint8Array(GRID.nx * GRID.nz);
  for (let j = 0; j < GRID.nz; j++) for (let i = 0; i < GRID.nx; i++) {
    freeGrid[j * GRID.nx + i] = isFree(GRID.x0 + i * GRID.step, GRID.z0 + j * GRID.step) ? 1 : 0;
  }
  return freeGrid;
}
const cellOf = (x, z) => [Math.round((x - GRID.x0) / GRID.step), Math.round((z - GRID.z0) / GRID.step)];
const cellPoint = (i, j) => ({ x: GRID.x0 + i * GRID.step, z: GRID.z0 + j * GRID.step });

/** True if a body can walk straight from a to b (checked every 5 cm) with nothing in the way. */
export function clearLine(a, b, circles = []) {
  const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 0.05));
  for (let i = 0; i <= n; i++) if (!isFree(a.x + (b.x - a.x) * i / n, a.z + (b.z - a.z) * i / n, circles)) return false;
  return true;
}

/**
 * A walkable route from `from` to `to` ({ x, z }) round everything in the room (and `circles`): a list of points
 * starting at `from` and ending at `to`, straightened where the way is clear; null if there is none.
 */
export function findPath(from, to, circles = []) {
  if (clearLine(from, to, circles)) return [{ ...from }, { ...to }];
  const grid = gridFree(), { nx, nz } = GRID;
  const open = (i, j) => i >= 0 && j >= 0 && i < nx && j < nz && grid[j * nx + i] === 1 && (!circles.length || isFree(GRID.x0 + i * GRID.step, GRID.z0 + j * GRID.step, circles));
  // The nearest open cells to the two ends (each end itself is free; its own cell may not be).
  const nearestCell = (p) => {
    const [ci, cj] = cellOf(p.x, p.z);
    let best = null, bestD = Infinity;
    for (let dj = -4; dj <= 4; dj++) for (let di = -4; di <= 4; di++) {
      const i = ci + di, j = cj + dj;
      if (!open(i, j)) continue;
      const c = cellPoint(i, j), d = Math.hypot(c.x - p.x, c.z - p.z);
      if (d < bestD && clearLine(p, c, circles)) { bestD = d; best = [i, j]; }
    }
    return best;
  };
  const start = nearestCell(from), goal = nearestCell(to);
  if (!start || !goal) return null;
  // A* with 8 neighbours.
  const key = (i, j) => j * nx + i;
  const g = new Float32Array(nx * nz).fill(Infinity), came = new Int32Array(nx * nz).fill(-1), closed = new Uint8Array(nx * nz);
  const heap = [];
  const push = (k, f) => { heap.push([f, k]); let c = heap.length - 1; while (c > 0) { const p = (c - 1) >> 1; if (heap[p][0] <= heap[c][0]) break; [heap[p], heap[c]] = [heap[c], heap[p]]; c = p; } };
  const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let c = 0; for (;;) { const l = 2 * c + 1, r = l + 1; let m = c; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === c) break; [heap[m], heap[c]] = [heap[c], heap[m]]; c = m; } } return top; };
  const h = (i, j) => Math.hypot(i - goal[0], j - goal[1]);
  g[key(...start)] = 0; push(key(...start), h(...start));
  const goalKey = key(...goal);
  while (heap.length) {
    const [, k] = pop();
    if (closed[k]) continue;
    closed[k] = 1;
    if (k === goalKey) break;
    const i = k % nx, j = (k - i) / nx;
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
      if (!di && !dj) continue;
      const ni = i + di, nj = j + dj;
      if (!open(ni, nj)) continue;
      if (di && dj && (!open(i + di, j) || !open(i, j + dj))) continue; // no cutting corners
      const nk = key(ni, nj), cost = g[k] + (di && dj ? Math.SQRT2 : 1);
      if (cost < g[nk]) { g[nk] = cost; came[nk] = k; push(nk, cost + h(ni, nj)); }
    }
  }
  if (!closed[goalKey]) return null;
  const cells = [];
  for (let k = goalKey; k !== -1; k = came[k]) { const i = k % nx; cells.push(cellPoint(i, (k - i) / nx)); }
  cells.reverse();
  const raw = [{ ...from }, ...cells, { ...to }];
  // Straighten: from each kept point, jump to the furthest point still in clear sight.
  const path = [raw[0]];
  let at = 0;
  while (at < raw.length - 1) {
    let next = at + 1;
    for (let k = raw.length - 1; k > at + 1; k--) if (clearLine(raw[at], raw[k], circles)) { next = k; break; }
    path.push(raw[next]);
    at = next;
  }
  return path;
}

/** Length of a path (list of { x, z }). */
export const pathLength = (path) => path.slice(1).reduce((sum, p, i) => sum + Math.hypot(p.x - path[i].x, p.z - path[i].z), 0);

/**
 * Should a patrol stepping from `from` to `to` ({ x, z }) wait? Yes when the step would bring it into the player's way:
 * closer than a body's width (plus a margin) to the player, or to anywhere along the player's remaining walk (`route`).
 */
export function patrolMustWait(from, to, player, route = null) {
  const reach = 2 * BODY_RADIUS + 0.15;
  const nearTo = (p) => Math.hypot(to.x - p.x, to.z - p.z) < reach && Math.hypot(to.x - p.x, to.z - p.z) <= Math.hypot(from.x - p.x, from.z - p.z) + 1e-9;
  if (player && nearTo(player)) return true;
  if (route) for (let i = 1; i < route.length; i++) {
    closestOnSegment(to.x, to.z, route[i - 1].x, route[i - 1].z, route[i].x, route[i].z, tmp);
    if (Math.hypot(to.x - tmp.x, to.z - tmp.z) < reach) return true;
  }
  return false;
}
