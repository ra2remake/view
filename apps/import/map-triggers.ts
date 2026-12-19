import { check, integer } from '@ra2remake/engine/packages/contracts/data.js'
import type { Ini } from './ww.js'

export type Group = 'actions' | 'events'

// Preserve unknown numeric opcodes. A missing or surplus operand is a row
// error, never a reason to execute a shorter (and different) trigger.
export function readOpcodes(group: Group, row: string) {
  const values = row.split(',').map((s) => s.trim())
  let at = 0
  function field(label: string) {
    const value = values[at++]
    check(value !== undefined && /^\d+$/.test(value), 'BAD_' + label)
    return integer(Number(value), label)
  }
  const n = field('COUNT')
  const types: number[] = []
  for (let i = 0; i < n; i++) {
    types.push(field('OPCODE'))
    if (group === 'actions') at += 7
    else {
      const mode = field('PARAM_MODE')
      at += mode === 2 ? 2 : 1
    }
    check(at <= values.length, 'TRUNCATED_ROW')
  }
  check(at === values.length, 'EXTRA_PARAMETERS')
  return types
}

export function mapTriggers(ini: Ini) {
  const triggers = Object.keys(ini.get('triggers') ?? {})
  const warnings: string[] = []
  const counts = (group: Group) => {
    const total: Record<number, number> = {}
    const table = ini.get(group) ?? {}
    for (const [id, row] of Object.entries(table)) {
      try {
        const opcodes = readOpcodes(group, row)
        for (const type of opcodes) total[type] = (total[type] ?? 0) + 1
      } catch (error) {
        warnings.push(group + '/' + id + ' ' + String(error))
      }
    }
    for (const key of triggers)
      if (!Object.hasOwn(table, key)) warnings.push(group + '/' + key + ' MISSING_ROW')
    return total
  }
  return { triggers: triggers.length, events: counts('events'), actions: counts('actions'), warnings }
}
