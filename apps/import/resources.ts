import type { MediaKind } from '../bridge.js'
import { check } from '@ra2remake/engine/packages/contracts/data.js'
export const kinds: MediaKind[] = ['art', 'sound', 'music']
export function classify(name: string): MediaKind | undefined {
  if (!/^[a-z0-9_-][a-z0-9_.+-]{0,100}$/.test(name)) return
  if (
    /\.(shp|sha|tem|sno|des|lun|urb|ubn|pal|vxl|hva|vpl|pcx|mrf|fnt)$/.test(name) ||
    /^(art|temperat|urban|urbann|snow|desert|lunar)(md)?\.ini$/.test(name)
  )
    return 'art'
  if (/\.(idx|bag|wav|aud)$/.test(name) || /^(sound|eva)(md)?\.ini$/.test(name)) return 'sound'
  return
}

export const archives = {
  ra2: ['ra2.mix', 'language.mix'],
  yr: ['ra2md.mix', 'langmd.mix', 'mapsmd03.mix', 'multimd.mix', 'expandmd01.mix'],
} as const
// The installed edition stores its theme tracks as separate optional WAV files.
export const tracks = {
  ra2: [
    'ra2-opt',
    'hm2',
    'grinder',
    'intro',
    'ra2-sco',
    '200meter',
    'blowitup',
    'burn',
    'destroy',
    'eaglehun',
    'fortific',
    'indeep',
    'industro',
    'jank',
    'motorize',
    'power',
    'tension',
  ],
  yr: [
    'optionx',
    'drok',
    'brainfre',
    'bully',
    'deceiver',
    'defend',
    'phatatta',
    'scorex',
    'tactics',
    'trancelv',
  ],
} as const
export type Edition = keyof typeof archives
export interface MediaSource {
  get(name: string): Uint8Array | undefined
  reader: {
    id(name: string): number
    entries(bytes: Uint8Array): { id: number; start: number; length: number }[]
  }
  names: Iterable<string>
  verify(bytes: Uint8Array, digest: Uint8Array): boolean
}
export interface ResourceItem {
  edition: Edition
  name: string
  archive: string
  data: Uint8Array
}
// The host supplies the archive codec and local file access. Never interpret
// filenames from the game as paths or run scripts supplied by an archive.
export function importResources(source: MediaSource, accept: (item: ResourceItem) => void) {
  const names = new Map<number, string>()
  for (const n of source.names) {
    const name = n.trim().toLowerCase()
    if (!/^[a-z0-9_!#$()+ -][a-z0-9_!#$()+ .-]{0,90}\.[a-z0-9]{1,5}$/.test(name)) continue
    if (/^(?:com\d|lpt\d|prn|nul|con|aux)\./.test(name)) continue
    const id = source.reader.id(name)
    if (!names.has(id)) names.set(id, name)
  }
  let packages = 0,
    entries = 0,
    unknown = 0,
    verified = 0
  function unpack(edition: Edition, archive: string, data: Uint8Array, depth: number) {
    check(depth <= 4 && ++packages <= 256, 'MIX_LIMIT')
    const items = source.reader.entries(data)
    const flags = new DataView(data.buffer, data.byteOffset, data.byteLength).getUint32(0, true)
    if (flags === 0x10000 || flags === 0x30000) {
      const start = items.reduce((n, f) => Math.min(n, f.start), data.length)
      check(source.verify(data.subarray(start, -20), data.subarray(-20)), 'MIX_CHECKSUM ' + archive)
      verified++
    }
    for (const { id, start, length } of items) {
      check(start >= 0 && length >= 0 && start + length <= data.length, 'MIX_BOUNDS')
      const name = names.get(id)
      if (!name) {
        unknown++
        continue
      }
      const bytes = data.subarray(start, start + length)
      if (name.endsWith('.mix')) unpack(edition, archive + '/' + name, bytes, depth + 1)
      else {
        check(++entries <= 100000, 'MIX_LIMIT')
        accept({ edition, name, archive, data: bytes })
      }
    }
  }
  for (const edition of ['ra2', 'yr'] as const) {
    for (const file of archives[edition]) {
      const data = source.get(file)
      if (!data && file === 'mapsmd03.mix') continue
      check(data, 'MISSING_ARCHIVE ' + file)
      unpack(edition, file, data, 0)
    }
    for (const track of tracks[edition]) {
      const name = track + '.wav',
        data = source.get(name)
      if (data) accept({ edition, name, archive: 'music', data })
    }
  }
  return { packages, entries, unknown, verified }
}
