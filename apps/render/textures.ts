import { animationFrame, duration } from './animation.js'
import { coefficients } from './environment.js'
import type { Frame, TextureIndex, MapLighting } from '../bridge.js'
export const colors = [
  '#c2c2c2',
  '#4b9bff',
  '#fd4143',
  '#dc82ff',
  '#ffc832',
  '#67d574',
  '#35d6ce',
  '#f98d53',
  '#ff70b7',
  '#3645de',
  '#aa2038',
  '#b5f035',
  '#00845f',
  '#a16932',
  '#62eaff',
  '#9835ce',
  '#ed1697',
]

export interface Pixels {
  readonly width: number
  readonly height: number
  readonly data: Uint8ClampedArray<ArrayBuffer>
}

// Upload and paint are the only platform-specific operations. Consumers
// own the contents of an uploaded surface until release. Placement,
// remapping, lighting and animation selection never touch a window.
export interface SpriteBackend<Target, Surface> {
  upload(image: Pixels): Surface
  blit(target: Target, surface: Surface, x: number, y: number): void
  release?(surface: Surface): void
}

const tints = { iron: 0x08090c, force: 0x76d9ff, erasing: 0x91f4ff, berserk: 0xfa503a }

interface Resident<S> {
  id: string
  owner: number | undefined
  elevation: number
  tint: keyof typeof tints | undefined
  image: S
  area: number
  newer?: Resident<S> | undefined
  older?: Resident<S> | undefined
}

export class SpriteBank<Target, Surface> {
  private readonly variants = new Map<string, Resident<Surface>[]>()
  private oldest?: Resident<Surface> | undefined
  private newest?: Resident<Surface> | undefined
  private count = 0
  private used = 0
  protected readonly index: TextureIndex
  private readonly data: Uint8Array
  constructor(
    blob: ArrayBuffer,
    private readonly backend: SpriteBackend<Target, Surface>,
    readonly teams: readonly string[] = colors,
    private readonly lighting?: MapLighting,
    private readonly limit = { pixels: 16 * 1024 * 1024, entries: 4096 },
  ) {
    const n = new DataView(blob).getUint32(0, true)
    this.index = JSON.parse(new TextDecoder().decode(new Uint8Array(blob, 4, n)))
    this.data = new Uint8Array(blob, n + 4)
  }
  get residentPixels() {
    return this.used
  }
  get residentFrames() {
    return this.count
  }
  private touch(entry: Resident<Surface>) {
    if (this.newest === entry) return
    if (entry.newer) entry.newer.older = entry.older
    if (entry.older) entry.older.newer = entry.newer
    if (this.oldest === entry) this.oldest = entry.newer
    entry.newer = undefined
    entry.older = this.newest
    if (this.newest) this.newest.newer = entry
    this.newest = entry
    this.oldest ??= entry
  }
  private evict() {
    const entry = this.oldest!,
      variants = this.variants.get(entry.id)!
    this.oldest = entry.newer
    if (this.oldest) this.oldest.older = undefined
    else this.newest = undefined
    if (variants.length === 1) this.variants.delete(entry.id)
    else variants.splice(variants.indexOf(entry), 1)
    this.count--
    this.used -= entry.area
    this.backend.release?.(entry.image)
  }
  clear() {
    while (this.oldest) this.evict()
  }
  animation(key: string) {
    return this.index.animations?.[key]
  }
  sample(key: string, ticks: number, mode?: 'once' | 'loop' | 'source') {
    return animationFrame(this.animation(key), this.size(key), ticks, mode)
  }
  duration(key: string) {
    return duration(this.animation(key), this.size(key))
  }
  alias(names: Record<string, string>) {
    const actors = this.index.actors
    if (actors)
      for (const [key, origin] of Object.entries(names)) if (actors[origin]) actors[key] = actors[origin]
  }
  actor(unit: string) {
    return this.index.actors?.[unit]
  }
  get sounds() {
    return this.index.sounds
  }
  trace(weapon: string) {
    return this.index.traces?.[weapon]
  }
  get warnings() {
    return this.index.warnings
  }
  frame(key: string, tick = 0) {
    const list = this.index.sequences[key]
    return list?.length ? list[Math.max(0, Math.floor(tick)) % list.length]! : key
  }
  radarColor(key: string, variant: number) {
    return this.index.radar?.[this.frame(key, variant)]
  }
  exists(key: string) {
    return !!this.index.sequences[key]?.length || !!this.index.frames[key]
  }
  size(key: string) {
    return this.index.sequences[key]?.length ?? 0
  }
  private tint: keyof typeof tints | undefined
  tintActor(effect: keyof typeof tints, draw: () => void) {
    const old = this.tint
    this.tint = effect
    try {
      draw()
    } finally {
      this.tint = old
    }
  }

