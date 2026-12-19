type Section = Record<string, string>
export type Ini = Map<string, Section>

export function parseIni(text: string): Ini {
  const ini: Ini = new Map()
  let section: Section | undefined
  for (const raw of text.split(/\r\n?|\n/)) {
    const line = raw.split(';', 1)[0]!.trim()
    const header = /^\[([^\]]+)\]/.exec(line)
    if (header) {
      const name = header[1]!.trim().toLowerCase()
      section = ini.get(name) ?? (Object.create(null) as Section)
      ini.set(name, section)
    } else if (section) {
      const at = line.indexOf('=')
      if (at < 1) continue
      const key = line.slice(0, at).trim().toLowerCase()
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue
      section[key] = line.slice(at + 1).trim()
    }
  }
  return ini
}
