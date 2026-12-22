import { tr, isLanguage, type Language } from '../mods/language.js'
import { type Catalog, defaultPlan, readAddons } from '@ra2remake/engine/apps/mods.js'
import type { Plan } from '@ra2remake/engine/apps/mods.js'
import type { Pack } from '@ra2remake/engine/packages/content/index.js'
import type { BattleCatalog } from './bridge.js'
import { record } from '@ra2remake/engine/packages/contracts/data.js'

export const defaults = {
  language: 'zh-CN' as Language,
  gameSpeed: 3,
  scrollSpeed: 100,
  messageSize: 125,
  timerSize: 75,
  edgeScroll: true,
  healthBars: true,
  classicCursor: true,
  shroud: true,
  volume: 65,
  music: 20,
  track: 'auto',
}
export type Options = typeof defaults
export type Profile = { options: Options; plan: Plan; imports: Pack[] }

function options(v: unknown): Options {
  if (!record(v)) return { ...defaults }
  const pick = (n: number, low: number, high: number, d: number) =>
    Number.isInteger(n) && n >= low && n <= high ? n : d
  return {
    language: isLanguage(v.language) ? v.language : defaults.language,
    gameSpeed: [1, 2, 3, 4, 5].includes(Number(v.gameSpeed)) ? Number(v.gameSpeed) : defaults.gameSpeed,
    scrollSpeed: pick(Number(v.scrollSpeed), 25, 200, defaults.scrollSpeed),
    messageSize: pick(Number(v.messageSize), 50, 200, defaults.messageSize),
    timerSize: pick(Number(v.timerSize), 50, 200, defaults.timerSize),
    volume: pick(Number(v.volume), 0, 100, defaults.volume),
    music: pick(Number(v.music), 0, 100, defaults.music),
    healthBars: v.healthBars !== false,
    edgeScroll: v.edgeScroll !== false,
    classicCursor: v.classicCursor !== false,
    shroud: v.shroud !== false,
    track: typeof v.track === 'string' ? v.track : 'auto',
  }
}
export type MakeCatalog = (packs: readonly Pack[]) => Catalog
function withAvailability(data: BattleCatalog, catalog: MakeCatalog, imports: Pack[] = []) {
  const list = catalog([...data.packs, ...imports])
  if (data.unavailable) list.policy.unavailable = data.unavailable
  return list
}
export function available(data: BattleCatalog, profile: Profile, catalog: MakeCatalog) {
  return withAvailability(data, catalog, profile.imports)
}
export function decodeProfile(data: BattleCatalog, catalog: MakeCatalog, load: () => string | null) {
  const fresh = {
    options: { ...defaults },
    plan: defaultPlan(withAvailability(data, catalog)),
    imports: [],
  } as Profile
  try {
    const raw = load()
    if (!raw) return { profile: fresh, warning: '' }
    const saved = JSON.parse(raw) as Profile
    const imports = readAddons([JSON.stringify(saved.imports)])
    const list = withAvailability(data, catalog, imports)
    // Adopt newly installed default add-ons once. Keep explicit opt-outs,
    // edition choices and recorded match plans untouched.
    const enabled = saved.plan.enabled.slice()
    for (const id of list.policy.defaults ?? []) {
      if (saved.plan.order.includes(id) || list.policy.editions?.some((p) => p.id === id)) continue
      const pack = list.get(id)
      if (pack && Object.keys(pack.requires ?? {}).every((dep) => enabled.includes(dep))) enabled.push(id)
    }
    const plan = defaultPlan(list, { order: saved.plan.order, enabled })
    return { profile: { options: options(saved.options), plan, imports }, warning: '' }
  } catch {
    return { profile: fresh, warning: tr('无法读取之前的设置或 MOD，已使用默认设置。') }
  }
}
export const encodeProfile = (profile: Profile) => JSON.stringify(profile)
