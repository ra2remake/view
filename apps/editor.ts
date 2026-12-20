import {
  canonical,
  check,
  identifier,
  integer,
  record,
} from '@ra2remake/engine/packages/contracts/data.js'
import type { Fields, Json } from '@ra2remake/engine/packages/contracts/data.js'
import { compose, validatePack } from '@ra2remake/engine/packages/content/index.js'
import type { Pack, Patch } from '@ra2remake/engine/packages/content/index.js'
import type { Entry, BotType, LocalNames } from '@ra2remake/engine/apps/bridge.js'
import type { Battlefield } from '@ra2remake/engine/apps/field.js'
import type { Landscape, Preview } from './bridge.js'
export type { Pack, Patch, Fields, Json }
export type Logic = Omit<Battlefield, 'variants' | 'extension'> & {
  variants: [string, Record<string, string>][]
}
export type MapRef = Pick<
  Entry,
  | 'hash'
  | 'name'
  | 'title'
  | 'theater'
  | 'players'
  | 'width'
  | 'height'
  | 'sourcePack'
  | 'userMap'
  | 'names'
> & { modifiedAt?: number }
export type MapData = {
  field: Logic
  landscape: Landscape
  title: string
  name: string
  modes: string[]
  modeTags?: string[]
}
export type MapItem = { hash: string; title: string; name: string }
export type Project = {
  pack: Pack
  source?: string
  revision?: string
  name: string
  map?: MapData
  maps: MapItem[]
  native?: BotType[]
}
export type Reference = {
  tables: Record<string, Fields>
  presentation: Fields
  unitSources?: Record<string, string>
}
export type Catalog = {
  mods: {
    id: string
    folder: string
    version: string
    writable: boolean
    edition: boolean
    revision?: string
  }[]
  bots: BotType[]
  unitNames?: Record<string, LocalNames & { source: string }>[]
  maps: MapRef[]
  scenery?: string[]
  theaters: string[]
  developer: boolean
}
export type Palette = Record<string, Record<string, number>>
export type Point = { x: number; y: number }
export type Brush = {
  kind: string
  value: string
  size: number
  slot: number
  amount: number
  hp: number
  level: number
  decoration?: string
  tile?: number
  sub?: number
}
export type ObjectChoice = { group: string; id: string; kind: string; decoration?: string }
export type PlacedItem = {
  layer:
    | 'structures'
    | 'civilians'
    | 'obstacles'
    | 'fields'
    | 'mines'
    | 'decorations'
    | 'ambience'
    | 'starts'
    | 'zones'
  index: number | string
  id: string
  point: Point
}
export type SimpleProperty = {
  key: string
  label: Json
  value: string | number | boolean
  control: 'number' | 'boolean' | 'text' | 'select'
  min?: number
  max?: number
  choices?: string[]
}
export type GroundRequest = {
  buildings?: Fields
  theater: string
  tiles: [number, number][]
  decorations: [string, number][]
  include: string[]
}
export type MapTools = {
  groundRequest: (doc: Project, palette: Palette, ref?: Reference) => GroundRequest
  objectChoices: (m: MapData, ref: Reference, scenery?: string[]) => ObjectChoice[]
  placedAt: (m: MapData, ref: Reference, point: Point) => PlacedItem[]
  properties: (m: MapData, ref: Reference, item: PlacedItem) => SimpleProperty[]
  updateItem: (doc: Project, ref: Reference, item: PlacedItem, changes: Fields) => void
  deleteItem: (doc: Project, item: PlacedItem) => void
  create: (width?: number, height?: number, theater?: string) => Project
  generate: (doc: Project, palette: Palette) => void
  clippedStarts: (doc: Project, width: number, height: number) => number[]
  resize: (doc: Project, width: number, height: number, crop?: boolean) => void
  expand: (doc: Project, horizontal: number, vertical: number, ref?: Reference) => void
  climate: (doc: Project, palette: Palette, theater: string, time: string) => void
  paint: (doc: Project, ref: Reference, palette: Palette, points: Point[], brush: Brush) => void
  boxCells: (map: MapData, from: Point, to: Point) => Point[]
  project: (width: number, p: Point) => Point
  locate: (width: number, p: Point) => Point
  objects: (map: MapData, at: Point) => Fields
  editObjects: (doc: Project, at: Point, data: Fields) => void
  preview: (map: MapData) => Preview
  validate: (doc: Project) => void
}
export type Section = 'rules' | 'units' | 'assets' | 'events' | 'bots' | 'maps'
export type UnitDifference = { path: string; before?: Json; after?: Json }
export type AnimationTrack = { name: string; directions: string[][]; frames: number }
export type ModTools = {
  differences: (ref: Reference, id: string, row: Fields) => UnitDifference[]
  tracks: (index: import('./bridge.js').TextureIndex, id: string) => AnimationTrack[]
  sections: (source: Project, edition?: boolean) => Map<Section, number>
  merge: (
    doc: Project,
    source: Project,
    parts: Section[],
    replace?: boolean,
  ) => { copied: number; skipped: number }
  create: (name?: string) => Project
  include: (doc: Project, entry: MapItem) => void
  exclude: (doc: Project, hash: string) => void
  validate: (doc: Project) => void
}

