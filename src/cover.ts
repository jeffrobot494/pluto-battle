import { random } from './random.ts';

/** Shared cover, scattered on every map. */
export const COVER_KINDS = ['boulder', 'spire', 'barricade', 'cargo', 'wall', 'wreck'] as const;
/** Biome props: scattered only on maps whose biome lists them (biomes.ts), so other maps generate as before. */
export const BIOME_COVER_KINDS = ['alien-tree', 'mushrooms'] as const;
export const ALL_COVER_KINDS = [...COVER_KINDS, ...BIOME_COVER_KINDS] as const;
export type BiomeCoverKind = typeof BIOME_COVER_KINDS[number];
export type CoverKind = typeof COVER_KINDS[number] | BiomeCoverKind;
export type CoverStyle = 'human' | 'sectoid';
export const COVER_PREFAB_VERSION = 1;
export const MAX_COVER = 2048;
export interface CoverPlacement { id: number; kind: CoverKind; style: CoverStyle; x: number; z: number; angle: number; version: 1 }
export interface CoverSettings { density: number; placements: CoverPlacement[] }
/** Indexed like ALL_COVER_KINDS. */
export const COVER_NAMES: Record<CoverStyle, readonly string[]> = {
  human: ['Low boulder', 'Tall rock shard', 'Armored barricade', 'Cargo crates', 'Broken wall', 'Truck wreck', 'Alien tree', 'Mushroom cluster'],
  sectoid: ['Low reflector', 'Deflector spire', 'Energy barricade', 'Armored cargo', 'Breached reflector wall', 'Sectoid transport wreck', 'Alien tree', 'Mushroom cluster'],
};
export interface CoverPiece {
  x: number; y: number; z: number; width: number; height: number; depth: number; angle: number; taper: number;
  material: 'stone' | 'armor' | 'frame' | 'accent' | 'energy'; solid: boolean; reflective: boolean;
  /** Fixed colour for natural biome props; absent = the material's usual colour. */
  color?: string;
}
/** Top-down outline of one solid obstacle (a cover piece or a rock) for shadow planning: a convex polygon `corners`
 * (x0, z0, x1, z1, ..., counter-clockwise or clockwise) spanning heights bottom..top. `id`: the cover object id, or
 * -1 - index for a rock. Tapered pieces use their mid-height outline. Read through StaticCollisionView.coverFootprints. */
export interface Footprint { id: number; corners: number[]; bottom: number; top: number }
export interface CoverObject extends CoverPlacement { base: number; hp: number; maxHp: number; state: 0 | 1 | 2; pieces: CoverPiece[] }
/** A protected position beside a cover object (or rock); (nx, nz) points away from the side it protects.
 * `peekX/peekZ`: the farthest a side peek steps along the face (the body fully clear of the edge). A side peek stops
 * as soon as its eye, leaned (leanX, leanZ) = COVER_LEAN toward the peek side, sees its target (simulation.fitPeek). */
export interface CoverAnchor { object: number; x: number; z: number; nx: number; nz: number; stance: 'crouch' | 'stand'; peekX: number; peekZ: number; leanX: number; leanZ: number }
/** How far a leaning soldier's eye and muzzle sit beside its body's centre (inside its 0.29 radius). */
export const COVER_LEAN = 0.24;
/** Man-made cover is built this much longer along its long side than its base prefab. */
const MAN_MADE_LENGTH = 2.25, BOULDER_LENGTH = 2;
export interface CoverGround {
  halfWidth: number; halfDepth: number;
  heightAt(x: number, z: number): number;
  canStand(x: number, z: number, radius: number): boolean;
  canTraverse(x: number, z: number, tx: number, tz: number, radius: number): boolean;
  rocks?: readonly { x: number; z: number; radius: number; height: number }[];
}
export const validCoverSettings = (value: unknown): value is CoverSettings => {
  if (!value || typeof value !== 'object') return false;
  const v = value as CoverSettings;
  return Number.isFinite(v.density) && v.density >= 0 && v.density <= 2 && Array.isArray(v.placements) && v.placements.length <= MAX_COVER
    && new Set(v.placements.map(p => p?.id)).size === v.placements.length && v.placements.every(p => p && Number.isInteger(p.id) && p.id > 0 && p.id <= 0xffffffff
      && (ALL_COVER_KINDS as readonly string[]).includes(p.kind) && ['human', 'sectoid'].includes(p.style) && p.version === COVER_PREFAB_VERSION
      && Number.isFinite(p.x) && Number.isFinite(p.z) && Number.isFinite(p.angle) && Math.abs(p.x) <= 256 && Math.abs(p.z) <= 256 && Math.abs(p.angle) <= Math.PI * 2);
};

