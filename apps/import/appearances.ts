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
      // UnloadingClass hulls can also be placed directly in a mission.
      needed.set(id, table)
    }
  }
  for (const id of needed.keys()) {
    const d = rules.get(id)!,
      // WEEDGUY is a disabled scenario infantry type with no stock art.
      // Use the civilian technician as a visible marker in custom maps.
      image = lower(
        d.image || (id === 'weedguy' && !art.has(id) ? rules.get('ctech')?.image || 'civ3' : id),
      ),
      graphics = art.get(image) ?? {}
    presentation[id] = {
      label: labels.get(lower(d.uiname)) || d.name || id.toUpperCase(),
      // Mobile bodies are loaded using the type's ImageFile (0x1F8).
      // ARTMD still points BFRT and CAML to older placeholder bodies.
      image: needed.get(id) === 'buildingtypes' ? lower(graphics.image || image) : image,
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
