import type { Point } from '@ra2remake/engine/modules/tactics/api.js'

// Three independently displaced strands share the large bends. Work in
// projected coordinates so a tall tower has room for a wider arc. Never
// consume simulation randomness or use camera/world position for noise.
export function boltLines(from: Point, to: Point, seed: number, age: number) {
  let state = Math.imul(seed + 1, 60811) ^ Math.imul(Math.floor(age) + 7, 732473)
  const random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) | 0
    return (state >>> 8) / 8388608 - 1
  }
  const distance = Math.hypot(to.x - from.x, to.y - from.y)
  const levels = Math.min(6, Math.max(2, Math.round(Math.log2(Math.max(1, distance) / 10))))
  const count = 1 << levels
  const width = Math.min(130, distance)
  const offsets = (amplitude: number, roughness: number) => {
    const points = new Float64Array(count + 1)
    for (let stride = count; stride >= 2; stride >>= 1, amplitude *= roughness)
      for (let i = 0; i < count; i += stride)
        points[i + stride / 2] = (points[i]! + points[i + stride]!) * 0.5 + random() * amplitude
    return points
  }
  const bend = offsets(Math.min(52, (distance * distance) / 960), 0.48)
  const x = (from.y - to.y) / Math.max(1, distance)
  const y = (to.x - from.x) / Math.max(1, distance)
  return [1, 1, 0.65].map((scale) => {
    const across = offsets(width * 0.045 * scale, 0.78)
    const along = offsets(width * 0.036 * scale, 0.65)
    return Array.from({ length: count + 1 }, (_, i) => {
      if (i === 0) return from
      if (i === count) return to
      const t = i / count
      const d = bend[i]! + across[i]!
      return {
        x: from.x + (to.x - from.x) * t + x * d + y * along[i]!,
        y: from.y + (to.y - from.y) * t + y * d - x * along[i]!,
      }
    })
  })
}
