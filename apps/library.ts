import type { Rules } from '@ra2remake/engine/modules/tactics/api.js'
export function weaponsFor(rules: Rules, type: string) {
  const u = rules.units[type]!,
    d = rules.strategy!.products[type]!,
    weapons = rules.weapons
  const native = new Set(
    [
      ...u.weapons,
      d.secondary,
      d.alternate,
      ...d.antiAir,
      d.elite,
      d.eliteSecondary,
      ...d.eliteStages,
      ...d.eliteAntiAir,
      d.occupy,
      d.eliteOccupy,
      ...d.passengerWeapons,
      ...d.elitePassengerWeapons,
      d.demolition,
      d.deathWeapon,
      d.strikeTeam?.weapon ?? '',
    ].filter((id) => Object.hasOwn(weapons, id)),
  )
  for (const id of native) {
    const combat = rules.strategy!.weapons[id]!
    if (combat.detonation) native.add(combat.detonation)
    if (combat.shrapnel) native.add(combat.shrapnel.weapon)
  }
  return native
}

export function actorsFor(rules: Rules, order: string[], hasSprite: (id: string) => boolean) {
  const products = rules.strategy!.products
  const codes = Object.keys(products).filter((id) => rules.units[id] && hasSprite(id))
  const groupOf = (id: string) => products[id]!.group
  codes.sort((a, b) => order.indexOf(groupOf(a)) - order.indexOf(groupOf(b)) || a.localeCompare(b))
  return { codes, groupOf }
}