/** The render mesh and physical convex pieces are built from this same description. */
export function coverPieces(kind: CoverKind, style: CoverStyle, state: number): CoverPiece[] {
  const pieces: CoverPiece[] = [], alien = style === 'sectoid';
  const add = (x: number, y: number, z: number, width: number, height: number, depth: number,
    material: CoverPiece['material'] = 'armor', taper = 1, angle = 0, solid = true, reflective = false) => {
    pieces.push({ x, y, z, width, height, depth, material, taper, angle, solid, reflective });
  };
  if (kind === 'alien-tree' || kind === 'mushrooms') return biomeProp(kind, state, pieces);
  const shine = alien && (kind === 'boulder' || kind === 'spire' || kind === 'wall');
  if (state === 2) {
    // Explicit nonblocking rubble; shield emitters also collapse to harmless stumps.
    add(-0.45, 0, 0, 0.6, 0.12, 0.45, 'frame', 0.6, 0.25, false);
    add(0.5, 0, 0.1, 0.5, 0.09, 0.5, 'armor', 0.5, -0.4, false);
    return pieces;
  }
  if (kind === 'boulder') {
    add(-0.33, 0, 0, 1.3, 0.7, 1.1, alien ? 'armor' : 'stone', 0.62, -0.15, true, shine);
    add(0.55, 0, 0.05, 0.9, 0.52, 0.95, alien ? 'armor' : 'stone', 0.55, 0.22, true, shine);
  } else if (kind === 'spire') {
    add(0, 0, 0, 1.3, 1.95, 1.05, alien ? 'armor' : 'stone', 0.12, 0.2, true, shine);
    add(0, 0, 0, 1.5, 0.25, 1.25, alien ? 'frame' : 'stone', 0.8);
  } else if (kind === 'barricade') {
    add(-1.05, 0, 0, 0.4, 0.95, 0.65, 'frame', 0.75);
    add(1.05, 0, 0, 0.4, 0.95, 0.65, 'frame', 0.75);
    add(0, 0.12, 0, 1.8, 0.64, alien ? 0.1 : 0.38, alien ? 'energy' : 'armor');
    if (!alien) add(0, 0.48, -0.2, 0.65, 0.16, 0.015, 'accent', 1, 0, false);
  } else if (kind === 'cargo') {
    add(0, 0, 0, 1.35, 0.75, 1.05, 'frame', 0.94);
    add(0.12, 0.75, 0, 1.25, 0.72, 1, 'armor', 0.94);
    add(0.12, 1.05, -0.51, 0.55, 0.12, 0.025, 'accent', 1, 0, false);
  } else if (kind === 'wall') {
    add(-0.8, 0, 0, 0.65, 1.35, 0.45, 'frame', 0.85);
    add(0.85, 0, 0, 0.65, 0.95, 0.45, 'frame', 0.8);
    add(-0.15, 0, 0, 0.7, 0.72, 0.35, 'armor', 0.7, -0.08, true, shine);
    // The missing bay is a real opening, with no invisible collision bridging it.
  } else {
    add(0, 0.35, 0, 1.7, 0.55, 3.4, 'frame', 0.9);
    add(0, 0.9, 0.68, 1.6, 0.9, 1.35, 'armor', 0.55);
    add(-0.78, 0.25, -0.75, 0.35, 0.45, 0.7, 'frame');
    add(0.78, 0.25, -0.75, 0.35, 0.45, 0.7, 'frame');
    add(0, 0.78, -1.5, 1.5, 0.35, 0.25, 'armor', 0.8);
    add(0, 1, 1.18, 0.7, 0.12, 0.04, 'accent', 1, 0, false);
  }
  if (alien || kind !== 'boulder' && kind !== 'spire') {
    const top = pieces.find(p => p.solid)!;
    add(top.x, top.y + top.height + 0.012, top.z, Math.min(0.5, top.width * top.taper * 0.7), 0.018, Math.min(0.16, top.depth * top.taper * 0.7), 'accent', 1, top.angle, false);
  }
  // Man-made cover: 2.25x longer along its long side (local x; local z for the wreck), and the low boulder twice as
  // long, so a squad finds room behind them. The tall spire keeps its size.
  if (kind !== 'spire') for (const p of pieces) {
    if (kind === 'wreck') { p.z *= MAN_MADE_LENGTH; p.depth *= MAN_MADE_LENGTH; }
    else { const k = kind === 'boulder' ? BOULDER_LENGTH : MAN_MADE_LENGTH; p.x *= k; p.width *= k; }
  }
  return pieces;
}

