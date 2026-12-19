// Retain the last ordered list of immutable image handles, never entity ids
// or simulation references. The host decides how to rasterize a changed
// list and must invalidate the raster on any camera/surface change.
export class StampList<Image> {
  private readonly entries: {
    source: Image
    x: number
    y: number
    width: number
    height: number
    opacity: number
  }[] = []
  private count = 0
  private changed = false
  add(source: Image, x: number, y: number, width: number, height: number, opacity = 1) {
    const i = this.count++,
      last = this.entries[i]
    if (!last) this.entries.push({ source, x, y, width, height, opacity })
    else {
      if (
        last.source === source &&
        last.x === x &&
        last.y === y &&
        last.width === width &&
        last.height === height &&
        last.opacity === opacity
      )
        return
      last.source = source
      last.x = x
      last.y = y
      last.width = width
      last.height = height
      last.opacity = opacity
    }
    this.changed = true
  }
  finish() {
    const changed = this.changed || this.count !== this.entries.length
    this.entries.length = this.count
    this.count = 0
    this.changed = false
    return changed
  }
  get size() {
    return this.entries.length
  }
  paint(
    blit: (source: Image, x: number, y: number, width: number, height: number, opacity: number) => void,
  ) {
    for (const item of this.entries)
      blit(item.source, item.x, item.y, item.width, item.height, item.opacity)
  }
}
