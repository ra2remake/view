export type Section = Record<string, string>
export const yes = (value?: string) => /^(true|yes|1)$/i.test(value ?? '')
export const lower = (s?: string) => (s ?? '').trim().toLowerCase()
export const names = (s?: string) =>
  lower(s)
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean)
export function num(value?: string, fallback = 0) {
  const n = Number.parseFloat(value ?? '')
  return Number.isFinite(n) ? n : fallback
}
export const int = (s?: string, fallback = 0) => Math.trunc(num(s, fallback))
export const pct = (s: string | undefined, fallback = 100) =>
  s ? Math.round(num(s) * (s.endsWith('%') ? 1 : 100)) : fallback
export const armorKeys = [
  'none',
  'flak',
  'plate',
  'light',
  'medium',
  'heavy',
  'wood',
  'steel',
  'concrete',
  'special_1',
  'special_2',
]

export function armorRatios(head: Section) {
  const ratios = names(head.verses)
  return Object.fromEntries(
    armorKeys.map((k, i) => [k, Math.max(0, Math.min(10000, pct(ratios[i], 100)))]),
  )
}