  private resolveFrame(key: string, item: Frame, owner: number, elevation: number): Surface {
    if (item[5] !== 'unit') owner = 0
    if (!this.lighting?.level || !key.startsWith('tile:')) elevation = 1
    const variants = this.variants.get(key)
    if (variants) {
      for (let i = 0; i < variants.length; i++) {
        const entry = variants[i]!
        if (
          (entry.owner === undefined || entry.owner === owner) &&
          entry.elevation === elevation &&
          entry.tint === this.tint
        ) {
          this.touch(entry)
          return entry.image
        }
      }
    }
    const { pixels, teamColor } = this.decode(key, item, owner, elevation)
    const area = pixels.width * pixels.height
    while (this.oldest && (this.used + area > this.limit.pixels || this.count >= this.limit.entries))
      this.evict()
    const image = this.backend.upload(pixels)
    // Frames using a unit palette can still have no recoloured pixels.
    // In that case all teams can draw from the same resident surface.
    const entry = {
      id: key,
      owner: teamColor ? owner : undefined,
      elevation,
      tint: this.tint,
      image,
      area,
    }
    const bucket = this.variants.get(key)
    if (bucket) bucket.push(entry)
    else this.variants.set(key, [entry])
    this.count++
    this.used += area
    this.touch(entry)
    return image
  }
  private decode(key: string, item: Frame, owner: number, elevation: number) {
    const [w, h, , , offset, pal, lit, alpha = 255, packed = 0] = item
    const tint = this.tint && key.startsWith('actor:') && pal !== 'shadow' ? this.tint : ''
    // Palette 16..31 is a red placeholder in the original unit palette.
    // A neutral actor is still a team-coloured sprite. Non-actor artwork
    // using the same palette (terrain, effects, icons) keeps its own reds.
    const remap = pal === 'unit' && (owner !== 0 || key.startsWith('actor:'))
    // A single atlas also contains interface art and emissive effects.
    // Apply the map's light only to world artwork when the cache entry is created.
    const world =
      this.lighting && !tint && /^(?:actor|tile|attachment|decor|ore|gem|crate|mirage)(?:$|:)/.test(key)
    const level = world && this.lighting?.level && key.startsWith('tile:') ? elevation : 1

    const image = { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }
    const palette = this.index.colors[pal]!
    const [red, green, blue] = coefficients(world ? this.lighting : undefined, level)
    const embedded =
      pal === 'unit' && key.startsWith('actor:') && this.actor(key.split(':')[1]!)?.embeddedShadow
    const team = Number.parseInt(
      (owner === -1 ? '#ffffff' : owner === -2 ? '#242429' : (this.teams[owner] ?? colors[0]!)).slice(1),
      16,
    )
    let teamColor = false
    let cursor = offset
    for (let i = 0; i < w * h; i++) {
      const index = this.data[cursor++]!
      if (!index) {
        if (packed) {
          const skip = this.data[cursor++]!
          if (!skip || i + skip > w * h) throw Error('Invalid transparent run in ' + key)
          i += skip - 1
        }
        continue
      }
      const j = i * 4
      if (pal === 'shade') {
        image.data[j] = 2
        image.data[j + 1] = 5
        image.data[j + 2] = 7
        image.data[j + 3] = ((127 - index) * 255) / 125
        continue
      }
      if (pal === 'shadow' || (embedded && index === 12)) {
        image.data[j + 3] = 92
        continue
      }
      let value = palette[index]!,
        brightness = lit ? this.data[offset + w * h + i]! / 192 : 1
      if (pal === 'unit' && index >= 16 && index < 32) {
        // Even a neutral icon with no requested remap may be requested
        // later in a team colour. Inspect the palette indices themselves.
        teamColor = true
        if (remap) {
          value = team
          brightness *= 1.19 - (index - 16) * 0.062
        }
      }
      if (tint) {
        const intensity = ((value >> 16) + ((value >> 8) & 255) * 2 + (value & 255)) / 4
        value = tints[tint]
        brightness *= 0.15 + intensity / 165
      }
      image.data[j] = (value >> 16) * brightness * red
      image.data[j + 1] = ((value >> 8) & 255) * brightness * green
      image.data[j + 2] = (value & 255) * brightness * blue
      image.data[j + 3] = alpha
    }

    return { pixels: image, teamColor }
  }
  image(key: string, owner = 0, elevation = 1) {
    const item = this.index.frames[key]
    return item ? this.resolveFrame(key, item, owner, elevation) : undefined
  }
  // Hit-test in source pixels without forcing a GPU readback.
  opaque(key: string, x: number, y: number, tick = 0) {
    const id = this.frame(key, tick),
      item = this.index.frames[id]
    if (!item) return false
    const u = Math.floor(x) - item[2],
      v = Math.floor(y) - item[3]
    if (u < 0 || v < 0 || u >= item[0] || v >= item[1]) return false
    const i = v * item[0] + u
    const visible = (index: number) => {
      if (!index) return false
      if (item[5] === 'shade') return index < 127
      return (
        item[5] === 'shadow' ||
        (item[7] ?? 255) > 0 ||
        !!(
          item[5] === 'unit' &&
          index === 12 &&
          id.startsWith('actor:') &&
          this.actor(id.split(':')[1]!)?.embeddedShadow
        )
      )
    }
    let offset = item[4]
    if (!item[8]) return visible(this.data[offset + i]!)
    for (let p = 0; p <= i; ) {
      const index = this.data[offset++]!
      if (!index) {
        const skip = this.data[offset++]!
        if (!skip) return false
        p += skip
      } else if (p++ === i) return visible(index)
    }
    return false
  }
  draw(target: Target, key: string, x: number, y: number, owner = 0, tick = 0, elevation = 1) {
    const id = this.frame(key, tick),
      item = this.index.frames[id]
    if (!item) return false
    const image = this.resolveFrame(id, item, owner, elevation)
    this.backend.blit(target, image, Math.round(x) + item[2], Math.round(y) + item[3])
    return true
  }
}
