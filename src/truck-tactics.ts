import { CONFIG } from './config.ts';
import { DRIVER, GUNNER, PASSENGER, Maneuver, TRUCK_TYPE, VEHICLE_TYPES, angleDelta, isGround, type GroundDrive } from './vehicle-types.ts';
import type { VehicleFleet } from './vehicles.ts';
import { maneuverName, type RecoveryCheck, type RouteBlock, type RouteCheck, type RouteTrace } from './truck-trace.ts';
import type { Navigation } from './navigation.ts';

const SAMPLES = 4, STRIDE = 0.28, SHORTLIST = 3, MAX_ROUTES = 26;
const BEND_STEP = 0.35;
const RAM_REAIM = 0.3;
const SIDES = [-1, 1];
const MAX_DECISIONS = 32;
/** Seconds of queue age an urgent (blocked) re-plan is worth over a routine one. */
const URGENT_LEAD = 2;
const TRAFFIC = 2;
const DETOUR_ANGLES = [0.50, -0.50, 0.95, -0.95, 1.50, -1.50];
const RECOVERY_DIRECTIONS = [-1, 1];
const RECOVERY_STEERING = [0.4, -0.4];
const RECOVERY_DISTANCE = 0.85;
const RECOVERY_DISTANCES = [RECOVERY_DISTANCE, 0.3];
const SHORT_RECOVERY_SPEED = 0.8;
/** Seconds before a truck that found no clear move plans again. */
const HOLD_RETRY = 0.25;
const RECOVERY_STEPS = Math.ceil(0.7 / CONFIG.step);
/** Longest field chain a route can follow (cells), whatever the lookahead. */
const MAX_CHAIN = 64;
/** Beyond turret range plus this, a target is far enough for the route to matter; closer, the fight is local. */
const LOCAL_FIGHT = 2;
/** How a truck's last plan aimed: from the truck field, straight (clear line), or straight as a fallback. */
export const ROUTE_STATES = ['none', 'straight', 'route', 'disabled', 'no-graph', 'not-ready', 'unknown-cell'] as const;
export type RouteState = typeof ROUTE_STATES[number];
const STRAIGHT = 1, ROUTED = 2, DISABLED = 3, NO_GRAPH = 4, NOT_READY = 5, UNKNOWN_CELL = 6;

class Route {
  mode: Maneuver = Maneuver.Hold;
  yaw = 0;
  speed = 0;
  /** Signed radians per second for a continuous bend, NaN for a fixed heading. */
  turnRate = NaN;
  clearSteps = SAMPLES;
  target = -1;
  score = -Infinity;
  /** Aimed along the truck route: scores progress as field distance, not straight-line distance. */
  routed = false;
  readonly x = new Float64Array(SAMPLES);
  readonly z = new Float64Array(SAMPLES);
  readonly heading = new Float64Array(SAMPLES);
  readonly velocity = new Float64Array(SAMPLES);
}

/** One score for approaches, passes, charges and exits. The expensive checks only run on the shortlist. */
export class TruckTactics {
  private readonly selected = new Int32Array(MAX_DECISIONS);
  private readonly priority = new Float64Array(MAX_DECISIONS);
  private readonly density: Uint32Array[];
  private readonly footCounts: Uint16Array;
  private readonly truckCells: Int32Array;
  private readonly width: number;
  private densityTick = -Infinity;
  private readonly threats = new Int32Array(8);
  private readonly threatDistance = new Float64Array(8);
  private readonly groups = new Int32Array(3);
  private readonly routes = Array.from({ length: MAX_ROUTES }, () => new Route());
  private readonly ramStamp: Uint32Array;
  private ramQuery = 0;
  private routeCount = 0;
  private detailLeft = 0;
  /** Per truck: how its last plan aimed (index into ROUTE_STATES). */
  readonly routeState: Uint8Array;
  private readonly chain = new Int32Array(MAX_CHAIN);
  /** The current plan's truck field: null when the plan falls back to straight lines. */
  private routeNav: Navigation | null = null;
  private routeField: Float32Array | null = null;
  private routeStart = Infinity;
  private routeYaw = NaN;
  private escapeYaw = NaN;
  private routeTargetX = NaN;
  private routeTargetZ = NaN;
  private routeUsed = false;

  private readonly f: VehicleFleet;
  /** A ground vehicle's driving stat (its live tuning value). */
  private stat(v: number, key: Exclude<keyof GroundDrive, 'ramCause' | 'crowdRisk' | 'crushesAllies'>) {
    const value = this.f.sim.tuning[VEHICLE_TYPES[this.f.type[v]].drive![key]];
    return key === 'speed' || key === 'reverseSpeed' || key === 'ramSpeed' ? value * this.f.sim.movementScale : value;
  }
  constructor(f: VehicleFleet) {
    this.f = f;
    this.width = f.sim.grid.columns + 1;
    this.density = Array.from({ length: 3 }, () => new Uint32Array(this.width * (f.grid.rows + 1)));
    this.footCounts = new Uint16Array(f.grid.heads.length);
    this.truckCells = new Int32Array(f.active.length);
    this.ramStamp = new Uint32Array(f.sim.capacity);
    this.routeState = new Uint8Array(f.active.length);
  }

  /** Reads the truck field at the truck's cell and follows it for one plan. Returns the fallback state, or 0. */
  private prepareRoute(v: number, cruise: boolean) {
    const f = this.f, t = f.sim.tuning;
    this.routeNav = this.routeField = null; this.routeYaw = this.escapeYaw = NaN; this.routeStart = Infinity; this.routeUsed = false;
    if (!t.truckPathing) return DISABLED;
    if (!f.truckGraph) return NO_GRAPH;
    const nav = f.driveFields(f.type[v]).ready(f.team[v]);
    if (!nav) return NOT_READY;
    const field = nav.fields[f.team[v]].distance, node = nav.nodeAt(f.x[v], f.z[v]);
    if (node < 0 || !Number.isFinite(field[node])) return UNKNOWN_CELL;
    this.routeNav = nav; this.routeField = field; this.routeStart = field[node];
    this.routeYaw = this.follow(v, nav, field, node, -1, true);
    if (!cruise) this.escapeYaw = this.follow(v, nav, field, node, 1, false);
    return 0;
  }

