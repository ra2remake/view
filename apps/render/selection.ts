import type { Row } from '@ra2remake/engine/modules/tactics/api.js'

interface Selected {
  readonly rows: readonly Row[]
  readonly choices: readonly Row[]
  readonly owned: readonly Row[]
}

// Mouse resolution, the command panel and hotkeys share a selection.
// Keep the published row order (also the command submission order), even
// if a control group was assembled in a different order.
export class Selection extends Set<number> {
  private resolved: Selected | undefined
  constructor(private readonly allow?: (id: number) => boolean) {
    super()
  }
  override add(id: number) {
    if (this.allow && !this.allow(id)) return this
    this.resolved = undefined
    return super.add(id)
  }
  override delete(id: number) {
    this.resolved = undefined
    return super.delete(id)
  }
  override clear() {
    this.resolved = undefined
    super.clear()
  }
  resolve(rows: readonly Row[], index: ReadonlyMap<number, Row>): Selected {
    if (this.resolved?.rows === rows) return this.resolved
    const choices: Row[] = []
    if (this.size === 1) {
      const row = index.get(this.values().next().value!)
      if (row) choices.push(row)
    } else if (this.size) {
      for (const r of rows) if (this.has(r.id)) choices.push(r)
    }
    const owned = choices.every((r) => r.own) ? choices : choices.filter((r) => r.own)
    return (this.resolved = { rows, choices, owned })
  }
}
