import type { TraceStyle } from '../bridge.js'
import type { MotionSource, Motion, Sprite } from './motion.js'
import { direction } from './motion.js'
import type { Point } from '@ra2remake/engine/modules/tactics/api.js'
import type { SpriteBank } from './textures.js'

export interface PoseSource extends Pick<MotionSource, 'rules' | 'time' | 'firing' | 'catalog'> {
  readonly broken?: ReadonlySet<number>
  readonly motion: ReadonlyMap<number, Motion>
  readonly sprites: Pick<
    SpriteBank<unknown, unknown>,
    'actor' | 'size' | 'duration' | 'sample' | 'trace' | 'exists'
  >
}
export function isWater(
  g: Pick<MotionSource, 'rules'> & { readonly broken?: ReadonlySet<number> },
  p: Point,
) {
  const k = p.y * g.rules.map.width + p.x
  const tile =
    ((p.under || g.broken?.has(k)) && g.rules.map.match?.underDeck?.[k]?.[0]) ||
    g.rules.map.tiles[p.y]?.[p.x]
  return !!tile && !!g.rules.terrain[tile]?.marine
}

// A cell spans 256 leptons along each map axis.
export function mount(angle: number, forward: number, side = 0, height = 0): Point {
  const a = ((angle - 2) * Math.PI) / 4
  const x = Math.cos(a) * forward - Math.sin(a) * side
  const y = Math.sin(a) * forward + Math.cos(a) * side
  return { x: ((x - y) * 30) / 256, y: ((x + y) * 15 - 36.74 * height) / 256 }
}

export function rocketPose(style: TraceStyle, bearing: number, pitch: number) {
  const steps = style.tilt!.steps
  const angle = Math.round(Math.max(-1, Math.min(1, pitch)) * steps)
  return style.projectile + ':pitch' + angle + ':dir' + direction(bearing)
}

export function rotorFrame(parked: boolean, now: number) {
  return parked ? 0 : Math.floor(now)
}