  /**
   * Follows the field from `node` for the route lookahead (downhill toward the enemy, or uphill away from it),
   * then string-pulls: aims at the farthest chain cell a straight drive reaches past static obstacles.
   * Returns the heading, or NaN when the truck already sits at a local extreme.
   */
  private follow(v: number, nav: Navigation, field: Float32Array, node: number, sign: number, record: boolean) {
    const f = this.f, t = f.sim.tuning, x = f.x[v], z = f.z[v], chain = this.chain;
    let current = node, walked = 0, length = 0;
    while (walked < t.truckRouteLookahead && length < MAX_CHAIN) {
      let best = -1, step = 0, score = field[current];
      for (let dir = 0; dir < 8; dir++) if (nav.edges[current] & 1 << dir) {
        const next = current + nav.offsets[dir], d = field[next];
        if (Number.isFinite(d) && (sign < 0 ? d < score - 1e-5 : d > score + 1e-5)) { score = d; best = next; step = nav.costs[dir]; }
      }
      if (best < 0) break;
      chain[length++] = current = best; walked += step;
    }
    if (!length) return NaN;
    let pick = chain[0];
    const radius = VEHICLE_TYPES[f.type[v]].radius;
    for (let k = length - 1; k > 0; k--) if (f.sim.collision.static.checkDrive(x, z, nav.x(chain[k]), nav.z(chain[k]), radius, t.truckSlope)) { pick = chain[k]; break; }
    if (record) { this.routeTargetX = nav.x(pick); this.routeTargetZ = nav.z(pick); }
    return Math.atan2(nav.x(pick) - x, nav.z(pick) - z);
  }

  /**
   * The heading candidates for a target are built around: the straight line while it is clear of static obstacles
   * for 1.5x the lookahead (open-field behaviour is unchanged) or the fight is local, otherwise the truck route.
   */
  private aim(v: number, tx: number, tz: number, toward: number, distance: number) {
    const nav = this.routeNav;
    if (!nav || !Number.isFinite(this.routeYaw)) return toward;
    // Always-route: follow the field wherever it has a route, even in the open and in close fights.
    if (this.f.sim.tuning.truckRouteAlways) { this.routeUsed = true; return this.routeYaw; }
    if (distance <= this.f.rangeOf(v) + LOCAL_FIGHT) return toward;
    const f = this.f, t = f.sim.tuning, x = f.x[v], z = f.z[v], goal = nav.nodeAt(tx, tz);
    const gx = goal >= 0 ? nav.x(goal) : tx, gz = goal >= 0 ? nav.z(goal) : tz, length = Math.hypot(gx - x, gz - z);
    const k = Math.min(1, 1.5 * t.truckRouteLookahead / Math.max(length, 1e-6));
    if (f.sim.collision.static.checkDrive(x, z, x + (gx - x) * k, z + (gz - z) * k, VEHICLE_TYPES[f.type[v]].radius, t.truckSlope)) return toward;
    this.routeUsed = true;
    return this.routeYaw;
  }

  private routeTrace(v: number): RouteTrace {
    const routed = this.routeState[v] === ROUTED;
    return {
      state: ROUTE_STATES[this.routeState[v]], fieldDistance: Number.isFinite(this.routeStart) ? this.routeStart : null,
      heading: Number.isFinite(this.routeYaw) ? this.routeYaw : null,
      target: routed ? { x: this.routeTargetX, z: this.routeTargetZ } : null,
      escape: Number.isFinite(this.escapeYaw) ? this.escapeYaw : null,
    };
  }

  private refreshDensity() {
    const sim = this.f.sim;
    if (sim.tick - this.densityTick < 6) return;
    this.densityTick = sim.tick;
    const g = sim.grid, trucks = this.f.grid, w = this.width, [a, b, traffic] = this.density;
    this.footCounts.fill(0);
    this.truckCells.set(trucks.cell);
    for (let i = 0; i < sim.used; i++) {
      const cell = g.cell[i];
      if (cell >= 0 && sim.grounded[i] && this.f.onFoot(i)) this.footCounts[cell]++;
    }
    for (let r = 0; r < g.rows; r++) {
      let sumA = 0, sumB = 0, sumTraffic = 0;
      for (let c = 0; c < g.columns; c++) {
        const src = r * g.columns + c, dst = (r + 1) * w + c + 1;
        sumA += g.teamCounts[0][src]; sumB += g.teamCounts[1][src];
        sumTraffic += this.footCounts[src] + trucks.teamCounts[0][src] + trucks.teamCounts[1][src];
        a[dst] = a[dst - w] + sumA; b[dst] = b[dst - w] + sumB;
        traffic[dst] = traffic[dst - w] + sumTraffic;
      }
    }
  }

  private count(x: number, z: number, population: number, radius: number, ownCell = -1) {
    const g = this.f.sim.grid, w = this.width, a = this.density[population];
    const l = g.column(x - radius), r = g.column(x + radius) + 1;
    const firstRow = g.row(z - radius), lastRow = g.row(z + radius);
    const t = firstRow * w, b = (lastRow + 1) * w;
    let total = a[b + r] + a[t + l] - a[t + r] - a[b + l];
    if (ownCell >= 0 && total) {
      const row = Math.floor(ownCell / g.columns), col = ownCell % g.columns;
      if (row >= firstRow && row <= lastRow && col >= l && col < r) total--;
    }
    return total;
  }
  enemiesNear(x: number, z: number, team: number, radius: number) {
    return this.count(x, z, 1 - team, radius);
  }
  /**
   * How tightly enemies pack around a spot the truck would drive to. A lone soldier or a thin line only faces the
   * bumper, but a tight group closes around the cab and shoots the riders from the sides. A long line keeps few of
   * them close; a blob keeps them all close.
   */
  private crowd(x: number, z: number, team: number) {
    const close = this.enemiesNear(x, z, team, 2.5);
    return close + 0.4 * Math.max(0, this.enemiesNear(x, z, team, 6) - close);
  }
  /** Fear of ending up in that crowd: none for a small knot, then rising steeply with its size. */
  private crowdFear(crowd: number) {
    return this.f.sim.tuning.truckCrowdRisk * 0.3 * Math.max(0, crowd - 2.5) ** 2;
  }

