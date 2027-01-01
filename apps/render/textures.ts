import { animationFrame, duration } from './animation.js'
import { laserColor } from './laser.js'
import { overlaps, type Region } from './isometric.js'
import { coefficients } from './environment.js'
import type { Frame, TextureIndex, MapLighting } from '../bridge.js'
import { defaultColors as colors } from '@ra2remake/engine/apps/bridge.js'
export { colors }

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
  culled?(): void
}

const tints = {
  iron: 0x414751,
  force: 0x76d9ff,
  erasing: 0x91f4ff,
  berserk: 0xfa503a,
  submerged: 0x427993,
}

type Tint = keyof typeof tints | { colorAdd: number; light: number }

function sameTint(a: Tint | undefined, b: Tint | undefined) {
  return (
    a === b ||
    (typeof a === 'object' && typeof b === 'object' && a.colorAdd === b.colorAdd && a.light === b.light)
  )
}

interface Resident<S> {
  id: string
  owner: number | undefined
  elevation: number
  tint: Tint | undefined
  image: S
  area: number
  newer?: Resident<S> | undefined
  older?: Resident<S> | undefined
}

// A pose may point at a live LRU bucket. Eviction always removes its
// entry, even for the last variant, so a pose cannot pin a released image.
interface Pose<S> {
  variants: Resident<S>[] | undefined
  sequence: readonly string[] | undefined
  index: number
  id: string
  item: Frame | undefined
}

