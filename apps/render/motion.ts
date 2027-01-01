import type { Point, Row } from '@ra2remake/engine/modules/tactics/api.js'
import { building, CELL, descentTicks } from '@ra2remake/engine/modules/tactics/api.js'
import type { Rules, Signal } from '@ra2remake/engine/modules/tactics/api.js'
import type { ActorStyle } from '../bridge.js'

export interface MotionSource {
  readonly time: number
  readonly catalog: NonNullable<Rules['strategy']>['products']
  readonly rules: Rules
  readonly sprites: { actor(type: string): ActorStyle | undefined }
  readonly firing: ReadonlyMap<
    number,
    { tick: number; signal: Extract<Signal, { type: 'battle:trace' }> }
  >
  row(id: number): Row | undefined
}
export interface MotionFrame extends MotionSource {
  readonly motion: ReadonlyMap<number, Motion>
  readonly previous: ReadonlyMap<number, Row>
}
export interface Projection {
  iso(p: Point): Point
}

// Retained strictly on the viewer side, and only while an actor remains visible.
// Keep the last tick's headings even for vehicles shooting while travelling.
export function postDamaged(rules: Rules, r: Pick<Row, 'hp' | 'maxHp'>) {
  return r.hp * 100 <= r.maxHp * (rules.strategy?.conditionRed ?? 25)
}

export function damagedAt(rules: Rules, r: Pick<Row, 'hp' | 'maxHp'> & { type?: string }) {
  if (r.type && rules.strategy?.timing && rules.units?.[r.type]?.tags.includes('garrison'))
    return postDamaged(rules, r)
  return r.hp * 100 <= r.maxHp * (rules.strategy?.conditionYellow ?? 50)
}

export function buildingSurface(rules: Rules, r: Row, has: (key: string) => boolean) {
  const key = 'actor:' + r.type
  const damaged = damagedAt(rules, r)
  if (r.combat?.passengers && has(key + ':occupied')) {
    if (damaged && has(key + ':occupied:damaged')) return key + ':occupied:damaged'
    if (!damaged) return key + ':occupied'
  }
  return damaged && has(key + ':damaged') ? key + ':damaged' : key
}

export function isEngine(g: Pick<MotionSource, 'catalog' | 'rules'>, row: Row) {
  const group = g.catalog[row.type]!.group
  return (group === 'vehicle' || group === 'naval') && g.rules.units[row.type]!.movement !== 'air'
}
export interface Motion {
  engineStart?: number
  rolling?: boolean
  moving: number
  stance: number
  landed: number
  attached: number
  raised: number
  lowered: number
  hit: number
  charge: number
  chargePausedAt?: number
  repairTicks?: number
  launch: number
  garrison: number
  activity: number
  active: boolean
  serviced?: boolean
  serviceLength?: number
  stopped: number
  trigger: number
  phase: number
  // Building layers may either keep running, pause or disappear on power loss.
  layerStart: number
  powerLost: boolean
  body: number
  desired: number
  priorBody: number
  aim: number
  priorAim: number
}
export function heading(a: Point, b: Point) {
  return ((Math.atan2(b.y - a.y, b.x - a.x) * 4) / Math.PI + 10) % 8
}
export function rotate(from: number, to: number, amount: number) {
  if (from === to && from >= 0 && from < 8) return (from + 8) % 8
  const turn = ((to - from + 12) % 8) - 4
  return (from + turn * amount + 8) % 8
}
// Use the shortest turn on the eight-direction circle. A weapon already
// released by the simulation must still line up with its observed muzzle.
export function turn(from: number, to: number, step: number | undefined) {
  if (!step) return to
  const delta = ((to - from + 12) % 8) - 4
  return Math.abs(delta) <= step ? to : (from + Math.sign(delta) * step + 8) % 8
}
export function direction(angle: number) {
  return Math.round(angle * 4 + 32) % 32
}
// Only the animation clock runs for a settled, unoccupied neutral building.
// Check both samples so starting AND ending an action reaches updateMotion
// and the host's transition sounds. Animated damage, flags, etc. still draw.
function passive(m: NonNullable<Row['combat']>) {
  return (
    m.hull === undefined &&
    m.turretFacing === undefined &&
    !m.moving &&
    !m.warming &&
    !m.working &&
    !m.disabled &&
    !m.passengers &&
    !m.lifted &&
    !m.recharge &&
    !m.attached &&
    !m.gate
  )
}
export function advanceIdleBuilding(
  source: Pick<MotionSource, 'catalog' | 'firing' | 'time'>,
  r: Row,
  before: Row | undefined,
  prior: Motion | undefined,
) {
  if (
    !prior ||
    !before ||
    r.owner ||
    before.owner ||
    r.own ||
    before.own ||
    r.type !== before.type ||
    r.hp !== before.hp ||
    r.x !== before.x ||
    r.y !== before.y ||
    !building(source.catalog[r.type]!) ||
    source.firing.has(r.id) ||
    prior.active ||
    prior.rolling ||
    prior.engineStart === source.time ||
    prior.trigger !== -1000
  )
    return false
  const m = r.combat,
    old = before.combat
  if (
    !m ||
    !old ||
    !passive(m) ||
    !passive(old) ||
    old.facing !== m.facing ||
    old.parked !== m.parked ||
    old.deployed !== m.deployed ||
    prior.body !== m.facing ||
    prior.aim !== m.facing ||
    prior.desired !== m.facing
  )
    return false
  prior.priorAim = prior.aim
  prior.priorBody = prior.body
  prior.phase++
  return true
}