  schedule() {
    const f = this.f, sim = f.sim, t = sim.tuning, now = sim.time, cap = Math.max(1, Math.min(MAX_DECISIONS, t.truckDecisionsPerTick | 0));
    const started = performance.now();
    this.refreshDensity();
    let size = 0;
    for (let n = 0; n < f.count; n++) {
      const v = f.active[n];
      if (!isGround(f.type[v]) || f.team[v] > 1 || VEHICLE_TYPES[f.type[v]].crew.full && !f.operational(v)) continue;
      if (f.due[v] > now || !f.urgent[v] && (f.exitLeft[v] > 0 || f.committedUntil[v] > now)) continue;
      // A priority boost gets a blocked truck moving ahead of routine re-plans (those trucks are still driving),
      // even when 1,000 trucks keep the queue full. Age eventually outranks urgency.
      const key = f.urgent[v] ? f.due[v] - URGENT_LEAD : Math.max(f.due[v], f.committedUntil[v]);
      if (size >= cap && key >= this.priority[size - 1]) continue;
      let i = Math.min(size, cap - 1);
      while (i > 0 && key < this.priority[i - 1]) {
        this.priority[i] = this.priority[i - 1]; this.selected[i] = this.selected[i - 1]; i--;
      }
      this.priority[i] = key; this.selected[i] = v; size = Math.min(cap, size + 1);
    }
    if (!size) { f.metrics.planningMs += performance.now() - started; return; }
    this.detailLeft = size * SHORTLIST;
    // Stranded trucks reserve drivers before any of this batch's support seats.
    for (let n = 0; n < size; n++) if (f.seat(this.selected[n], DRIVER) < 0) f.recruit(this.selected[n]);
    for (let n = 0; n < size; n++) {
      const v = this.selected[n], ready = f.urgent[v] ? f.due[v] : Math.max(f.due[v], f.committedUntil[v]), waiting = Math.max(0, now - ready);
      f.metrics.decisions++; f.metrics.queueDelay += waiting; f.metrics.maxQueueDelay = Math.max(f.metrics.maxQueueDelay, waiting);
      f.due[v] = now + t.truckDecisionInterval; f.urgent[v] = 0;
      f.recoverAt[v] = now + Math.min(t.truckDecisionInterval, 0.36);
      if (f.seat(v, DRIVER) >= 0) {
        if (f.seat(v, GUNNER) < 0 || f.seat(v, PASSENGER) < 0) f.recruit(v);
        this.plan(v, waiting);
      }
    }
    f.metrics.planningMs += performance.now() - started;
  }

  private locateGroups(v: number, reach: number, gunner: number) {
    const f = this.f, sim = f.sim, g = sim.grid, team = 1 - f.team[v], x = f.x[v], z = f.z[v];
    this.threats.fill(-1); this.threatDistance.fill(Infinity); this.groups.fill(-1);
    const left = g.column(x - reach), right = g.column(x + reach), near = g.row(z - reach), far = g.row(z + reach);
    for (let row = near; row <= far; row++) for (let col = left; col <= right; col++) {
      const cell = row * g.columns + col;
      if (!g.teamCounts[team][cell]) continue;
      for (let i = g.heads[cell]; i >= 0; i = g.next[i]) {
        if (sim.team[i] !== team) continue;
        const dx = sim.x[i] - x, dz = sim.z[i] - z, d = dx * dx + dz * dz;
        const sector = +(dx < 0) + 2 * +(dz < 0) + 4 * +(Math.abs(dx) > Math.abs(dz));
        if (d < this.threatDistance[sector]) { this.threatDistance[sector] = d; this.threats[sector] = i; }
      }
    }
    const target = gunner < 0 ? -1 : sim.byId.get(sim.target[gunner]) ?? -1;
    let found = 0;
    if (target >= 0 && sim.hp[target] > 0 && sim.team[target] === team && Math.hypot(sim.x[target] - x, sim.z[target] - z) <= reach) this.groups[found++] = target;
    for (let n = 0; n < 8 && found < this.groups.length; n++) {
      let best = -1, distance = Infinity;
      for (let k = 0; k < 8; k++) if (this.threatDistance[k] < distance) { distance = this.threatDistance[k]; best = k; }
      if (best < 0) break;
      const i = this.threats[best]; this.threatDistance[best] = Infinity;
      let same = false;
      for (let k = 0; k < found; k++) {
        const j = this.groups[k];
        if (Math.hypot(sim.x[i] - sim.x[j], sim.z[i] - sim.z[j]) < 3.2) { same = true; break; }
      }
      if (!same) this.groups[found++] = i;
    }
  }

