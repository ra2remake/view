import type { DayPeriod, MapLighting } from '../bridge.js'
import type { Ini } from './ww.js'

// Explicit TimeOfDay is an optional map-author shortcut. Stock maps normally
// specify the six independent lighting coefficients, with no wall clock.
const presets: Record<DayPeriod, Omit<MapLighting, 'period'>> = {
  dawn: { ambient: 0.82, red: 1, green: 0.92, blue: 1.05, ground: 0, level: 0.012 },
  day: { ambient: 1, red: 1, green: 1, blue: 1, ground: 0, level: 0 },
  dusk: { ambient: 0.8, red: 1.15, green: 0.88, blue: 0.66, ground: 0, level: 0.012 },
  night: { ambient: 0.65, red: 0.72, green: 0.8, blue: 1.08, ground: 0, level: 0.008 },
}

function byTime(raw: string): MapLighting | undefined {
  const name = raw.trim().toLowerCase()
  if (Object.hasOwn(presets, name)) {
    const period = name as DayPeriod
    return { period, ...presets[period] }
  }
  const match = /^([01]?\d|2[0-3])(?::([0-5]\d))?$/.exec(name)
  if (!match) return
  const h = Number(match[1])
  const period = h < 5 || h >= 20 ? 'night' : h < 8 ? 'dawn' : h < 17 ? 'day' : 'dusk'
  return { period, ...presets[period], clock: String(h).padStart(2, '0') + ':' + (match[2] ?? '00') }
}

export function readLighting(ini: Ini): MapLighting {
  const section = ini.get('lighting')
  const selected = byTime(ini.get('map')?.timeofday ?? section?.timeofday ?? '')
  if (selected) return selected
  const read = (key: string, fallback: number, min = 0, max = 2) => {
    const s = section?.[key]?.trim()
    const n = Number(s)
    return s && Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback
  }
  const ambient = read('ambient', 1),
    ground = read('ground', 0, -1, 1),
    level = read('level', 0, -0.1, 0.1)
  const red = read('red', 1),
    green = read('green', 1),
    blue = read('blue', 1)
  // This label describes the light, it must never alter native map colors.
  const value = (ambient + ground) * (0.25 * red + 0.6 * green + 0.15 * blue)
  const period =
    value < 0.69 ? 'night' : value < 0.91 && red - blue > 0.15 ? 'dusk' : value < 0.85 ? 'dawn' : 'day'
  return { period, ambient, ground, level, red, green, blue }
}