// Only superweapons publish a public recharge clock. Animation timing
// must never change the simulation's availability or ready notification.
export function readyAnimation(rules: Rules, r: Row) {
  const charge = r.own?.status?.charge ?? r.combat?.recharge?.charge
  const limit = rules.strategy?.products[r.type]?.charge
  if (charge === undefined || !limit) return false
  return charge >= limit || (!!r.combat?.recharge && limit - charge < 15 * rules.tickRate)
}

export function updateMotion(
  g: MotionSource,
  r: Row,
  before: Row | undefined,
  prior: Motion | undefined,
) {
  const m = r.combat!
  const tick = g.time
  const priorMeta = before?.combat
  const order = r.own?.order
  const fire = g.firing.get(r.id)
  // The network retains unchanged rows and local views share identical
  // resting poses. A motion that has finished turning can advance just its
  // clock. Orders, damage, firing and charge are independent of the pose.
  if (
    prior &&
    before &&
    priorMeta &&
    r.type === before.type &&
    r.hp === before.hp &&
    r.maxHp === before.maxHp &&
    !fire &&
    order?.kind !== 'attack' &&
    order?.kind !== 'bombard' &&
    !m.moving &&
    !m.working &&
    !m.warming &&
    !m.repairing &&
    !m.recharge &&
    !r.own?.status?.charge &&
    !before.own?.status?.charge &&
    !prior.rolling &&
    prior.repairTicks === undefined &&
    prior.chargePausedAt === undefined &&
    prior.trigger === -1000 &&
    prior.body === prior.desired &&
    prior.body === (m.hull === undefined ? m.facing : m.hull / 32) &&
    prior.aim === (m.turretFacing === undefined ? m.facing : m.turretFacing / 32) &&
    // A local observation can recreate an identical stationary pose.
    // Check every transition that changes an animation clock. The
    // renderer still uses the current row for damage, tint and selection.
    (m === priorMeta ||
      (!priorMeta.moving &&
        !priorMeta.working &&
        !priorMeta.warming &&
        !priorMeta.construction &&
        !priorMeta.recharge &&
        m.disabled === priorMeta.disabled &&
        m.deployed === priorMeta.deployed &&
        m.lifted === priorMeta.lifted &&
        m.attached === priorMeta.attached &&
        m.parked === priorMeta.parked &&
        m.hull === priorMeta.hull &&
        m.passengers === priorMeta.passengers &&
        m.offset?.x === priorMeta.offset?.x &&
        m.offset?.y === priorMeta.offset?.y))
  ) {
    prior.priorBody = prior.body
    prior.priorAim = prior.aim
    if (!m.disabled) prior.phase++
    return prior
  }
  const style = g.sprites.actor(r.type)
  const body =
    m.hull !== undefined
      ? m.hull / 32
      : m.moving
        ? heading(r, m.moving)
        : style?.turret && prior
          ? prior.desired
          : m.facing
  const target =
    order?.kind === 'attack'
      ? g.row(order.target)
      : order?.kind === 'bombard'
        ? order.destination
        : undefined
  // A free turret follows the hull through the pivot. A target or a live
  // shot can still slew it independently of the tracks.
  const tracking = !!target || !!(fire && tick - fire.tick < 12)
  const aligned =
    m.hull !== undefined && !tracking && (!!m.moving || priorMeta?.hull !== m.hull || !!priorMeta?.moving)
  // The simulation has already applied ROT and the previous turn's
  // remaining delay. Only infer a direction when no turret is visible.
  const aim =
    m.turretFacing !== undefined
      ? m.turretFacing / 32
      : aligned
        ? body
        : target
          ? heading(r, target)
          : fire && tick - fire.tick < 12
            ? heading(fire.signal, { x: fire.signal.aimX, y: fire.signal.aimY })
            : m.facing
  if (!prior || !before || !priorMeta || before.type !== r.type) {
    return {
      moving: tick,
      rolling: !!m.moving,
      stance: -1000,
      landed: -1000,
      attached: tick,
      raised: -1000,
      lowered: -1000,
      hit: -1000,
      charge: -1000,
      ...((m.disabled || m.recharge?.paused) && readyAnimation(g.rules, r)
        ? { chargePausedAt: tick }
        : {}),
      launch: -1000,
      garrison: -1000,
      activity: -1000,
      active: false,
      stopped: tick,
      trigger: m.warming ? tick : -1000,
      phase: 0,
      layerStart: tick,
      powerLost: false,
      body,
      desired: body,
      priorBody: body,
      aim,
      priorAim: aim,
    }
  }
  prior.priorBody = prior.body
  prior.desired = body
  const rate = style?.voxel || style?.turret ? style.turn : 0
  prior.body =
    m.hull !== undefined
      ? body
      : fire?.tick === tick && !style?.turret && !m.moving
        ? aim
        : turn(prior.body, body, rate)
  prior.priorAim = prior.aim
  prior.aim =
    m.turretFacing !== undefined || aligned || fire?.tick === tick ? aim : turn(prior.aim, aim, rate)
  if (m.deployed !== priorMeta.deployed) prior.stance = tick
  if (m.attached !== priorMeta.attached) prior.attached = tick
  if (m.lifted !== priorMeta.lifted) {
    if (m.lifted) prior.raised = tick
    else if (priorMeta.altitude === undefined) prior.lowered = tick
  }
  if (m.parked !== priorMeta.parked) prior.landed = tick
  // A completed step clears motor.next for one tick. This is still the
  // same run, even at the boundary of two consecutive move orders.
  const stepped = !!priorMeta.moving && (before.x !== r.x || before.y !== r.y)
  // A chassis pivot between two path segments is part of the same run.
  // Being towed, however, never starts the victim's own engine.
  const turning = m.hull !== undefined && m.hull !== priorMeta.hull
  // The last stride into a building keeps the outside cell reserved.
  // Follow the visible displacement even when the order is private.
  const walking =
    m.offset &&
    priorMeta.offset &&
    (priorMeta.offset.x !== m.offset.x || priorMeta.offset.y !== m.offset.y) &&
    (g.catalog[r.type]?.group === 'infantry' || g.catalog[r.type]?.group === 'vehicle') &&
    g.rules.units[r.type]!.movement !== 'air'
  const rolling =
    !m.lifted && !m.disabled && (!!m.moving || stepped || !!walking || (!!prior.rolling && turning))
  if (rolling && !prior.rolling) {
    prior.moving = tick
    prior.engineStart = tick
  }
  prior.rolling = rolling
  if (r.hp < before.hp) prior.hit = tick
  if (!!m.passengers !== !!priorMeta.passengers) prior.garrison = tick
  if (m.warming && !priorMeta.warming) prior.trigger = tick
  if (!m.warming && !priorMeta.warming && fire?.tick !== tick && (!fire || fire.tick < prior.trigger))
    prior.trigger = -1000
  if (priorMeta.warming && !m.warming && fire?.tick !== tick) prior.trigger = -1000
  if (!m.repairing) delete prior.repairTicks
  else if (!r.own?.status?.awaitingFunds) prior.repairTicks = (prior.repairTicks ?? 0) + 1
  if (m.disabled !== priorMeta.disabled) prior.powerLost = !!m.disabled
  if (
    (priorMeta.construction && !m.construction) ||
    (style?.delayedFire && priorMeta.warming && !m.warming) ||
    (building(g.catalog[r.type]!) && damagedAt(g.rules, r) !== damagedAt(g.rules, before))
  ) {
    prior.phase = 0
    prior.layerStart = tick
  } else if (!m.disabled) prior.phase++
  if (m.working !== priorMeta.working) {
    if (g.catalog[r.type]?.producers.includes('naval'))
      prior.serviced = !m.working && tick - prior.activity >= (g.catalog[r.type]?.gateTime ?? 0)
    else if (!m.working && g.rules.units[r.type]!.tags.includes('depot'))
      prior.serviceLength = tick - prior.activity
    prior.activity = tick
    prior.active = m.working
  }
  const charge = r.own?.status?.charge ?? m.recharge?.charge
  const oldCharge = before.own?.status?.charge ?? priorMeta.recharge?.charge
  if (charge !== undefined && oldCharge !== undefined) {
    // A blackout freezes the raised structure, including a partially
    // opened one. The public clock also covers a visible enemy launcher.
    if (readyAnimation(g.rules, r)) {
      if (!readyAnimation(g.rules, before)) prior.charge = tick
      if (m.disabled || m.recharge?.paused) prior.chargePausedAt ??= tick
      else if (prior.chargePausedAt !== undefined) {
        prior.charge += tick - prior.chargePausedAt
        delete prior.chargePausedAt
      }
    } else delete prior.chargePausedAt
    if (charge < oldCharge) prior.launch = tick
  }
  if (
    m.moving ||
    m.working ||
    m.warming ||
    fire?.tick === tick ||
    priorMeta.moving ||
    m.deployed !== priorMeta.deployed
  )
    prior.stopped = tick
  return prior
}