  private plan(v: number, waiting: number) {
    const f = this.f, sim = f.sim, t = sim.tuning, gunner = f.gunner(v), range = f.rangeOf(v);
    const trace = f.trace;
    const x = f.x[v], z = f.z[v], yaw = f.yaw[v], enemy = 1 - f.team[v];
    // A truck with no clear cruise route can work its way out on a shorter sweep.
    const recovering = f.speed(v) < 1.5 && (f.blocked[v] || f.mode[v] === Maneuver.Hold);
    const top = this.stat(v, 'speed'), back = this.stat(v, 'reverseSpeed');
    const speed = recovering ? Math.min(top, 2.8) : top;
    const reverse = recovering ? Math.min(back, 1.7) : back;
    const armed = gunner >= 0 && sim.weaponsEnabled && range > 0;
    const standoff = this.standoff(range);
    this.locateGroups(v, Math.max(range + 3, 13), gunner);
    this.routeCount = 0;
    if (f.hasReservation(v) && f.canWaitForPickup(v)) {
      this.commit(v, Maneuver.Pickup, yaw, 0);
      trace?.decision(v, 'pickup', waiting, 0, [], null);
      return;
    }
    // Keep precision steering for recovery and for drivers whose only objective is reaching the route endpoint.
    const cruise = f.type[v] === TRUCK_TYPE && !recovering && (armed || t.truckRamAggression > 0);
    const fallback = this.prepareRoute(v, cruise);
    let trafficAhead = 0, firstAim = 0, firstRouted = false;
    for (let n = 0; n < this.groups.length; n++) {
      const i = this.groups[n];
      if (n && i < 0) break;
      const tx = i < 0 ? sim.centerX[enemy] : sim.x[i], tz = i < 0 ? sim.centerZ[enemy] : sim.z[i];
      const toward = Math.atan2(tx - x, tz - z), distance = Math.hypot(tx - x, tz - z);
      // Approach and both passes open around the route heading once a wall stands in the straight line.
      const aim = cruise && n > 0 ? toward : this.aim(v, tx, tz, toward, distance), routed = aim !== toward;
      if (n === 0) { firstAim = aim; firstRouted = routed; }
      if (cruise) {
        if (n === 0) this.bends(v, i, tx, tz, aim, distance, armed, standoff, routed);
      } else if (n === 0) trafficAhead = this.add(v, Maneuver.Approach, aim, speed * 0.75, i, routed);
      else if (distance > standoff + 0.6) this.add(v, Maneuver.Approach, aim, speed * 0.75, i, routed);
      if (!cruise && armed) {
        const offset = distance > standoff + 3 ? 0.72 : distance > standoff ? 1.12 : distance < standoff - 2.3 ? 2.10 : 1.59;
        this.add(v, Maneuver.Pass, aim + offset, speed * 0.72, i, routed);
        this.add(v, Maneuver.Pass, aim - offset, speed * 0.72, i, routed);
      }
      // A firing pass keeps its target abeam, so a cruising truck may still turn in on a target beside it.
      if (i >= 0 && t.truckRamAggression > 0 && distance < top * 1.4 + 6 && (!cruise ||
        f.onFoot(i) && Math.abs(angleDelta(toward, yaw)) < 1.9)) this.add(v, Maneuver.Ram, toward, top, i);
    }
    this.routeState[v] = fallback || (this.routeUsed ? ROUTED : STRAIGHT);
    const m = f.metrics; m.routeQueries++;
    if (fallback === DISABLED) m.fallbackDisabled++;
    else if (fallback === NO_GRAPH) m.fallbackNoGraph++;
    else if (fallback === NOT_READY) m.fallbackNotReady++;
    else if (fallback === UNKNOWN_CELL) m.fallbackUnknownCell++;
    else if (this.routeUsed) m.routeUsed++; else m.routeStraight++;
    const toward = this.groups[0] < 0 ? Math.atan2(sim.centerX[enemy] - x, sim.centerZ[enemy] - z)
      : Math.atan2(sim.x[this.groups[0]] - x, sim.z[this.groups[0]] - z);
    // Recovery searches toward the gap the route leads to, not toward the enemy behind the wall.
    if (!cruise && (trafficAhead > 0 || f.blocked[v] || f.mode[v] === Maneuver.Detour)) {
      for (const angle of DETOUR_ANGLES) this.add(v, Maneuver.Detour, firstAim + angle, speed * 0.66, this.groups[0], firstRouted);
    }
    // Climbing the field retreats along drivable ground rather than straight back into a wall.
    if (!cruise) {
      if (firstRouted && Number.isFinite(this.escapeYaw)) this.add(v, Maneuver.Escape, this.escapeYaw, speed * 0.8, this.groups[0]);
      this.add(v, Maneuver.Escape, toward + Math.PI, speed * 0.8, this.groups[0]);
      this.add(v, Maneuver.Escape, yaw, speed * 0.72, this.groups[0]);
      this.add(v, Maneuver.Escape, yaw + 0.62, speed * 0.66, this.groups[0]);
      this.add(v, Maneuver.Escape, yaw - 0.62, speed * 0.66, this.groups[0]);
      this.add(v, Maneuver.Reverse, yaw, -reverse, this.groups[0]);
      this.add(v, Maneuver.Reverse, yaw + 0.75, -reverse, this.groups[0]);
      this.add(v, Maneuver.Reverse, yaw - 0.75, -reverse, this.groups[0]);
    }
    let best: Route | null = null, score = -Infinity, selectedCheck: number | null = null;
    const checks: RouteCheck[] | undefined = trace ? [] : undefined;
    // Keep some of the global budget for later trucks even if this one has no clear route.
    for (let n = 0; n < SHORTLIST && this.detailLeft > 0; n++) {
      let candidate: Route | null = null;
      for (let k = 0; k < this.routeCount; k++) if (this.routes[k].score > (candidate?.score ?? -Infinity)) candidate = this.routes[k];
      if (!candidate) break;
      const coarse = candidate.score; candidate.score = -Infinity;
      this.detailLeft--; f.metrics.detailedPaths++;
      const check: RouteCheck | undefined = checks && {
        mode: maneuverName(candidate.mode), yaw: candidate.yaw, speed: candidate.speed,
        turnRate: Number.isFinite(candidate.turnRate) ? candidate.turnRate : undefined,
        targetId: candidate.target < 0 ? null : sim.id[candidate.target], coarseScore: coarse, score: null, blockedBy: null,
      };
      const detail = this.detail(v, candidate, armed, range, check);
      if (check) {
        check.score = Number.isFinite(detail) ? coarse + detail : null;
        checks!.push(check);
      }
      if (coarse + detail > score) { best = candidate; score = coarse + detail; selectedCheck = n; }
      // The best coarse path is open and has a clear exit. Save the other sweeps for obstructed plans.
      if (Number.isFinite(candidate.turnRate) && candidate.clearSteps === SAMPLES && detail >= 0.5) break;
    }
    if (best) {
      this.commit(v, best.mode, best.yaw, best.speed);
      // A charge homes in: re-aim often, or a truck at speed sweeps past a target it started turning toward.
      if (best.mode === Maneuver.Ram) this.revisit(v, RAM_REAIM);
      if (Number.isFinite(best.turnRate)) {
        f.turnRate[v] = best.turnRate;
        // Revisit a narrowing lane before reaching the last clear sample.
        this.revisit(v, (best.clearSteps - 1) * BEND_STEP);
      }
      if (gunner >= 0 && best.target >= 0 && (best.mode === Maneuver.Pass || best.mode === Maneuver.Approach)) sim.target[gunner] = sim.id[best.target];
      if (trace && checks) trace.decision(v, 'route-selected', waiting, this.routeCount, checks, selectedCheck, [], this.routeTrace(v));
      return;
    }
    // A truck can stop inside the planner's extra clearance after a collision.
    // Test straight, slow recovery at the physical footprint so it can leave that margin.
    const recovery: RecoveryCheck[] | undefined = trace ? [] : undefined;
    const blocker = f.ground.lastBlocker;
    let reverseRock: number | null = null;
    // In dense traffic a full-length move is often blocked while a short one is clear; take the short one at a crawl.
    for (const distance of RECOVERY_DISTANCES) for (const direction of RECOVERY_DIRECTIONS) {
      const tx = x + direction * f.sin[v] * distance, tz = z + direction * f.cos[v] * distance;
      const clear = f.ground.clear(v, x, z, yaw, tx, tz, yaw, 0, 'all', undefined, blocker);
      const reverse = direction < 0;
      if (recovery) recovery.push({
        direction: reverse ? 'reverse' : 'forward',
        blockedBy: clear ? null : this.routeBlock(reverse ? 'reverse-fallback' : 'forward-fallback', x, z, tx, tz),
      });
      if (!clear) {
        if (reverse) reverseRock = blocker.kind === 'rock' ? blocker.id : null;
        continue;
      }
      const speed = direction * Math.min(distance === RECOVERY_DISTANCE ? 2 : SHORT_RECOVERY_SPEED, reverse ? back : top);
      this.commit(v, reverse ? Maneuver.Reverse : Maneuver.Escape, yaw, speed);
      // The short probe only guarantees room for part of an interval. Back all the way out when space permits.
      if (f.type[v] === TRUCK_TYPE) {
        const duration = Math.max(t.truckDecisionInterval, t.truckCommitment), run = speed * duration;
        if (Math.abs(run) > distance && (distance < RECOVERY_DISTANCE ||
          !f.ground.clear(v, x, z, yaw, x + f.sin[v] * run, z + f.cos[v] * run, yaw, 0, 'all'))) {
          this.revisit(v, distance / Math.abs(speed));
        }
      }
      if (trace && checks) trace.decision(v, reverse ? 'fallback-reverse' : 'fallback-forward', waiting, this.routeCount, checks, null, recovery, this.routeTrace(v));
      return;
    }
    // A rock alongside the chassis can cut off both straight paths.
    if (reverseRock !== null && blocker.kind === 'rock' && blocker.id === reverseRock) {
      const reverseSpeed = -Math.min(2, back);
      for (const steering of RECOVERY_STEERING) {
        if (!this.checkSteeredReverse(v, steering, reverseSpeed, recovery)) continue;
        this.commit(v, Maneuver.Reverse, yaw + steering, reverseSpeed);
        if (trace && checks) trace.decision(v, 'fallback-reverse', waiting, this.routeCount, checks, null, recovery, this.routeTrace(v));
        return;
      }
    }
    this.commit(v, Maneuver.Hold, yaw, 0);
    // Traffic that blocks every move now usually clears within a fraction of a second; look again soon.
    f.due[v] = sim.time + HOLD_RETRY; f.committedUntil[v] = sim.time; f.urgent[v] = 1;
    if (trace && checks) trace.decision(v, 'no-clear-route', waiting, this.routeCount, checks, null, recovery, this.routeTrace(v));
  }