/** Jungle props. Trunks, stems and caps are solid cover; the tree's crown sits above every soldier and is visual only. */
function biomeProp(kind: BiomeCoverKind, state: number, pieces: CoverPiece[]) {
  const add = (x: number, y: number, z: number, width: number, height: number, depth: number, color: string,
    taper = 1, angle = 0, solid = true, material: CoverPiece['material'] = 'stone') => {
    pieces.push({ x, y, z, width, height, depth, material, taper, angle, solid, reflective: false, color });
  };
  if (state === 2) { add(0, 0, 0, 1, 0.2, 1, '#3a3127', 0.6, 0.3, false); return pieces; }
  if (kind === 'alien-tree') {
    // Buttress roots flare from a thick twisted trunk that opens into a goblet crown (wider at the top), with a
    // spike and glowing seed pods on its rim. Only the trunk and roots are solid; the crown sits above every soldier.
    for (let k = 0; k < 3; k++) add(0, 0, 0, 2.3, 0.6, 0.32, '#3b3226', 0.35, k * Math.PI / 3);
    add(0, 0, 0, 1.15, 2.2, 1.15, '#4a3c2d', 0.72, 0.4);
    add(0, 2.2, 0, 0.83, 0.9, 0.83, '#54432f', 0.85, 0.95, false);
    add(0, 3.05, 0, 0.75, 1, 0.75, '#2d6b3b', 3.1, 0.2, false);
    add(0, 4.05, 0, 2.35, 0.32, 2.35, '#4fa04c', 0.72, 0.2, false);
    add(0, 4.37, 0, 0.55, 1.1, 0.55, '#3b8644', 0.08, 0.6, false);
    for (let k = 0; k < 5; k++) {
      const a = k * Math.PI * 2 / 5 + 0.3;
      add(Math.cos(a) * 0.9, 4.33, Math.sin(a) * 0.9, 0.22, 0.24, 0.22, '#e4ff5c', 0.55, a, false, 'accent');
    }
  } else {
    // A cluster of three mushrooms: pale stems under wide teal caps with glowing spots.
    for (const [x, z, stem, high, cap, spin] of [[-0.2, -0.15, 0.48, 1.3, 1.75, 0.2], [0.95, 0.45, 0.34, 0.85, 1.2, 0.9], [-0.95, 0.6, 0.24, 0.5, 0.8, 0.5]]) {
      add(x, 0, z, stem, high, stem, '#d6cfb4', 0.8, spin);
      add(x, high, z, cap, cap * 0.26, cap, '#2b9c94', 0.38, spin);
      add(x, high + cap * 0.26, z, cap * 0.32, 0.05, cap * 0.32, '#b9ff6a', 1, spin, false, 'accent');
    }
  }
  return pieces;
}

export const coverHp = (kind: CoverKind) => kind === 'cargo' ? 180 : kind === 'barricade' ? 450 : kind === 'wall' ? 540 : Infinity;
const extents = new Map<CoverKind, number>();
export function coverExtent(kind: CoverKind) {
  const cached = extents.get(kind); if (cached !== undefined) return cached;
  let radius = 0;
  for (const p of coverPieces(kind, 'human', 0)) radius = Math.max(radius, Math.hypot(p.x, p.z) + Math.hypot(p.width, p.depth) / 2);
  extents.set(kind, radius); return radius;
}

/** A kind's footprint as a box in its local frame: half extents along local x and z (pieces' small turns included). */
const boxes = new Map<CoverKind, { x: number; z: number }>();
export function coverBox(kind: CoverKind) {
  const cached = boxes.get(kind); if (cached) return cached;
  const box = boxOf(coverPieces(kind, 'human', 0));
  boxes.set(kind, box); return box;
}
function boxOf(pieces: readonly CoverPiece[]) {
  let x = 0, z = 0;
  for (const p of pieces) if (p.solid) {
    const c = Math.abs(Math.cos(p.angle)), s = Math.abs(Math.sin(p.angle));
    x = Math.max(x, Math.abs(p.x) + p.width / 2 * c + p.depth / 2 * s); z = Math.max(z, Math.abs(p.z) + p.width / 2 * s + p.depth / 2 * c);
  }
  return { x, z };
}

/**
 * A placed prop's footprint as a capsule: the segment (ax, az)-(bx, bz) along its long axis, swollen by `r` (half its
 * short side). Placement spaces and fits props by this shape, so long ones are not treated as wide discs.
 */
export function coverCapsule(p: { kind: CoverKind; x: number; z: number; angle: number }) {
  const box = coverBox(p.kind), c = Math.cos(p.angle), s = Math.sin(p.angle), alongX = box.x >= box.z;
  const r = Math.min(box.x, box.z), half = Math.max(box.x, box.z) - r;
  // Local x points along (c, -s) in the world, local z along (s, c) (CoverIndex.store).
  const ux = alongX ? c : s, uz = alongX ? -s : c;
  return { ax: p.x - ux * half, az: p.z - uz * half, bx: p.x + ux * half, bz: p.z + uz * half, r };
}