export function mobilePose(g: PoseSource, s: Sprite, now: number) {
  const r = s.row,
    meta = r.combat!,
    key = 'actor:' + r.type
  const b = g.sprites,
    style = b.actor(r.type)
  const motion = g.motion.get(r.id)!
  const shot = g.firing.get(r.id)
  const elapsed = now - (shot?.tick ?? -1000)
  const d = direction(s.heading)
  if (
    g.rules.units[r.type]!.tags.some((tag) => tag === 'carrier-plane' || tag === 'strike-plane') &&
    !b.exists(key + ':dir' + d)
  ) {
    const model = 'shot:' + r.type + ':dir' + d
    if (b.exists(model)) return { key: model, frame: 0 }
  }
  if (meta.missile) {
    const trace = b.trace(meta.missile.weapon)
    if (trace?.projectile) {
      const name = trace.projectile
      if (trace.tilt)
        return {
          key: rocketPose(
            trace,
            s.heading,
            meta.missile.pitch ?? trace.tilt.final * (1 - 2 * meta.missile.progress),
          ),
          frame: 0,
        }
      if (b.size(name)) return { key: name, frame: Math.round((d * b.size(name)) / 32) % b.size(name) }
      return { key: name + ':dir' + d, frame: 0 }
    }
  }
  const moving = !!meta.moving || !!motion.rolling
  const task = r.own?.status?.mission
  const docked =
    meta.harvest === 'unload' ||
    (!g.rules.strategy?.timing && task?.kind === 'gather' && task.returning && meta.working)
  if (style?.voxel) {
    if (meta.bank && !meta.parked) {
      const rolled = key + ':bank' + Math.sign(meta.bank) + ':dir' + d
      if (b.exists(rolled)) return { key: rolled, frame: 0 }
    }
    const transition = key + ':deploy'
    const since = now - motion.stance
    const frames = b.size(transition)
    const siege = g.catalog[r.type]?.deployment
    if (siege && frames && meta.deploymentFrame !== undefined)
      return { key: transition, frame: Math.min(frames - 1, meta.deploymentFrame) }
    const switching = !siege && frames && since >= 0
    if (switching && meta.deployed && since >= 6 && since < 6 + b.duration(transition))
      return { key: transition, frame: b.sample(transition, since - 6, 'once') }
    if (switching && !meta.deployed && since < 6)
      return { key: transition, frame: Math.max(0, frames - 1 - Math.floor((frames * since) / 6)) }
    const gun = g.rules.units[r.type]!.weapons[0]
    const raising = meta.warming && gun && b.trace(gun)?.tilt
    const reload = shot ? (g.rules.weapons[shot.signal.weapon]?.rof ?? 20) : 0
    const alt =
      (meta.deployed && !(siege && meta.altitude) && !(switching && since < 6)) || docked
        ? ':unload'
        : (meta.railEmpty ?? (raising || (shot && elapsed < reload)))
          ? ':empty'
          : ''
    const id = (alt && b.exists(key + alt + ':dir' + d) ? key + alt : key) + ':dir' + d
    // Jumpjet HVA stages are held on the ground. While airborne the
    // two rotor poses alternate on each logic tick, including a hover.
    const jet = g.catalog[r.type]?.jumpjet
    return { key: id, frame: jet ? rotorFrame(meta.parked, now) : now * 0.9 }
  }
  const facing = Math.round((!moving && (meta.warming || elapsed < 12) ? s.aim : s.heading) + 8) % 8
  const wet = isWater(g, r)
  const base = key + ':'
  const label = (pose: string) => base + pose + ':' + facing
  const available = (pose: string) => b.size(label(pose)) > 0
  const choose = (pose: string, t: number, repeat = true) => {
    const id = label(pose)
    return { key: id, frame: b.sample(id, t, repeat ? 'loop' : 'once') }
  }
  if (s.cheer !== undefined && !moving && available('cheer') && s.cheer < b.duration(label('cheer')))
    return choose('cheer', s.cheer, false)
  if (s.drop !== undefined && available('paradrop')) return choose('paradrop', s.drop)
  const stance = meta.deployed ? 'deploy' : 'undeploy'
  const since = now - motion.stance
  if (motion.stance !== -1000 && since < b.duration(label(stance))) return choose(stance, since, false)
  // Native matches publish the current stance, including to spectators
  // who did not see the hit. A fresh hit need not restart Down.
  const native = !!g.rules.strategy?.timing
  const injured = now - (native ? (meta.proneAt ?? -1000) : motion.hit)
  const prone =
    style?.prone &&
    !meta.deployed &&
    !s.air &&
    !wet &&
    (native ? meta.proneAt !== undefined : injured < 42)
  const rising = now - (native ? (meta.riseAt ?? -1000) : motion.hit + 42)
  if (meta.panic && moving && available('panic')) return choose('panic', now - motion.moving)
  if (prone && injured < b.duration(label('down')) && available('down'))
    return choose('down', injured, false)
  if (
    !prone &&
    !s.air &&
    !wet &&
    !meta.deployed &&
    style?.prone &&
    rising >= 0 &&
    (native ? meta.riseAt !== undefined : !moving && motion.hit !== -1000) &&
    available('up') &&
    rising < b.duration(label('up'))
  )
    return choose('up', rising, false)
  const secondary = shot && style?.secondary.includes(shot.signal.weapon)
  const animationAge =
    meta.warming ||
    (shot &&
      motion.trigger >= 0 &&
      shot.tick ===
        motion.trigger +
          (g.rules.strategy?.weapons[shot.signal.weapon]?.windup ?? g.rules.units[r.type]!.windup))
      ? now - motion.trigger
      : elapsed
  const firing = meta.deployed
    ? 'deployedfire'
    : s.air
      ? 'firefly'
      : wet
        ? 'wetattack'
        : prone
          ? secondary
            ? 'secondaryprone'
            : 'fireprone'
          : secondary
            ? 'secondaryfire'
            : 'fireup'
  const gun = g.rules.units[r.type]!.weapons[0]
  const pose = (meta.warming || shot) && available(firing) ? firing : 'fireup'
  if (
    (meta.warming || (shot && animationAge < Math.max(3, b.duration(label(pose))))) &&
    available(pose) &&
    (!moving ||
      s.air ||
      style?.naval ||
      (meta.warming && !!gun && g.rules.strategy?.weapons[gun]?.effect === 'bite'))
  )
    return choose(pose, animationAge, false)
  if (meta.working && available('shovel')) return choose('shovel', now - motion.activity)
  if (moving) {
    const pose = s.air
      ? 'fly'
      : wet
        ? 'swim'
        : prone
          ? 'crawl'
          : meta.harvest === 'carry' ||
              (!g.rules.strategy?.timing && (r.own?.status ?? meta.inspection)?.cargo)
            ? 'carry'
            : 'walk'
    if (available(pose)) {
      const start =
        prone && meta.proneAt !== undefined
          ? meta.proneAt + b.duration(label('down'))
          : meta.riseAt !== undefined
            ? meta.riseAt + b.duration(label('up'))
            : -1000
      return choose(pose, now - Math.max(start, motion.moving))
    }
    if (available('walk')) return choose('walk', now - motion.moving)
  }
  if (meta.deployed && available('deployed')) return choose('deployed', now - motion.stance)
  if (s.air && available('hover')) return choose('hover', now + r.id)
  if (style?.naval && style.idleRate && available('walk'))
    return { key: label('walk'), frame: (now + r.id) * style.idleRate }
  if (prone && available('prone')) return choose('prone', injured)
  const resting = now - motion.stopped
  const loop = (resting + 17 * r.id) % 150
  const idle = (wet ? 'wetidle' : 'idle') + ((Math.floor((resting + 17 * r.id) / 150) % 2) + 1)
  if (!meta.disabled && resting > 36 && loop < b.duration(label(idle))) return choose(idle, loop, false)
  if (wet && available('tread')) return choose('tread', now + r.id)
  return choose('ready', now)
}

