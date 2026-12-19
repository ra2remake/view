import type { MapEntry } from '../bridge.js'
import { mapLimit } from './maps.js'

interface MapSource {
  name: string
  read(): { hash: string; bytes: Uint8Array }
}

// The host supplies storage. Reconcile against the current sources, never a
// directory listing of old output, so removing a map also removes it from play.
export function initializeModMaps<T extends MapEntry>(
  files: Iterable<MapSource>,
  previous: T[],
  complete: (entry: T) => boolean,
  convert: (bytes: Uint8Array, name: string) => T,
  warn: (name: string, error: unknown) => void,
) {
  const cache = new Map(previous.map((entry) => [entry.hash, entry]))
  const active = new Map<string, T>()
  for (const file of files) {
    if (!/\.(map|mpr|yrm)$/i.test(file.name)) continue
    try {
      const { hash, bytes } = file.read()
      if (!bytes.length || bytes.length > mapLimit) throw Error('MAP_FILE_TOO_LARGE')
      if (active.has(hash)) continue
      const name = file.name.slice(0, -4).slice(0, 192)
      const old = cache.get(hash)
      const entry = old && old.name === name && complete(old) ? old : convert(bytes, name)
      active.set(hash, entry)
    } catch (error) {
      warn(file.name, error)
    }
  }
  return [...active.values()]
}
