import type { MapLighting } from '../bridge.js'

type RGB = readonly [number, number, number]
const white: RGB = [1, 1, 1]
export function coefficients(light?: MapLighting, z = 1, extra = 0): RGB {
  if (!light) {
    if (!extra) return white
    const value = Math.max(0.12, Math.min(1.8, 1 + extra))
    return [value, value, value]
  }
  const intensity = Math.max(0.12, light.ambient + light.ground + light.level * (z - 1) + extra)
  const gain = (channel: number) => Math.max(0.08, Math.min(1.8, channel * intensity))
  return [gain(light.red), gain(light.green), gain(light.blue)]
}

// The fallback is also used for a prepared game with no art installed.
const surfaces: Record<string, number> = {
  temperate: 0x87924d,
  snow: 0xdde9ed,
  urban: 0xb8b0a1,
  newurban: 0x91a05a,
  desert: 0xd5b36d,
  lunar: 0xa0a4ad,
}
const special: Record<string, number> = {
  r: 0x938d6b,
  j: 0xb4b6ab,
  f: 0x6f6358,
  w: 0x284e6c,
  a: 0xb2a06b,
}
export function terrainColor(theater: string, kind: string) {
  const base = surfaces[theater] ?? surfaces.temperate!
  return special[kind] ?? (kind === 'b' ? (base & 0xfefefe) >> 1 : base)
}

export function terrainStyle(rgb: number, light: RGB, radar: boolean) {
  // Keep terrain dimmer than radar contacts and retain contrast even at night.
  const scaled = (channel: number, factor: number) =>
    Math.round(channel * (radar ? 0.8 * (0.65 + 0.35 * factor) : factor))
  return (
    'rgb(' +
    scaled(rgb >> 16, light[0]) +
    ',' +
    scaled((rgb >> 8) & 255, light[1]) +
    ',' +
    scaled(rgb & 255, light[2]) +
    ')'
  )
}