  private checkSteeredReverse(v: number, steering: number, speed: number, recovery?: RecoveryCheck[]) {
    const f = this.f, startX = f.x[v], startZ = f.z[v], heading = f.yaw[v] + steering;
    let x = startX, z = startZ, yaw = f.yaw[v], vx = f.vx[v], vz = f.vz[v];
    // Near a rock, one long chord can cross the obstacle even when the actual turn clears it.
    for (let n = 0; n < RECOVERY_STEPS; n++) {
      const next = f.ground.nextMotion(yaw, vx, vz, Math.hypot(vx, vz), heading, speed, f.type[v]);
      const tx = x + next.vx * CONFIG.step, tz = z + next.vz * CONFIG.step;
      if (!f.ground.clear(v, x, z, yaw, tx, tz, next.yaw, 0, 'all')) {
        recovery?.push({ direction: 'reverse', steering, blockedBy: this.routeBlock('reverse-fallback', x, z, tx, tz) });
        return false;
      }
      x = tx; z = tz; yaw = next.yaw; vx = next.vx; vz = next.vz;
      if ((x - startX) ** 2 + (z - startZ) ** 2 >= RECOVERY_DISTANCE ** 2) break;
    }
    recovery?.push({ direction: 'reverse', steering, blockedBy: null });
    return true;
  }

  private standoff(range: number) {
    const sim = this.f.sim, gap = Math.max(0, range - sim.rifle.range);
    return Math.min(range - Math.min(0.12, gap * 0.12), sim.rifle.range + gap * sim.tuning.truckStandoff);
  }

  private commit(v: number, mode: Maneuver, yaw: number, speed: number) {
    const f = this.f;
    f.turnRate[v] = 0;
    f.mode[v] = mode; f.desiredYaw[v] = yaw; f.desiredSpeed[v] = speed; f.exitLeft[v] = 0; f.blocked[v] = f.stalledTicks[v] = 0;
    f.committedUntil[v] = f.sim.time + (mode === Maneuver.Pickup ? 0.35 : f.sim.tuning.truckCommitment);
  }

  private revisit(v: number, seconds: number) {
    const f = this.f, now = f.sim.time;
    f.due[v] = Math.min(f.due[v], now + seconds);
    f.committedUntil[v] = Math.min(f.committedUntil[v], now + seconds);
  }

  private routeBlock(segment: RouteBlock['segment'], x: number, z: number, tx: number, tz: number): RouteBlock {
    return { segment, from: { x, z }, to: { x: tx, z: tz }, blocker: { ...this.f.ground.lastBlocker } };
  }

  /** One fan per truck, independent of the number of enemies. Include the natural curvature of a firing pass. */
  private bends(v: number, target: number, tx: number, tz: number, aim: number, distance: number, armed: boolean, stand: number, routed: boolean) {
    const f = this.f, t = f.sim.tuning, top = t.truckSpeed * f.sim.movementScale;
    const pass = armed && distance < stand + top && (!routed || this.routeStart < stand + top + 3);
    const full = t.truckTurnRate / (1 + 0.075 * top);
    const orbit = Math.min(full * 0.8, top / Math.max(1, stand));
    const add = (rate: number, speed: number) => this.bend(v, target, tx, tz, aim, distance, pass ? stand : 0, routed, rate, speed);
    add(0, top);
    if (!pass) this.add(v, Maneuver.Approach, aim, top * 0.8, target, routed);
    for (const side of SIDES) {
      add(side * orbit * 0.5, top);
      add(side * orbit, top);
      add(side * (orbit + full) * 0.5, top);
      add(side * full, top);
      add(side * orbit, top * 0.6);
      add(side * full, top * 0.6);
      add(side * t.truckTurnRate, top * 0.53);
      add(side * t.truckTurnRate, top * 0.28);
    }
    add(0, top * 0.48);
  }

