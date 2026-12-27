import { check, integer } from '@ra2remake/engine/packages/contracts/data.js'
import type { MapEntry, MatchMode } from '../bridge.js'
import { battlefield, mapHeader, type Atlases } from './battlefield.js'
import { unpackSection } from './formats.js'
import { parseIni, type Ini } from './ww.js'
export const mapLimit = 16 * 1024 * 1024
export interface TerrainCatalog {
  atlas: Atlases
  overlays: string[]
}
export interface ImportOptions {
  name: string
  path?: string
  origin?: MapEntry['origin']
  title?: string
  alternateName?: string
  edition?: string
  official?: boolean
  limit?: number
  modes?: string
}
export function latin1(bytes: Uint8Array) {
  const parts: string[] = []
  for (let offset = 0; offset < bytes.length; offset += 16384)
    parts.push(String.fromCharCode(...bytes.subarray(offset, offset + 16384)))
  return parts.join('')
}
function base64(data: Uint8Array) {
  return btoa(latin1(data))
}
// parseIni receives a byte-preserving Latin-1 string so packed sections
// stay untouched. Decode only the display text, including legacy GBK maps.
const utf8 = new TextDecoder('utf-8', { fatal: true })
const gb = new TextDecoder('gb18030', { fatal: true })
function basicTitle(raw: string) {
  if (!raw || raw.length > 1024) return
  const bytes = Uint8Array.from(raw, (c) => c.charCodeAt(0))
  for (const decoder of [utf8, gb]) {
    let text: string
    try {
      text = decoder.decode(bytes)
    } catch {
      continue
    }
    const title = text.replace(/^\[(?:[1-9]|1[0-6])\]\s*/, '').trim()
    if (
      !title ||
      /[\u0000-\u001f\u007f-\u009f\ue000-\uf8ff\ufffd]|锟斤拷|\?{3}/.test(title) ||
      /^(?:no\s*name(?:\s*\(\d+~\d+\))?|unnamed|untitled|new map|未命名|<none>|none)$/i.test(title)
    )
      return
    return title.slice(0, 192)
  }
  return undefined
}

