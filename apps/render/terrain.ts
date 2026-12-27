import type { Decor, Landscape } from '../bridge.js'
import { neighbors, type Point, type ReadRules } from '@ra2remake/engine/modules/tactics/api.js'
import { project } from './isometric.js'

export interface Tile extends Point {
  key: string
  variant: number
  elevation: number
  at: Point
}
type Board = Pick<ReadRules['map'], 'width' | 'height' | 'levels'> & {
  match?: Pick<NonNullable<ReadRules['map']['match']>, 'obstacles' | 'underDeck'>
}

export function restoredBridge(name: string) {
  if (!/^lobrd[gb](08|09|17|18|27|28)$/.test(name)) return
  return name.slice(0, 6) + (['17', '18', '28'].includes(name.slice(6)) ? '10' : '01')
}

export function mapBounds({ width, bounds }: Pick<Landscape, 'width' | 'bounds'>) {
  const [left = 0, top = 0, columns = 1, rows = 1] = bounds
  return {
    left: (left * 2 - width + 1) * 30 - 30,
    top: (top * 2 + width + 1) * 15 - 15,
    width: columns * 60,
    height: rows * 30,
  }
}

// Project the static terrain once, in source paint order. Tiles stream
// straight into a host's chunk index or raster surface. Actors can walk
// above a bridge while scenery still belongs to the ground underneath.
export class Terrain {
  readonly levels: Uint8Array
  readonly highest: number
  readonly tiles: (Tile | undefined)[]
  readonly decor: { sprite: Decor; pos: Point; flat: boolean }[] = []
  constructor(
    private readonly board: Board,
    landscape: Pick<Landscape, 'surface' | 'decorations'>,
    visit: (tile: Tile) => void,
  ) {
    const { width, height, levels } = board
    const { surface, decorations } = landscape
    this.levels = new Uint8Array(width * height)
    this.tiles = new Array(width * height)
    const original = new Uint8Array(this.levels.length)
    let max = 0
    for (let i = 0; i < surface.length; i += 5) {
      const x = surface[i]!,
        y = surface[i + 1]!,
        z = surface[i + 2]!,
        k = y * width + x
      original[k] = z
      this.levels[k] = parseInt(levels?.[y]?.[x] ?? '0', 32)
      max = Math.max(max, this.levels[k]!)
      const tile = {
        ...project(x, y, z),
        elevation: z,
        at: { x, y },
        key: 'tile:' + surface[i + 3] + ':' + surface[i + 4],
        variant: (x * 31 + y * 127 + x * y * 11) % 97,
      }
      this.tiles[k] = tile
      visit(tile)
    }
    this.highest = max
    for (const sprite of decorations) {
      const { x, y } = sprite
      const pos = project(x, y, original[y * width + x] ?? 0)
      // A raised span is four levels above the TMP. In bridge.tem the
      // two orientations centre their road at -45 and -30 respectively.
      if (/^bridgeb?[12]$/.test(sprite.name)) pos.y -= sprite.name.endsWith('1') ? 15 : 30
      this.decor.push({
        sprite,
        pos,
        flat: /^(bridge|lobrd[gb]|tracks|veins|o?rock)/.test(sprite.name),
      })
    }
  }
  height(k: number, broken: ReadonlySet<number>, under = false) {
    const base = (under || broken.has(k)) && this.board.match?.underDeck?.[k]
    return base ? parseInt(base[1]!, 32) : (this.levels[k] ?? 0)
  }
  level(p: Point, broken: ReadonlySet<number>) {
    const { width, height } = this.board
    if (p.x < 0 || p.y < 0 || p.x >= width || p.y >= height) return 0
    return this.height(p.y * width + p.x, broken, p.under)
  }
  decoration(sprite: Decor, broken: ReadonlySet<number>) {
    const { width, match } = this.board,
      k = sprite.y * width + sprite.x
    const restored = restoredBridge(sprite.name)
    if (restored) {
      const step = restored.endsWith('01') ? 1 : width
      if (!broken.has(k) && !broken.has(k - step) && !broken.has(k + step))
        return 'decor:' + restored + ':' + sprite.frame
      if (broken.has(k) && !/2[78]$/.test(sprite.name)) return
    } else if (broken.has(k)) return
    const frame =
      match?.obstacles[k] === sprite.name
        ? wallMask(sprite, (p) => {
            const id = p.y * width + p.x
            return p.x >= 0 && p.x < width && match.obstacles[id] === sprite.name && !broken.has(id)
          })
        : sprite.frame
    return 'decor:' + sprite.name + ':' + frame
  }
}

// SHP wall variants index the N,E,S,W connections as a bit mask.
export function wallMask(p: Point, neighbor: (at: Point) => boolean) {
  let mask = 0
  for (const [i, [dx, dy]] of neighbors.entries())
    if (neighbor({ x: p.x + dx, y: p.y + dy })) mask |= 1 << i
  return mask
}
export function oreKey(field: Point & { kind: string; amount: number }) {
  return field.kind + ':' + ((field.x * 13 + field.y * 17) % 6) + ':' + Math.min(11, field.amount)
}