  /** Rank arcs using the shared clearance and traffic grids. Only shortlisted arcs sweep the full footprint. */
  private bend(v: number, target: number, tx: number, tz: number, aim: number, initial: number, stand: number,
    routed: boolean, rate: number, speed: number) {
    const f = this.f, sim = f.sim, t = sim.tuning, nav = t.truckPathing && f.truckNavigation, r = this.routes[this.routeCount++];
    r.mode = stand ? Maneuver.Pass : Maneuver.Approach;
    r.target = target; r.speed = speed; r.turnRate = rate; r.yaw = f.yaw[v] + rate * BEND_STEP; r.clearSteps = SAMPLES;
    let x = f.x[v], z = f.z[v], yaw = f.yaw[v], forward = f.vx[v] * f.sin[v] + f.vz[v] * f.cos[v];
    let lateral = f.vx[v] * f.cos[v] - f.vz[v] * f.sin[v];
    const lag = Math.max(0, 1 / t.truckGrip - CONFIG.step);
    let travel = 0, risk = 0, lane = 0, obstacle = 0, crowded = 0;
    const tangent = Math.sign((tx - x) * f.cos[v] - (tz - z) * f.sin[v]);
    for (let n = 0; n < SAMPLES; n++) {
      const after = forward + Math.max(-t.truckBraking * BEND_STEP, Math.min(t.truckAcceleration * BEND_STEP, speed - forward));
      const velocity = (forward + after) * 0.5, maxTurn = t.truckTurnRate / (1 + 0.075 * Math.abs(velocity));
      const turn = Math.max(-maxTurn, Math.min(maxTurn, rate)), mid = yaw + turn * BEND_STEP * 0.5;
      // Grip leaves velocity trailing the nose. Carry the initial slide into the first segment.
      const slip = -velocity * turn * lag, sideways = slip + (lateral - slip) * Math.min(1, lag / BEND_STEP);
      const sn = Math.sin(mid), cs = Math.cos(mid);
      const dx = (velocity * sn + sideways * cs) * BEND_STEP, dz = (velocity * cs - sideways * sn) * BEND_STEP;
      x += dx; z += dz; yaw += turn * BEND_STEP; forward = after; lateral = slip; travel += velocity * BEND_STEP;
      r.x[n] = x; r.z[n] = z; r.heading[n] = yaw; r.velocity[n] = Math.abs(after);
      let room = Math.min(sim.grid.halfWidth - Math.abs(x), sim.grid.halfDepth - Math.abs(z)) - 0.8;
      if (nav) {
        for (let k = 0; k < 4; k++) room = Math.min(room, nav.clearance[sim.terrain.cell(x - dx * k / 4, z - dz * k / 4)]);
      }
      obstacle += room <= 0 ? (SAMPLES - n) * 3 : Math.max(0, 1.2 - room);
      const traffic = Math.max(this.count(x, z, TRAFFIC, 0.85, this.truckCells[v]),
        this.count(x - dx * 0.5, z - dz * 0.5, TRAFFIC, 0.85, this.truckCells[v]));
      risk += Math.log1p(traffic) * t.truckFriendlyRisk;
      crowded = Math.max(crowded, this.crowd(x, z, f.team[v]));
      if (stand) {
        const radius = Math.hypot(tx - x, tz - z);
        lane -= Math.abs(radius - stand) * 0.24;
        // Reward progress around the target, so a tight U-turn cannot beat a flowing pass just by staying in range.
        lane += tangent * ((tx - x) * dz - (tz - z) * dx) / Math.max(1, radius) * 0.3;
        if (radius < sim.rifle.range) risk += t.truckCrowdRisk * Math.log1p(this.enemiesNear(x, z, f.team[v], sim.rifle.range * 0.76)) * 0.4;
      }
    }
    const finish = Math.hypot(tx - x, tz - z);
    let score = travel * 0.34 - obstacle - risk - this.crowdFear(crowded) - 0.35 * Math.abs(rate - f.turnRate[v]);
    if (stand) {
      // Keep the target abeam at standoff. Either direction works, so momentum decides which side to take.
      const radial = ((tx - x) * Math.sin(yaw) + (tz - z) * Math.cos(yaw)) / Math.max(0.01, finish);
      score += 3 + lane - 2.5 * Math.abs(radial - Math.max(-0.8, Math.min(0.8, (finish - stand) * 0.14)));
    } else {
      const end = routed && this.routeField ? this.routeField[sim.terrain.cell(x, z)] : Infinity;
      const advance = Number.isFinite(end) ? this.routeStart - end : initial - finish;
      score += advance * 0.7 + 2.5 * Math.cos(yaw - aim);
    }
    r.score = score;
  }

