import type { Fields } from '@ra2remake/engine/packages/contracts/data.js'
import type { Point } from '@ra2remake/engine/modules/tactics/model.js'
import type { Ini } from './ww.js'
import { readOpcodes } from './map-triggers.js'

import type { Ambience, MapCue } from '../bridge.js'
interface Tagged extends Point {
  tag?: string
}
function waypointId(name: string) {
  if (!/^[a-z]{1,3}$/i.test(name)) return -1
  let result = 0
  for (const letter of name.toUpperCase()) result = result * 26 + letter.charCodeAt(0) - 64
  return result - 1
}

// Only bounded, known actions are translated. Unrecognized gameplay rows
// are omitted as a whole, including toggles referring to an omitted rule.
export function mapEvents(data: Ini, size: number, objects: Tagged[], visual: boolean) {
  let reveal = false
  const cues: MapCue[] = []
  const ambience: Ambience[] = [],
    triggers: Fields = {},
    grants: Record<string, number> = {}
  const sections = Object.entries(data.get('triggers') ?? {})
  const actions = data.get('actions') ?? {},
    events = data.get('events') ?? {}
  const points = data.get('waypoints') ?? {}
  const warnings = new Set<string>(),
    unsupported = new Set<number>()
  // A fresh match has zeroed flags. Encode deviations from the editor's
  // initial values so saves, restores and replays need no special initializer.
  function variable(local: boolean, index: number, value: boolean) {
    if (!Number.isInteger(index) || index < 0 || index > 65535) throw Error('BAD_VARIABLE')
    const initial = local && /,(?:1|yes|true)$/i.test(data.get('variablenames')?.[index] ?? '')
    return {
      key: (local ? 'scenario:local' : 'scenario:global') + index,
      value: Number(initial !== value),
    }
  }
  const tags = new Map<string, { id: string; repeat: boolean }>()
  for (const [id, value] of Object.entries(data.get('tags') ?? {})) {
    const fields = value.split(',')
    if (fields.length >= 3)
      tags.set(fields.at(-1)!.trim().toLowerCase(), { id, repeat: fields[0] === '2' })
  }
  // A tag may name the head of a linked chain. Each member refers
  // to the same attached building, including its initial owner grant.
  for (const [head, tag] of tags) {
    const link = data.get('triggers')?.[head]?.split(',')[1]?.trim().toLowerCase()
    if (link && /^[a-z0-9_-]{1,32}$/.test(link) && !tags.has(link) && tags.size <= 512)
      tags.set(link, tag)
  }
  const keyOf = (name: string) => 'scenario:t' + name.toLowerCase()
  const waypoint = (id: number) => {
    const n = Number(points[id])
    const x = n % 1000,
      y = Math.floor(n / 1000)
    return Number.isSafeInteger(n) && x >= 0 && x < size && y >= 0 && y < size ? { x, y } : undefined
  }
  const at = (s: string) => waypoint(waypointId(s))
  // Bounded civilian teams: claim existing patrols (4), or send one
  // reinforcement from a waypoint to an exit (7). Never evaluate INI scripts.
  function teamOrders(team: string, create: boolean) {
    const def = data.get(team.toLowerCase())
    if (
      def?.house?.toLowerCase() !== 'neutral' ||
      !def.waypoint ||
      !def.script ||
      !def.taskforce ||
      !/^([1-9]|[1-9][0-9]|100)$/.test(def.max ?? '')
    )
      return
    const origin = at(def.waypoint),
      task = data.get(def.taskforce.toLowerCase()),
      script = data.get(def.script.toLowerCase())
    if (!origin || !task || !script) return
    const lines = Object.entries(script)
      .filter(([id]) => /^\d+$/.test(id))
      .map(([, s]) => s)
    const loop =
      lines.length === 5 &&
      /^3,\d+$/.test(lines[0]!) &&
      /^5,\d+$/.test(lines[1]!) &&
      /^3,\d+$/.test(lines[2]!) &&
      /^5,\d+$/.test(lines[3]!) &&
      lines[4] === '6,1'
    const exit = lines.length === 2 && /^3,\d+$/.test(lines[0]!) && lines[1] === '37,0'
    const panic = lines.join(';') === '19,0;6,1'
    if (!loop && !exit && !panic) return
    const target = panic ? origin : waypoint(Number(lines[0]!.slice(2)))
    if (!target) return
    const result: Fields[] = []
    for (const [key, s] of Object.entries(task)) {
      if (!/^\d+$/.test(key)) continue
      const m = /^1,([a-z0-9_-]{1,32})$/i.exec(s)
      if (!m || result.length >= 4) return
      result.push({
        type: 'field:patrol',
        team: 'team-' + team.toLowerCase(),
        limit: Number(def.max),
        unit: m[1]!.toLowerCase(),
        ...origin,
        tx: target.x,
        ty: target.y,
        create,
        exit,
        panic,
        wait: loop ? Math.min(9000, Number(lines[1]!.slice(2)) * 15) : 0,
        back: loop ? Math.min(9000, Number(lines[3]!.slice(2)) * 15) : 0,
      })
    }
    return result.length ? result : undefined
  }
  if (sections.length > 256) warnings.add('TRIGGER_LIMIT')
  for (const [key, raw] of sections.slice(0, 256)) {
    const e = events[key],
      a = actions[key],
      config = raw.split(',')
    if (!e || !a || config.length < 4 || !/^[a-z0-9_-]{1,32}$/.test(key)) {
      warnings.add('BAD_TRIGGER')
      continue
    }
    try {
      const conditions = readOpcodes('events', e),
        steps = readOpcodes('actions', a)
      const args = e.split(',')
      const predicates =
        conditions.length > 0 &&
        conditions.length <= 16 &&
        conditions.every((code) => [27, 28, 36, 37].includes(code)) &&
        args.length === conditions.length * 3 + 1
      const condition = conditions[0]!,
        seconds = Number(args[3])
      if (
        steps.length > 128 ||
        (!predicates && (conditions.length !== 1 || ![1, 7, 8, 13, 29, 47, 48, 51].includes(condition)))
      ) {
        warnings.add('UNSUPPORTED_EVENT ' + conditions.join(','))
        continue
      }
      const tag = tags.get(key)
      const target = tag && objects.find((o) => o.tag === tag.id)
      let on: Fields
      let when: Fields[] | undefined
      if (predicates) {
        on = { type: 'clock:period', every: 1 }
        when = conditions.map((code, i) => {
          const { key, value } = variable(
            code === 36 || code === 37,
            Number(args[3 + i * 3]),
            code === 36 || code === 27,
          )
          return { type: 'variable', key, equals: value }
        })
      } else if ([7, 29, 48].includes(condition!)) {
        const attached = objects.filter((o) => tag && o.tag === tag.id)
        if (!attached.length || attached.length > 64) {
          warnings.add('UNBOUND_EVENT')
          continue
        }
        on = {
          type: 'site:changed',
          sites: attached.map(({ x, y }) => x + size * y),
          capture: condition !== 7,
          spy: condition === 48,
        }
      } else if (condition === 1) {
        if (!target) {
          warnings.add('UNBOUND_EVENT')
          continue
        }
        on = { type: 'building:entered', x: target.x, y: target.y }
      } else {
        if (!Number.isSafeInteger(seconds) || seconds < 0 || seconds > 86400) {
          warnings.add('BAD_TRIGGER_DELAY')
          continue
        }
        const ticks = condition === 8 ? 0 : seconds * 15
        on =
          condition === 51
            ? { type: 'clock:delay', min: Math.floor(ticks / 2), max: Math.floor(ticks * 1.5) }
            : { type: 'clock:delay', min: ticks }
      }
      const parts = a.split(',').map((n) => n.trim())
      const sequence: Fields[] = []
      let owner: number | undefined,
        failed = false
      let initialReveal = false
      const enabled = config[3] === '0'
      for (const [i, code] of steps.entries()) {
        const index = 1 + i * 8,
          value = parts[index + 2]!,
          param = Number(value)
        const p = at(parts[index + 7]!)
        if ((code === 4 || code === 7) && /^[a-z0-9_-]{1,32}$/i.test(value)) {
          const orders = teamOrders(value, code === 7)
          if (!orders) {
            failed = true
            unsupported.add(code)
          } else sequence.push(...orders)
        } else if ([28, 29, 56, 57].includes(code)) {
          sequence.push({
            type: 'set',
            ...variable(code === 56 || code === 57, param, code === 56 || code === 28),
          })
        } else if (code === 99 && !predicates) {
          // Static positional ambience is presentation-only.
          const clip = value.toLowerCase()
          if (visual && enabled && p && /^_amb_[a-z0-9_]{1,55}$/.test(clip) && ambience.length < 256)
            ambience.push({ ...p, clip })
        } else if (
          steps.length === 1 &&
          [8, 13, 47, 51].includes(condition!) &&
          ((code === 19 && /^[a-z0-9_+-]{1,64}$/i.test(value)) ||
            (code === 113 && param === 11 && config[0]?.toLowerCase() === 'neutral'))
        ) {
          // Original RA2 maps use house 11 for Neutral. Timed speech and
          // crowd gestures do not create orders or consume simulation RNG.
          if (visual && enabled) {
            const delay = condition === 8 ? 0 : seconds * 15
            cues.push({
              kind: code === 19 ? 'sound' : 'cheer',
              clip: code === 19 ? value.toLowerCase() : 'cheer',
              min: condition === 51 ? Math.floor(delay / 2) : delay,
              max: condition === 51 ? Math.floor(delay * 1.5) : delay,
              repeat: !!tag?.repeat,
            })
          }
        } else if (
          code === 14 &&
          tag &&
          enabled &&
          (condition === 8 || (condition === 13 && seconds === 0)) &&
          Number.isInteger(param) &&
          param >= 4475 &&
          param < 4491
        ) {
          owner = param - 4475
        } else if (code === 16 && enabled && (condition === 8 || (condition === 13 && seconds === 0))) {
          initialReveal = true
        } else if (
          code === 14 &&
          tag &&
          condition === 13 &&
          seconds > 0 &&
          Number.isInteger(param) &&
          param >= 4475 &&
          param < 4491
        ) {
          const attached = objects.filter((o) => o.tag === tag.id)
          if (!attached.length || attached.length > 32) {
            failed = true
            unsupported.add(code)
          } else
            for (const { x, y } of attached)
              sequence.push({ type: 'field:transfer', x, y, slot: param - 4475 })
        } else if (code === 54 && owner !== undefined && value.toLowerCase() === key) {
          // A slot grant is applied exactly once at spawn.
        } else if (code === 108 && p && Number.isInteger(param) && param >= 0 && param <= 18) {
          sequence.push({ type: 'field:crate', reward: param, ...p })
        } else if ((code === 53 || code === 54) && /^[a-z0-9_-]{1,32}$/i.test(value)) {
          sequence.push({ type: 'toggle', rule: keyOf(value), enabled: code === 53 })
        } else if (code === 102 && p) {
          sequence.push({ type: 'field:hazard', kind: 'storm', damage: 250, radius: 3, ...p })
        } else if (
          code === 42 &&
          param === 35 &&
          p &&
          data.get('specialrad')?.warhead?.toLowerCase() === 'spazwh'
        ) {
          // Original custom hazard uses the same level and radius as deployed radiation.
          sequence.push({
            type: 'field:hazard',
            kind: 'radiation',
            weapon: 'gun:raderuptionweapon',
            radius: 10,
            damage: 20,
            duration: 50000,
            ...p,
          })
        } else {
          failed = true
          unsupported.add(code)
        }
      }
      if (failed) continue
      if (initialReveal) reveal = true
      if (tag && owner !== undefined) grants['tag-' + tag.id] = owner
      if (sequence.length)
        triggers[keyOf(key)] = {
          on,
          ...(when ? { when } : {}),
          enabled,
          actions: sequence,
          once: !tag?.repeat,
          delay: 1,
        }
    } catch {
      warnings.add('BAD_TRIGGER')
    }
  }
  let changed = true
  while (changed) {
    changed = false
    for (const [id, t] of Object.entries(triggers)) {
      if (
        ((t as Fields).actions as Fields[]).some(
          (a) => a.type === 'toggle' && !Object.hasOwn(triggers, String(a.rule)),
        )
      ) {
        delete triggers[id]
        warnings.add('UNBOUND_TOGGLE')
        changed = true
      }
    }
  }
  if (unsupported.size)
    warnings.add('UNSUPPORTED_ACTION ' + [...unsupported].sort((a, b) => a - b).join(','))
  return { reveal, cues, ambience, triggers, grants, warnings: [...warnings] }
}
