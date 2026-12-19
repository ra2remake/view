import { readLighting } from './lighting.js'
import { readMapRules } from './map-rules.js'
import { armorRatios, int, pct, lower } from './weapons.js'
import { mapEvents } from './map-events.js'
import type { MapObject, Field, Decor } from '../bridge.js'
export type { MapObject, Field, Decor, Landscape } from '../bridge.js'
import { check, integer } from '@ra2remake/engine/packages/contracts/data.js'
import type { Point } from '@ra2remake/engine/modules/tactics/model.js'
import type { Ini } from './ww.js'
import { unpackSection } from './formats.js'

export const theaters: Record<string, [string, string, string]> = {
  temperate: ['tem', 'temperatmd.ini', 't'],
  snow: ['sno', 'snowmd.ini', 'a'],
  urban: ['urb', 'urbanmd.ini', 'u'],
  newurban: ['ubn', 'urbannmd.ini', 'n'],
  desert: ['des', 'desertmd.ini', 'd'],
  lunar: ['lun', 'lunarmd.ini', 'l'],
}
export interface TileInfo {
  files: string[]
  land: number[]
  ramp: number[]
}
export type TheaterInfo = { ext: string; letter: string; tiles: TileInfo[] }
export type Atlases = Record<string, TheaterInfo>

export function theaterInfo(
  ini: Ini,
  ext: string,
  letter: string,
  get: (name: string) => Uint8Array | undefined,
): TheaterInfo {
  const tiles: TileInfo[] = []
  for (let i = 0; ; i++) {
    const entry = ini.get('tileset' + String(i).padStart(4, '0'))
    if (!entry) break
    for (let n = 1; n <= Number(entry.tilesinset); n++) {
      const base = entry.filename!.toLowerCase() + String(n).padStart(2, '0')
      const files: string[] = [],
        land: number[] = [],
        ramp: number[] = []
      for (const suffix of ['', ...'abcdefghijklmnopqrstuvwxyz']) {
        const name = base + suffix + '.' + ext
        const bytes = get(name)
        if (!bytes) break
        if (!files.length) {
          const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
          const parts = view.getUint32(0, true) * view.getUint32(4, true)
          check(parts <= 4096, 'BAD_TMP_SIZE ' + name)
          for (let p = 0; p < parts; p++) {
            const offset = view.getUint32(16 + p * 4, true)
            land.push(offset ? (bytes[offset + 41] ?? 15) : 15)
            ramp.push(offset ? (bytes[offset + 42] ?? 0) : 0)
          }
        }
        files.push(name)
        if (entry.setname === 'Bridges') break
      }
      tiles.push({ files, land, ramp })
    }
  }
  check(tiles[0]?.files.length, 'MISSING_TILESET ' + ext)
  return { ext, letter, tiles }
}

export const decodePoint = (value: number) => ({ x: value % 1000, y: Math.floor(value / 1000) })
import type { Landscape } from '../bridge.js'
import type { Battlefield } from '@ra2remake/engine/apps/field.js'
export type { Battlefield } from '@ra2remake/engine/apps/field.js'
const validType = (s: string) =>
  /^[a-z][a-z0-9_.:-]{0,95}$/.test(s) && !['constructor', 'prototype'].includes(s)
