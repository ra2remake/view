import type { Json } from '@ra2remake/engine/packages/contracts/data.js'
import { check, integer, record } from '@ra2remake/engine/packages/contracts/data.js'
import { building, changedAmounts } from '@ra2remake/engine/modules/tactics/api.js'
import type { Rules, Info, Point, Chart, ChartRow } from '@ra2remake/engine/modules/tactics/api.js'

type Survey = NonNullable<Info['economy']>['fields']
function sameCells(a: readonly number[] | undefined, b: readonly number[]) {
  if (a === b) return true
  if (!a || a.length !== b.length) return false
  for (let i = 0; i < b.length; i++) if (a[i] !== b[i]) return false
  return true
}
function surveyChange(a: Survey | undefined, b: Survey) {
  if (a === b) return 'none'
  if (!a || a.length !== b.length) return 'layout'
  let changed = false
  for (let i = 0; i < b.length; i++) {
    const p = a[i]!,
      q = b[i]!
    if (p === q) continue
    if (p.x !== q.x || p.y !== q.y || p.kind !== q.kind) return 'layout'
    if (p.amount !== q.amount) changed = true
  }
  return changed ? 'amount' : 'none'
}

// Allied seats sometimes receive the very same frozen list of visible
// cells. Compute changes once per identical pair of ordered snapshots.
// Never share exploration, masks, temporary contacts or remembered objects.
export class SightChanges {
  private from: readonly number[] | undefined
  private to: readonly number[] | undefined
  private readonly entered: number[] = []
  private readonly left: number[] = []
  between(from: readonly number[], to: readonly number[]) {
    if (this.from !== from || this.to !== to) {
      this.from = from
      this.to = to
      const { entered, left } = this
      entered.length = left.length = 0
      let a = 0,
        b = 0
      while (a < from.length && b < to.length) {
        const old = from[a]!,
          next = to[b]!
        if (old === next) {
          a++
          b++
        } else if (old < next) {
          left.push(old)
          a++
        } else {
          entered.push(next)
          b++
        }
      }
      while (a < from.length) left.push(from[a++]!)
      while (b < to.length) entered.push(to[b++]!)
    }
    return { entered: this.entered, left: this.left }
  }
}