export function makeFrame(g: PoseSource, s: Sprite, now: number) {
  const key = 'actor:' + s.row.type + ':make'
  const progress = s.row.combat?.construction
  if (!progress || now >= progress.end) return
  const duration = g.sprites.duration(key)
  if (!duration) return
  if (progress.reverse) {
    const last = g.sprites.size(key) - 1
    if (last < 0) return
    const age = now - progress.start - 2
    const steps =
      age < 0 ? 0 : 1 + Math.floor((age * last) / Math.max(1, progress.end - progress.start - 2))
    return { key, frame: Math.max(0, last - steps) }
  }
  if (g.catalog[s.row.type]?.makeFrames) {
    // Mission 18 switches to the ordinary building when the last frame
    // is reached. Repeat each preceding frame for the full integer delay.
    const last = Math.max(0, g.sprites.size(key) - 1)
    const elapsed = Math.max(0, now - progress.start)
    return { key, frame: Math.floor((elapsed * last) / Math.max(1, progress.end - progress.start)) }
  }
  // Simulation time survives observer changes and batched steps. Scale custom
  // artwork to that interval even if the replacement clip has another length.
  const age = (Math.max(0, now - progress.start) * duration) / (progress.end - progress.start)
  return { key, frame: g.sprites.sample(key, age) }
}

const zero = { x: 0, y: 0 }
// TechnoClass 0x6FA540 displays the remaining reload fraction, not
// the selected weapon. The first update follows the shot itself.
export function chargeTurret(count: number, reload: number, age: number) {
  if (count < 2 || age < 1 || age >= reload) return 0
  return Math.min(count - 1, Math.floor(((reload - Math.floor(age)) * count) / reload))
}

