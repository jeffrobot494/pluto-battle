export interface WalkerKnee { x: number; y: number; z: number }

/** Shared reverse-jointed pose, derived from the authoritative hip/foot endpoints. */
export function walkerKnee(out: WalkerKnee, hx: number, hy: number, hz: number, fx: number, fy: number, fz: number, sn: number, cs: number) {
  const dx = fx - hx, dy = fy - hy, dz = fz - hz, safe = Math.max(.001, Math.hypot(dx, dy, dz));
  const ux = dx / safe, uy = dy / safe, uz = dz / safe;
  const along = Math.min(safe, (0.97 ** 2 - 1.00 ** 2 + safe ** 2) / (2 * safe));
  const bend = Math.min(.65, Math.sqrt(Math.max(0.04, 0.97 ** 2 - along ** 2)));
  const dot = -sn * ux - cs * uz;
  const bx = -sn - dot * ux, by = -dot * uy, bz = -cs - dot * uz, length = Math.hypot(bx, by, bz) || 1;
  out.x = hx + ux * along + bx / length * bend;
  out.y = hy + uy * along + by / length * bend;
  out.z = hz + uz * along + bz / length * bend;
  return out;
}
