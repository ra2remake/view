// The first illumination ramps up fast, then recedes. Subsequent
// flashes trace a 128-tick triangle until the designation is recalled.
// Use 17 brightness levels to keep repeated sprite variants bounded.
export function designationTint(age: number, colorAdd = 0xc00000) {
  const t = Math.max(0, Math.floor(age))
  const power = t < 33 ? Math.min(1, t / 7, (33 - t) / 20) : Math.abs(((t - 33 + 64) % 128) - 64) / 64
  return { colorAdd, light: Math.round(power * 16) }
}

// A laser is a stack of narrow additive strokes. Width is a count of
// native passes (LaserDrawClass +0x1c), independent of LaserDuration.
export type LaserStroke = readonly [width: number, color: string, alpha: number]

// 0x500E49 reads colour 16 through the 565 conversion table. House
// lasers remove weak channels and rescale the remaining vector.
export function laserColor(rgb: number) {
  // The base colour conversion truncates each nonzero channel just
  // below its integral value before discarding the low bits.
  const level = (shift: number, mask: number) => Math.max(0, ((rgb >> shift) & 255) - 1) & mask
  const channels = [level(16, 248), level(8, 252), level(0, 248)]
  const norm = Math.hypot(...channels)
  if (!norm) return '#ffffff'
  const strong = channels.map((c) => ((c * 240) / norm < 96 ? 0 : c))
  const length = Math.hypot(...strong)
  return (
    '#' +
    strong
      .map((c) =>
        Math.trunc((c * 240) / length)
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')
  )
}

export function laserStrokes(color: string, width: number, age: number, duration: number): LaserStroke[] {
  if (age < 0 || age >= duration || width < 1) return []
  const intensity = 1 - age / duration
  const passes: LaserStroke[] = []
  // Even the brightest central line must fade with the surrounding
  // light. A one-pass shrapnel beam has no persistent white outline.
  for (let i = width; i > 0; i--)
    passes.push([1.55 * i - 0.4, color, intensity * (i === 1 ? 1 : 0.76 / (i - 0.5))])
  if (width > 1)
    passes.push([
      width === 5 ? 2.25 : 0.9,
      '#ffffff',
      Math.min(1.5, (width === 5 ? 2.6 : 0.36) * intensity ** 3),
    ])
  return passes
}

export function laserShape(
  style: { duration?: number; bigLaser?: boolean },
  building: boolean,
  supportDuration: number | undefined,
  shot: { supportBeam?: boolean; prismCount?: number; fragmentOwner?: number },
) {
  const duration = shot.supportBeam ? (supportDuration ?? 15) : (style.duration ?? 8)
  const width =
    shot.fragmentOwner !== undefined ? 1 : shot.prismCount || style.bigLaser ? 5 : building ? 3 : 2
  return { width, duration }
}
