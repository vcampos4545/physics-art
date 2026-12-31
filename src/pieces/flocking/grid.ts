/**
 * Uniform spatial hash for neighbour lookup, rebuilt every frame with a
 * counting sort: O(n) to build, and a query only visits the cells that a
 * circle of the cell size can touch. Cells are at least as large as the
 * biggest interaction radius, so the 3x3 block around an agent holds every
 * neighbour it can see.
 *
 * With `wrap` the world is a torus: cell and distance arithmetic wraps
 * around both axes.
 */
export class SpatialGrid {
  cols = 1;
  rows = 1;
  /** Cell size along x and y (equal unless wrapping stretched them to tile the world). */
  cellW = 1;
  cellH = 1;
  width = 1;
  height = 1;
  wrap = false;
  /** Agent indices sorted by cell. */
  items = new Int32Array(0);
  /** items[cellStart[c] .. cellStart[c + 1]) are the agents in cell c. */
  cellStart = new Int32Array(2);
  private cellOf = new Int32Array(0);
  private fill = new Int32Array(0);

  /** Column of a coordinate, clamped into the grid. */
  col(x: number): number {
    const c = Math.floor(x / this.cellW);
    return c < 0 ? 0 : c >= this.cols ? this.cols - 1 : c;
  }

  row(y: number): number {
    const r = Math.floor(y / this.cellH);
    return r < 0 ? 0 : r >= this.rows ? this.rows - 1 : r;
  }

  build(x: Float32Array, y: Float32Array, n: number, width: number, height: number, cellSize: number, wrap: boolean): void {
    this.width = width;
    this.height = height;
    this.wrap = wrap;
    const cell = Math.max(cellSize, 1e-3);
    if (wrap) {
      // Whole cells tile the torus, stretched to fit; at least three per axis
      // so the 3x3 block around an agent never visits a cell twice.
      this.cols = Math.max(3, Math.floor(width / cell));
      this.rows = Math.max(3, Math.floor(height / cell));
      this.cellW = width / this.cols;
      this.cellH = height / this.rows;
    } else {
      this.cols = Math.max(1, Math.ceil(width / cell));
      this.rows = Math.max(1, Math.ceil(height / cell));
      this.cellW = this.cellH = cell;
    }
    const cells = this.cols * this.rows;
    if (this.cellStart.length !== cells + 1) this.cellStart = new Int32Array(cells + 1);
    if (this.fill.length !== cells) this.fill = new Int32Array(cells);
    if (this.items.length < n) {
      this.items = new Int32Array(n);
      this.cellOf = new Int32Array(n);
    }
    const start = this.cellStart;
    start.fill(0);
    for (let i = 0; i < n; i++) {
      const c = this.row(y[i]) * this.cols + this.col(x[i]);
      this.cellOf[i] = c;
      start[c + 1]++;
    }
    for (let c = 0; c < cells; c++) start[c + 1] += start[c];
    const fill = this.fill;
    fill.set(start.subarray(0, cells));
    for (let i = 0; i < n; i++) this.items[fill[this.cellOf[i]]++] = i;
  }

  /** Cell an agent was sorted into by the last build(). */
  cellOfAgent(i: number): number {
    return this.cellOf[i];
  }

  /**
   * Indices of agents within `r` of (px, py), any radius. Used for the
   * predators' wide search and in tests; the flock's hot loop walks the
   * cells inline.
   */
  query(x: Float32Array, y: Float32Array, px: number, py: number, r: number, out: number[] = []): number[] {
    out.length = 0;
    const cx = this.col(px), cy = this.row(py);
    const sx = Math.ceil(r / this.cellW), sy = Math.ceil(r / this.cellH);
    const r2 = r * r;
    const hw = this.width / 2, hh = this.height / 2;
    // On a torus a span wider than the grid would revisit cells.
    const x0 = this.wrap ? Math.max(cx - sx, cx - Math.floor((this.cols - 1) / 2)) : Math.max(0, cx - sx);
    const x1 = this.wrap ? Math.min(cx + sx, x0 + this.cols - 1) : Math.min(this.cols - 1, cx + sx);
    const y0 = this.wrap ? Math.max(cy - sy, cy - Math.floor((this.rows - 1) / 2)) : Math.max(0, cy - sy);
    const y1 = this.wrap ? Math.min(cy + sy, y0 + this.rows - 1) : Math.min(this.rows - 1, cy + sy);
    for (let gy = y0; gy <= y1; gy++) {
      const ry = this.wrap ? ((gy % this.rows) + this.rows) % this.rows : gy;
      for (let gx = x0; gx <= x1; gx++) {
        const rx = this.wrap ? ((gx % this.cols) + this.cols) % this.cols : gx;
        const c = ry * this.cols + rx;
        for (let k = this.cellStart[c]; k < this.cellStart[c + 1]; k++) {
          const j = this.items[k];
          let dx = x[j] - px, dy = y[j] - py;
          if (this.wrap) {
            if (dx > hw) dx -= this.width;
            else if (dx < -hw) dx += this.width;
            if (dy > hh) dy -= this.height;
            else if (dy < -hh) dy += this.height;
          }
          if (dx * dx + dy * dy <= r2) out.push(j);
        }
      }
    }
    return out;
  }
}