export function turret<T>(
  c: T,
  g: PoseSource & { sprites: Pick<SpriteBank<T, unknown>, 'draw'> },
  s: Sprite,
  now: number,
  x: number,
  y: number,
  model = s.row.type,
) {
  const b = g.sprites,
    style = b.actor(model),
    turret = style?.turret,
    r = s.row
  const alt = s.pose?.key.includes(':unload:dir') ? ':unload' : ''
  if (s.pose?.key.endsWith(':deploy') || (!turret && !alt)) return
  const key = 'actor:' + model + alt
  const shot = g.firing.get(r.id)
  const since = now - (shot?.tick ?? -1000)
  const mode = g.catalog[r.own?.status?.firstPassenger ?? '']?.passengerMode
  let index: number | string = turret?.variants[mode ?? shot?.signal.weapon ?? 0] ?? ''
  if (turret?.chargeFrames && shot) {
    const rank = r.combat?.rank ?? 0,
      card = g.catalog[model]!,
      strategy = g.rules.strategy!
    const fast =
      rank &&
      (card.veteranAbilities.includes('rof') || (rank === 2 && card.eliteAbilities.includes('rof')))
    const base = g.rules.weapons[shot.signal.weapon]?.rof ?? 0
    // Enemy reload timers are private. Estimate their visible pose using
    // only publicly observed rank and weapon data.
    const ticks = r.own
      ? r.own.readyAt + 1 - shot.tick
      : fast
        ? Math.floor((base * strategy.veteranRof) / 100)
        : base
    index = chargeTurret(turret.chargeFrames, ticks, since) || ''
  }
  const pivot = turret?.offset ? mount(s.heading, turret.offset) : zero
  const angle = style?.spinning ? now * (s.building ? 0.25 : 0.15) : s.aim
  const dir = ':dir' + direction(angle)
  x += pivot.x + (turret?.x ?? 0)
  y += pivot.y + (turret?.y ?? 0)
  const head = key + ':turret' + index + dir
  // The two HVA poses alternate every logic tick while the mechanism
  // turns, including pauses between bursts and the spin-down.
  const spin = r.combat?.spinningBarrels ? Math.floor(now) : 0
  let recoil = 0
  if (turret && since >= 0) {
    const [compress, hold, recover] = turret.frames
    recoil =
      turret.barrel *
      Math.max(
        0,
        Math.min(
          1,
          (since + 0.5) / Math.max(1, compress),
          1 - (since - compress - hold) / Math.max(1, recover),
        ),
      )
  }
  const barrel = key + ':barrel' + dir
  const offset = recoil ? mount(angle, (-recoil * 256) / 42.43) : zero
  const back = (angle >= 5 && angle < 8) || angle <= 1
  if (back) b.draw(c, barrel, x + offset.x, y + offset.y, paintOwner(r), spin)
  if (!b.draw(c, head, x, y, paintOwner(r), spin) && alt)
    b.draw(c, 'actor:' + model + ':turret' + dir, x, y, paintOwner(r), spin)
  if (!back) b.draw(c, barrel, x + offset.x, y + offset.y, paintOwner(r), spin)
}

export function paintOwner(r: { owner: number; neutral?: string }) {
  return r.owner || (r.neutral === 'neutral' ? -1 : r.neutral === 'special' ? -2 : 0)
}

// Shadow and ground passes precede this stable back-to-front body sort.
export function actorDepth(g: Pick<MotionSource, 'rules' | 'catalog'>, sprite: Sprite, now: number) {
  const { pos, row: r, air } = sprite,
    d = g.catalog[r.type]!
  return (
    pos.y +
    (r.combat?.takeoff && now < r.combat.takeoff.end
      ? 0
      : air || r.combat?.parked
        ? 10000
        : sprite.building && g.rules.units[r.type]!.tags.includes('depot')
          ? -1
          : sprite.open || sprite.roof
            ? (d.width + Math.floor(d.height / 2) - 1) * 15
            : (d.width + d.height - 2) * 9)
  )
}
