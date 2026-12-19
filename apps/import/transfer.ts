import { archives, tracks } from './resources.js'
import { check } from '@ra2remake/engine/packages/contracts/data.js'
export type ImportKind = 'resources' | 'maps'
export interface LocalFile {
  name: string
  size: number
  relative?: string
}
export interface ImportResult {
  imported: number
  duplicates: number
  archived: number
  failed: number
  music?: number
  details: string[]
}
const mix = [...archives.ra2, ...archives.yr]
const audio = [...tracks.ra2, ...tracks.yr].map((k) => k + '.wav')
export function planImport<T extends LocalFile>(kind: ImportKind, files: readonly T[]): T[] {
  check(kind === 'maps' || kind === 'resources', 'INVALID_IMPORT')
  if (kind === 'maps') {
    check(files.length > 0 && files.length <= 512, 'MAP_BATCH_LIMIT')
    for (const f of files) {
      check(/^[^/\\\x00-\x1f]{1,192}\.(map|yrm|mpr)$/i.test(f.name), 'INVALID_MAP_NAME')
      check(
        Number.isSafeInteger(f.size) && f.size > 0 && f.size <= 16 * 1024 * 1024,
        'MAP_FILE_TOO_LARGE',
      )
    }
    return files.slice()
  }
  const selected = new Map<string, T>()
  for (const file of files) {
    const key = file.name.toLowerCase()
    if (![...mix, ...audio].includes(key)) continue
    const path = (file.relative ?? file.name).replaceAll('\\', '/').toLowerCase()
    // Only take the installation root, YR and the theme folder. Launcher
    // runtime copies and arbitrary directories with similarly named files lose.
    const parts = path.split('/')
    if (
      parts.length > 2 &&
      !/(^|\/)yr\/[^/]+$/.test(path) &&
      !/(^|\/)resources\/thememd\/[^/]+$/.test(path)
    )
      continue
    if (parts.length > 3 && !/(^|\/)resources\/thememd\/[^/]+$/.test(path)) continue
    if (!selected.has(key) || parts.length > 2) selected.set(key, file)
  }
  for (const name of mix)
    if (name !== 'mapsmd03.mix') check(selected.has(name), 'MISSING_ARCHIVE ' + name)
  return [...selected.values()]
}
export function transfer<T extends LocalFile>(kind: ImportKind, files: readonly T[]) {
  const items = planImport(kind, files)
  const manifest = items.map(({ name, size }) => ({ name, size }))
  const header = new TextEncoder().encode(JSON.stringify(manifest))
  const prefix = new Uint8Array(4)
  new DataView(prefix.buffer).setUint32(0, header.length, true)
  return { prefix, header, items }
}