/** Closest distance between segments (ax, az)-(bx, bz) and (cx, cz)-(dx, dz). */
export function segmentGap(ax: number, az: number, bx: number, bz: number, cx: number, cz: number, dx: number, dz: number) {
  const cross = (px: number, pz: number, qx: number, qz: number, rx: number, rz: number) => (qx - px) * (rz - pz) - (qz - pz) * (rx - px);
  const d1 = cross(ax, az, bx, bz, cx, cz), d2 = cross(ax, az, bx, bz, dx, dz), d3 = cross(cx, cz, dx, dz, ax, az), d4 = cross(cx, cz, dx, dz, bx, bz);
  if ((d1 > 0) !== (d2 > 0) && (d3 > 0) !== (d4 > 0) && d1 !== 0 && d2 !== 0) return 0;
  return Math.min(pointSegment(ax, az, cx, cz, dx, dz), pointSegment(bx, bz, cx, cz, dx, dz), pointSegment(cx, cz, ax, az, bx, bz), pointSegment(dx, dz, ax, az, bx, bz));
}
export function pointSegment(px: number, pz: number, ax: number, az: number, bx: number, bz: number) {
  const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz, t = l2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / l2)) : 0;
  return Math.hypot(px - ax - dx * t, pz - az - dz * t);
}

/** Local convex ray: four tapered sides, bottom, top. Also returns the exact reflecting surface normal.
 * Piece k's side slopes and plane-normal lengths come from the cover cache (see PieceCache). */
function pieceRay(p: CoverPiece, cache: PieceCache, k: number, px: number, py: number, pz: number, dx: number, dy: number, dz: number, limit: number, padding: number, normal: Float64Array) {
  let enter = 0, leave = limit, nx = 0, ny = 0, nz = 0;
  const slopeW = cache.slopeW[k], slopeD = cache.slopeD[k], lengthW = cache.lengthW[k], lengthD = cache.lengthD[k];
  for (let plane = 0; plane < 6; plane++) {
    let a = 0, b = 0, c = 0, extent = 0, length = 1;
    if (plane < 2) { a = plane ? 1 : -1; b = slopeW; extent = p.width / 2; length = lengthW; }
    else if (plane < 4) { c = plane === 3 ? 1 : -1; b = slopeD; extent = p.depth / 2; length = lengthD; }
    else { b = plane === 5 ? 1 : -1; extent = plane === 5 ? p.height : 0; }
    const distance = a * px + b * py + c * pz - extent - padding * length, speed = a * dx + b * dy + c * dz;
    if (Math.abs(speed) < 1e-10) { if (distance > 0) return Infinity; }
    else if (speed < 0) {
      const t = -distance / speed;
      if (t >= enter) { enter = t; nx = a / length; ny = b / length; nz = c / length; }
    } else leave = Math.min(leave, -distance / speed);
    if (enter > leave) return Infinity;
  }
  normal[0] = nx; normal[1] = ny; normal[2] = nz;
  return enter;
}

/**
 * Per-piece constants of the current solid pieces, rebuilt whenever an object's pieces or placement change
 * (reindex, and commit when a damage state swaps the pieces). Values come from exactly the expressions the
 * queries used to evaluate per call, so cached and uncached queries are bit-identical.
 */
class PieceCache {
  /** Solid pieces of object i are first[i] .. first[i + 1] - 1, in piece order. */
  first = new Int32Array(1);
  objectCos = new Float64Array(0); objectSin = new Float64Array(0);
  pieces: CoverPiece[] = [];
  /** World centre and cos/sin of the combined object + piece rotation (rays, blasts). */
  worldX = new Float64Array(0); worldZ = new Float64Array(0); cos = new Float64Array(0); sin = new Float64Array(0);
  /** cos/sin of the piece's own rotation inside the object frame (ground sweeps). */
  pieceCos = new Float64Array(0); pieceSin = new Float64Array(0);
  /** Tapered side slopes and the lengths of their (unnormalized) plane normals. */
  slopeW = new Float64Array(0); slopeD = new Float64Array(0); lengthW = new Float64Array(0); lengthD = new Float64Array(0);
  /** Times the cache was (re)computed, for diagnostics. */
  builds = 0;

