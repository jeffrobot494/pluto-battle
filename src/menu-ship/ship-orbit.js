// The holo map's "you are here" ship circles the planet it is at. Pure maths, in the camera's frame:
// x = screen right, y = screen up, z = towards the viewer. On screen the orbit is an ellipse round the planet,
// `across` wide and `upDown` tall (semi-axes); its top half also leans away from the viewer by `depth` so the ship
// reads as flying round the world, not across the glass.

export const SHIP_ORBIT_SECONDS = 14;
// Depth of the orbit's far side, as a fraction of its height on screen.
export const SHIP_ORBIT_DEPTH = 0.6;
// Reduced motion parks the ship on the near side, lower right, nose heading right (a clear three-quarter view).
export const SHIP_ORBIT_PARK = -Math.PI / 2 + 0.5;

/** Orbit angle at time `t` seconds (counter-clockwise seen from above); fixed when motion is off. */
export function shipOrbitAngle(t, motion, period = SHIP_ORBIT_SECONDS) {
  return motion ? -Math.PI / 2 + (2 * Math.PI * t) / period : SHIP_ORBIT_PARK;
}

const unit = (v) => { const l = Math.hypot(...v); return v.map(x => x / l); };

/**
 * Position on the orbit, the unit direction of travel and the unit orbit up (the ship's deck, leaning towards the
 * viewer so it stays in view all the way round), all in the camera frame.
 */
export function shipOrbitFrame(angle, across = 1, upDown = 1, depthRatio = SHIP_ORBIT_DEPTH) {
  const c = Math.cos(angle), s = Math.sin(angle), depth = upDown * depthRatio;
  return {
    position: [across * c, upDown * s, -depth * s],
    heading: unit([-across * s, upDown * c, -depth * c]),
    up: unit([0, depth, upDown]),
  };
}

/**
 * The orbit's semi-axes on screen. Both start at `preferred` (never below the minimum that keeps the ship, `shipHalf`
 * across, `gap` clear of the local planet's `keepOut` radius), then each obstacle ({ dx, dy, radius } on the camera
 * plane, relative to the planet: a neighbouring world or the sun) pulls in the axis that points most towards it until
 * the ellipse stops short of it. If an obstacle leaves no room the local planet wins and that axis stays at the minimum.
 */
export function shipOrbitAxes({ keepOut, shipHalf, gap, preferred, obstacles = [] }) {
  const min = keepOut + shipHalf + gap;
  let across = Math.max(min, preferred), upDown = across;
  for (const o of obstacles) {
    const d = Math.hypot(o.dx, o.dy);
    if (d === 0) continue;
    const room = d - o.radius - shipHalf - gap;
    const c = Math.abs(o.dx) / d, s = Math.abs(o.dy) / d;
    // On the ellipse the reach towards (c, s) is ab / sqrt(b²c² + a²s²); solve reach <= room for the nearer axis.
    if (room <= 0) { if (c >= s) across = min; else upDown = min; continue; }
    if (c >= s) {
      const k = upDown * upDown - room * room * s * s;
      if (k > 0) across = Math.min(across, Math.max(min, (room * upDown * c) / Math.sqrt(k)));
    } else {
      const k = across * across - room * room * c * c;
      if (k > 0) upDown = Math.min(upDown, Math.max(min, (room * across * s) / Math.sqrt(k)));
    }
  }
  return { across, upDown };
}

/** How far the ellipse reaches from its centre towards (dx, dy). */
export function shipOrbitReach(across, upDown, dx, dy) {
  const d = Math.hypot(dx, dy);
  if (d === 0) return Math.min(across, upDown);
  const c = dx / d, s = dy / d;
  return (across * upDown) / Math.sqrt(upDown * upDown * c * c + across * across * s * s);
}
