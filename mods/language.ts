import { messages } from './messages.js'

export const languages = ['zh-CN', 'zh-TW', 'en'] as const
export type Language = (typeof languages)[number]
export type Translations = Partial<Record<Language, string>>
export let language: Language = 'zh-CN'

export function isLanguage(value: unknown): value is Language {
  return languages.some((id) => value === id)
}

const rebuild = new Set<() => void>()
export function setLanguage(next: Language) {
  if (next === language) return
  language = next
  for (const refresh of rebuild) refresh()
}

// Only module-level presentation tables are registered here. Per-match UI
// instances rebuild their own caches and are never retained by the catalog.
export function localTable<T extends object>(create: () => T): T {
  const target = create()
  rebuild.add(() => {
    if (Array.isArray(target)) target.length = 0
    else for (const key of Object.keys(target)) Reflect.deleteProperty(target, key)
    Object.assign(target, create())
  })
  return target
}

export function resolveText(values: Translations, key: string, locale = language) {
  for (const id of [locale, 'en'] as const) {
    const value = values[id]
    if (typeof value === 'string' && value.trim()) return value
  }
  const error = locale === 'en' ? 'Missing translation' : locale === 'zh-TW' ? '缺少翻譯' : '缺少翻译'
  return '[' + error + ' · ' + key + ']'
}

export function tr(key: string, ...args: unknown[]) {
  const row = Object.hasOwn(messages, key) ? messages[key] : undefined
  const text = resolveText(row ? { 'zh-CN': key, en: row[0], 'zh-TW': row[1] } : {}, key)
  return args.length ? text.replace(/\{(\d+)\}/g, (_, n: string) => String(args[Number(n)] ?? '')) : text
}

// Plain mod strings are literal names. Locale objects opt into strict fallback.
export function caption(value: unknown, key: string): string {
  if (typeof value === 'string' && value.trim()) return Object.hasOwn(messages, value) ? tr(value) : value
  return resolveText(value && typeof value === 'object' ? (value as Translations) : {}, key)
}