export function mapDisplayTitle(options: ImportOptions, raw = '') {
  const name = options.name.slice(0, 192)
  const title = options.title?.trim()
  if (options.official) return title || name
  // The community launcher often generates Description from the file stem.
  // Preserve curated descriptions and localized filenames over transliterations.
  if (title && title.toLowerCase() !== name.toLowerCase() && !/^-?\d+$/.test(title)) return title
  const embedded = basicTitle(raw)
  if (embedded) {
    if (/\p{Script=Han}/u.test(name) && !/\p{Script=Han}/u.test(embedded)) return name.trim()
    if (!/^-?\d+$/.test(embedded) || /^-?\d+$/.test(name)) return embedded
  }
  return options.alternateName ?? (title && !/^-?\d+$/.test(title) ? title : name)
}
function preview(d: Ini, players: number) {
  const { width, height, bounds, lighting, starts: raw } = mapHeader(d)
  const starts = raw.slice(0, players)
  const [left, top, cols, rows] = bounds
  const cells = unpackSection(d.get('isomappack5'), (2 * width - 1) * height * 22 + 8192, 'lzo')
  const view = new DataView(cells.buffer, cells.byteOffset, cells.length)
  const levels = new Map(starts.map((p) => [p.x + 512 * p.y, 0]))
  for (let i = 0; i + 11 <= cells.length; i += 11) {
    const key = view.getUint16(i, true) + 512 * view.getUint16(i + 2, true)
    if (levels.has(key)) levels.set(key, Math.min(31, cells[i + 9]!))
  }
  const markers = starts.map(({ x, y }) => ({
    x: ((x - y + width) / 2 - left) / cols,
    y: ((x + y - width - levels.get(x + 512 * y)!) / 2 - top) / rows,
  }))
  // An optional preview must not prevent playing the underlying map.
  const result = { lighting, markers, aspect: cols / rows, width: 0, height: 0, rgb: '' }
  try {
    const size = d.get('preview')?.size?.split(',') ?? []
    const w = integer(Number(size[2]), 'width', 1, 1024),
      h = integer(Number(size[3]), 'height', 1, 1024)
    const rgb = unpackSection(d.get('previewpack'), w * h * 3, 'lzo')
    if (rgb.length === w * h * 3) return { ...result, width: w, height: h, rgb: base64(rgb) }
  } catch {
    return result
  }
  return result
}
// A single decoder for user uploads, archive entries and offline batch imports.
export function importMap(
  bytes: Uint8Array,
  hash: string,
  terrain: TerrainCatalog,
  options: ImportOptions,
) {
  check(bytes.length > 0 && bytes.length <= mapLimit, 'MAP_FILE_TOO_LARGE')
  check(/^[0-9a-f]{64}$/.test(hash), 'INVALID_MAP_ID')
  const name = options.name.slice(0, 192),
    path = options.path ?? name,
    origin = options.origin ?? 'multi'
  const d = parseIni(latin1(bytes))
  const field = battlefield(d, terrain.atlas, terrain.overlays, true)
  const { theater, width, height } = field.landscape
  const standard = !!options.official
  const row: MapEntry = {
    origin,
    path: hash + '.json.gz',
    name,
    title: mapDisplayTitle(options, d.get('basic')?.name),
    hash,
    theater,
    width,
    height,
    ...(field.lobby ? { lobby: field.lobby } : {}),
    ...(field.extension?.definitions?.controllers
      ? { controllers: field.extension.definitions.controllers }
      : {}),
    players: Math.min(options.limit || 16, field.starts.length),
    ore: field.fields.length,
    structures: field.structures.length,
    warnings: [...field.warnings],
    status: 'unsupported',
    mapMod: options.edition ?? 'custom',
  }
  const kinds = (options.modes ?? d.get('basic')?.gamemode ?? '')
    .toLowerCase()
    .split(',')
    .map((v) => v.trim())
  if (kinds.some((k) => ['duel', '抢地盘'].includes(k))) row.rush = true
  const derricks = field.structures.filter(
    (s) => s.type === 'caoild' && field.tiles[s.y]?.[s.x] !== 'x',
  ).length
  if (
    derricks >= row.players &&
    derricks >= 2 &&
    (kinds.some((k) => ['megawealth', '巨富'].includes(k)) ||
      /mw$/i.test(name) ||
      (!field.fields.length && !field.mines.length))
  )
    row.oil = derricks
  const modes: MatchMode[] = []
  if (row.oil) modes.push('megawealth')
  if (row.rush) modes.push('duel')
  if (kinds.some((k) => ['navalwar', '海战'].includes(k))) {
    // Many community editors preselect every mode, including naval war on dry land.
    // Trust authored stock lists. Require substantial open water for loose custom maps.
    const area = standard ? '' : field.tiles.join('').replaceAll('x', '')
    if (standard || (area.match(/w/g)?.length ?? 0) >= Math.max(64, area.length * 0.15))
      modes.push('navalwar')
  }
  if (
    !modes.length ||
    (kinds.some((k) => ['standard', 'teamgame', '常规作战', '作战'].includes(k)) &&
      (!!field.fields.length || !!field.mines.length))
  )
    modes.unshift('standard')
  row.modes = modes
  row.modeTags = kinds.filter(
    (k) =>
      /^[a-z][a-z0-9_.:-]{0,95}$/.test(k) && !['standard', 'megawealth', 'navalwar', 'duel'].includes(k),
  )
  const basics = d.get('basic')
  const special = [
    'vehicles',
    'aircrafttypes',
    'buildingtypes',
    'infantrytypes',
    'vehicletypes',
    'weapons',
    'sides',
    'countries',
    'warheads',
  ].filter((k) => d.has(k))
  if (special.length) row.warnings.push('EMBEDDED_RULES ' + special.join(','))
  row.triggerCount = Object.keys(field.triggers).length
  row.ambientOnly =
    !!Object.keys(d.get('triggers') ?? {}).length &&
    !row.triggerCount &&
    !Object.keys(field.grants).length &&
    !row.warnings.some((w) => /ACTION|EVENT|TRIGGER|TOGGLE/.test(w))
  if (
    origin === 'mission' ||
    /^(0|no|false)$/i.test(basics?.multiplayeronly ?? '') ||
    /^(all|sov)\d\d.*md$/i.test(name)
  )
    row.status = 'campaign'
  else if (/^c\d[a-z]\d+md$/i.test(name) || /cooperative/i.test(path)) row.status = 'coop'
  else if (row.players < 2) {
    row.status = 'unsupported'
    row.warnings.push('MISSING_STARTS')
  } else if (!row.oil && !field.fields.length && !field.mines.length) row.status = 'no-economy'
  else row.status = origin === 'mix' || standard ? 'standard' : 'custom'

  const { variants, landscape, ...data } = field
  data.starts = data.starts.slice(0, row.players)
  return {
    entry: row,
    logic: { ...data, variants: [...variants] },
    scene: { landscape, preview: preview(d, row.players) },
  }
}
export type ImportedMap = ReturnType<typeof importMap>