export function subcell(pos: Point, slot: number) {
  return { x: pos.x + (slot === 2 ? 12 : slot === 3 ? -12 : 0), y: pos.y + (slot === 4 ? 7 : -2) }
}
const lerp = (a: number, b: number, f: number) => a + (b - a) * f
function position(land: Projection, row: Row, infantry: boolean, jet: boolean) {
  const meta = row.combat!
  const p = land.iso(row)
  if (meta.missile) {
    p.x += 30 * (meta.missile.dx - meta.missile.dy)
    p.y += 15 * (meta.missile.dx + meta.missile.dy)
  }
  const next = meta.moving ?? meta.rest
  if (meta.offset) {
    const { x, y } = meta.offset
    p.x += (30 * (x - y)) / 256
    p.y += (15 * (x + y)) / 256
    if (jet && !next && (x || y)) {
      // Interpolate the ground plane at the aircraft's sub-cell location.
      // Otherwise crossing a cliff raises the whole jet in a single tick.
      const sx = Math.sign(x),
        sy = Math.sign(y)
      const a = Math.min(1, Math.abs(x) / 256),
        b = Math.min(1, Math.abs(y) / 256)
      const rise = (dx: number, dy: number) =>
        land.iso({ x: row.x + dx, y: row.y + dy }).y - 15 * (dx + dy)
      p.y =
        lerp(lerp(rise(0, 0), rise(sx, 0), a), lerp(rise(0, sy), rise(sx, sy), a), b) +
        (15 * (x + y)) / 256
    }
    if (next) {
      const end = land.iso(next)
      const rise = end.y - land.iso(row).y - 15 * (next.x - row.x + next.y - row.y)
      p.y += (rise * meta.travel) / 1000
    }
    return p
  }
  if (next) {
    const end = land.iso(next)
    p.x = lerp(p.x, end.x, meta.travel / 1000)
    p.y = lerp(p.y, end.y, meta.travel / 1000)
  }
  return infantry ? subcell(p, meta.subcell) : p
}
export function interpolate(
  land: Projection,
  r: Row,
  prior: Row | undefined,
  infantry: boolean,
  f: number,
  jet = false,
) {
  const p = position(land, r, infantry, jet)
  if (
    f >= 1 ||
    !prior?.combat ||
    prior.type !== r.type ||
    prior.owner !== r.owner ||
    Math.abs(prior.x - r.x) > 1 ||
    Math.abs(prior.y - r.y) > 1
  )
    return p
  // A stationary actor with no remaining partial step has identical
  // endpoints. The current deck height applies to both samples.
  if (
    r.x === prior.x &&
    r.y === prior.y &&
    r.under === prior.under &&
    !r.combat?.missile &&
    !prior.combat.missile &&
    r.combat?.offset?.x === prior.combat.offset?.x &&
    r.combat?.offset?.y === prior.combat.offset?.y &&
    !r.combat?.moving &&
    !r.combat?.rest &&
    !prior.combat.moving &&
    !prior.combat.rest &&
    (!infantry || r.combat?.subcell === prior.combat.subcell)
  )
    return p
  const old = position(land, prior, infantry, jet)
  p.x = lerp(old.x, p.x, f)
  p.y = lerp(old.y, p.y, f)
  return p
}
export interface Sprite {
  row: Row
  pos: Point
  air: boolean
  drop?: number
  lift: number
  heading: number
  aim: number
  building: boolean
  open?: boolean
  roof?: boolean
  launched?: boolean
  diveDepth?: number
  cheer?: number
  pose?: { key: string; frame: number } | undefined
}

