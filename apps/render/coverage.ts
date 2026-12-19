// Integer overlay clips are unions of opaque rectangles. Collapsing
// overlapping cells to horizontal spans bounds path complexity by the
// output surface, even if a large map is revealed in a single tick.
export class Coverage {
  private readonly pixels: Uint8Array
  constructor(
    readonly width: number,
    readonly height: number,
  ) {
    this.pixels = new Uint8Array(width * height)
  }
  clear() {
    this.pixels.fill(0)
  }
  add(x: number, y: number, w: number, h: number) {
    const left = Math.max(x, 0),
      right = Math.min(x + w, this.width)
    const bottom = Math.min(y + h, this.height)
    if (left >= right) return
    for (let row = Math.max(0, y); row < bottom; row++) {
      const at = row * this.width
      for (let i = at + left; i < at + right; i++) this.pixels[i] = 1
    }
  }
  spans(visit: (x: number, y: number, width: number) => void) {
    const { width, height, pixels } = this
    for (let y = 0; y < height; y++) {
      const start = y * width,
        end = start + width
      let offset = start
      while (offset < end) {
        while (offset < end && !pixels[offset]) offset++
        const x = offset
        while (offset < end && pixels[offset]) offset++
        if (offset > x) visit(x - start, y, offset - x)
      }
    }
  }
}
