import { check, canonical, identifier, record } from '@ra2remake/engine/packages/contracts/data.js'
import type { Fields } from '@ra2remake/engine/packages/contracts/data.js'
import type { MapRule } from '@ra2remake/engine/apps/field.js'
import type { Ini } from './ww.js'
import { names, yes } from './weapons.js'

// Only translate documented fields from native sections. In particular, a
// map script named "Power" or an unrelated key must never create a new type.
export function readMapRules(ini: Ini, warnings: string[] = []) {
  const edits: MapRule[] = []
  const bounded = (id: string, key: string, n: number, min: number, max: number) => {
    const value = Math.max(min, Math.min(max, n))
    if (value !== n) warnings.push('MAP_VALUE_CLAMPED ' + id + ' ' + key + ' ' + n + ' -> ' + value)
    return value
  }
  for (const [id, row] of ini) {
    if (!/^[a-z][a-z0-9_.:-]{0,95}$/.test(id) || id === 'constructor' || id === 'prototype') continue
    const units: Fields = {},
      products: Fields = {}
    for (const [key, attr] of Object.entries({ strength: 'hp', sight: 'sight', cost: 'cost' })) {
      const n = Number(row[key])
      if (Number.isSafeInteger(n) && n >= (attr === 'hp' ? 1 : 0) && (attr !== 'sight' || n <= 64))
        units[attr] = bounded(id, attr, n, 0, attr === 'hp' ? 10000000 : 100000000)
    }
    if (row.armor && /^[a-z][a-z0-9_]+$/i.test(row.armor)) units.armor = row.armor.toLowerCase()
    for (const [key, attr] of Object.entries({
      power: 'power',
      soylent: 'recycleValue',
      techlevel: 'tech',
      buildlimit: 'limit',
      producecashstartup: 'initial',
      producecashamount: 'income',
      producecashdelay: 'incomeDelay',
    })) {
      const n = Number(row[key])
      if (!Number.isSafeInteger(n)) continue
      if (attr === 'incomeDelay') products[attr] = Math.max(1, n) * 5
      else if (attr === 'tech') products[attr] = Math.min(100, Math.max(-1, n))
      else if (attr === 'power') products[attr] = bounded(id, attr, n, -100000, 100000)
      else if (n >= 0) products[attr] = n
    }
    for (const [key, attr] of Object.entries({
      powered: 'powered',
      basenormal: 'anchor',
      repairable: 'repairable',
      clickrepairable: 'repairable',
      capturable: 'capturable',
    }))
      if (row[key] !== undefined) products[attr] = yes(row[key])
    if (row.unsellable !== undefined) products.sellable = !yes(row.unsellable)
    const grants = [row.secretinfantry, row.secretunits, row.secretbuildings]
    if (grants.some((x) => x !== undefined))
      products.grants = names(grants.join(','))
        .filter((x) => /^[a-z][a-z0-9_.:-]{0,86}$/.test(x))
        .map((x) => 'grant-' + x)
    if (row.prerequisite !== undefined)
      products.requires = names(row.prerequisite).filter((x) => x !== 'none' && x !== '<none>')
    if (row.primary !== undefined) {
      const id = row.primary.trim().toLowerCase()
      units.weapons = id === '<none>' || id === 'none' || !id ? [] : ['gun:' + id]
      units.thresholds = []
    }
    if (row.secondary !== undefined) {
      const id = row.secondary.trim().toLowerCase()
      // Native VirtualScanner is a NeverUse sight helper, not a firing weapon.
      products.secondary =
        id === '<none>' || id === 'none' || id === 'virtualscanner' || !id ? '' : 'gun:' + id
    }
    if (row.infantrygainselfheal !== undefined) products.hospital = Number(row.infantrygainselfheal) > 0
    if (row.unitsgainselfheal !== undefined) products.workshop = Number(row.unitsgainselfheal) > 0
    if (Object.keys(units).length) edits.push({ id, table: 'units', value: units })
    if (Object.keys(products).length) edits.push({ id, table: 'products', value: products })
  }
  for (const [key, line] of Object.entries(ini.get('rts.rules') ?? {})) {
    const rule: unknown = JSON.parse(line)
    canonical(rule)
    check(record(rule) && record(rule.value), 'BAD_MAP_RULE ' + key)
    const table = String(rule.table)
    check(
      ['units', 'products', 'settings', 'weapons', 'sides', 'match'].includes(table),
      'INVALID_MAP_TABLE ' + key,
    )
    const edit: MapRule = { table, value: rule.value as Fields }
    if (rule.when !== undefined) edit.when = identifier(rule.when)
    if (rule.instance !== undefined) {
      check(
        ['units', 'products'].includes(table) && /^[a-z0-9_-]{1,48}$/.test(String(rule.instance)),
        'BAD_INSTANCE ' + key,
      )
      edit.instance = String(rule.instance)
    } else if (table !== 'match') edit.id = identifier(rule.id)
    edits.push(edit)
  }
  return edits
}
