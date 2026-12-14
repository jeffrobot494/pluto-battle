import type { BattlefieldPoint } from './content.ts';
import type { Navigation } from './navigation.ts';
import { VEHICLE_TYPES } from './vehicle-types.ts';
import { staticWorld } from './world-collision.ts';

export interface BattlefieldPose extends BattlefieldPoint { yaw: number }
interface Circle extends BattlefieldPoint { radius: number }
const distance = (a: BattlefieldPoint, b: BattlefieldPoint) => Math.hypot(a.x - b.x, a.z - b.z);

/** Same hull, exit lane and boarding access checks for map authoring and mission setup. */
export function vehiclePlacementIssue(nav: Navigation, pose: BattlefieldPose, type: number, slope: number,
  occupied: readonly Circle[] = [], region?: number) {
  const kind = VEHICLE_TYPES[type], world = staticWorld(nav.terrain);
  if (occupied.some(other => distance(pose, other) < kind.reach + other.radius + .35)) return 'Overlaps another battlefield asset.';
  const sn = Math.sin(pose.yaw), cs = Math.cos(pose.yaw);
  const forward = kind.reach + .55;
  const lane = (outward: number) => kind.disks.every(offset => {
    const x = pose.x + offset * sn, z = pose.z + offset * cs;
    return world.checkDrive(x, z, x + outward * sn, z + outward * cs, kind.radius, slope);
  });
  if (!lane(0)) return 'The hull needs more level, unobstructed ground.';
  if (!lane(forward) && !lane(-forward)) return 'The hull needs room to drive out.';
  const side = kind.radius + nav.radius + .16;
  const approaches = [-side, side].some(offset => {
    const x = pose.x + cs * offset, z = pose.z - sn * offset, node = nav.nodeAt(x, z);
    return node >= 0 && (region === undefined || nav.regions[node] === region)
      && world.checkMovement(x, z, pose.x, pose.z, nav.radius);
  });
  return approaches ? '' : 'Infantry need a connected path to the hull.';
}

export function rackPlacementIssue(nav: Navigation, point: BattlefieldPoint, occupied: readonly Circle[] = [], region?: number) {
  const world = staticWorld(nav.terrain);
  if (occupied.some(other => distance(point, other) < other.radius + .55)) return 'Overlaps another battlefield asset.';
  const node = nav.nodeAt(point.x, point.z);
  if (node < 0 || region !== undefined && nav.regions[node] !== region || !world.canOccupy(point.x, point.z, nav.radius))
    return 'Infantry need connected, walkable ground at the rack.';
  return '';
}

export interface FriendlyPlacement {
  navigation: Navigation; region: number; legal: (x: number, z: number, clearance: number) => boolean;
  starts: readonly BattlefieldPoint[]; enemies: readonly BattlefieldPoint[]; slope: number;
}
const firstDistance = (point: BattlefieldPoint, points: readonly BattlefieldPoint[]) =>
  points.reduce((near, other) => Math.min(near, distance(point, other)), Infinity);

function friendlyPoints(context: FriendlyPlacement, anchor?: BattlefieldPoint) {
  const { navigation: nav, region, starts, enemies } = context;
  const candidates: { point: BattlefieldPoint; score: number; ring: number; node: number }[] = [];
  for (let node = 0; node < nav.walkable.length; node++) {
    if (nav.regions[node] !== region) continue;
    const point = { x: nav.x(node), z: nav.z(node) };
    if (!context.legal(point.x, point.z, 0)) continue;
    const enemy = firstDistance(point, enemies), friendly = starts.length ? firstDistance(point, starts) : 0;
    const offset = anchor ? distance(point, anchor) : 0;
    const score = anchor ? offset : friendly - .48 * (Number.isFinite(enemy) ? enemy : 0);
    candidates.push({ point, score, ring: anchor ? Math.floor(offset) : 0, node });
  }
  candidates.sort((a, b) => a.ring - b.ring || a.score - b.score || a.node - b.node);
  return candidates.map(candidate => candidate.point);
}

function headings(point: BattlefieldPoint, enemies: readonly BattlefieldPoint[]) {
  const target = enemies.reduce<BattlefieldPoint | undefined>((closest, enemy) => !closest || distance(point, enemy) < distance(point, closest) ? enemy : closest, undefined);
  const yaw = target ? Math.atan2(target.x - point.x, target.z - point.z) : Math.PI;
  return [yaw, yaw + Math.PI / 4, yaw - Math.PI / 4, yaw + Math.PI / 2];
}

/** Returns a deterministic pose search, outward from the authored anchor or the shared default. */
export function friendlyVehiclePlacement(context: FriendlyPlacement, anchor?: BattlefieldPoint) {
  const candidates = [...(anchor ? [anchor] : []), ...friendlyPoints(context, anchor)];
  return (type: number, occupied: readonly Circle[] = []) => {
    for (const point of candidates) {
      if (!context.legal(point.x, point.z, VEHICLE_TYPES[type].reach)) continue;
      for (const yaw of headings(point, context.enemies)) {
        const pose = { ...point, yaw };
        if (!vehiclePlacementIssue(context.navigation, pose, type, context.slope, occupied, context.region)) return pose;
      }
    }
  };
}
