import { int, yes, lower } from './weapons.js'
import type { Ini } from './ww.js'
import type { Fields } from '@ra2remake/engine/packages/contracts/data.js'
export function appearances(rules: Ini, art: Ini, labels: Map<string, string>) {
  const presentation: Fields = {}
  const needed = new Map<string, string>()
  for (const table of ['infantrytypes', 'vehicletypes', 'aircrafttypes', 'buildingtypes']) {
    for (const raw of Object.values(rules.get(table) ?? {})) {
      const id = lower(raw),
        d = rules.get(id)
      if (!d || !d.strength || !id.match(/^[a-z][a-z0-9_.:-]*$/)) continue
      // TechLevel=-1 only hides an entry from production. Campaign actors,
      // spawned aircraft and missile types can still be referenced at runtime.
      // UnloadingClass describes a different hull for the same actor. Treat
      // the unused stock placeholders separately from genuine scenario actors.
      if (['weedguy', 'xcomet', 'smon', 'utnk', 'schd', 'cmon', 'horv'].includes(id)) continue
      needed.set(id, table)
    }
  }
  for (const id of needed.keys()) {
    const d = rules.get(id)!,
      image = lower(d.image || id),
      graphics = art.get(image) ?? {}
    presentation[id] = {
      label: labels.get(lower(d.uiname)) || d.name || id.toUpperCase(),
      image: lower(graphics.image || image),
      art: image,
      cameo: lower(graphics.cameo),
      theater: yes(graphics.newtheater),
      voxel: yes(graphics.voxel),
      turret: yes(d.turret),
      barrel: yes(d.barrel),
      sequence: lower(graphics.sequence),
      turretOffset: int(graphics.turretoffset),
      foundation: graphics.foundation ?? '1x1',
    }
  }
  return presentation
}
