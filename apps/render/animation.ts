import type { Animation } from '../bridge.js'

// Both magnetron beams cover the full gap in twenty frames. Their
// leading edges travel in opposite directions. Measure from the muzzle.
export function magneticSpan(kind: 'tractor' | 'shake', ticks: number) {
  const arc = Math.min(1, Math.max(0, ticks / 20))
  return kind === 'tractor' ? { start: 1 - arc, end: 1 } : { start: 0, end: arc }
}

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
  return style?.lastTick ?? length / Math.max(0.01, style?.rate ?? 1)
}

// Choose one running time per layer. A powered clock keeps its last
// stage during an outage (0x42449B). A light can be removed entirely.
export function layerClock(
  style: Pick<Animation, 'powered' | 'poweredLight'>,
  elapsed: number,
  powered: number,
  powerLost: boolean,
) {
  if (style.poweredLight && powerLost) return undefined
  return style.powered ? powered : elapsed
}

// Intake switches the active strip on a bio reactor. Its idle strip
// continues uninterrupted. A second idle strip is an alternate state.
export function idleLayer(label: string, reactor: boolean, occupied: boolean, charging = false) {
  if (label === 'anim6' || (charging && label === 'anim1')) return false
  if (reactor && (label === 'anim1' || label === 'anim2')) return label === (occupied ? 'anim2' : 'anim1')
  return true
}

// BuildingClass 0x4510CE replaces slot 16 with slot 17 only if the
// ready strip existed. A damaged Weather Control Device has no slot 16.
export function launchLayer(ready: boolean, launch: boolean) {
  return ready && launch
}

// InfantryClass starts its action timer at 0x51D9CF. Most actions
// advance once per frame. The idle/hover/cheer delays include the
// 0x5FB2E0 adjustment at GameSpeed=2 (the reference recording speed).
// Ready and Guard are fixed poses with a disabled timer.
const infantryDelays: Readonly<Record<string, number>> = {
  ready: 0,
  guard: 0,
  prone: 6,
  walk: 3,
  carry: 3,
  shovel: 6,
  panic: 4,
  tread: 3,
  hover: 3,
  cheer: 4,
  idle1: 4,
  idle2: 4,
  wetidle1: 4,
  wetidle2: 4,
  airdeathstart: 3,
  airdeathfinish: 3,
}
export function infantryDelay(pose: string) {
  return Object.hasOwn(infantryDelays, pose) ? infantryDelays[pose]! : 1
}
export function infantryRate(pose: string) {
  const delay = infantryDelay(pose)
  return delay ? 1 / delay : 0
}

// Native WaveClass samples nearby pixels rather than filling a solid
// polygon. The phase table has period ~63 and the gain table ten levels.
// Source and destination must not alias, or refraction feeds back into
// itself when we render the wave at a different canvas scale.
export function magneticPixels(
  src: Uint8ClampedArray,
  dst: Uint8ClampedArray,
  width: number,
  offset: number,
  tick: number,
  color: string,
) {
  const r = Number.parseInt(color.slice(1, 3), 16) / 255
  const g = (Number.parseInt(color.slice(3, 5), 16) - 200) / 200
  const b = Number.parseInt(color.slice(5, 7), 16) / 255
  for (let y = 0; y < 8; y++)
    for (let x = 0; x < width; x++) {
      const radius = Math.floor(Math.hypot(x + offset, y - 4))
      const level = Math.min(
        9,
        Math.abs(Math.trunc(12 * Math.sin((radius + Math.floor(tick)) * 0.1) + 0.49)),
      )
      const gain = 110 + 8 * level
      const i = 4 * (y * width + x),
        j = i + 4 * (y * 3 + 3 - Math.round(level / 4))
      const red = src[j]! & 248,
        green = src[j + 1]! & 252,
        blue = src[j + 2]! & 248
      dst[i] = red + Math.floor(((gain >> 1) * r * red) / 256)
      dst[i + 1] = green + Math.floor(g * green)
      dst[i + 2] = blue + Math.floor((gain * b * blue) / 64)
      dst[i + 3] = src[j + 3]!
    }
}

// The last part of a tow crosses the hull until the victim clears
// approximately two height levels. Never paint over a nearby shooter.
export function magneticOverlap(kind: 'tractor' | 'shake', altitude: number, distance: number) {
  return kind === 'tractor' && altitude < 208 ? Math.min(26, distance * 0.5) : 0
}
