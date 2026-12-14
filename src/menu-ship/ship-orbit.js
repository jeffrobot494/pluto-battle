// The holo map's "you are here" ship circles the planet it is at. Pure maths, in the camera's frame:
// x = screen right, y = screen up, z = towards the viewer. The orbit is a unit circle tilted back from the screen by
// `tilt`, so its far half sits above the planet on screen and its near half below; the radius scales it.

export const SHIP_ORBIT_SECONDS = 14;
export const SHIP_ORBIT_TILT = 0.8;
// Reduced motion parks the ship on the near side, lower right, nose heading right (a clear three-quarter view).
export const SHIP_ORBIT_PARK = -Math.PI / 2 + 0.5;

/** Orbit angle at time `t` seconds (counter-clockwise seen from above); fixed when motion is off. */
export function shipOrbitAngle(t, motion, period = SHIP_ORBIT_SECONDS) {
  return motion ? -Math.PI / 2 + (2 * Math.PI * t) / period : SHIP_ORBIT_PARK;
}

/**
 * Position on the unit orbit, the unit direction of travel and the orbit's up (the ship's deck), all in the camera
 * frame. Up leans towards the viewer by `tilt`, so the deck stays in view all the way round.
 */
export function shipOrbitFrame(angle, tilt = SHIP_ORBIT_TILT) {
  const c = Math.cos(angle), s = Math.sin(angle), st = Math.sin(tilt), ct = Math.cos(tilt);
  // Second in-plane axis: up the screen and away from the viewer.
  return {
    position: [c, s * st, -s * ct],
    heading: [-s, c * st, -c * ct],
    up: [0, ct, st],
  };
}
