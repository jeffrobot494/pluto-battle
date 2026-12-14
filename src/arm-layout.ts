import * as THREE from 'three';

/**
 * Where the dropship's cannon arms (cockpit-arms.ts) come into the mouth cockpit's view: by how many arms there are, so
 * the view stays balanced (armAnchors), and the mount each anchor gets (armMount). Pure: no model, no scene.
 *
 * Cockpit space is the mouth-cockpit GLB's: metres, y up, front +z, the pilot's right toward -x.
 */

/**
 * Where an arm's root mounting face sits (cockpit metres), and how its rest pose is turned there (radians, XYZ). The four
 * corner mounts below are top right, top left, bottom right, bottom left of the view; every other mount is one of them
 * turned about the pilot's line of sight (armMount). The exterior is never seen, so the roots float free of the hull.
 * Each arm comes in along the edge of the view near the eye, bows out away from the center (concave as the pilot sees
 * it) and hooks back so its nozzle, about 10 m out at about half the half-width from the center, points in toward the
 * middle. The corners were found by a search over mounts with the aiming of cockpit-arms.ts run on the view's center at the 9:19.5 portrait pilot
 * camera, keeping every visible part of each arm beyond the glass (so it never passes through the cockpit), its joints
 * farther from the eye toward the tip, and its middle (where not hidden by the cockpit) outward of the line from root
 * to nozzle. `mirror` builds a left-hand copy (x and the y and z turns negated).
 */
export interface ArmMount { readonly position: readonly [number, number, number]; readonly rotation: readonly [number, number, number]; readonly mirror: boolean }
export const ARM_MOUNTS: ArmMount[] = [
  { position: [-2.15, -0.45, 5.05], rotation: [-0.2, -0.2, 0.4], mirror: false },
  { position: [2.15, -0.45, 5.05], rotation: [-0.2, 0.2, -0.4], mirror: true },
  { position: [-2.0, -5.0, -1.0], rotation: [-1.2, 0.35, 0.4], mirror: false },
  { position: [2.0, -5.0, -1.0], rotation: [-1.2, -0.35, -0.4], mirror: true },
];
/**
 * Where an arm comes into the view: a point on the frame's edge, x right and y up, with the frame's corners at (±1, ±1).
 */
export interface ArmAnchor { readonly x: number; readonly y: number }
/**
 * Where `count` arms come in, by count so the view stays balanced, in build order (the first arm, the rifle's, takes the
 * first anchor). 1: top centre. 2: the middles of the right and left sides. 3: bottom right, bottom left, top centre (a
 * triangle). 4: bottom right, bottom left, top right, top left (a corner each). 5 or more: evenly spaced around the view
 * from the top, clockwise, at screen angle −90° + i·360°/count (y down), measured in the frame's own square (so the
 * corners are at ±45°), out to its edge.
 */
export function armAnchors(count: number): ArmAnchor[] {
  if (count <= 0) return [];
  if (count === 1) return [{ x: 0, y: 1 }];
  if (count === 2) return [{ x: 1, y: 0 }, { x: -1, y: 0 }];
  if (count === 3) return [{ x: 1, y: -1 }, { x: -1, y: -1 }, { x: 0, y: 1 }];
  if (count === 4) return [{ x: 1, y: -1 }, { x: -1, y: -1 }, { x: 1, y: 1 }, { x: -1, y: 1 }];
  const tidy = (v: number) => Math.round(v * 1e9) / 1e9 + 0;
  return Array.from({ length: count }, (_, i) => {
    const angle = (-90 + i * 360 / count) * Math.PI / 180;
    const x = Math.cos(angle), y = -Math.sin(angle), edge = Math.max(Math.abs(x), Math.abs(y));
    return { x: tidy(x / edge), y: tidy(y / edge) };
  });
}
/**
 * The pilot camera (hatch-scene.ts EYE, TARGET and field of view): the line of sight the corner mounts are turned about,
 * and the frame's half-extents as tangents at the 9:19.5 portrait screen the mounts were found on (66° vertical at 9:16;
 * narrower screens keep the horizontal field of view).
 */
const PILOT_EYE = new THREE.Vector3(0, 1.2, -0.85), PILOT_TARGET = new THREE.Vector3(0, 0.401365, -0.248185);
const FRAME_TAN_X = Math.tan(33 * Math.PI / 180) * 9 / 16, FRAME_TAN_Y = FRAME_TAN_X * 19.5 / 9;
/**
 * The glass the pilot sees the ground through, as a share of the frame's half-extents (the 9:19.5 portrait screen): the
 * roof hides the top of the frame and the console its bottom. Arms that come in mid-edge come in at the glass's edge.
 */
