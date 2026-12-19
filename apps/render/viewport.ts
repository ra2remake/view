import { contains, viewBounds } from './isometric.js'
import type { Viewport, XY } from './isometric.js'

interface Item<T> {
  order: number
  value: T
  at: XY
}
const span = 600
// A layer's items have stable positions. Preserve source order, including
// ties in the depth sort. Camera motion within the gutter needs only the
// exact final screen check and no new arrays.
export class Scenery<T> {
  private readonly cells = new Map<string, Item<T>[]>()
  private readonly candidates: Item<T>[] = []
  private readonly guard = { left: 0, right: 0, top: 0, bottom: 0 }
  constructor(
    private readonly all: readonly T[],
    position: (value: T) => XY,
  ) {
    if (all.length <= 128) return
    for (let i = 0; i < all.length; i++) {
      const value = all[i]!,
        at = position(value)
      const key = Math.floor(at.x / span) + ':' + Math.floor(at.y / span)
      let group = this.cells.get(key)
      if (!group) this.cells.set(key, (group = []))
      group.push({ order: i, value, at })
    }
  }
  private readonly result: T[] = []
  nearby(camera: Viewport, pad = 200): readonly T[] {
    if (!this.cells.size) return this.all
    const b = viewBounds(camera, pad),
      g = this.guard
    if (g.left <= b.left && g.right >= b.right && g.top <= b.top && g.bottom >= b.bottom)
      return this.result
    g.left = b.left - 160
    g.right = b.right + 160
    g.top = b.top - 160
    g.bottom = b.bottom + 160
    const out = this.candidates
    out.length = 0
    for (let y = Math.floor(g.top / span); y <= Math.floor(g.bottom / span); y++)
      for (let x = Math.floor(g.left / span); x <= Math.floor(g.right / span); x++) {
        const items = this.cells.get(x + ':' + y)
        if (items) for (const item of items) if (contains(g, item.at.x, item.at.y)) out.push(item)
      }
    out.sort((a, b) => a.order - b.order)
    this.result.length = out.length
    for (let i = 0; i < out.length; i++) this.result[i] = out[i]!.value
    return this.result
  }
}

// Broad phase only. Two adjacent steps cover the previous position used
// for interpolation, the current step and infantry sub-cell offsets.
// Long scripted entries bypass this test and use the exact sprite bounds.
export function coarseClip(view: Viewport, pad = 200) {
  const bounds = viewBounds(view, pad)
  bounds.left -= 132
  bounds.right += 132
  bounds.top -= 68
  bounds.bottom += 68 + 31 * 15
  return bounds
}
