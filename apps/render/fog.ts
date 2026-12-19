// The projection knows only public terrain and the selected observer's
// knowledge. No simulation entities, canvases or browser types cross here.
export interface Visibility {
  readonly visibilityRevision: number
  sees(key: number): boolean
  remembers(key: number): boolean
}
export interface FogPainter {
  // Level 0 is hidden, 1 is remembered, 2 is visible. Mixed blocks start
  // either hidden or visible, whichever requires fewer stencil operations.
  begin(level: number): void
  stamp(x: number, y: number, level: number): void
  edges(): void
  edge(x: number, y: number, fog: number, shroud: number): void
}
export const blockSize = 480
// A border of overlapping diamonds provides filter samples beyond the
// block. The outer ring supplies neighbours for directional transitions.
const columns = blockSize / 30,
  rows = blockSize / 15
const stride = columns + 9,
  margin = 4 * stride + 4
const size = stride * (rows + 9)
const offsets = [1 - stride, 1 + stride, -1 + stride, -1 - stride, -2 * stride, -2, 2, 2 * stride]

export class FogTerrain {
  private readonly heights: Uint8Array
  private readonly neighbours: number[]
  private readonly max: number
  constructor(
    private readonly width: number,
    private readonly height: number,
    surface: readonly number[],
    private readonly elevation: (key: number) => number,
  ) {
    this.heights = new Uint8Array(width * height)
    let highest = 0
    for (let i = 0; i < surface.length; i += 5) {
      const x = surface[i]!,
        y = surface[i + 1]!,
        z = surface[i + 2]!
      if (x < 0 || y < 0 || x >= width || y >= height) continue
      this.heights[y * width + x] = z + 1
      highest = Math.max(highest, z, elevation(y * width + x))
    }
    this.max = highest + 1
    this.neighbours = [-1, 1, -width, width, -width - 1]
  }

  project(left: number, top: number, sight: Visibility, levels: Uint8Array) {
    const { width, height } = this
    const u = left / 30,
      v = top / 15
    // Enumerate the staggered screen lattice, lifting each column far
    // enough to include the backs of cliffs and both halves of odd hills.
    for (let sy = -4; sy <= rows + 4 + this.max; sy++) {
      for (let sx = -4 + (sy & 1); sx <= columns + 4; sx += 2) {
        const x = (v + sy + u + sx) / 2,
          y = (v + sy - u - sx) / 2
        if (x < 0 || x >= width || y < 0 || y >= height) continue
        const key = y * width + x,
          z = this.heights[key]! - 1
        if (z < 0) continue
        const level = sight.sees(key) ? 2 : sight.remembers(key) ? 1 : 0
        if (!level) continue
        let high = z
        for (const d of this.neighbours) {
          const i = key + d,
            h = this.elevation(i)
          if (h > high && (sight.sees(i) || sight.remembers(i))) high = h
        }
        const start = Math.max(-4, sy - 2 * Math.ceil(high / 2))
        for (let ty = Math.min(rows + 4 - (sy & 1), sy - 2 * Math.floor(z / 2)); ty >= start; ty -= 2) {
          const i = margin + ty * stride + sx
          if (level > levels[i]!) levels[i] = level
        }
      }
    }
  }
}

export class FogBlock {
  private readonly levels = new Uint8Array(size)
  private source: Visibility | undefined
  private revision = -1
  private flat = 0
  constructor(
    readonly x: number,
    readonly y: number,
  ) {}
  get uniform() {
    return this.flat
  }
  get clear() {
    return this.flat === 2
  }
  // Reuse a single scratch grid for every block belonging to this adapter.
  static workspace() {
    return new Uint8Array(size)
  }
  update(terrain: FogTerrain, sight: Visibility, scratch: Uint8Array) {
    if (this.source === sight && this.revision === sight.visibilityRevision) return false
    const first = !this.source
    this.source = sight
    this.revision = sight.visibilityRevision
    scratch.fill(0)
    terrain.project(this.x, this.y, sight, scratch)
    if (!first) {
      let i = 0
      while (i < size && scratch[i] === this.levels[i]) i++
      if (i === size) return false
    }
    this.levels.set(scratch)
    let low = 2,
      high = 0
    for (let y = -4; y <= rows + 4; y++)
      for (let x = -4 + (y & 1); x <= columns + 4; x += 2) {
        const level = scratch[margin + y * stride + x]!
        low = Math.min(low, level)
        high = Math.max(high, level)
      }
    this.flat = low === high ? low : -1
    return true
  }
  paint(painter: FogPainter) {
    if (this.flat >= 0) {
      painter.begin(this.flat)
      return
    }
    // Interlocking 60x30 diamonds. Reproduce the original mask operation
    // using the cheaper polarity when the viewport is mostly clear.
    const cells = this.levels
    let balance = 0
    for (let y = -1; y <= rows + 1; y++)
      for (let x = -(y & 1); x <= columns + 1; x += 2) {
        balance += cells[margin + y * stride + x]! - 1
      }
    const base = balance > 0 ? 2 : 0
    painter.begin(base)
    for (let y = -1; y <= rows + 1; y++)
      for (let x = -(y & 1); x <= columns + 1; x += 2) {
        const level = cells[margin + y * stride + x]!
        if (level !== base) painter.stamp(x * 30, y * 15, level)
      }
    painter.edges()
    for (let y = -1; y <= rows + 1; y++)
      for (let x = -(y & 1); x <= columns + 1; x += 2) {
        const i = margin + y * stride + x,
          level = cells[i]!
        if (level === 0) continue
        let black = 0,
          dim = 0
        for (let j = 0; j < 8; j++) {
          const adjacent = cells[i + offsets[j]!]!
          if (!adjacent) black |= 1 << j
          else if (adjacent === 1 && level === 2) dim |= 1 << j
        }
        if (dim || black) painter.edge(x * 30, y * 15, dim, black)
      }
  }
}
