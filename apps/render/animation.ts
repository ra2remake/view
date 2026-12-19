import type { Animation } from '../bridge.js'

// Evaluate from a local origin instead of advancing counters on every draw.
// The same timestamp has the same pose after frame drops, pauses and seeks.
export function animationFrame(
  style: Animation | undefined,
  length: number,
  ticks: number,
  mode: 'once' | 'loop' | 'source' = 'source',
) {
  if (length <= 1) return 0
  const n = Math.floor(Math.max(0, ticks) * (style?.rate ?? 1))
  const start = style?.loop ?? 0,
    end = Math.max(start + 1, Math.min(length, style?.end ?? length))
  const loops = mode === 'loop' ? -1 : mode === 'once' ? 1 : (style?.repeats ?? 1)
  const period = end - start + (style?.delay ?? 0)
  let index = n
  if (n >= end) {
    if (loops === 1) index = Math.min(n, length - 1)
    else if (loops >= 0 && n >= start + period * Math.max(1, loops))
      index = Math.min(length - 1, end + n - start - period * Math.max(1, loops))
    else index = Math.min(end - 1, start + ((n - start) % period))
  }
  return style?.reverse ? length - 1 - index : index
}
export function duration(style: Animation | undefined, length: number) {
  return length / Math.max(0.01, style?.rate ?? 1)
}