// TacticalClass (0x6D2140) uses real altitude in leptons, with a
// one-pixel correction from level seven. Leave fractional pixels until
// the last draw so interpolation remains smooth at low game speeds.
export function heightPixels(height: number) {
  return height * 0.14350360082660085 + Math.max(0, Math.min(1, (height - 676) / 104))
}

// The shadow follows the interpolated ground. Jumpjet altitude is
// relative to the reserved cell until the engine crosses its edge.
// Cancel that part of the ground slope for the hull, once per sample.
function flightSlope(land: Projection, row: Row) {
  const meta = row.combat!
  const end = meta.moving ?? meta.rest
  if (!end || !meta.travel) return 0
  const slope = land.iso(end).y - land.iso(row).y - 15 * (end.x - row.x + end.y - row.y)
  return (slope * meta.travel) / 1000
}

export function sprite(game: MotionFrame, land: Projection, row: Row, f: number, now: number): Sprite {
  const meta = row.combat!,
    d = game.catalog[row.type]!
  const motion = game.motion.get(row.id)
  const flying = game.rules.units[row.type]!.movement === 'air'
  const prior = game.previous.get(row.id)
  const pos = interpolate(
    land,
    row,
    prior,
    d.group === 'infantry' && (!flying || meta.parked),
    f,
    !!d.fixedWing,
  )
  // Ordinary ground units and buildings have no vertical interpolation.
  // Keep the landing frames of a released tractor target on the full path.
  if (
    !flying &&
    !meta.missile &&
    !meta.lifted &&
    !prior?.combat?.lifted &&
    !meta.inbound &&
    meta.landing === undefined &&
    meta.hover === undefined &&
    meta.diveDepth === undefined &&
    !d.jumpjet &&
    now >= (motion?.lowered ?? -1000) + 6
  ) {
    return {
      row,
      pos,
      air: false,
      lift: 0,
      building: building(d),
      heading: motion ? rotate(motion.priorBody, motion.body, f) : meta.facing,
      aim: motion ? rotate(motion.priorAim, motion.aim, f) : meta.facing,
    }
  }
  const style = game.sprites.actor(row.type)
  const z =
    meta.altitude ??
    (meta.parked && (d.jumpjet || d.fixedWing) ? 0 : undefined) ??
    (flying && !meta.parked && !meta.takeoff && game.rules.strategy?.timing
      ? (d.jumpjet?.height ??
        (d.fixedWing ? (d.flightLevel ?? game.rules.strategy.timing.flightLevel) : undefined))
      : undefined)
  const dropping = !flying && !meta.lifted && prior?.combat?.lifted && prior.combat.altitude !== undefined
  const height = dropping
    ? lerp(prior.combat!.altitude!, 0, f)
    : z === undefined
      ? undefined
      : lerp(prior?.combat?.altitude ?? (prior?.combat?.parked || meta.lifted ? 0 : z), z, f)
  const altitude = meta.takeoff
    ? Math.min(
        1,
        Math.max(0, (now - meta.takeoff.climb) / Math.max(1, meta.takeoff.end - meta.takeoff.climb)),
      )
    : Math.min(1, Math.max(0, (now - (motion?.landed ?? -1000)) / 6))
  const floating = meta.lifted
    ? Math.min(1, Math.max(0, (now - (motion?.raised ?? -1000)) / 8))
    : Math.max(0, 1 - (now - (motion?.lowered ?? -1000)) / 6)
  let lift =
    height !== undefined && (flying || meta.lifted || dropping)
      ? heightPixels(height)
      : flying
        ? (meta.parked && !meta.takeoff && meta.altitude === undefined ? 1 - altitude : altitude) *
          ((style?.lift ?? 55) + (style?.steady ? 0 : 2 * Math.sin((now + row.id) * 0.18)))
        : floating
          ? floating * (40 + Math.sin((now + row.id) * 0.4) * 3)
          : 0
  if (d.jumpjet && height !== undefined && game.rules.map.levels) {
    const slope = flightSlope(land, row)
    const before = prior?.combat && prior.type === row.type ? flightSlope(land, prior) : slope
    lift = Math.max(0, lift + lerp(before, slope, f))
  }
  const hover =
    meta.hover === undefined || floating
      ? 0
      : heightPixels(lerp(prior?.combat?.hover ?? meta.hover, meta.hover, f))
  const drop = meta.landing !== undefined && meta.landing > now
  const duration = drop ? descentTicks(game.rules.strategy?.timing) : 0
  const age = drop ? Math.max(0, duration + now - meta.landing!) : 0
  if (meta.missile) {
    const t = lerp(prior?.combat?.missile?.progress ?? meta.missile.progress, meta.missile.progress, f)
    const flight = game.rules.strategy?.weapons[meta.missile.weapon]?.flight
    const peak = flight ? (flight.altitude * 36.74) / CELL : 130
    const previousMissile = prior?.combat?.missile
    const height = meta.missile.visualLift ?? meta.missile.lift
    const heading = meta.missile.heading ?? meta.facing
    return {
      row,
      pos,
      air: true,
      lift:
        height === undefined
          ? 10 + 4 * peak * t * (1 - t)
          : heightPixels(lerp(previousMissile?.visualLift ?? previousMissile?.lift ?? height, height, f)),
      building: false,
      heading,
      aim: heading,
    }
  }
  if (meta.inbound) {
    const angle = ((meta.inbound.heading - 2) * Math.PI) / 4
    const dx = Math.round(Math.cos(angle)),
      dy = Math.round(Math.sin(angle)),
      offset = 4 * Math.max(0, 1 - (now - meta.inbound.start) / 45) ** 2
    pos.x -= 30 * (dx - dy) * offset
    pos.y -= 15 * (dx + dy) * offset
  }
  return {
    row,
    pos,
    ...(meta.diveDepth !== undefined
      ? { diveDepth: lerp(prior?.combat?.diveDepth ?? meta.diveDepth, meta.diveDepth, f) / 100 }
      : {}),
    air: lift > 0 || !!drop,
    lift: drop ? (height === undefined ? 90 * (1 - age / duration) : heightPixels(height)) : lift + hover,
    building: building(d),
    ...(drop ? { drop: age } : {}),
    heading: motion ? rotate(motion.priorBody, motion.body, f) : meta.facing,
    aim: motion ? rotate(motion.priorAim, motion.aim, f) : meta.facing,
  }
}