  rebuild(objects: readonly CoverObject[]) {
    let total = 0;
    for (const o of objects) for (const p of o.pieces) if (p.solid) total++;
    if (this.first.length < objects.length + 1) this.first = new Int32Array(objects.length + 1);
    if (this.objectCos.length < objects.length) { this.objectCos = new Float64Array(objects.length); this.objectSin = new Float64Array(objects.length); }
    if (this.worldX.length < total) this.grow(total);
    this.pieces.length = total;
    let k = 0;
    for (let i = 0; i < objects.length; i++) {
      const o = objects[i];
      this.first[i] = k; this.objectCos[i] = Math.cos(o.angle); this.objectSin[i] = Math.sin(o.angle);
      for (const p of o.pieces) if (p.solid) this.store(k++, o, p, i);
    }
    this.first[objects.length] = k;
    this.builds++;
  }
  /** Refreshes object i after its pieces changed without a reindex; rebuilds if its solid-piece count changed. */
  refresh(objects: readonly CoverObject[], i: number) {
    const o = objects[i];
    let count = 0;
    for (const p of o.pieces) if (p.solid) count++;
    if (count !== this.first[i + 1] - this.first[i]) { this.rebuild(objects); return; }
    let k = this.first[i];
    for (const p of o.pieces) if (p.solid) this.store(k++, o, p, i);
    this.builds++;
  }
  private store(k: number, o: CoverObject, p: CoverPiece, i: number) {
    const co = this.objectCos[i], so = this.objectSin[i];
    this.pieces[k] = p;
    this.worldX[k] = o.x + p.x * co + p.z * so; this.worldZ[k] = o.z - p.x * so + p.z * co;
    this.cos[k] = Math.cos(o.angle + p.angle); this.sin[k] = Math.sin(o.angle + p.angle);
    this.pieceCos[k] = Math.cos(p.angle); this.pieceSin[k] = Math.sin(p.angle);
    const slopeW = p.width * (1 - p.taper) / (2 * p.height), slopeD = p.depth * (1 - p.taper) / (2 * p.height);
    this.slopeW[k] = slopeW; this.slopeD[k] = slopeD;
    this.lengthW[k] = Math.hypot(1, slopeW, 0); this.lengthD[k] = Math.hypot(0, slopeD, 1);
  }
  private grow(total: number) {
    const size = Math.max(total, this.worldX.length * 2, 16), make = () => new Float64Array(size);
    this.worldX = make(); this.worldZ = make(); this.cos = make(); this.sin = make(); this.pieceCos = make(); this.pieceSin = make();
    this.slopeW = make(); this.slopeD = make(); this.lengthW = make(); this.lengthD = make();
  }
}

