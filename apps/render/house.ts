import { defaultColors } from '@ra2remake/engine/apps/bridge.js'
import { cosine, sine } from '@ra2remake/engine/modules/tactics/api.js'

// 0x517440: sector and remainder use 255, with an integer truncation
// after each multiply. A float HSV library shifts the intermediate hues.
function hsv(hue: number, s: number, v: number) {
  const f = (hue * 6) % 255
  const scale = (n: number) => Math.floor((v * (255 - n)) / 255)
  const low = scale(s),
    down = scale(Math.floor((s * f) / 255)),
    up = scale(Math.floor((s * (255 - f)) / 255))
  const table = [v, v, down, low, low, up]
  const i = Math.floor((hue * 6) / 255)
  return (table[(i + 1) % 6]! << 16) | (table[(i + 5) % 6]! << 8) | table[(i + 3) % 6]!
}

// 0x68C544: ColourScheme builds sixteen HSV samples. The highlight
// starts at 11.25 degrees, then joins the regular 20 to 90 degree arc.
export function remapRamp(h: number, s: number, v: number) {
  return Array.from({ length: 16 }, (_, i) =>
    hsv(
      h,
      Math.trunc(s * sine(((50 + (40 * i) / 15) * Math.PI) / 180)),
      Math.trunc(v * cosine(((i ? 20 + (70 * i) / 15 : 11.25) * Math.PI) / 180)),
    ),
  )
}

// Preserve lobby colours for UI, old atlases, missing entries and
// custom swatches. For the stock seats use their campaign equivalents.
export function houseRamps(colors: Readonly<Record<string, string>>) {
  const ramps: Record<string, number[]> = {}
  const names = [
    'lightgrey',
    'darkblue',
    'darkred',
    'purple',
    'yellow',
    'green',
    'lightblue',
    'orange',
    'magenta',
  ]
  for (const [i, name] of names.entries()) {
    const values = colors[name]?.split(',').map(Number)
    if (values?.length === 3 && values.every((n) => Number.isInteger(n) && n >= 0 && n < 256))
      ramps[defaultColors[i]!] = remapRamp(values[0]!, values[1]!, values[2]!)
  }
  return ramps
}