  private add(v: number, mode: Maneuver, heading: number, targetSpeed: number, target: number, routed = false) {
    const f = this.f, sim = f.sim, t = sim.tuning, route = this.routes[this.routeCount++];
    route.turnRate = NaN; route.clearSteps = SAMPLES;
    route.mode = mode; route.yaw = heading; route.speed = targetSpeed; route.target = target; route.routed = routed;
    let x = f.x[v], z = f.z[v], yaw = f.yaw[v], speed = f.vx[v] * f.sin[v] + f.vz[v] * f.cos[v];
    const team = f.team[v], range = f.rangeOf(v), rifle = sim.rifle.range, armed = f.gunner(v) >= 0 && sim.weaponsEnabled;
    const tx = target < 0 ? sim.centerX[1 - team] : sim.x[target], tz = target < 0 ? sim.centerZ[1 - team] : sim.z[target];
    const initial = Math.hypot(tx - x, tz - z), stand = armed ? this.standoff(range) : 0;
    let risk = 0, congestion = 0, lane = 0, wall = 0, nearest = initial, traffic = 0, crowded = 0;
    const shape = VEHICLE_TYPES[f.type[v]], clearance = shape.radius + t.radius;
    const turnRate = this.stat(v, 'turnRate'), acceleration = this.stat(v, 'acceleration'), braking = this.stat(v, 'braking');
    const ownCell = this.truckCells[v];
    for (let n = 0; n < SAMPLES; n++) {
      const delta = angleDelta(heading, yaw), turn = turnRate * STRIDE / (1 + 0.075 * Math.abs(speed));
      const next = yaw + Math.max(-turn, Math.min(turn, delta));
      const wanted = targetSpeed * Math.max(0.14, Math.cos(delta));
      const accel = (Math.sign(wanted) === Math.sign(speed) && Math.abs(wanted) > Math.abs(speed) || !speed ? acceleration : braking) * STRIDE;
      const after = speed + Math.max(-accel, Math.min(accel, wanted - speed)), travel = (speed + after) * STRIDE * 0.5;
      const mid = (yaw + next) * 0.5;
      const oldX = x, oldZ = z;
      x += Math.sin(mid) * travel; z += Math.cos(mid) * travel; yaw = next; speed = after;
      route.x[n] = x; route.z[n] = z; route.heading[n] = yaw; route.velocity[n] = Math.abs(speed);
      if (Math.abs(x) + shape.reach * 0.73 > sim.grid.halfWidth || Math.abs(z) + shape.reach * 0.73 > sim.grid.halfDepth) wall += 4;
      let nearestSquare = Infinity;
      for (const i of this.threats) if (i >= 0) nearestSquare = Math.min(nearestSquare, (sim.x[i] - x) ** 2 + (sim.z[i] - z) ** 2);
      nearest = Math.sqrt(nearestSquare);
      const exposure = this.enemiesNear(x, z, team, rifle * 0.76);
      risk += Math.log1p(exposure) * (nearest < rifle ? 1 : 0.26);
      congestion += Math.max(0, this.count(x, z, team, 1.05) - 3);
      if (mode !== Maneuver.Ram) {
        // A ram judges its own crowd where the charge ends (chargeValue).
        crowded = Math.max(crowded, this.crowd(x, z, team));
        const occupancy = this.count(x, z, TRAFFIC, clearance, ownCell);
        const midway = Math.abs(travel) > clearance ? this.count((x + oldX) * 0.5, (z + oldZ) * 0.5, TRAFFIC, clearance, ownCell) : 0;
        traffic += Math.log1p(Math.max(occupancy, midway));
      }
      if (armed && nearest < range + 0.7) {
        // Measure the edge of the crowd, not the distance to the center of the chosen group.
        lane += Math.max(-2, 1.25 - Math.abs(nearest - stand) * 0.48);
      }
    }
    const finish = Math.hypot(tx - x, tz - z);
    let advance = initial - finish;
    // Along a route, progress is driving distance gained, so a dead end straight at the enemy scores none.
    if (route.routed && this.routeField) {
      const end = this.routeField[sim.terrain.cell(x, z)];
      if (Number.isFinite(end)) advance = this.routeStart - end;
    }
    const exitX = x + Math.sin(yaw) * Math.sign(targetSpeed) * 2.2, exitZ = z + Math.cos(yaw) * Math.sign(targetSpeed) * 2.2;
    const ahead = Math.log1p(this.enemiesNear(exitX, exitZ, team, 2));
    if (mode !== Maneuver.Ram) traffic += Math.log1p(this.count(exitX, exitZ, TRAFFIC, clearance, ownCell));
    const traveled = Math.hypot(x - f.x[v], z - f.z[v]);
    let score = 0.2 * traveled - wall - congestion * t.truckFriendlyRisk * 0.09 - traffic * 2.0 - this.crowdFear(crowded);
    score += lane * 0.72 - t.truckCrowdRisk * shape.drive!.crowdRisk * (risk * 0.31 + ahead * 0.65);
    if (mode === Maneuver.Approach || mode === Maneuver.Pass) {
      if (initial > stand + 0.8) {
        score += advance * (advance < 0 ? 0.35 : armed ? 0.55 : 0.83);
        // Give a turn back toward the fight credit even while momentum still carries the truck away.
        score += 1.5 * (Math.cos(angleDelta(heading, yaw)) - Math.cos(angleDelta(heading, f.yaw[v])));
      } else score += (nearest - stand) * (nearest < stand ? 0.65 : -0.34);
      if (mode === Maneuver.Pass && initial < range + 1.5) score += 0.6;
    } else if (mode === Maneuver.Detour) {
      const toward = Math.atan2(tx - f.x[v], tz - f.z[v]);
      score += advance * 0.24 + traveled * 0.22;
      if (f.mode[v] === Maneuver.Detour && angleDelta(f.desiredYaw[v], toward) * angleDelta(heading, toward) > 0) score += 0.9;
    } else if (mode === Maneuver.Escape || mode === Maneuver.Reverse) {
      score -= mode === Maneuver.Reverse ? (f.blocked[v] ? -1.6 : 2.6) : 0.9;
      if (armed && initial < rifle * 0.85) score += Math.min(3, nearest - initial) * 0.76;
      else score += Math.min(0, advance) * 0.45;
    } else if (mode === Maneuver.Ram) {
      score += this.chargeValue(v, route, initial);
    }
    if (f.blocked[v] && mode !== Maneuver.Reverse && Math.abs(angleDelta(heading, f.yaw[v])) < 0.28) score -= 2;
    route.score = score;
    return traffic;
  }

