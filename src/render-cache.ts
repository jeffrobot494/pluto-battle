import { DynamicDrawUsage, type Color, type InstancedMesh } from 'three';
import type { Terrain } from './terrain.ts';

/** Colors are keyed by the displayed instance slot, so compaction and reused soldiers stay correct. */
export class InstanceColorCache {
  readonly mesh: InstancedMesh;
  private readonly keys: Int16Array;
  private first = Infinity;
  private last = -1;
  constructor(mesh: InstancedMesh, capacity: number) {
    this.mesh = mesh;
    this.keys = new Int16Array(capacity).fill(-1);
  }
  set(index: number, key: number, color: Color) {
    if (this.keys[index] === key) return;
    this.keys[index] = key;
    this.mesh.setColorAt(index, color);
    this.first = Math.min(this.first, index); this.last = Math.max(this.last, index);
  }
  upload() {
    if (this.last < 0) return;
    const attribute = this.mesh.instanceColor!;
    attribute.setUsage(DynamicDrawUsage);
    attribute.clearUpdateRanges();
    attribute.addUpdateRange(this.first * 3, (this.last - this.first + 1) * 3);
    attribute.needsUpdate = true;
    this.first = Infinity; this.last = -1;
  }
}

/** Terrain is static during combat; stationary units can reuse support and shadow samples. */
export class GroundRenderCache {
  private terrain: Terrain | null = null;
  private revision = -1;
  private flatHeight = new Float64Array(0);
  private readonly x: Float64Array;
  private readonly z: Float64Array;
  readonly height: Float64Array;
  readonly tiltX: Float64Array;
  readonly tiltY: Float64Array;
  constructor(capacity: number) {
    this.x = new Float64Array(capacity).fill(NaN); this.z = new Float64Array(capacity).fill(NaN);
    this.height = new Float64Array(capacity); this.tiltX = new Float64Array(capacity); this.tiltY = new Float64Array(capacity);
  }
  begin(terrain: Terrain) {
    if (this.terrain === terrain && this.revision === terrain.revision) return;
    this.terrain = terrain; this.revision = terrain.revision;
    this.x.fill(NaN); this.z.fill(NaN);
    const cells = terrain.columns * terrain.rows;
    if (this.flatHeight.length !== cells) this.flatHeight = new Float64Array(cells);
    this.flatHeight.fill(NaN);
    // Include every cell touched by the centre and ±0.12 samples, including fine test/editor grids.
    // Equal corner heights prove the exact support height and zero slope throughout that region.
    const stride = terrain.columns + 1, heights = terrain.heights, reachX = Math.ceil(0.12 / terrain.dx), reachZ = Math.ceil(0.12 / terrain.dz);
    for (let row = 0; row < terrain.rows; row++) for (let col = 0; col < terrain.columns; col++) {
      const height = heights[row * stride + col]; let flat = true;
      for (let r = Math.max(0, row - reachZ); flat && r <= Math.min(terrain.rows, row + reachZ + 1); r++)
        for (let c = Math.max(0, col - reachX); c <= Math.min(terrain.columns, col + reachX + 1); c++)
          if (heights[r * stride + c] !== height) { flat = false; break; }
      if (flat) this.flatHeight[row * terrain.columns + col] = height;
    }
  }
  sample(index: number, x: number, z: number) {
    if (this.x[index] === x && this.z[index] === z) return;
    const terrain = this.terrain!;
    this.x[index] = x; this.z[index] = z;
    const flat = this.flatHeight[terrain.cell(x, z)];
    if (!Number.isNaN(flat)) {
      this.height[index] = flat; this.tiltX[index] = -Math.PI / 2; this.tiltY[index] = -0;
      return;
    }
    this.height[index] = terrain.heightAt(x, z);
    const gx = (terrain.heightAt(x + 0.12, z) - terrain.heightAt(x - 0.12, z)) / 0.24;
    const gz = (terrain.heightAt(x, z + 0.12) - terrain.heightAt(x, z - 0.12)) / 0.24;
    this.tiltX[index] = -Math.PI / 2 + Math.atan(gz); this.tiltY[index] = -Math.atan(gx);
  }
}
