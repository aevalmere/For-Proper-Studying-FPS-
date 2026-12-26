// Ground navigation for bots. The arena is sampled into a height grid by dropping a
// player hull at every cell center, so ramps, stairs and the catwalk come out of the
// same collision the players walk on and nothing has to be placed by hand.

import { type Vec3, vec3 } from '../math.ts';
import { emptyTrace, traceBox } from '../world/collision.ts';
import type { CollisionWorld } from '../world/types.ts';

const CELL = 32;
const HALF = 15.9;
/** walkable rise between neighbour cells: a step (18) or one cell of a 30 degree ramp */
const MAX_RISE = 19;
const MAX_DROP = 132;
const CEILING = 250;
const BLOCKED = -1e4;
const DX = [1, -1, 0, 0, 1, 1, -1, -1];
const DZ = [0, 0, 1, -1, 1, -1, 1, -1];

export class NavGrid {
  readonly cols: number;
  readonly rows: number;
  private readonly height: Float32Array;
  /** 1 next to something you can't walk through: paths keep a little clear of it */
  private readonly edge: Uint8Array;
  private readonly g: Float32Array;
  private readonly from: Int32Array;
  private readonly stamp: Int32Array;
  private readonly closed: Int32Array;
  private run = 0;
  private readonly heap: number[] = [];
  private readonly f: Float32Array;

  constructor(
    world: CollisionWorld,
    readonly minX: number,
    readonly minZ: number,
    maxX: number,
    maxZ: number,
  ) {
    this.cols = Math.floor((maxX - minX) / CELL);
    this.rows = Math.floor((maxZ - minZ) / CELL);
    const n = this.cols * this.rows;
    this.height = new Float32Array(n);
    this.edge = new Uint8Array(n);
    this.g = new Float32Array(n);
    this.f = new Float32Array(n);
    this.from = new Int32Array(n);
    this.stamp = new Int32Array(n);
    this.closed = new Int32Array(n);
    const mins = vec3(-HALF, 0, -HALF);
    const maxs = vec3(HALF, 72, HALF);
    const tr = emptyTrace();
    for (let i = 0; i < n; i++) {
      const x = this.x(i);
      const z = this.z(i);
      traceBox(world, vec3(x, CEILING, z), vec3(x, -8, z), mins, maxs, tr);
      this.height[i] = tr.startSolid ? BLOCKED : tr.endPos.y;
    }
    for (let i = 0; i < n; i++) {
      for (let d = 0; d < 4; d++) if (!this.canStep(i, d)) this.edge[i] = 1;
    }
  }

  private x(i: number): number {
    return this.minX + ((i % this.cols) + 0.5) * CELL;
  }

  private z(i: number): number {
    return this.minZ + (Math.floor(i / this.cols) + 0.5) * CELL;
  }

  private at(x: number, z: number): number {
    const c = Math.floor((x - this.minX) / CELL);
    const r = Math.floor((z - this.minZ) / CELL);
    return c < 0 || r < 0 || c >= this.cols || r >= this.rows ? -1 : r * this.cols + c;
  }

  private neighbour(i: number, d: number): number {
    const c = (i % this.cols) + DX[d]!;
    const r = Math.floor(i / this.cols) + DZ[d]!;
    return c < 0 || r < 0 || c >= this.cols || r >= this.rows ? -1 : r * this.cols + c;
  }

  private passable(a: number, b: number): boolean {
    if (b < 0 || this.height[b] === BLOCKED) return false;
    const rise = this.height[b]! - this.height[a]!;
    return rise <= MAX_RISE && rise >= -MAX_DROP;
  }

  private canStep(i: number, d: number): boolean {
    const j = this.neighbour(i, d);
    if (!this.passable(i, j)) return false;
    if (d < 4) return true;
    // diagonals may not cut a corner
    const a = this.neighbour(i, DX[d]! > 0 ? 0 : 1);
    const b = this.neighbour(i, DZ[d]! > 0 ? 2 : 3);
    return this.passable(i, a) && this.passable(i, b) && this.passable(a, j) && this.passable(b, j);
  }

  /** Straight walk from a to b without leaving walkable cells. */
  lineClear(ax: number, az: number, bx: number, bz: number): boolean {
    const len = Math.hypot(bx - ax, bz - az);
    const n = Math.max(1, Math.ceil(len / 10));
    let cur = this.at(ax, az);
    if (cur < 0) return false;
    for (let k = 1; k <= n; k++) {
      const next = this.at(ax + ((bx - ax) * k) / n, az + ((bz - az) * k) / n);
      if (next === cur) continue;
      if (!this.passable(cur, next)) return false;
      cur = next;
    }
    return true;
  }

  private push(i: number): void {
    const h = this.heap;
    let k = h.length;
    h.push(i);
    while (k > 0) {
      const p = (k - 1) >> 1;
      if (this.f[h[p]!]! <= this.f[i]!) break;
      h[k] = h[p]!;
      k = p;
    }
    h[k] = i;
  }

  private pop(): number {
    const h = this.heap;
    const top = h[0]!;
    const last = h.pop()!;
    const n = h.length;
    if (n) {
      let k = 0;
      for (;;) {
        let c = 2 * k + 1;
        if (c >= n) break;
        if (c + 1 < n && this.f[h[c + 1]!]! < this.f[h[c]!]!) c++;
        if (this.f[h[c]!]! >= this.f[last]!) break;
        h[k] = h[c]!;
        k = c;
      }
      h[k] = last;
    }
    return top;
  }

  /** Waypoints from `a` to `b` (start cell excluded), or an empty list if there is no way. */
  findPath(a: Vec3, b: Vec3, out: Vec3[] = []): Vec3[] {
    out.length = 0;
    const start = this.at(a.x, a.z);
    const goal = this.at(b.x, b.z);
    if (start < 0 || goal < 0) return out;
    const run = ++this.run;
    const gx = this.x(goal);
    const gz = this.z(goal);
    this.heap.length = 0;
    this.stamp[start] = run;
    this.g[start] = 0;
    this.f[start] = Math.hypot(this.x(start) - gx, this.z(start) - gz);
    this.from[start] = -1;
    this.push(start);
    let found = false;
    while (this.heap.length) {
      const i = this.pop();
      if (i === goal) {
        found = true;
        break;
      }
      if (this.closed[i] === run) continue;
      this.closed[i] = run;
      for (let d = 0; d < 8; d++) {
        if (!this.canStep(i, d)) continue;
        const j = this.neighbour(i, d);
        if (this.closed[j] === run) continue;
        const g = this.g[i]! + CELL * (d < 4 ? 1 : Math.SQRT2) * (this.edge[j] ? 1.6 : 1);
        if (this.stamp[j] === run && g >= this.g[j]!) continue;
        this.stamp[j] = run;
        this.g[j] = g;
        this.f[j] = g + Math.hypot(this.x(j) - gx, this.z(j) - gz);
        this.from[j] = i;
        this.push(j);
      }
    }
    if (!found) return out;
    for (let i = goal; i !== start; i = this.from[i]!) out.push(vec3(this.x(i), this.height[i]!, this.z(i)));
    out.reverse();
    return out;
  }
}
