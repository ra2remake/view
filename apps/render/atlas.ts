// A bounded page of immutable images. Each horizontal strip has a
// generation. Reusing a cold strip never invalidates still-hot sprites
// elsewhere on the sheet. No strong references to image handles survive.
export interface Extent {
  readonly width: number
  readonly height: number
}
interface Slot extends Extent {
  left: number
  top: number
}
interface Shelf {
  top: number
  height: number
  end: number
  used: number
  generation: number
}
interface Allocation extends Slot {
  shelf: Shelf
  generation: number
}

export class SpritePage<Image extends Extent> {
  private slots = new WeakMap<Image, Allocation>()
  private shelves: Shelf[] = []
  private bottom = 0
  private sequence = 0
  constructor(readonly size: number) {}
  private reserve(width: number, height: number, submit: () => void): Shelf {
    let free: Shelf | undefined, cold: Shelf | undefined
    for (const shelf of this.shelves) {
      if (shelf.height < height) continue
      if (shelf.end + width <= this.size) {
        if (!free || shelf.height < free.height) free = shelf
      } else if (!cold || shelf.used < cold.used) cold = shelf
    }
    if (free && free.height <= height * 1.25 + 3) return free
    if (this.bottom + height <= this.size) {
      const step = this.size >= 256 ? 8 : 1
      const span = Math.min(this.size - this.bottom, Math.ceil(height / step) * step)
      const shelf = { top: this.bottom, height: span, end: 0, used: 0, generation: 0 }
      this.shelves.push(shelf)
      this.bottom += span
      return shelf
    }
    if (free) return free
    // Complete all outstanding reads before replacing any pixels.
    submit()
    if (cold) {
      cold.end = 0
      cold.generation++
      return cold
    }
    // No existing strip can hold a sprite this tall.
    this.slots = new WeakMap()
    this.shelves.length = 0
    this.bottom = 0
    return this.reserve(width, height, submit)
  }
  place(
    image: Image,
    upload: (image: Image, x: number, y: number) => void,
    submit: () => void,
  ): Slot | undefined {
    const previous = this.slots.get(image)
    if (previous && previous.generation === previous.shelf.generation) {
      previous.shelf.used = ++this.sequence
      return previous
    }
    const { width, height } = image
    if (!(width > 0 && height > 0 && width <= this.size && height <= this.size)) return
    const shelf = this.reserve(width, height, submit)
    const slot = { left: shelf.end, top: shelf.top, width, height, shelf, generation: shelf.generation }
    upload(image, slot.left, slot.top)
    this.slots.set(image, slot)
    shelf.end += width
    shelf.used = ++this.sequence
    return slot
  }
}

// One instanced quad per blit. Two rectangles, both in pixels, followed
// by opacity. Use the same ordering and anchoring as an immediate backend.
export const attributes = 9
export class QuadBuffer {
  readonly data: Float32Array
  count = 0
  constructor(readonly capacity: number) {
    this.data = new Float32Array(attributes * capacity)
  }
  push(source: Slot, x: number, y: number, width: number, height: number, alpha: number) {
    let i = attributes * this.count
    const v = this.data
    v[i++] = x
    v[i++] = y
    v[i++] = width
    v[i++] = height
    v[i++] = source.left
    v[i++] = source.top
    v[i++] = source.width
    v[i++] = source.height
    v[i] = alpha
    return ++this.count === this.capacity
  }
}