/** Spatially indexed, simulation-owned cover. Pending damage is committed once at the tick boundary. */
export class CoverWorld {
  readonly objects: CoverObject[] = [];
  revision = 0;
  collisionRevision = 0;
  readonly anchors: CoverAnchor[] = [];
  hit = -1; reflective = false; normalX = 0; normalY = 0; normalZ = 0;
  blockerId: number | null = null;
  private readonly ground: CoverGround;
  private readonly columns: number;
  private readonly rows: number;
  private readonly buckets: number[][];
  private readonly occupiedSum: Int32Array;
  private solidObjects = 0;
  private minY = Infinity;
  private maxY = -Infinity;
  private readonly seen = new Uint32Array(MAX_COVER);
  private readonly pending = new Float64Array(MAX_COVER);
  private readonly normal = new Float64Array(3);
  private stamp = 0;
  /** Cached per-piece transforms and shape constants; internal to the collision queries. */
  readonly cache = new PieceCache();
  constructor(ground: CoverGround) {
    this.ground = ground; this.columns = Math.ceil(ground.halfWidth * 2 / 4); this.rows = Math.ceil(ground.halfDepth * 2 / 4);
    this.buckets = Array.from({ length: this.columns * this.rows }, () => []);
    this.occupiedSum = new Int32Array((this.columns + 1) * (this.rows + 1));
  }
  private col(x: number) { return Math.max(0, Math.min(this.columns - 1, Math.floor((x + this.ground.halfWidth) / 4))); }
  private row(z: number) { return Math.max(0, Math.min(this.rows - 1, Math.floor((z + this.ground.halfDepth) / 4))); }
  add(placement: CoverPlacement) {
    if (this.objects.length >= MAX_COVER || this.objects.some(p => p.id === placement.id)) throw new Error('Cover capacity or duplicate ID.');
    const object: CoverObject = { ...placement, base: this.ground.heightAt(placement.x, placement.z), hp: coverHp(placement.kind), maxHp: coverHp(placement.kind), state: 0, pieces: coverPieces(placement.kind, placement.style, 0) };
    this.objects.push(object); this.reindex(); return object;
  }
  reset() {
    for (const p of this.objects) { p.hp = p.maxHp; p.state = 0; p.pieces = coverPieces(p.kind, p.style, 0); }
    this.pending.fill(0); this.reindex();
  }
  remove(id: number) { const n = this.objects.findIndex(p => p.id === id); if (n >= 0) { this.objects.splice(n, 1); this.pending.fill(0); this.reindex(); } }
  clear() { this.objects.length = 0; this.pending.fill(0); this.reindex(); }
  reindex() {
    this.cache.rebuild(this.objects);
    for (const b of this.buckets) b.length = 0;
    this.solidObjects = 0; this.minY = Infinity; this.maxY = -Infinity;
    for (let i = 0; i < this.objects.length; i++) {
      const o = this.objects[i], radius = coverExtent(o.kind);
      if (!o.pieces.some(p => p.solid)) continue;
      this.solidObjects++;
      for (const p of o.pieces) if (p.solid) { this.minY = Math.min(this.minY, o.base + p.y); this.maxY = Math.max(this.maxY, o.base + p.y + p.height); }
      for (let r = this.row(o.z - radius); r <= this.row(o.z + radius); r++) for (let c = this.col(o.x - radius); c <= this.col(o.x + radius); c++) this.buckets[r * this.columns + c].push(i);
    }
    const stride = this.columns + 1, sum = this.occupiedSum;
    for (let r = 0; r < this.rows; r++) for (let c = 0; c < this.columns; c++) {
      sum[(r + 1) * stride + c + 1] = (this.buckets[r * this.columns + c].length ? 1 : 0)
        + sum[r * stride + c + 1] + sum[(r + 1) * stride + c] - sum[r * stride + c];
    }
    this.revision++; this.collisionRevision++; this.anchors.length = 0;
  }
  /** Exact empty-region rejection, before allocating a visitor or testing any convex pieces. */
  private occupied(left: number, near: number, right: number, far: number) {
    const c0 = this.col(left), c1 = this.col(right) + 1, r0 = this.row(near), r1 = this.row(far) + 1, stride = this.columns + 1, s = this.occupiedSum;
    return s[r1 * stride + c1] - s[r0 * stride + c1] - s[r1 * stride + c0] + s[r0 * stride + c0] !== 0;
  }
  private each(left: number, near: number, right: number, far: number, visit: (o: CoverObject, i: number) => boolean) {
    if (++this.stamp === 0xffffffff) { this.seen.fill(0); this.stamp = 1; }
    const stamp = this.stamp;
    for (let r = this.row(near); r <= this.row(far); r++) for (let c = this.col(left); c <= this.col(right); c++) for (const i of this.buckets[r * this.columns + c]) {
      if (this.seen[i] === stamp) continue; this.seen[i] = stamp;
      if (!visit(this.objects[i], i)) return false;
    }
    return true;
  }
  private rayCells(x: number, z: number, dx: number, dz: number, limit: number, padding: number, visit: (o: CoverObject, i: number) => void) {
    let enter = 0, leave = limit;
    for (let axis = 0; axis < 2; axis++) {
      const pos = axis ? z : x, speed = axis ? dz : dx, half = axis ? this.ground.halfDepth : this.ground.halfWidth;
      if (Math.abs(speed) < 1e-10) { if (Math.abs(pos) > half + padding) return; }
      else { const a = (-half - padding - pos) / speed, b = (half + padding - pos) / speed; enter = Math.max(enter, Math.min(a, b)); leave = Math.min(leave, Math.max(a, b)); }
    }
    if (enter > leave) return;
    if (++this.stamp === 0xffffffff) { this.seen.fill(0); this.stamp = 1; }
    const stamp = this.stamp, margin = padding > 0 ? 1 : 0;
    let c = this.col(x + dx * (enter + 1e-8)), r = this.row(z + dz * (enter + 1e-8)), t = enter;
    const sx = dx >= 0 ? 1 : -1, sz = dz >= 0 ? 1 : -1;
    const deltaX = Math.abs(dx) > 1e-10 ? 4 / Math.abs(dx) : Infinity, deltaZ = Math.abs(dz) > 1e-10 ? 4 / Math.abs(dz) : Infinity;
    let nextX = Math.abs(dx) > 1e-10 ? ((c + (sx > 0 ? 1 : 0)) * 4 - this.ground.halfWidth - x) / dx : Infinity;
    let nextZ = Math.abs(dz) > 1e-10 ? ((r + (sz > 0 ? 1 : 0)) * 4 - this.ground.halfDepth - z) / dz : Infinity;
    while (t <= leave && c >= 0 && c < this.columns && r >= 0 && r < this.rows) {
      for (let row = Math.max(0, r - margin); row <= Math.min(this.rows - 1, r + margin); row++) for (let col = Math.max(0, c - margin); col <= Math.min(this.columns - 1, c + margin); col++)
        for (const i of this.buckets[row * this.columns + col]) if (this.seen[i] !== stamp) { this.seen[i] = stamp; visit(this.objects[i], i); }
      if (!Number.isFinite(Math.min(nextX, nextZ))) break;
      if (nextX < nextZ) { t = nextX; nextX += deltaX; c += sx; } else { t = nextZ; nextZ += deltaZ; r += sz; }
    }
  }
  /** Outlines of the solid pieces of every object touching the rectangle (see Footprint). */
  footprints(left: number, near: number, right: number, far: number, out: Footprint[]) {
    if (!this.solidObjects || !this.occupied(left, near, right, far)) return;
    const cache = this.cache;
    this.each(left, near, right, far, (o, i) => {
      for (let k = cache.first[i], end = cache.first[i + 1]; k < end; k++) {
        const p = cache.pieces[k], c = cache.cos[k], s = cache.sin[k], wx = cache.worldX[k], wz = cache.worldZ[k];
        const hw = p.width * (1 + p.taper) / 4, hd = p.depth * (1 + p.taper) / 4, corners: number[] = [];
        // Local x points along (c, -s) in the world, local z along (s, c).
        for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) corners.push(wx + a * hw * c + b * hd * s, wz - a * hw * s + b * hd * c);
        out.push({ id: o.id, corners, bottom: o.base + p.y, top: o.base + p.y + p.height });
      }
      return true;
    });
  }
  clearDisk(x: number, z: number, radius: number) { return this.clearSweep(x, z, x, z, radius); }
  clearSweep(x: number, z: number, tx: number, tz: number, radius: number) {
    this.blockerId = null;
    if (!this.solidObjects || !this.occupied(Math.min(x, tx) - radius, Math.min(z, tz) - radius, Math.max(x, tx) + radius, Math.max(z, tz) + radius)) return true;
    const cache = this.cache;
    return this.each(Math.min(x, tx) - radius, Math.min(z, tz) - radius, Math.max(x, tx) + radius, Math.max(z, tz) + radius, (o, i) => {
      const co = cache.objectCos[i], so = cache.objectSin[i];
      const ox = (x - o.x) * co - (z - o.z) * so, oz = (x - o.x) * so + (z - o.z) * co;
      const vx = (tx - x) * co - (tz - z) * so, vz = (tx - x) * so + (tz - z) * co;
      for (let k = cache.first[i], end = cache.first[i + 1]; k < end; k++) {
        const p = cache.pieces[k], c = cache.pieceCos[k], s = cache.pieceSin[k], px = (ox - p.x) * c - (oz - p.z) * s, pz = (ox - p.x) * s + (oz - p.z) * c;
        // Ground movers use a conservative expanded footprint, including the broad base of a tapered piece.
        let enter = 0, leave = 1;
        for (let axis = 0; axis < 2; axis++) {
          const pos = axis ? pz : px, speed = axis ? vx * s + vz * c : vx * c - vz * s, half = (axis ? p.depth : p.width) / 2 + radius;
          if (Math.abs(speed) < 1e-10) { if (Math.abs(pos) >= half) { leave = -1; break; } }
          else { const a = (-half - pos) / speed, b = (half - pos) / speed; enter = Math.max(enter, Math.min(a, b)); leave = Math.min(leave, Math.max(a, b)); }
        }
        if (enter <= leave) { this.blockerId = o.id; return false; }
      }
      return true;
    });
  }
  raycast(x: number, y: number, z: number, dx: number, dy: number, dz: number, limit: number, padding = 0) {
    this.hit = -1; this.reflective = false;
    if (!this.solidObjects || Math.min(y, y + dy * limit) > this.maxY + padding || Math.max(y, y + dy * limit) < this.minY - padding
      || !this.occupied(Math.min(x, x + dx * limit) - padding, Math.min(z, z + dz * limit) - padding, Math.max(x, x + dx * limit) + padding, Math.max(z, z + dz * limit) + padding)) return limit;
    let closest = limit;
    const cache = this.cache;
    // Crossed coarse cells only: a long diagonal sight ray never scans its whole bounding rectangle.
    this.rayCells(x, z, dx, dz, limit, padding, (o, i) => {
        for (let k = cache.first[i], end = cache.first[i + 1]; k < end; k++) {
          const p = cache.pieces[k], c = cache.cos[k], s = cache.sin[k], wx = cache.worldX[k], wz = cache.worldZ[k];
          const px = (x - wx) * c - (z - wz) * s, pz = (x - wx) * s + (z - wz) * c;
          const t = pieceRay(p, cache, k, px, y - o.base - p.y, pz, dx * c - dz * s, dy, dx * s + dz * c, closest, padding, this.normal);
          if (t < closest) {
            closest = t; this.hit = i; this.reflective = p.reflective;
            this.normalX = this.normal[0] * c + this.normal[2] * s; this.normalY = this.normal[1]; this.normalZ = -this.normal[0] * s + this.normal[2] * c;
          }
        }
      });
    return closest;
  }
  damage(index: number, amount: number) { if (this.objects[index] && Number.isFinite(this.objects[index].hp) && amount > 0) this.pending[index] += amount; }
  /** Surface distance from (x, y, z) to object o's solid pieces. */
  private blastDistance(o: CoverObject, i: number, x: number, y: number, z: number) {
    let distance = Infinity;
    const cache = this.cache;
    for (let k = cache.first[i], end = cache.first[i + 1]; k < end; k++) {
      const p = cache.pieces[k], c = cache.cos[k], s = cache.sin[k], wx = cache.worldX[k], wz = cache.worldZ[k];
      const px = (x - wx) * c - (z - wz) * s, pz = (x - wx) * s + (z - wz) * c;
      distance = Math.min(distance, Math.hypot(Math.max(0, Math.abs(px) - p.width / 2), Math.max(0, o.base + p.y - y, y - o.base - p.y - p.height), Math.max(0, Math.abs(pz) - p.depth / 2)));
    }
    return distance;
  }
  /** Queue blast damage (`damage` scaled down linearly to the radius) on destructible objects within `radius`. */
  blast(x: number, y: number, z: number, radius: number, damage: number) {
    this.each(x - radius, z - radius, x + radius, z + radius, (o, i) => {
      if (!Number.isFinite(o.hp) || o.state === 2) return true;
      const distance = this.blastDistance(o, i, x, y, z);
      if (distance < radius) this.damage(i, damage * (1 - distance / radius));
      return true;
    });
  }
  /** World-collision adapter: destructible objects within `radius` of a blast, as (COVER, index, surface distance). */
  blastContacts(x: number, y: number, z: number, radius: number, out: { push(kind: number, slot: number, distance: number): void }) {
    this.each(x - radius, z - radius, x + radius, z + radius, (o, i) => {
      if (!Number.isFinite(o.hp) || o.state === 2) return true;
      const distance = this.blastDistance(o, i, x, y, z);
      if (distance < radius) out.push(2, i, distance);
      return true;
    });
  }
  commit() {
    let changed = false, collision = false;
    for (let i = 0; i < this.objects.length; i++) if (this.pending[i]) {
      const o = this.objects[i], state = o.state;
      o.hp = Math.max(0, o.hp - this.pending[i]); this.pending[i] = 0;
      o.state = o.hp <= 0 ? 2 : o.hp <= o.maxHp / 2 ? 1 : 0;
      if (o.state !== state) { o.pieces = coverPieces(o.kind, o.style, o.state); changed = true; collision ||= o.state === 2; if (o.state !== 2) this.cache.refresh(this.objects, i); }
    }
    if (collision) this.reindex(); else if (changed) this.revision++;
    return collision;
  }
  /** Bumped whenever `anchors` is rebuilt (planners cache spatial indexes of the anchors against it). */
  anchorRevision = 0;
  buildAnchors(radius = 0.29) {
    this.anchors.length = 0; this.anchorRevision++;
    // Slots along each face: one at the middle of a short face (peeking out its + end); along a longer face, low cover
    // takes one every SLOT_SPACING (each peeking out its nearer end, or rising over), tall cover one near each end.
    const SLOT_SPACING = 1.1, SLOT_INSET = 0.45;
    const add = (object: number, x: number, z: number, reachX: number, reachZ: number, angle: number, low: boolean) => {
      const c = Math.cos(angle), s = Math.sin(angle);
      for (let side = 0; side < 4; side++) {
        const nx = side < 2 ? (side ? 1 : -1) : 0, nz = side >= 2 ? (side === 3 ? 1 : -1) : 0;
        const face = nz ? reachX : reachZ, room = face - SLOT_INSET, offsets: number[] = [];
        if (object < 0 || room < SLOT_SPACING / 2) offsets.push(0);
        else if (!low) offsets.push(room, -room);
        else { const n = Math.floor(2 * room / SLOT_SPACING) + 1, gap = n > 1 ? 2 * room / (n - 1) : 0; for (let k = 0; k < n; k++) offsets.push(-room + k * gap); }
        for (const u of offsets) {
        const end = u < 0 ? -1 : 1, hx = nx * (reachX + radius + 0.15) + (nz ? u : 0), hz = nz * (reachZ + radius + 0.15) + (nx ? u : 0);
        const px = nx * (reachX + radius + 0.15) + (nz ? end * (reachX + radius + 0.3) : 0), pz = nz * (reachZ + radius + 0.15) + (nx ? end * (reachZ + radius + 0.3) : 0);
        const ax = x + hx * c + hz * s, az = z - hx * s + hz * c, bx = x + px * c + pz * s, bz = z - px * s + pz * c;
        if (!this.ground.canStand(ax, az, radius) || !this.ground.canStand(bx, bz, radius) || !this.ground.canTraverse(ax, az, bx, bz, radius)) continue;
        const normalX = nx * c + nz * s, normalZ = -nx * s + nz * c;
        let stance: CoverAnchor['stance'] = low ? 'crouch' : 'stand';
        if (object > 0) {
          const length = Math.hypot(ax - x, az - z) + 1;
          const protects = (eye: number) => {
            this.raycast(ax, this.ground.heightAt(ax, az) + eye, az, -normalX, 0, -normalZ, length);
            return this.hit >= 0 && this.objects[this.hit].id === object;
          };
          if (!protects(1)) { if (!protects(0.5)) continue; stance = 'crouch'; }
        }
        const along = Math.hypot(bx - ax, bz - az), leanX = (bx - ax) / along * COVER_LEAN, leanZ = (bz - az) / along * COVER_LEAN;
        this.anchors.push({ object, x: ax, z: az, nx: normalX, nz: normalZ, stance, peekX: bx, peekZ: bz, leanX, leanZ });
        }
      }
    };
    for (const o of this.objects) if (o.state !== 2) {
      let height = 0;
      for (const p of o.pieces) if (p.solid) height = Math.max(height, p.y + p.height);
      const box = boxOf(o.pieces);
      add(o.id, o.x, o.z, box.x, box.z, o.angle, height < 1.12);
    }
    for (const [i, r] of (this.ground.rocks ?? []).entries()) add(-i - 1, r.x, r.z, r.radius, r.radius, 0, r.height < 1.12);
    return this.anchors;
  }
}

/** Independent stream: scenery placement never consumes deployment, combat or terrain-shape randomness. */
export function coverRandom(seed: number) { return random(seed ^ 0x6c8e9cf5); }
