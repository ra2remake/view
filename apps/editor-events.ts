import type { Fields, Point } from './editor.js'
export function eventOptions({ x, y }: Point, stride: number, unit: string, zone: string) {
  const conditions: Record<string, Fields> = {
    variable: { key: 'phase', equals: 0 },
    owner: { player: 1 },
    tag: { tag: 'tank' },
  }
  const events: Record<string, Fields> = {
    'clock:period': { every: 900 },
    'clock:delay': { min: 300, max: 600 },
    'unit:destroyed': {},
    'zone:entered': { zone },
    'building:entered': { x, y },
    'site:changed': { sites: [x + y * stride], capture: true, spy: true },
  }
  const actions: Record<string, Fields> = {
    set: { key: 'phase', value: 1 },
    'field:crate': { x, y, reward: 0 },
    'field:hazard': { x, y, kind: 'radiation', radius: 4, duration: 300, damage: 5 },
    spawn: { unit, player: 1, x, y },
    'field:transfer': { x, y, slot: 0 },
    'field:patrol': {
      unit,
      x,
      y,
      tx: x,
      ty: y,
      limit: 1,
      team: 'patrol',
      wait: 50,
      back: 50,
      create: true,
    },
    score: { player: 1, amount: 1 },
    toggle: { rule: 'event1', enabled: true },
    end: { player: 1 },
  }
  return { conditions, events, actions }
}