// Consume only one player's filtered output. The camera may be attached to
// another seat, but scouting and losing sight still happen on every tick.
export class SeatMemory {
  readonly explored = new Set<number>()
  readonly ore = new Map<number, Point & { kind: string; amount: number }>()
  readonly structures = new Map<
    number,
    Point & { type: string; owner: number; damaged: boolean; seen: boolean }
  >()
  readonly broken = new Set<number>()
  readonly groups = new Map<string, number[]>()
  readonly contacts = new Set<number>()
  // Cache keys belong to this seat and never enter saves, replay data or the
  // simulation. Exploration, immediate visibility and resources can change
  // independently. In particular moving under fog need not repaint the radar.
  visibilityRevision = 0
  // Within one chart generation the explored Set is append-only. A
  // reset, jammer change or destroyed bridge always starts a new one.
  chartRevision = 0
  // Positions, order, mineral types and terrain height. The battlefield
  // resolves the current amount by key, the radar only needs the layout.
  oreRevision = 0
  // Kept in contact order. Each seat remembers only the properties that
  // can change its own building silhouettes, never the world's roster.
  private readonly sites: {
    key: number
    type: string
    owner: number
    own: boolean
    damaged: boolean
    temporary: boolean
    row: ChartRow | undefined
  }[] = []
  private readonly buildings = new Set<string>()
  private readonly mask: Uint8Array
  private generation = 1
  private previousVisible?: readonly number[] | undefined
  private previousTemporary: readonly number[] = []
  private previousBlind: readonly number[] = []
  private previousDamage: Readonly<Record<number, number>> | undefined
  private previousBreaches: readonly number[] | undefined
  private previousFields?: Survey | undefined
  private temporary = new Set<number>()
  private blind = new Set<number>()
  private satellite = false
  private shrouded = false
  private last = -1
  constructor(
    private readonly rules: Rules,
    private readonly player: number,
    private readonly team?: SightChanges,
  ) {
    for (const [key, d] of Object.entries(rules.strategy!.products))
      if (building(d)) this.buildings.add(key)
    this.mask = new Uint8Array(rules.map.width * rules.map.height)
    this.reset()
  }
  private invalidate() {
    this.sites.length = 0
    this.contacts.clear()
    this.previousVisible = undefined
    this.previousDamage = this.previousBreaches = undefined
    this.mask.fill(0)
    this.previousFields = undefined
    this.visibilityRevision++
    this.chartRevision++
    this.oreRevision++
  }
  private reset() {
    this.invalidate()
    this.explored.clear()
    this.structures.clear()
    this.broken.clear()
    for (const k of this.rules.map.match?.brokenBridges ?? []) this.broken.add(k)
    this.ore.clear()
    const { map, strategy } = this.rules
    for (const f of map.match!.fields) this.ore.set(f.y * map.width + f.x, { ...f })
    for (const s of map.spawns) {
      if (!s.owner && building(strategy!.products[s.type]!)) {
        this.structures.set(s.y * map.width + s.x, {
          type: s.type,
          x: s.x,
          y: s.y,
          owner: 0,
          damaged: (s.health ?? 256) <= 128,
          seen: false,
        })
      }
    }
  }
  // Persist only this seat's filtered knowledge. Current masks and contacts
  // are re-derived on the first observation at the restored boundary.
  save(): Json {
    return {
      player: this.player,
      explored: [...this.explored],
      broken: [...this.broken],
      ore: [...this.ore.values()].map(({ x, y, kind, amount }) => [x, y, kind, amount]),
      buildings: [...this.structures.values()].map(({ x, y, type, owner, damaged, seen }) => [
        x,
        y,
        type,
        owner,
        damaged,
        seen,
      ]),
      groups: [...this.groups].map(([key, ids]) => [key, ids.slice()]),
    }
  }
  restore(raw: unknown, tick: number) {
    check(record(raw) && raw.player === this.player, 'INVALID_SEAT_MEMORY')
    const { width, height } = this.rules.map
    const cells = width * height
    const list = (val: unknown): unknown[] => {
      check(Array.isArray(val) && val.length <= cells, 'INVALID_MEMORY_LIST')
      return val
    }
    const at = (x: unknown, y: unknown) => ({
      x: integer(x, 'memory.x', 0, width - 1),
      y: integer(y, 'memory.y', 0, height - 1),
    })
    for (const name of ['explored', 'broken'] as const) {
      this[name].clear()
      for (const k of list(raw[name])) this[name].add(integer(k, name, 0, cells - 1))
    }
    this.ore.clear()
    for (const entry of list(raw.ore)) {
      const [x, y, kind, amount] = list(entry),
        p = at(x, y)
      check(kind === 'gem' || kind === 'ore', 'INVALID_ORE')
      this.ore.set(p.y * width + p.x, { ...p, kind, amount: integer(amount, 'memory.amount') })
    }
    this.structures.clear()
    for (const entry of list(raw.buildings)) {
      const [x, y, type, owner, damaged, seen] = list(entry),
        p = at(x, y)
      check(
        typeof type === 'string' &&
          Object.hasOwn(this.rules.units, type) &&
          typeof damaged === 'boolean' &&
          typeof seen === 'boolean',
        'INVALID_MEMORY_BUILDING',
      )
      this.structures.set(p.y * width + p.x, {
        ...p,
        type,
        owner: integer(owner, 'owner', 0, 16),
        damaged,
        seen,
      })
    }
    this.groups.clear()
    for (const entry of list(raw.groups)) {
      const [key, ids] = list(entry)
      check(
        typeof key === 'string' && key.startsWith(this.player + ':') && /^\d{1,2}:\d$/.test(key),
        'INVALID_GROUP',
      )
      this.groups.set(
        key,
        list(ids).map((id) => integer(id, 'entity', 1)),
      )
    }
    this.invalidate()
    this.last = tick - 1
  }
  sees(key: number) {
    return this.mask[key] === this.generation || (this.satellite && !this.blind.has(key))
  }
  remembers(key: number) {
    return (
      ((this.rules.map.match?.explored && !this.shrouded) || this.explored.has(key)) &&
      !this.blind.has(key)
    )
  }
  observe({ nextTick, info, rows }: Chart) {
    if (info.player !== this.player) throw Error('SIGHT_SEAT_MISMATCH')
    if (nextTick === this.last) return
    const budget = info.economy!,
      { width } = this.rules.map
    // Reset is part of the private observation so fast-forward and queued
    // event delivery cannot accidentally clear a different player's map.
    if (budget.shroudedAt !== undefined && budget.shroudedAt > this.last) this.reset()
    const nextBlind = budget.blind ?? [],
      nextTemporary = budget.temporary ?? []
    const jammed = !sameCells(this.previousBlind, nextBlind)
    const flashed = !sameCells(this.previousTemporary, nextTemporary)
    const global = jammed || this.satellite !== budget.satellite || this.shrouded !== !!budget.shroudedAt
    const prior = this.previousVisible
    const changes =
      this.team &&
      prior &&
      prior !== info.visible &&
      prior.length >= 512 &&
      !flashed &&
      !global &&
      Object.isFrozen(prior) &&
      Object.isFrozen(info.visible)
        ? this.team.between(prior, info.visible)
        : undefined
    const maskChanged = changes
      ? !!(changes.entered.length || changes.left.length)
      : !sameCells(prior, info.visible)
    this.shrouded = !!budget.shroudedAt
    this.satellite = budget.satellite
    this.last = nextTick
    if (jammed) this.blind = new Set(nextBlind)
    if (flashed) this.temporary = new Set(nextTemporary)
    this.previousTemporary = nextTemporary
    this.previousBlind = nextBlind
    this.previousVisible = info.visible
    const temporary = this.temporary
    if (maskChanged || flashed || global) {
      this.visibilityRevision++
      if (changes) {
        for (const i of changes.left) this.mask[i] = 0
        for (const i of changes.entered) {
          this.mask[i] = this.generation
          if (!temporary.has(i)) this.explored.add(i)
        }
      } else {
        const old = this.generation
        if (++this.generation > 255) {
          this.mask.fill(0)
          this.generation = 1
        }
        // The persistent view can contain tens of thousands of known cells.
        // Only arrivals and transitions out of transient sight need Set edits.
        for (const i of info.visible) {
          if ((this.mask[i] !== old || flashed || global) && !temporary.has(i)) this.explored.add(i)
          this.mask[i] = this.generation
        }
      }
      if (global) this.chartRevision++
    }
    // The output adapter freezes public arrays. A stable survey (including
    // a fully charted map) can keep its ore index between observations.
    const amounts = changedAmounts(this.previousFields, budget.fields)
    const change = amounts ? 'amount' : surveyChange(this.previousFields, budget.fields)
    let rebuild = global || change === 'layout'
    if (!rebuild && maskChanged && !this.satellite) {
      // Newly revealed ground may disprove an old deposit even if the
      // current list of live fields didn't change at all.
      let known = 0
      for (const key of this.ore.keys()) if (this.sees(key)) known++
      rebuild = known !== budget.fields.length
    }
    if (rebuild) {
      for (const key of this.ore.keys()) if (this.sees(key)) this.ore.delete(key)
      for (const f of budget.fields) this.ore.set(f.y * width + f.x, f)
      this.oreRevision++
    } else if (amounts) {
      for (const i of amounts) {
        const field = budget.fields[i]!
        this.ore.set(field.y * width + field.x, field)
      }
    } else if (change === 'amount') {
      for (let i = 0; i < budget.fields.length; i++) {
        const f = budget.fields[i]!
        if (f.amount !== this.previousFields![i]!.amount) this.ore.set(f.y * width + f.x, f)
      }
    }
    this.previousFields = budget.fields
    this.observeBuildings(
      rows,
      !prior || global || flashed || (maskChanged && (!this.satellite || this.blind.size > 0)),
    )
    // Cells newly brought into sight can disprove an old break, even if
    // the new report is empty. Skip only with the same visibility mask.
    if (
      !global &&
      !flashed &&
      !maskChanged &&
      this.previousDamage === budget.bridgeDamage &&
      sameCells(this.previousBreaches, budget.breached)
    )
      return
    this.previousDamage = Object.isFrozen(budget.bridgeDamage) ? budget.bridgeDamage : undefined
    this.previousBreaches = Object.isFrozen(budget.breached) ? budget.breached : undefined
    if (this.broken.size || budget.breached.length || Object.keys(budget.bridgeDamage).length) {
      const observed = new Set(budget.breached)
      for (const [key, damage] of Object.entries(budget.bridgeDamage))
        if (damage >= this.rules.strategy!.bridgeStrength) observed.add(Number(key))
      let changed = false
      for (const key of this.broken)
        if (this.sees(key) && !observed.has(key)) {
          this.broken.delete(key)
          changed = true
        }
      for (const key of observed)
        if (!this.broken.has(key)) {
          this.broken.add(key)
          changed = true
        }
      if (changed) {
        this.visibilityRevision++
        this.chartRevision++
        this.oreRevision++
      }
    }
  }