export class SpriteBank<Target, Surface> {
  // Set only for a run of draws using the same world transform.
  clip: Region | undefined
  private readonly variants = new Map<string, Resident<Surface>[]>()
  private readonly poses = new Map<string, Pose<Surface>>()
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
    if (variants.length === 1) {
      variants.length = 0
      this.variants.delete(entry.id)
    } else variants.splice(variants.indexOf(entry), 1)
    this.count--
    this.used -= entry.area
    this.backend.release?.(entry.image)
  }
  clear() {
    while (this.oldest) this.evict()
    this.poses.clear()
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
  private frameActor(key: string) {
    // Placed objects may have a namespaced ID. The full ID precedes
    // the pose suffix (e.g. actor:placed:17:damaged#0).
    const name = key.slice(6).split('#', 1)[0]!
    let end = name.length
    do {
      const actor = this.actor(name.slice(0, end))
      if (actor) return actor
      end = name.lastIndexOf(':', end - 1)
    } while (end > 0)
    return undefined
  }
  laserColor(owner: number) {
    const color = this.teams[owner]
    const rgb = color ? this.index.remaps?.[color.toLowerCase()]?.[0] : undefined
    return rgb === undefined ? color : laserColor(rgb)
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
  private tint: Tint | undefined
  tintActor(effect: Tint, draw: () => void) {
    const old = this.tint
    this.tint = effect
    try {
      draw()
    } finally {
      this.tint = old
    }
  }

  private resolveFrame(
    key: string,
    item: Frame,
    owner: number,
    elevation: number,
    pose?: Pose<Surface>,
  ): Surface {
    if (item[5] !== 'unit') owner = 0
    if (!this.lighting?.level || !key.startsWith('tile:')) elevation = 1
    const variants = pose?.variants?.length ? pose.variants : this.variants.get(key)
    if (variants) {
      if (pose) pose.variants = variants
      for (let i = 0; i < variants.length; i++) {
        const entry = variants[i]!
        if (
          (entry.owner === undefined || entry.owner === owner) &&
          entry.elevation === elevation &&
          sameTint(entry.tint, this.tint)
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
    const bucket = this.variants.get(key) ?? []
    if (!bucket.length) this.variants.set(key, bucket)
    bucket.push(entry)
    if (pose) pose.variants = bucket
    this.count++
    this.used += area
    this.touch(entry)
    return image
  }
  private decode(key: string, item: Frame, owner: number, elevation: number) {
    const [w, h, , , offset, pal, lit, alpha = 255, packed = 0] = item
    const tint = this.tint && key.startsWith('actor:') && pal !== 'shadow' ? this.tint : ''
    const flash = typeof tint === 'object' ? tint : undefined
    // Palette 16..31 is a red placeholder in the original unit palette.
    // A neutral actor is still a team-coloured sprite. Non-actor artwork
    // using the same palette (terrain, effects, icons) keeps its own reds.
    const remap = pal === 'unit' && (owner !== 0 || key.startsWith('actor:'))
    // A single atlas also contains interface art and emissive effects.
    // Apply the map's light only to world artwork when the cache entry is created.
    const world =
      this.lighting &&
      (!tint || flash) &&
      /^(?:actor|tile|attachment|decor|ore|gem|crate|mirage)(?:$|:)/.test(key)
    const level = world && this.lighting?.level && key.startsWith('tile:') ? elevation : 1

    const image = { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }
    const palette = this.index.colors[pal]!
    const actor = pal === 'unit' && key.startsWith('actor:') ? this.frameActor(key) : undefined
    const [red, green, blue] = coefficients(
      world ? this.lighting : undefined,
      level,
      tint && !flash ? 0 : actor?.extraLight,
    )
    const embedded = actor?.embeddedShadow
    const team = Number.parseInt(
      (owner === -1 ? '#ffffff' : owner === -2 ? '#242429' : (this.teams[owner] ?? colors[0]!)).slice(1),
      16,
    )
    const ramp =
      remap && owner >= 0 ? this.index.remaps?.[this.teams[owner]?.toLowerCase() ?? ''] : undefined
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
        image.data[j + 3] = 128
        continue
      }
      let value = palette[index]!,
        brightness = lit ? this.data[offset + w * h + i]! / 192 : 1
      if (pal === 'unit' && index >= 16 && index < 32) {
        // Even a neutral icon with no requested remap may be requested
        // later in a team colour. Inspect the palette indices themselves.
        teamColor = true
        if (remap) {
          const shade = ramp?.[index - 16]
          value = shade ?? team
          if (shade === undefined) brightness *= 1.19 - (index - 16) * 0.062
        }
      }
      if (flash) brightness *= 1 + flash.light / 16
      else if (tint && typeof tint === 'string') {
        const intensity = ((value >> 16) + ((value >> 8) & 255) * 2 + (value & 255)) / 4
        value = tints[tint]
        brightness *= 0.15 + intensity / 165
      }
      image.data[j] = (value >> 16) * brightness * red
      image.data[j + 1] = ((value >> 8) & 255) * brightness * green
      image.data[j + 2] = (value & 255) * brightness * blue
      // Match [ColorAdd]'s OR operation on the lit channels, without
      // recolouring shadow pixels or modifying the underlying palette.
      if (flash) {
        image.data[j] = image.data[j]! | (flash.colorAdd >>> 16)
        image.data[j + 1] = image.data[j + 1]! | ((flash.colorAdd >>> 8) & 255)
        image.data[j + 2] = image.data[j + 2]! | (flash.colorAdd & 255)
      }
      image.data[j + 3] = alpha
    }

    return { pixels: image, teamColor }
  }
  image(key: string, owner = 0, elevation = 1) {
    const item = this.index.frames[key]
    return item ? this.resolveFrame(key, item, owner, elevation) : undefined
  }
  // Used by terrain clipping. Decode each distinct silhouette once on
  // the CPU, including packed transparency and the TMP extra image.
  silhouette(id: string) {
    const item = this.index.frames[id]
    if (!item) return
    const [width, height, left, top] = item
    const { data } = this.decode(id, item, 0, 1).pixels
    const runs: { y: number; left: number; right: number }[] = []
    for (let y = 0; y < height; y++) {
      let start = -1
      for (let x = 0; x <= width; x++) {
        if (x < width && data[(y * width + x) * 4 + 3]! >= 128) {
          if (start < 0) start = x
        } else if (start >= 0) {
          runs.push({ y: y + top, left: left + start, right: left + x })
          start = -1
        }
      }
    }
    return { top, runs }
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
          this.frameActor(id)?.embeddedShadow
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
    let pose = this.poses.get(key)
    if (!pose) {
      if (this.poses.size >= 2048) this.poses.clear()
      pose = {
        sequence: this.index.sequences[key],
        index: -1,
        id: key,
        item: undefined,
        variants: undefined,
      }
      this.poses.set(key, pose)
    }
    const sequence = pose.sequence
    const index = sequence?.length ? Math.max(0, Math.floor(tick)) % sequence.length : 0
    if (pose.index !== index) {
      pose.index = index
      pose.variants = undefined
      pose.id = sequence?.length ? sequence[index]! : key
      pose.item = this.index.frames[pose.id]
    }
    const { id, item } = pose
    if (!item) return false
    const left = Math.round(x) + item[2],
      top = Math.round(y) + item[3]
    // A known offscreen frame still suppresses fallback art. Skip the
    // lookup, palette expansion and upload before touching the LRU.
    if (this.clip && !overlaps(this.clip, left, top, item[0], item[1])) {
      this.backend.culled?.()
      return true
    }
    const image = this.resolveFrame(id, item, owner, elevation, pose)
    this.backend.blit(target, image, left, top)
    return true
  }
}
