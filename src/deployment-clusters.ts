/**
 * Connected clusters of deployed placements, for the deploy screen's shared remove buttons. A cluster is derived UI
 * state: the saved plan keeps every placement as its own zone.
 */

export interface ClusterPoint { x: number; y: number; z: number }

export interface ClusterPlacement<K> {
  key: K;
  /** Where this placement's soldiers actually stand (world units). */
  soldiers: readonly ClusterPoint[];
  /** Used as the center when no soldier of the cluster could be placed. */
  anchor?: ClusterPoint;
}

export interface DeploymentCluster<K> {
  /** Member placements, in input order. */
  keys: K[];
  /** Soldiers placed by the members. */
  soldiers: number;
  /** Average soldier position, each soldier weighted equally (the first anchor when there are no soldiers). */
  center: ClusterPoint;
}

export interface ClusterSpacing {
  /** Deployment grid spacing (navigation cell size) along x and z. */
  dx: number; dz: number;
  /** Steepest walkable rise per unit of horizontal distance; neighbours on a steeper step are on separate surfaces. */
  maxSlope: number;
  /** Slack, as a share of a cell, for floating-point positions. */
  tolerance?: number;
}

/**
 * Groups placements whose soldiers stand next to each other: one cell apart on either axis (diagonals included, an
 * empty row of cells excluded) and on the same surface. Connections are transitive, so a placement touching two
 * clusters joins them. Clusters come out in the order of their first placement.
 */
export function deploymentClusters<K>(placements: readonly ClusterPlacement<K>[], spacing: ClusterSpacing): DeploymentCluster<K>[] {
  const tolerance = spacing.tolerance ?? .1, reachX = spacing.dx * (1 + tolerance), reachZ = spacing.dz * (1 + tolerance);
  const rise = (horizontal: number) => spacing.maxSlope * horizontal + tolerance * Math.min(spacing.dx, spacing.dz) * .5;
  const parent = placements.map((_, index) => index);
  const root = (index: number): number => {
    while (parent[index] !== index) index = parent[index] = parent[parent[index]];
    return index;
  };
  const join = (a: number, b: number) => {
    const ra = root(a), rb = root(b);
    if (ra !== rb) parent[Math.max(ra, rb)] = Math.min(ra, rb);
  };
  // Buckets one reach wide, so every neighbour lies in the 3x3 buckets around a soldier.
  const buckets = new Map<string, { owner: number; point: ClusterPoint }[]>();
  const bucket = (x: number, z: number) => `${Math.floor(x / reachX)},${Math.floor(z / reachZ)}`;
  placements.forEach((placement, owner) => {
    for (const point of placement.soldiers) {
      const bx = Math.floor(point.x / reachX), bz = Math.floor(point.z / reachZ);
      for (let ox = -1; ox <= 1; ox++) for (let oz = -1; oz <= 1; oz++) {
        for (const other of buckets.get(`${bx + ox},${bz + oz}`) ?? []) {
          if (root(other.owner) === root(owner)) continue;
          const ax = Math.abs(point.x - other.point.x), az = Math.abs(point.z - other.point.z);
          if (ax <= reachX && az <= reachZ && Math.abs(point.y - other.point.y) <= rise(Math.hypot(ax, az))) join(owner, other.owner);
        }
      }
      const key = bucket(point.x, point.z);
      let list = buckets.get(key);
      if (!list) buckets.set(key, list = []);
      list.push({ owner, point });
    }
  });
  const clusters = new Map<number, DeploymentCluster<K> & { sum: ClusterPoint }>();
  placements.forEach((placement, index) => {
    const id = root(index);
    let cluster = clusters.get(id);
    if (!cluster) clusters.set(id, cluster = { keys: [], soldiers: 0, center: { x: NaN, y: NaN, z: NaN }, sum: { x: 0, y: 0, z: 0 } });
    cluster.keys.push(placement.key);
    for (const point of placement.soldiers) { cluster.sum.x += point.x; cluster.sum.y += point.y; cluster.sum.z += point.z; cluster.soldiers++; }
    if (!cluster.soldiers && Number.isNaN(cluster.center.x) && placement.anchor) cluster.center = { ...placement.anchor };
  });
  return [...clusters.values()].map(({ keys, soldiers, center, sum }) => ({
    keys, soldiers, center: soldiers ? { x: sum.x / soldiers, y: sum.y / soldiers, z: sum.z / soldiers } : center,
  }));
}