  private observeBuildings(rows: readonly ChartRow[], checkVacancies: boolean) {
    const { width } = this.rules.map,
      temporary = this.temporary
    // Only rebuild ordered contacts if their appearance, ownership,
    // or presence changed. Temporary sightings leave no permanent record.
    let count = 0,
      changedSites = false
    for (const r of rows) {
      const previous = this.groups.size && r.own !== true && r.own?.status?.replaces
      if (previous) {
        for (const ids of this.groups.values()) {
          const i = ids.indexOf(previous)
          if (i !== -1) ids[i] = r.id
        }
      }
      // Local charts reuse frozen silhouettes. A short-lived reveal can
      // still change whether this building belongs in persistent memory.
      const before = this.sites[count]
      if (before?.row === r && !before.temporary && !temporary.size) {
        count++
        continue
      }
      if (!this.buildings.has(r.type)) continue
      count++
      const key = r.y * width + r.x,
        row = !('combat' in r) && Object.isFrozen(r) ? r : undefined,
        own = !!r.own,
        damaged = r.hp * 2 <= r.maxHp,
        fleeting = !!temporary.size && temporary.has(key)
      if (
        before &&
        before.key === key &&
        before.owner === r.owner &&
        before.type === r.type &&
        before.own === own &&
        before.damaged === damaged &&
        before.temporary === fleeting
      ) {
        before.row = row
        continue
      }
      this.sites[count - 1] = {
        key,
        owner: r.owner,
        type: r.type,
        own,
        damaged,
        temporary: fleeting,
        row,
      }
      changedSites = true
    }
    if (changedSites || this.sites.length !== count) {
      changedSites = true
      this.sites.length = count
      this.contacts.clear()
      for (const site of this.sites) {
        const { key, type, owner, damaged } = site
        this.contacts.add(key)
        if (site.temporary) continue
        if (site.own) this.structures.delete(key)
        else {
          const last = this.structures.get(key)
          if (last?.seen && last.type === type && last.owner === owner && last.damaged === damaged)
            continue
          this.structures.set(key, {
            x: key % width,
            y: Math.floor(key / width),
            type,
            owner,
            damaged,
            seen: true,
          })
        }
      }
    }
    // Coming back into sight can disprove a remembered building even if
    // there are no longer any current contacts at this location.
    if (checkVacancies || changedSites)
      for (const key of this.structures.keys())
        if (!temporary.has(key) && this.sees(key) && !this.contacts.has(key)) this.structures.delete(key)
  }
}