const validName = /^[a-z0-9_-]{1,40}$/
const alt = '0123456789abcdefghijklmnopqrstuv'
function coords(s: string | undefined, round = false) {
  const values = s?.split(',').map((x) => (round ? Math.trunc(Number(x)) : Number(x)))
  check(values?.length === 4 && values.every(Number.isSafeInteger), 'BAD_MAP_RECT')
  return values as [number, number, number, number]
}
export function mapHeader(d: Ini) {
  const map = d.get('map')
  check(map, 'MISSING_MAP')
  const [, , width, height] = coords(map.size)
  integer(width, 'width', 4, 400)
  integer(height, 'height', 4, 400)
  check(width + height < 512, 'MAP_TOO_LARGE')
  const bounds = coords(map.localsize || map.size, true)
  check(bounds[2] > 0 && bounds[3] > 0, 'BAD_MAP_RECT')
  const theater = map.theater?.trim().toLowerCase()
  check(theater && Object.hasOwn(theaters, theater), 'UNKNOWN_THEATER ' + theater)
  const points = d.get('waypoints') ?? {}
  const starts: Point[] = []
  for (
    let i = 0;
    i < Math.min(16, Number(d.get('basic')?.maxplayer ?? d.get('basic')?.maxplayers) || 8);
    i++
  ) {
    if (points[i] === undefined) continue
    const p = decodePoint(Number(points[i]))
    if (
      !Number.isInteger(p.x) ||
      p.x <= 0 ||
      p.y <= 0 ||
      p.x >= width + height + 1 ||
      p.y >= width + height + 1
    )
      continue
    if (!starts.some((q) => q.x === p.x && q.y === p.y)) starts.push(p)
  }
  return { width, height, bounds, theater, starts, lighting: readLighting(d) }
}
export function battlefield(
  d: Ini,
  atlas: Atlases,
  overlays: string[],
  visual = true,
): Battlefield & { landscape: Landscape } {
  const { width, height, bounds, theater, starts, lighting } = mapHeader(d)
  const [left, top, cols, rows] = bounds
  const count = (2 * width - 1) * height
  const bytes = unpackSection(d.get('isomappack5'), count * 22 + 8192, 'lzo')
  const warnings: string[] = []
  const cells = width + height + 1,
    area = cells * cells
  const tile = new Int32Array(area).fill(-1),
    parts = new Uint8Array(area),
    z = new Uint8Array(area)
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
  for (let p = 0; p + 11 <= bytes.length; p += 11) {
    const x = view.getUint16(p, true),
      y = view.getUint16(p + 2, true)
    if (x >= cells || y >= cells) continue
    const k = x + y * cells
    tile[k] = Math.max(0, view.getInt16(p + 4, true))
    parts[k] = bytes[p + 8]!
    z[k] = Math.min(31, bytes[p + 9]!)
  }
  const extra = d.has('overlaypack') ? unpackSection(d.get('overlaypack'), 262144, 'lcw') : null
  const amount = d.has('overlaydatapack') ? unpackSection(d.get('overlaydatapack'), 262144, 'lcw') : null
  if (!extra || !amount) warnings.push('MISSING_OVERLAY_LAYER')
  const info = atlas[theater]!
  const ground = new Uint8Array(area).fill(120)
  const surface: number[] = [],
    decorations: Decor[] = [],
    fields: Field[] = [],
    mines: Point[] = [],
    structures: MapObject[] = []
  let missing = 0,
    substitute = 0
  const obstacles: Battlefield['obstacles'] = []
  const bridges: { k: number; overlay: number }[] = []
  for (let v = 0; v < height; v++)
    for (let dx = 0; dx < 2 * width - 1; dx++) {
      const dy = 2 * v + (dx & 1)
      const x = 1 + ((dx + dy) >> 1),
        y = dy + width + 1 - x
      const k = x + y * cells
      let id = tile[k]!,
        sub = parts[k]!
      if (id < 0) {
        missing++
        id = 0
      }
      if (info.tiles[id]?.land[sub] === undefined) {
        substitute++
        id = 0
        sub = 0
      }
      const terrain = info.tiles[id]!.land[sub]!
      const h = z[k]!
      if (visual) surface.push(x, y, h, id, sub)
      // LocalSize clips the projected diamond, whose vertical axis is dy − z.
      // The TMP elevation here precedes any raised bridge traffic layer.
      const row = dy - h
      const inBounds =
        dx >= left * 2 && dx < 2 * (left + cols) && row >= top * 2 && row < 2 * (top + rows)
      if (!inBounds) continue
      // g clear, s rough, r road, a shore, w water, b rock, x outside, f rail, j bridge.
      const code =
        terrain === 5
          ? 'b'
          : terrain === 6
            ? 'f'
            : terrain === 9
              ? 'w'
              : terrain === 10
                ? 'a'
                : terrain === 7 || terrain === 8 || terrain === 15
                  ? 'b'
                  : terrain === 14
                    ? 's'
                    : terrain === 11 || terrain === 12
                      ? 'r'
                      : 'g'
      ground[k] = code.charCodeAt(0)
      const key = x + 512 * y,
        overlay = extra?.[key] ?? 255
      if (overlay === 255) continue
      const frame = amount?.[key] ?? 0
      const name = overlays[overlay]?.toLowerCase()
      if (
        (overlay >= 27 && overlay <= 38) ||
        (overlay >= 102 && overlay <= 121) ||
        (overlay >= 127 && overlay <= 166)
      ) {
        if (code !== 'b' && code !== 'w')
          fields.push({ x, y, kind: overlay < 102 ? 'gem' : 'ore', amount: Math.min(12, frame + 1) })
      } else if (
        overlay === 24 ||
        overlay === 25 ||
        (overlay >= 74 && overlay <= 101) ||
        (overlay >= 122 && overlay <= 125) ||
        (overlay >= 205 && overlay <= 238)
      ) {
        bridges.push({ k, overlay })
        if (visual && name) decorations.push({ x, y, name, frame })
      } else if (name && validName.test(name)) {
        if (/^(gawall|nawall|gafwll|cafnc[bwp]|cakrmw|gasand)$/.test(name))
          obstacles.push({ x, y, type: name })
        else if (/rock/.test(name)) ground[k] = 98
        if (visual) decorations.push({ x, y, name, frame })
      }
    }
  // Keep the original ground and raised surface distinct. Preserve the original overlay for rendering.
  const underDeck: Record<number, string> = {}
  const deck = (k: number) => {
    underDeck[k] ??= String.fromCharCode(ground[k]!) + alt[z[k]!]!
    ground[k] = 106
  }
  const raised = new Map<number, number>()
  for (const { k, overlay } of bridges) {
    // A high bridge overlay occupies a three-cell section, four levels
    // above its foundation. Do not change the elevation of the TMP surface.
    const high = [24, 25, 237, 238].includes(overlay)
    if (high) {
      const stride = overlay === 24 || overlay === 237 ? cells : 1
      for (const j of [k - stride, k, k + stride]) {
        if (ground[j] !== undefined && ground[j] !== 120) raised.set(j, Math.min(31, z[k]! + 4))
      }
    } else deck(k)
  }
  for (const [k, height] of raised) {
    deck(k)
    z[k] = height
  }
  if (missing) warnings.push('MISSING_TILES ' + missing)
  if (substitute) warnings.push('UNKNOWN_TMP ' + substitute)
  // Sparse editor exports omit clear level-zero cells. Keep a diagnostic
  // and reject empty or non-cell payloads instead of discarding valid islands.
  check(missing < count && bytes.length >= 11, 'MISSING_TERRAIN')
  if (missing * 3 >= count) warnings.push('SPARSE_TERRAIN')
  for (const [key, raw] of Object.entries(d.get('terrain') ?? {})) {
    const name = raw.toLowerCase()
    const { x, y } = decodePoint(Number(key)),
      k = y * cells + x
    if (
      !Number.isInteger(x) ||
      x < 0 ||
      x >= cells ||
      y < 0 ||
      y >= cells ||
      ground[k] === 98 ||
      ground[k] === 120 ||
      !validName.test(name)
    )
      continue
    if (name.startsWith('tibtre')) mines.push({ x, y })
    if (/^(tree|lamp|post)/.test(name)) obstacles.push({ x, y, type: 'terrain:tree' })
    else if (/^(tibtre|rock|mine)/.test(name)) ground[k] = 98
    if (visual) decorations.push({ x, y, name, frame: 0 })
  }
  for (const [sourceId, raw] of Object.entries(d.get('structures') ?? {})) {
    const [house, unit, health, sx, sy, , tag] = raw.split(',')
    const type = unit?.trim().toLowerCase(),
      x = Number(sx),
      y = Number(sy)
    if (
      !type ||
      !validType(type) ||
      !Number.isInteger(x) ||
      !Number.isInteger(y) ||
      x < 1 ||
      y < 1 ||
      x >= cells ||
      y >= cells
    )
      continue
    const slot = /^<player @ ([a-p])>$/i.exec(house?.trim() ?? '')
    structures.push({
      sourceId,
      ...(slot
        ? { slot: slot[1]!.toLowerCase().charCodeAt(0) - 97 }
        : { neutral: house?.trim().toLowerCase() || 'neutral' }),
      x,
      y,
      type,
      ...(tag ? { tag: tag.toLowerCase().trim() } : {}),
      hp: Math.max(1, Math.min(256, Math.trunc(Number(health)) || 256)),
    })
  }
  const civilians: MapObject[] = []
  for (const table of ['units', 'infantry', 'aircraft'])
    for (const row of Object.values(d.get(table) ?? {})) {
      const [house, unit, hp, sx, sy] = row.split(',')
      if (!house || !/^(neutral|special|civilian)$/i.test(house.trim())) continue
      const x = Number(sx),
        y = Number(sy),
        type = unit?.trim().toLowerCase()
      if (
        !type ||
        !validType(type) ||
        !Number.isInteger(x) ||
        !Number.isInteger(y) ||
        x <= 0 ||
        y <= 0 ||
        x >= cells ||
        y >= cells
      )
        continue
      civilians.push({
        neutral: house.trim().toLowerCase(),
        x,
        y,
        type,
        hp: Math.max(1, Math.min(256, Math.trunc(Number(hp)) || 256)),
      })
    }
  const tiles: string[] = [],
    levels: string[] = []
  for (let y = 0; y < cells; y++) {
    const start = y * cells
    tiles.push(String.fromCharCode(...ground.subarray(start, start + cells)))
    levels.push(Array.from(z.subarray(start, start + cells), (v) => alt[v]).join(''))
  }
  const variants: Ini = new Map()
  if (d.has('buildingtypes')) {
    const placed = new Set(structures.map((s) => s.type))
    for (const name of Object.values(d.get('buildingtypes')!)) {
      const key = name.trim().toLowerCase()
      const row = d.get(key)
      if (
        row?.image &&
        placed.has(key) &&
        /^[a-z][a-z0-9_-]*$/.test(key) &&
        key !== 'constructor' &&
        key !== 'prototype'
      )
        variants.set(key, row)
      if (variants.size >= 64) break
    }
  }
  const diplomacy: NonNullable<Battlefield['diplomacy']> = {}
  const rts = d.get('rts') ?? {}
  if (
    /^(yes|1|true)$/i.test(
      rts.multiengineer ?? d.get('basic')?.multiengineer ?? d.get('general')?.multiengineer ?? '',
    )
  )
    diplomacy.multiEngineer = true
  if (rts.playersattackneutral)
    diplomacy.playersAttackNeutral = /^(yes|1|true)$/i.test(rts.playersattackneutral)
  for (const side of ['neutral', 'special', 'civilian'])
    if (rts[side + 'behavior']) diplomacy[side + 'Behavior'] = rts[side + 'behavior']!.toLowerCase()
  const script = mapEvents(d, cells, structures, visual)
  if (script.reveal) diplomacy.explored = true
  const rad = d.get('radiation'),
    verses = d.get(lower(rad?.radsitewarhead))
  const radiation =
    rad && verses?.verses && d.get('specialrad')?.warhead?.toLowerCase() === 'spazwh'
      ? {
          radiationDelay: int(rad.radapplicationdelay, 16),
          radiationStep: Math.max(1, Math.min(900, int(rad.radleveldelay, 90))),
          radiationScale: int(rad.raddurationmultiple, 1),
          radiationLimit: int(rad.radlevelmax, 500),
          radiationDamage: pct(rad.radlevelfactor, 20),
          radiationVerses: armorRatios(verses),
        }
      : undefined
  warnings.push(...script.warnings)
  return {
    tiles,
    underDeck,
    levels,
    starts,
    fields,
    mines,
    obstacles,
    structures,
    variants,
    civilians,
    ...(radiation ? { radiation } : {}),
    triggers: script.triggers,
    edits: readMapRules(d, warnings),
    diplomacy,
    grants: script.grants,
    landscape: {
      lighting,
      theater,
      width,
      height,
      bounds,
      surface,
      decorations,
      ambience: script.ambience,
      ...(script.cues.length ? { cues: script.cues } : {}),
      border: visual
        ? structures.filter((p) => ground[p.y * cells + p.x] === 120 && tile[p.y * cells + p.x]! >= 0)
        : [],
    },
    warnings,
    grow: !/^no|^false|^0$/i.test(d.get('basic')?.tiberiumgrowthenabled ?? 'yes'),
  }
}