// One snapshot per user operation, including a continuous brush stroke.
// Bound history by serialized size so large imported scenarios cannot exhaust memory.
export class History {
  private past: string[] = []
  private future: string[] = []
  private saved: string
  constructor(public doc: Project) {
    this.saved = JSON.stringify(doc)
  }
  get dirty() {
    return this.saved !== JSON.stringify(this.doc)
  }
  get canUndo() {
    return !!this.past.length
  }
  get canRedo() {
    return !!this.future.length
  }
  markSaved() {
    this.saved = JSON.stringify(this.doc)
  }
  change(edit: (doc: Project) => void) {
    const before = JSON.stringify(this.doc)
    try {
      edit(this.doc)
    } catch (error) {
      this.doc = JSON.parse(before)
      throw error
    }
    if (before === JSON.stringify(this.doc)) return
    this.past.push(before)
    this.future = []
    while (
      this.past.length > 1 &&
      (this.past.length > 60 || this.past.reduce((s, v) => s + v.length, 0) > 32 * 1024 * 1024)
    )
      this.past.shift()
  }
  undo() {
    this.move(this.past, this.future)
  }
  redo() {
    this.move(this.future, this.past)
  }
  private move(from: string[], to: string[]) {
    const state = from.pop()
    if (state) {
      to.push(JSON.stringify(this.doc))
      // Optimistic concurrency tokens belong to the open file. Undoing an
      // edit after a save must not restore its previous disk revision.
      const { source, revision } = this.doc
      this.doc = JSON.parse(state)
      // Saving a map changes its hash. History edits its contents, never
      // which user library item a later overwrite should target.
      if (this.doc.map && source) this.doc.source = source
      if (revision && this.doc.source === source) this.doc.revision = revision
    }
  }
}
export function emptyPack(id: string): Pack {
  return { id: identifier(id), version: '1.0.0', definitions: {}, patches: [], presentation: {} }
}
export function validateContent(pack: Pack) {
  canonical(pack)
  validatePack(pack)
  check(
    Array.isArray(pack.patches ?? []) &&
      record(pack.definitions ?? {}) &&
      record(pack.presentation ?? {}),
    'INVALID_CONTENT',
  )
  for (const [name, table] of Object.entries(pack.definitions ?? {})) {
    identifier(name)
    check(record(table), 'INVALID_TABLE')
    for (const id of Object.keys(table)) identifier(id)
  }
  for (const [key, value] of Object.entries(pack.presentation ?? {})) {
    if (key.startsWith('resource:')) {
      identifier(key.slice(9))
      check(
        record(value) &&
          typeof value.name === 'string' &&
          typeof value.data === 'string' &&
          value.data.length <= 4 * 1024 * 1024 &&
          /^[A-Za-z0-9+/]*={0,2}$/.test(value.data),
        'INVALID_RESOURCE ' + key,
      )
      if (value.pixels) {
        const size = integer(value.width, 'width', 1, 512) * integer(value.height, 'height', 1, 512)
        check(typeof value.pixels === 'string' && atob(value.pixels).length === size, 'INVALID_PIXELS')
      }
    }
  }
}
export function readJSON(text: string): Json {
  const value = JSON.parse(text)
  canonical(value)
  return value
}
export function objectJSON(text: string): Fields {
  const v = readJSON(text)
  check(record(v), '请输入 JSON 对象')
  return v
}
export function current(pack: Pack, ref: Reference): Reference {
  const tables = { ...ref.tables }
  for (const [key, rows] of Object.entries(pack.definitions ?? {}))
    tables[key] = { ...tables[key], ...rows }
  // Reference rows can already include the source MOD. Apply only the current
  // patches to a fresh synthetic base; no writes escape into the library.
  if (pack.patches?.length) {
    const data = compose([
      { id: 'editor:base', version: '1.0.0', definitions: tables },
      { id: 'editor:change', version: '1.0.0', patches: pack.patches },
    ])
    Object.assign(tables, data.tables)
  }
  const presentation = { ...ref.presentation }
  for (const [id, val] of Object.entries(pack.presentation ?? {})) {
    const original = presentation[id]
    presentation[id] = record(original) && record(val) ? { ...original, ...val } : val
  }
  return { tables, presentation }
}
export function put(pack: Pack, ref: Reference, table: string, id: string, value: Json) {
  identifier(id)
  identifier(table)
  canonical(value)
  if (table === 'presentation') {
    ;(pack.presentation ??= {})[id] = structuredClone(value)
    return
  }
  check(!pack.viewOnly, '外观包只能修改显示资源')
  if (table === 'controllers') {
    ;((pack.definitions ??= {}).controllers ??= {})[id] = structuredClone(value)
    return
  }
  const own = pack.definitions?.[table]
  const original = ref.tables[table]?.[id]
  const patches = (pack.patches ??= [])
  const patched = patches.some((p) => p.path[0] === table && p.path[1] === id)
  if (own && Object.hasOwn(own, id) && !patched) {
    own[id] = structuredClone(value)
    return
  }
  // Changes to an already patched definition must apply after its patches.
  if (original === undefined && !patched) {
    ;((pack.definitions ??= {})[table] ??= {})[id] = structuredClone(value)
    return
  }
  const before = current(pack, ref).tables[table]?.[id]
  if (record(before) && record(value)) {
    patches.push(...diffRow(table, id, before as Fields, value))
  } else if (JSON.stringify(before) !== JSON.stringify(value)) {
    patches.push({
      op: before === undefined ? 'add' : 'replace',
      path: [table, id],
      value,
      replaces: '*',
    })
  }
}
export function diffRow(table: string, id: string, from: Fields, to: Fields) {
  const changes: Patch[] = []
  for (const key of new Set([...Object.keys(from), ...Object.keys(to)])) {
    const path = [table, id, key]
    if (!Object.hasOwn(to, key)) changes.push({ op: 'remove', path, replaces: '*' })
    else if (!Object.hasOwn(from, key) || canonical(from[key]) !== canonical(to[key])) {
      changes.push({
        op: Object.hasOwn(from, key) ? 'replace' : 'add',
        path,
        replaces: '*',
        value: to[key]!,
      })
    }
  }
  return changes
}
export function remove(pack: Pack, table: string, id: string) {
  if (table === 'presentation') {
    if (pack.presentation) delete pack.presentation[id]
    return
  }
  if (pack.definitions?.[table]) delete pack.definitions[table]![id]
  if (pack.patches) pack.patches = pack.patches.filter((p) => p.path[0] !== table || p.path[1] !== id)
}
export function unit(data: Reference, id: string): Fields {
  return {
    unit: data.tables.units?.[id] ?? {},
    product: data.tables.products?.[id] ?? {},
    appearance: data.presentation[id] ?? {},
  }
}
export function putUnit(pack: Pack, ref: Reference, id: string, row: Fields) {
  check(record(row.unit) && record(row.product) && record(row.appearance ?? {}), 'INVALID_UNIT')
  put(pack, ref, 'units', id, row.unit)
  put(pack, ref, 'products', id, row.product)
  if (row.appearance && canonical(row.appearance) !== canonical(ref.presentation[id] ?? {}))
    put(pack, ref, 'presentation', id, row.appearance)
  else if (pack.presentation) delete pack.presentation[id]
}
export function removeUnit(pack: Pack, id: string) {
  for (const table of ['units', 'products', 'presentation', 'behaviors']) remove(pack, table, id)
}
export function patchAt(pack: Pack, i: number, patch?: Patch) {
  const list = (pack.patches ??= [])
  integer(i, 'index', 0, list.length)
  list.splice(i, 1, ...(patch ? [patch] : []))
}
export function resource(
  name: string,
  data: string,
  image?: { width: number; height: number; rgba: ArrayLike<number> },
): Fields {
  const result: Fields = { name, data }
  if (image) {
    const { width, height, rgba } = image
    integer(width, 'width', 1, 512)
    integer(height, 'height', 1, 512)
    check(rgba.length === width * height * 4, 'INVALID_PIXELS')
    // Palette index 0 is transparent. Reserve one of the 256 RGB332 codes.
    let pixels = ''
    for (let i = 0; i < rgba.length; i += 4) {
      const index = (rgba[i]! & 224) | ((rgba[i + 1]! & 224) >> 3) | (rgba[i + 2]! >> 6)
      pixels += String.fromCharCode(rgba[i + 3]! < 96 ? 0 : Math.max(1, index))
    }
    Object.assign(result, { width, height, pixels: btoa(pixels) })
  }
  return result
}
/** Apply one validated edit from any frontend. History.change provides rollback. */
export function saveEntry(project: Project, ref: Reference, table: string, id: string, data: Json) {
  const pack = project.pack
  if (table === 'controllers' || table === 'behaviors') delete pack.viewOnly
  if (table === 'units') {
    check(record(data), 'INVALID_UNIT')
    putUnit(pack, ref, id, data)
  } else if (table === 'patches') {
    check(record(data) && Array.isArray(data.path), 'INVALID_PATCH')
    patchAt(pack, +id, data as unknown as Patch)
  } else if (table === 'zones' || table === 'triggers') {
    check(project.map && record(data), 'INVALID_MAP_ENTRY')
    ;(project.map.field[table] ??= {})[identifier(id)] = data
  } else put(pack, ref, table, id, data)
  validateContent(pack)
  current(pack, ref)
}
export function deleteEntry(project: Project, table: string, id: string) {
  if (table === 'units') removeUnit(project.pack, id)
  else if (table === 'patches') patchAt(project.pack, +id)
  else if (table === 'zones' || table === 'triggers') {
    const rows = project.map?.field[table]
    if (rows) delete rows[id]
  } else remove(project.pack, table, id)
}
export const templates: Record<string, Fields> = {
  controllers: {
    label: '自定义指挥官',
    mode: 'attack',
    cadence: 30,
    threshold: 4,
    after: 0,
    radius: 24,
    produce: true,
    enabled: true,
    preferred: false,
    targets: {},
    orders: {},
    rules: [],
  },
  behaviors: { player: 'default', neutral: 'retaliate' },
  eventtypes: {
    on: { type: 'clock:period', every: 900 },
    when: [],
    actions: [{ type: 'set', key: 'phase', value: 1 }],
  },
  events: {
    on: { type: 'clock:period', every: 900 },
    once: true,
    delay: 1,
    when: [],
    actions: [{ type: 'set', key: 'phase', value: 1 }],
  },
  triggers: {
    on: { type: 'clock:period', every: 300 },
    once: true,
    delay: 1,
    when: [],
    actions: [{ type: 'field:crate', x: 5, y: 5, reward: 0 }],
  },
  zones: { x: 5, y: 5 },
}