const GLASS = { side: 0.92, top: 0.7, bottom: 0.64 };
/**
 * The right-hand arm model in its root's frame, in the rest pose (arm.glb; a left-hand arm has x negated): its muzzle,
 * and the middle of its joints (where it bows out; what the pilot sees of it).
 */
const MUZZLE_REST = new THREE.Vector3(-0.263, -3.768, 1.155), MIDDLE_REST = new THREE.Vector3(-0.97, -2.41, 0.43);

/** The pilot's view: forward along the line of sight, screen right and screen up (unit vectors, cockpit space). */
const FORWARD = new THREE.Vector3().subVectors(PILOT_TARGET, PILOT_EYE).normalize();
const SCREEN_UP = new THREE.Vector3(0, 1, 0).projectOnPlane(FORWARD).normalize();
const SCREEN_RIGHT = new THREE.Vector3().crossVectors(FORWARD, SCREEN_UP);
const depthOf = (p: THREE.Vector3) => p.clone().sub(PILOT_EYE).dot(FORWARD);
/** Where a cockpit point shows on the screen, as tangents off the line of sight (x right, y up). */
const onScreen = (p: THREE.Vector3) => {
  const v = p.clone().sub(PILOT_EYE), depth = v.dot(FORWARD);
  return new THREE.Vector2(v.dot(SCREEN_RIGHT) / depth, v.dot(SCREEN_UP) / depth);
};

/**
 * The mount for an arm coming in at `anchor`. A corner gets its own mount. Any other anchor takes the nearest corner's
 * arm (right-hand for the middle column, top for the middle row), turned about the pilot's line of sight so its nozzle
 * lies on the way in from its root toward the view's centre, and placed so its root shows just beyond the glass's edge
 * at the anchor (as far out as the corner's root is beyond its corner) with the middle of the arm on the line from the
 * anchor to the centre. Where that is nearer the centre than the corner's root, the arm also sits farther off, so it
 * looks as much smaller as its room is shorter and its nozzle stays on its own side. As the pilot sees it, it is the
 * same arm, rotated and scaled on the screen.
 */
export function armMount(anchor: ArmAnchor): ArmMount {
  const right = anchor.x >= 0, top = anchor.y >= 0;
  const corner = ARM_MOUNTS[(top ? 0 : 2) + (right ? 0 : 1)];
  if (Math.abs(anchor.x) === 1 && Math.abs(anchor.y) === 1) return corner;
  const position = new THREE.Vector3().fromArray(corner.position);
  const orientation = new THREE.Quaternion().setFromEuler(new THREE.Euler(...corner.rotation));
  const local = (p: THREE.Vector3) => p.clone().setX(corner.mirror ? -p.x : p.x);
  const root = onScreen(position), heading = onScreen(local(MUZZLE_REST).applyQuaternion(orientation).add(position)).sub(root);
  // Out beyond the glass's edge as far as the corner's root is beyond its corner.
  const reach = root.length() / Math.hypot(FRAME_TAN_X, FRAME_TAN_Y);
  const goal = new THREE.Vector2(anchor.x * FRAME_TAN_X * GLASS.side, anchor.y * FRAME_TAN_Y * (top ? GLASS.top : GLASS.bottom)).multiplyScalar(reach);
  const scale = Math.min(1, goal.length() / root.length());
  // Counterclockwise on the screen is about the axis from the view back toward the eye.
  const turn = Math.atan2(-goal.y, -goal.x) - Math.atan2(heading.y, heading.x);
  const q = new THREE.Quaternion().setFromAxisAngle(FORWARD.clone().negate(), turn).multiply(orientation);
  const depth = depthOf(position) / scale;
  const placed = PILOT_EYE.clone().addScaledVector(FORWARD, depth).addScaledVector(SCREEN_RIGHT, goal.x * depth).addScaledVector(SCREEN_UP, goal.y * depth);
  // Slide it across so the middle of the arm is on the line in from the anchor.
  const middle = local(MIDDLE_REST).applyQuaternion(q).add(placed), seen = onScreen(middle), along = goal.clone().normalize();
  const off = seen.clone().sub(along.multiplyScalar(seen.dot(along))), middleDepth = depthOf(middle);
  placed.addScaledVector(SCREEN_RIGHT, -off.x * middleDepth).addScaledVector(SCREEN_UP, -off.y * middleDepth);
  const rotation = new THREE.Euler().setFromQuaternion(q);
  return { position: [placed.x, placed.y, placed.z], rotation: [rotation.x, rotation.y, rotation.z], mirror: corner.mirror };
}
