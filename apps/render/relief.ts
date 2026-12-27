import type { Point, ReadRules } from '@ra2remake/engine/modules/tactics/api.js'
import { project } from './isometric.js'
import type { Terrain } from './terrain.js'
import type { SpriteBank } from './textures.js'

type Artwork = Pick<SpriteBank<unknown, unknown>, 'frame' | 'silhouette'>
type Profile = ReturnType<Artwork['silhouette']>
type Row = { y: number; left: number; right: number }

// Projected pixels, independent of camera and zoom. Merge adjacent and
// overlapping strips first. Otherwise two overlapping bridge sections
// would open a hole in an even-odd clip.
export class Cover {
  readonly runs: Row[] = []
  constructor(
    readonly origin: Point,
    spans: Row[],
  ) {
    spans.sort((a, b) => a.y - b.y || a.left - b.left)
    for (const span of spans) {
      const last = this.runs.at(-1)
      if (last && last.y === span.y && span.left <= last.right)
        last.right = Math.max(span.right, last.right)
      else this.runs.push(span)
    }
  }
  private first(y: number) {
    let l = 0,
      r = this.runs.length
    while (l < r) {
      const mid = (l + r) >>> 1
      if (this.runs[mid]!.y < y) l = mid + 1
      else r = mid
    }
    return l
  }
  overlaps(x: number, y: number, width: number, height: number) {
    for (let i = this.first(Math.floor(y)); i < this.runs.length; i++) {
      const row = this.runs[i]!
      if (row.y >= y + height) return false
      if (row.right > x && row.left < x + width) return true
    }
    return false
  }
  hides(p: Point) {
    return this.overlaps(Math.floor(p.x), Math.floor(p.y), 1, 1)
  }
}

// The static terrain is already in the backdrop. Cut only the pixels
// which are higher AND closer to the viewer out of a passing sprite.
// The same mask applies to its shadow, foundation and hit testing.
export class Relief {
  private readonly spans = new Map<number, Terrain['decor'][number]>()
  private readonly profiles = new Map<string, Profile>()
  private readonly cache = new Map<
    string,
    {
      cover: Cover | undefined
      decks: [number, boolean][]
    }
  >()
  constructor(
    private readonly map: Pick<ReadRules['map'], 'tiles' | 'width' | 'height'>,
    private readonly terrain: Terrain,
    private readonly art: Artwork,
  ) {
    for (const item of terrain.decor) {
      const { sprite: s } = item
      if (/^bridgeb?[12]$/.test(s.name)) this.spans.set(s.y * map.width + s.x, item)
    }
  }
  private profile(key: string, variant = 0) {
    const id = this.art.frame(key, variant)
    if (!this.profiles.has(id)) this.profiles.set(id, this.art.silhouette(id))
    return this.profiles.get(id)
  }
  at(p: Point, broken: ReadonlySet<number>, width = 1, height = 1, lift = 0) {
    const { terrain, map } = this
    const base = terrain.level(p, broken)
    const level = base + Math.max(0, Math.floor(lift / 15))
    // One-level changes are ramps. Keep the flat-map path allocation free.
    if (level + 1 >= terrain.highest) return
    const key = [p.y * map.width + p.x, base, level, width, height].join(':')
    const old = this.cache.get(key)
    if (old && old.decks.every(([k, down]) => broken.has(k) === down)) return old.cover
    const origin = project(p.x, p.y, base)
    const rows: Row[] = []
    const decks: [number, boolean][] = []
    // A sprite can be partway to the next cell. Include its movement,
    // foundation and shadow, but never scan the whole visible map.
    const left = origin.x - height * 30 - 60,
      right = origin.x + width * 30 + 60
    const bottom = origin.y + (width + height + 2) * 15
    const add = (pos: Point, profile: Profile) => {
      if (!profile) return
      for (const span of profile.runs) {
        const y = span.y + pos.y
        if (y > bottom) break
        const a = Math.max(left, pos.x + span.left),
          b = Math.min(right, pos.x + span.right)
        if (a < b) rows.push({ y, left: a, right: b })
      }
    }
    // A rise of two levels shifts a tile one cell back on each axis.
    // Allow two more cells for a wide span or an overhanging cliff face.
    const reach = Math.ceil((terrain.highest - base) / 2) + 3
    const depth = p.x + p.y + (width + height - 2) / 2
    for (let y = Math.max(0, p.y - 3); y < Math.min(map.height, p.y + height + reach); y++) {
      for (let x = Math.max(0, p.x - 3); x < Math.min(map.width, p.x + width + reach); x++) {
        const k = y * map.width + x
        const tile = terrain.tiles[k]
        if (!tile || x + y + 1 < depth || tile.x < left - 90 || tile.x > right + 90) continue
        const span = this.spans.get(k)
        if (span && terrain.levels[k]! > level + 1) {
          decks.push([k, broken.has(k)])
          const name = terrain.decoration(span.sprite, broken)
          if (name) add(span.pos, this.profile(name))
        }
        if (x + y <= depth || (x < p.x + width && y < p.y + height) || tile.y > bottom + 100) continue
        if (tile.elevation > level + 1) add(tile, this.profile(tile.key, tile.variant))
        else if (map.tiles[y]![x] === 'b') {
          // Some cliff faces are stored in a low, impassable subtile's
          // extra image. The top of that image is the lip of the cliff.
          const face = this.profile(tile.key, tile.variant)
          if (face && tile.elevation + Math.round((-face.top - 15) / 15) > level + 1) add(tile, face)
        }
      }
    }
    const cover = rows.length ? new Cover(origin, rows) : undefined
    if (this.cache.size >= 1024) this.cache.delete(this.cache.keys().next().value!)
    this.cache.set(key, { cover, decks })
    return cover
  }
}