  private chargeValue(v: number, route: Route, distance: number) {
    const f = this.f, sim = f.sim, g = sim.grid, t = sim.tuning, team = f.team[v];
    if (++this.ramQuery === 0xffffffff) { this.ramStamp.fill(0); this.ramQuery = 1; }
    let x = f.x[v], z = f.z[v], hits = 0, allies = 0, speedFactor = 1;
    const reach = VEHICLE_TYPES[f.type[v]].radius + t.radius, ramSpeed = this.stat(v, 'ramSpeed'), impactLoss = this.stat(v, 'impactLoss');
    for (let n = 0; n < SAMPLES; n++) {
      const tx = route.x[n], tz = route.z[n], dx = tx - x, dz = tz - z, length2 = dx * dx + dz * dz;
      if (length2 < 0.0025) continue;
      const l = g.column(Math.min(x, tx) - reach), r = g.column(Math.max(x, tx) + reach);
      const a = g.row(Math.min(z, tz) - reach), b = g.row(Math.max(z, tz) + reach);
      let enemies = 0;
      for (let row = a; row <= b; row++) for (let col = l; col <= r; col++) {
        const cell = row * g.columns + col;
        if (!g.teamCounts[0][cell] && !g.teamCounts[1][cell]) continue;
        for (let i = g.heads[cell]; i >= 0; i = g.next[i]) {
          if (this.ramStamp[i] === this.ramQuery || !f.onFoot(i)) continue;
          const rx = sim.x[i] - x, rz = sim.z[i] - z;
          const u = Math.max(0, Math.min(1, (rx * dx + rz * dz) / length2));
          if ((rx - dx * u) ** 2 + (rz - dz * u) ** 2 > reach * reach) continue;
          if (sim.team[i] === team) { allies++; this.ramStamp[i] = this.ramQuery; }
          else if (route.velocity[n] > ramSpeed) { enemies++; this.ramStamp[i] = this.ramQuery; }
        }
      }
      for (let j = 0; j < Math.min(5, enemies) && route.velocity[n] * speedFactor > ramSpeed; j++) {
        hits++; speedFactor *= 1 - impactLoss;
      }
      x = tx; z = tz;
    }
    const hull = Math.min(1, f.hp[v] / f.maxHealth(v));
    const exposed = this.enemiesNear(f.x[v], f.z[v], team, sim.rifle.range * 0.64);
    const breakout = exposed >= 9 && this.enemiesNear(x, z, team, 2) <= exposed / 4;
    // Give a clear run-up a chance even if its first contact is just beyond the sampled path.
    // A turn-in on a target beside the truck counts too: the run ends lined up on it, at ram speed, within a short dash.
    let runup = false;
    if (route.target >= 0 && distance >= ramSpeed ** 2 / (2 * this.stat(v, 'acceleration')) + 0.8 && route.velocity[SAMPLES - 1] > ramSpeed) {
      const left = Math.hypot(sim.x[route.target] - x, sim.z[route.target] - z);
      // Judge the sideways miss, not the angle: close in, a modest angle still passes within reach after the next plan.
      const lined = Math.abs(angleDelta(Math.atan2(sim.x[route.target] - x, sim.z[route.target] - z), route.heading[SAMPLES - 1]));
      runup = left < 10 && lined < Math.PI / 2 && left * Math.sin(lined) < 1.8;
    }
    if (!hits && !runup && !breakout) return -7 - allies * t.truckFriendlyRisk;
    const crew = f.seat(v, GUNNER) >= 0 ? 2 + Number(f.seat(v, PASSENGER) >= 0) : 1 + Number(f.seat(v, PASSENGER) >= 0);
    // Judge the spot where the charge ends up: a little past the target along the run.
    let crowd = 0;
    if (route.target >= 0) {
      const heading = route.heading[SAMPLES - 1];
      crowd = this.crowd(sim.x[route.target] + Math.sin(heading) * 1.5, sim.z[route.target] + Math.cos(heading) * 1.5, team);
    }
    const fear = this.crowdFear(crowd);
    // Confidence against a lone soldier or a small knot: little can shoot back at the cab.
    const easy = hits || runup ? Math.max(0, 3.5 - crowd) * 2 : 0;
    // A truck already at speed takes a small, close group lying near its line: a slight swerve to run them over.
    // Fades with the swerve and the group's size so it never turns a big detour or a charge into a crowd into a target.
    let wayside = 0;
    if (hits && route.target >= 0) {
      const swerve = Math.abs(angleDelta(route.yaw, f.yaw[v])), pace = f.speed(v) / this.stat(v, 'speed');
      const group = this.enemiesNear(sim.x[route.target], sim.z[route.target], team, 3);
      wayside = (1 + Math.min(hits, 3)) * 2.3 * Math.max(0, 1 - swerve / 0.8) * Math.max(0, Math.min(1, (pace - 0.45) / 0.35))
        * Math.max(0, Math.min(1, (6 - group) / 3)) * Math.max(0, Math.min(1, (16 - distance) / 8));
    }
    return t.truckRamAggression * (hits * (2 + hull * 1.9) + (runup ? 2.2 : 0) + (breakout ? 2.3 : 0) + wayside + easy)
      - fear - allies * t.truckFriendlyRisk * 2.2 - (1 - hull) * (2.6 + exposed * 0.10) - crew * (1 - t.truckCrewArmor) * exposed * 0.022;
  }

  private detail(v: number, route: Route, armed: boolean, range: number, check?: RouteCheck) {
    const f = this.f, sim = f.sim;
    let x = f.x[v], z = f.z[v], yaw = f.yaw[v];
    for (let n = 0; n < SAMPLES; n++) {
      const tx = route.x[n], tz = route.z[n], a = route.heading[n];
      const startSpeed = n === 0 ? f.speed(v) : route.velocity[n - 1];
      const ramming = route.mode === Maneuver.Ram && Math.min(startSpeed, route.velocity[n]) > this.stat(v, 'ramSpeed');
      if (!f.ground.clear(v, x, z, yaw, tx, tz, a, 0.02, ramming ? 'allies' : 'all')) {
        if (check) check.blockedBy = this.routeBlock(n + 1, x, z, tx, tz);
        if (Number.isFinite(route.turnRate) && n >= 2) {
          route.clearSteps = n;
          return -4 * (SAMPLES - n);
        }
        return -Infinity;
      }
      x = tx; z = tz; yaw = a;
    }
    const direction = Math.sign(route.speed), ex = x + Math.sin(yaw) * direction * 1.3, ez = z + Math.cos(yaw) * direction * 1.3;
    const ramming = route.mode === Maneuver.Ram && route.velocity[SAMPLES - 1] > this.stat(v, 'ramSpeed');
    const exitClear = f.ground.clear(v, x, z, yaw, ex, ez, yaw, 0.03, ramming ? 'allies' : 'all');
    if (!exitClear && check) check.blockedBy = this.routeBlock('exit', x, z, ex, ez);
    let score = exitClear ? 0.5 : -2.3;
    // The gunner keeps firing through a charge, so a ram earns its turret lane like a pass.
    if (armed && route.target >= 0) {
      const i = route.target, h = sim.y[i] + 0.7;
      for (let n = 1; n < SAMPLES; n += 2) {
        const x = route.x[n], z = route.z[n], y = sim.terrain.heightAt(x, z) + (VEHICLE_TYPES[f.type[v]].turret?.y ?? 0);
        if (Math.hypot(sim.x[i] - x, h - y, sim.z[i] - z) <= range) {
          score += sim.turretLane(f.gunner(v), x, y, z, i, range) ? 1.45 : -1.25;
        }
      }
    }
    return score;
  }
}
