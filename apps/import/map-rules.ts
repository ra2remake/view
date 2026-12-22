import {
  check,
  canonical,
  identifier,
  integer,
  record,
} from '@ra2remake/engine/packages/contracts/data.js'
import type { Fields } from '@ra2remake/engine/packages/contracts/data.js'
import type { MapRule } from '@ra2remake/engine/apps/field.js'
import type { Ini } from './ww.js'
import { minuteTicks } from '@ra2remake/engine/modules/tactics/timing.js'
import { armorKeys, names, pct, yes } from './weapons.js'
import { landTargets, waterTargets, powerups } from '@ra2remake/engine/modules/tactics/strategy.js'

// Only translate documented fields from native sections. In particular, a
// map script named "Power" or an unrelated key must never create a new type.
export function readMapRules(ini: Ini, warnings: string[] = []) {
  const edits: MapRule[] = []
  const veterans = new Map<string, Set<string>>()
  const bounded = (id: string, key: string, n: number, min: number, max: number) => {
    const value = Math.max(min, Math.min(max, n))
    if (value !== n) warnings.push('MAP_VALUE_CLAMPED ' + id + ' ' + key + ' ' + n + ' -> ' + value)
    return value
  }
  for (const [id, row] of ini) {
    if (!/^[a-z0-9][a-z0-9_.:-]{0,95}$/.test(id) || id === 'constructor' || id === 'prototype') continue
    // HouseTypeClass reads these lists independently of infiltration.
    // Multiple countries may train the same veteran unit.
    if (row.veteraninfantry || row.veteranunits || row.veteranaircraft) {
      const country = row.country?.trim().toLowerCase() || id
      const valid = /^[a-z0-9][a-z0-9_.:-]{0,86}$/
      if (valid.test(country))
        for (const type of names(
          [row.veteraninfantry, row.veteranunits, row.veteranaircraft].join(','),
        )) {
          if (type === 'none' || !valid.test(type)) continue
          const list = veterans.get(type) ?? new Set<string>()
          list.add(country)
          veterans.set(type, list)
        }
    }
    if (id === 'basic') {
      const value: Fields = {}
      if (row.truckcrate !== undefined) value.truckCrate = yes(row.truckcrate)
      if (row.traincrate !== undefined) value.trainCrate = yes(row.traincrate)
      if (row.player && row.multiplayeronly !== undefined && !yes(row.multiplayeronly)) {
        value.soloCrates = true
        const houses = new Set<string>()
        for (const name of Object.values(ini.get('houses') ?? {})) {
          const house = ini.get(name.trim().toLowerCase())
          if (!house || !yes(house.playercontrol)) continue
          const country = (house.country ?? name).trim().toLowerCase()
          if (
            /^[a-z0-9][a-z0-9_.:-]{0,95}$/.test(country) &&
            country !== 'prototype' &&
            country !== 'constructor'
          )
            houses.add(country)
        }
        if (houses.size) value.crateHouses = [...houses]
      }
      // The stock multiplayer maps explicitly disable both switches.
      // Keep that default implicit so unchanged maps retain their digest.
      if (value.soloCrates || value.truckCrate || value.trainCrate) edits.push({ table: 'match', value })
      continue
    }
    if (id === 'craterules' || id === 'powerups') {
      const value: Fields = {}
      const read = (key: string, attr: string, min: number, max: number, factor = 1) => {
        const n = Number(id === 'powerups' ? row[key]?.split(',')[3] : row[key])
        if (Number.isFinite(n) && n >= 0)
          value[attr] = bounded(id, attr, Math.trunc(n * factor), min, max)
      }
      if (id === 'craterules') {
        read('crateregen', 'crateDelay', 1, 1000000, 900)
        read('solocratemoney', 'soloCrateMoney', 0, 1000000)
        read('crateminimum', 'crateMinimum', 0, 256)
        read('cratemaximum', 'crateLimit', 0, 256)
        read('crateradius', 'crateRadius', 0, 64 * 25600, 25600)
      } else {
        const weights: Fields = {}
        for (const key of powerups) {
          const v = row[key]?.split(',')[0]?.trim()
          if (v && Number.isSafeInteger(Number(v))) weights[key] = bounded(id, key, Number(v), 0, 10000)
        }
        if (Object.keys(weights).length) value.powerups = weights
        read('money', 'crateMoney', 0, 1000000)
        read('armor', 'crateArmor', 1, 1000, 100)
        read('firepower', 'crateFirepower', 1, 1000, 100)
        read('speed', 'crateSpeed', 1, 1000, 100)
      }
      if (Object.keys(value).length) edits.push({ table: 'settings', id: 'strategy', value })
      continue
    }
    // A map addresses a warhead by ID. Resolve all the weapons using
    // that ID later, after the edition and MOD stack have been composed.
    const warhead: Fields = {}
    if (row.pronedamage && Number.isFinite(Number.parseFloat(row.pronedamage)))
      warhead.proneDamage = bounded(id, 'proneDamage', pct(row.pronedamage), 0, 10000)
    if (row.percentatmax && Number.isFinite(Number.parseFloat(row.percentatmax)))
      warhead.edgePercent = bounded(id, 'edgePercent', pct(row.percentatmax), 0, 100)
    const spread = Number(row.cellspread)
    if (Number.isFinite(spread) && spread >= 0)
      warhead.radius = bounded(id, 'radius', Math.round(spread * 25600), 0, 64 * 25600)
    if (row.verses) {
      const list = row.verses.split(',').map((s) => s.trim())
      const entries = armorKeys.flatMap((armor, i) => {
        const item = list[i]
        return item && Number.isFinite(Number.parseFloat(item))
          ? [[armor, Math.max(0, Math.min(10000, pct(item)))]]
          : []
      })
      if (entries.length) warhead.verses = Object.fromEntries(entries)
    }
    if (Object.keys(warhead).length) edits.push({ table: 'warheads', id, value: warhead })
    // Guided projectile definitions may be shared by several weapons,
    // including both veterancy levels of a launcher.
    // ROT is shared by three different locomotors, static turrets
    // and projectiles. Resolve it against the composed ruleset.
    const rotation = Number(row.rot)
    if (Number.isSafeInteger(rotation) && rotation > 0)
      edits.push({ table: 'rotation', id, value: { turnRate: Math.min(256, rotation) } })
    const projectile: Fields = {}
    for (const [key, attr, min, max] of [
      ['courselockduration', 'courseLock', 0, 600],
      ['arm', 'arm', 0, 900],
      ['acceleration', 'acceleration', 1, 256],
    ] as const) {
      const n = Number(row[key])
      if (Number.isSafeInteger(n) && n >= min) projectile[attr] = Math.min(max, n)
    }
    if (Object.keys(projectile).length) edits.push({ table: 'projectiles', id, value: projectile })
    const speed = Number(row.speed)
    const motion = Number.isSafeInteger(speed) && speed >= 0 ? { nativeSpeed: Math.min(100, speed) } : {}
    // Weapon sections may start with a number (120mm, 155mm, etc.).
    // A rule is only applied if this ID exists in the composed roster.
    const gun: Fields = {}
    if (row.cellrangefinding !== undefined) gun.cellRangefinding = yes(row.cellrangefinding)
    if (row.decloaktofire !== undefined) gun.decloakToFire = yes(row.decloaktofire)
    for (const [key, attr, min, max] of [
      ['rof', 'rof', 1, 1000000],
      ['damage', 'damage', 1, 1000000],
      ['ambientdamage', 'ambient', 1, 1000000],
      ['burst', 'burst', 1, 30],
      ['range', 'range', 0, 256 * 25600],
      ['minimumrange', 'minimum', 0, 256 * 25600],
    ] as const) {
      // Railguns and particles also define AmbientDamage. Only the sonic
      // projectile uses this value as a per-cell wave.
      if (attr === 'ambient' && !/^soniczape?$/.test(id) && !yes(row.issonic)) continue
      const n = Number(row[key])
      if (!Number.isFinite(n) || n < 0) continue
      const value = key.endsWith('range') ? Math.round(n * 25600) : n
      if (Number.isSafeInteger(value) && value >= min) gun[attr] = bounded(id, attr, value, min, max)
    }
    if (id.length <= 92 && (Object.keys(gun).length || motion.nativeSpeed !== undefined))
      edits.push({ id: 'gun:' + id, table: 'weapons', value: gun, ...motion })
    if (!/^[a-z]/.test(id)) continue
    if (id === 'parasiteplus' || id === 'parasite') {
      if (row.culling !== undefined)
        for (const weapon of id === 'parasiteplus' ? ['squidgrab', 'squidgrabe'] : ['dronejump']) {
          edits.push({ id: 'gun:' + weapon, table: 'weapons', value: { culling: yes(row.culling) } })
        }
      continue
    }
    if (id === 'combatdamage') {
      const value: Fields = {}
      for (const [key, attr, min] of [
        ['drainmoneyframedelay', 'drainDelay', 1],
        ['drainmoneyamount', 'drainAmount', 0],
      ] as const) {
        const n = Number(row[key])
        if (Number.isSafeInteger(n) && n >= min) value[attr] = bounded(id, attr, n, min, 1000000)
      }
      for (const [key, attr, min] of [
        ['fallingdamagemultiplier', 'crashPercent', 0],
        ['bunkerdamagemultiplier', 'bunkerDamage', 0],
        ['bunkerrofmultiplier', 'bunkerRof', 1],
        ['occupydamagemultiplier', 'occupyDamage', 0],
        ['occupyrofmultiplier', 'occupyRof', 1],
      ] as const) {
        if (row[key] !== undefined && Number.isFinite(Number.parseFloat(row[key])))
          value[attr] = bounded(id, attr, pct(row[key]), min, 1000)
      }
      for (const [key, attr] of [
        ['bunkerweaponrangebonus', 'bunkerRange'],
        ['occupyweaponrange', 'occupyRange'],
      ] as const) {
        const n = Number(row[key])
        if (Number.isInteger(n) && n >= 0) value[attr] = bounded(id, attr, n, 0, 64)
      }
      if (row.currentstrengthdamage !== undefined)
        value.currentStrengthDamage = yes(row.currentstrengthdamage)
      const timer = minuteTicks(Number(row.c4delay))
      if (Number.isSafeInteger(timer) && timer >= 0)
        value.c4Delay = bounded(id, 'c4Delay', timer, 0, 1000000)
      const fuse = Number(row.ivantimeddelay)
      if (Number.isSafeInteger(fuse) && fuse >= 0)
        value.bombDelay = bounded(id, 'bombDelay', fuse, 0, 1000000)
      const damage = Number(row.ivandamage)
      if (Number.isSafeInteger(damage) && damage > 0) {
        value.bombDamage = bounded(id, 'bombDamage', damage, 1, 1000000)
        edits.push({ id: 'gun:ivan-charge', table: 'weapons', value: { damage: value.bombDamage } })
      }
      if (Object.keys(value).length) edits.push({ id: 'strategy', table: 'settings', value })
      continue
    }
    if (id === 'audiovisual') {
      const value: Fields = {}
      for (const [key, attr] of [
        ['conditionred', 'conditionRed'],
        ['conditionyellow', 'conditionYellow'],
      ] as const) {
        const raw = row[key]?.trim()
        if (!raw) continue
        const ratio = Math.round(raw.endsWith('%') ? Number(raw.slice(0, -1)) : 100 * Number(raw))
        if (Number.isSafeInteger(ratio) && ratio >= 0) value[attr] = bounded(id, attr, ratio, 0, 100)
      }
      if (Object.keys(value).length) edits.push({ id: 'strategy', table: 'settings', value })
      continue
    }
    if (id === 'general') {
      const strategy: Fields = {}
      for (const [key, field] of [
        ['guardareatargetingdelay', 'areaGuardRate'],
        ['normaltargetingdelay', 'guardRate'],
      ] as const) {
        const n = Number(row[key])
        if (Number.isSafeInteger(n) && n > 0) strategy[field] = bounded(id, field, n, 1, 3600)
      }
      for (const [key, field, max] of [
        ['prismsupportmax', 'prismMax', 50],
        ['prismsupportdelay', 'prismDelay', 90000],
        ['prismsupportduration', 'prismDuration', 9000],
      ] as const) {
        const n = Number(row[key])
        if (Number.isSafeInteger(n) && n >= 0) strategy[field] = bounded(id, field, n, 0, max)
      }
      const modifier = row.prismsupportmodifier?.trim()
      if (modifier) {
        const pct = modifier.endsWith('%')
        const n = Number(pct ? modifier.slice(0, -1) : modifier)
        const boost = Math.floor(Math.round(n * 1e6) / (pct ? 1e6 : 1e4))
        if (Number.isSafeInteger(boost) && boost >= 0)
          strategy.prismSupport = bounded(id, 'prismSupport', boost, 0, 2000)
      }
      const variation = Math.round(Number(row.missilerotvar) * 100)
      if (Number.isSafeInteger(variation) && variation >= 0)
        strategy.missileRotVariation = bounded(id, 'missileRotVariation', variation, 0, 100)
      const stages = Number(row.cloakingstages),
        delay = Number(row.cloakdelay)
      if (Number.isSafeInteger(stages) && stages > 0)
        strategy.cloakingStages = bounded(id, 'cloakingStages', stages, 1, 255)
      if (Number.isFinite(delay) && delay >= 0)
        strategy.cloakDelay = bounded(id, 'cloakDelay', minuteTicks(delay), 0, 90000)
      const blackout = Number(row.spypowerblackout)
      if (Number.isSafeInteger(blackout) && blackout >= 0)
        strategy.spyBlackout = bounded(id, 'spyBlackout', blackout, 0, 1000000)
      const sinking = Math.round(Number(row.shipsinkingweight) * 1000)
      if (Number.isSafeInteger(sinking) && sinking >= 0)
        strategy.shipSinkingWeight = bounded(id, 'shipSinkingWeight', sinking, 0, 100000000)
      const buildTime = minuteTicks(Number(row.builduptime))
      if (Number.isSafeInteger(buildTime) && buildTime >= 0)
        strategy.buildupTicks = bounded(id, 'buildupTicks', buildTime, 0, 9000)
      for (const [key, attr, max] of [
        ['buildspeed', 'buildSpeed', 1000],
        ['multiplefactory', 'multipleFactory', 100],
      ] as const) {
        const n = Math.round(Number(row[key]) * 100)
        if (Number.isSafeInteger(n) && n > 0) strategy[attr] = bounded(id, attr, n, 1, max)
      }
      for (const [key, attr] of [
        ['repairrate', 'repairDelay'],
        ['urepairrate', 'unitRepairDelay'],
        ['irepairrate', 'infantryRepairDelay'],
      ] as const) {
        const minutes = Number(row[key])
        if (!Number.isFinite(minutes) || minutes < 0) continue
        const delay = Math.max(1, minuteTicks(minutes))
        strategy[attr] = bounded(id, attr, delay, 1, 1000000)
        if (key === 'repairrate') strategy.selfHealDelay = strategy[attr]
      }
      for (const [key, attr] of [
        ['repairstep', 'repairStep'],
        ['irepairstep', 'infantryRepairStep'],
      ] as const) {
        const step = Number(row[key])
        if (!Number.isSafeInteger(step) || step < 1) continue
        strategy[attr] = bounded(id, attr, step, 1, 1000000)
        if (key === 'repairstep') strategy.unitRepairStep = strategy[attr]
      }
      for (const [key, attr] of [
        ['repairpercent', 'repairRate'],
        ['refundpercent', 'refund'],
        ['spymoneystealpercent', 'spySteal'],
      ] as const) {
        const raw = row[key]?.trim()
        if (!raw) continue
        const ratio = Math.round(raw.endsWith('%') ? Number(raw.slice(0, -1)) : 100 * Number(raw))
        if (!Number.isSafeInteger(ratio) || ratio < 0) continue
        strategy[attr] = bounded(id, attr, ratio, 0, 100)
        if (key === 'repairpercent') strategy.unitRepairCost = strategy[attr]
      }
      if (Object.keys(strategy).length) edits.push({ id: 'strategy', table: 'settings', value: strategy })
      continue
    }
    const units: Fields = {},
      products: Fields = {}
    for (const [key, attr] of Object.entries({ strength: 'hp', sight: 'sight', cost: 'cost' })) {
      const n = Number(row[key])
      if (Number.isSafeInteger(n) && n >= (attr === 'hp' ? 1 : 0) && (attr !== 'sight' || n <= 64))
        units[attr] = bounded(id, attr, n, 0, attr === 'hp' ? 10000000 : 100000000)
    }
    const jet = Number(row.jumpjetspeed)
    if (Number.isSafeInteger(jet) && jet >= 0) units.speed = Math.min(25600, jet * 100)
    const side = Number(row.aibaseplanningside)
    if (Number.isSafeInteger(side) && side >= 0 && side <= 2) products.planningSide = side
    // Update one tag without replacing unrelated traits of this edition.
    if (row.distributedfire !== undefined) products.distributedFire = yes(row.distributedfire)
    if (row.deploytoland !== undefined) units['deploy-to-land'] = yes(row.deploytoland)
    if (row.opportunityfire !== undefined) units.opportunity = yes(row.opportunityfire)
    if (row.defaulttoguardarea !== undefined) units['default-area-guard'] = yes(row.defaulttoguardarea)
    if (row.canapproachtarget !== undefined) units['hold-position'] = !yes(row.canapproachtarget)
    if (row.canc4 !== undefined) units['c4-proof'] = !yes(row.canc4)
    if (row.bombable !== undefined) units.bombable = yes(row.bombable)
    if (row.spyable !== undefined) units.spyable = yes(row.spyable)
    if (row.radar !== undefined) units.radar = yes(row.radar)
    if (row.drainable !== undefined) units.drainable = yes(row.drainable)
    if (row.resourcedestination !== undefined)
      units['resource-destination'] = yes(row.resourcedestination)
    if (row.detectdisguise !== undefined) units['detect-disguise'] = yes(row.detectdisguise)
    for (const [key, tag] of Object.entries({
      infantryabsorb: 'bio',
      unitabsorb: 'unit-absorb',
      cloning: 'cloner',
      grinding: 'grinder',
      cratebeneath: 'crate-beneath',
      cratebeneathismoney: 'money-crate',
      leaverubble: 'rubble',
      carriescrate: 'carries-crate',
      istrain: 'train',
      sensors: 'sensors',
      sensorarray: 'sensor-array',
      damageself: 'damage-self',
      cloakable: 'stealth',
    }))
      if (row[key] !== undefined) units[tag] = yes(row[key])
    if (row.selectable !== undefined) units.unselectable = !yes(row.selectable)
    for (const [key, attr, choices] of [
      ['landtargeting', 'landTarget', landTargets],
      ['navaltargeting', 'waterTarget', waterTargets],
    ] as const) {
      const index = Number(row[key])
      if (Number.isInteger(index) && choices[index]) products[attr] = choices[index]!
    }
    const weight = Math.round(Number(row.weight) * 1000)
    if (Number.isSafeInteger(weight) && weight >= 0)
      products.weight = bounded(id, 'weight', weight, 0, 100000000)
    const multiplier = Math.round(Number(row.buildtimemultiplier) * 100)
    if (Number.isSafeInteger(multiplier) && multiplier >= 0)
      products.buildTimePercent = bounded(id, 'buildTimePercent', multiplier, 0, 10000)
    if (row.armor && /^[a-z][a-z0-9_]+$/i.test(row.armor)) units.armor = row.armor.toLowerCase()
    for (const [key, attr] of Object.entries({
      power: 'power',
      extrapower: 'extraPower',
      passengers: 'occupants',
      maxnumberoccupants: 'occupants',
      sizelimit: 'loadLimit',
      size: 'size',
      soylent: 'recycleValue',
      suppressionthreshold: 'suppressionThreshold',
      guardrange: 'guardRange',
      radialfiresegments: 'radialFireSegments',
      jumpjetcrash: 'jumpjetCrash',
      jumpjetclimb: 'jumpjetClimb',
      jumpjetheight: 'jumpjetHeight',
      cloakingspeed: 'cloakingSpeed',
      sensorssight: 'sensors',
      detectdisguiserange: 'detectDisguiseRange',
      psychicdetectionradius: 'psychicDetectionRadius',
      cloakradiusincells: 'cloakRadiusInCells',
      adjacent: 'adjacent',
      techlevel: 'tech',
      buildlimit: 'limit',
      producecashstartup: 'initial',
      producecashamount: 'income',
      producecashdelay: 'incomeDelay',
      storage: 'storage',
      mindebris: 'minDebris',
      maxdebris: 'maxDebris',
      harvestrate: 'harvestRate',
      slavesnumber: 'workers',
      slaveregenrate: 'regen',
      slavereloadrate: 'slaveReload',
      turretanimx: 'turretAnimX',
      turretanimy: 'turretAnimY',
    })) {
      const n = Number(row[key])
      if (!Number.isSafeInteger(n)) continue
      if (attr === 'incomeDelay') products[attr] = Math.max(1, n)
      else if (attr === 'storage') products[attr] = bounded(id, attr, n, 0, 5000)
      else if (attr === 'minDebris' || attr === 'maxDebris') products[attr] = bounded(id, attr, n, 0, 64)
      else if (attr === 'slaveReload') products[attr] = bounded(id, attr, n, 0, 1000000)
      else if (attr === 'workers') products[attr] = bounded(id, attr, n, 0, 20)
      else if (attr === 'guardRange') products[attr] = bounded(id, attr, n, 0, 256)
      else if (attr === 'cloakingSpeed') products[attr] = bounded(id, attr, n, 1, 255)
      else if (attr === 'jumpjetCrash' || attr === 'jumpjetClimb')
        products[attr] = bounded(id, attr, n, attr === 'jumpjetCrash' ? 0 : 1, 4096)
      else if (attr === 'jumpjetHeight') products[attr] = bounded(id, attr, n, 1, 65536)
      else if (attr === 'cloakRadiusInCells') products[attr] = bounded(id, attr, n, 0, 127)
      else if (attr === 'sensors' || attr === 'detectDisguiseRange' || attr === 'psychicDetectionRadius')
        products[attr] = bounded(id, attr, n, 0, 64)
      else if (attr === 'radialFireSegments') products[attr] = bounded(id, attr, n, 0, 256)
      else if (attr === 'adjacent') products[attr] = bounded(id, attr, n, 0, 32)
      else if (attr === 'harvestRate' || attr === 'regen')
        products[attr] = bounded(id, attr, n, 1, 1000000)
      else if (attr === 'tech') products[attr] = Math.min(100, Math.max(-1, n))
      else if (attr === 'occupants') products[attr] = bounded(id, attr, n, 0, 100)
      else if (attr === 'size' || attr === 'loadLimit') products[attr] = bounded(id, attr, n, 1, 1000)
      else if (attr === 'power' || attr === 'extraPower')
        products[attr] = bounded(id, attr, n, -100000, 100000)
      else if (attr === 'turretAnimX' || attr === 'turretAnimY')
        products[attr] = bounded(id, attr, n, -1024, 1024)
      else if (n >= 0) products[attr] = n
    }
    for (const [key, attr] of Object.entries({
      fearless: 'fearless',
      fraidycat: 'fraidyCat',
      explodes: 'explodes',
      crashable: 'crashable',
      balloonhover: 'balloonHover',
      powered: 'powered',
      basenormal: 'anchor',
      repairable: 'repairable',
      clickrepairable: 'repairable',
      capturable: 'capturable',
      needsengineer: 'needsEngineer',
      bunkerable: 'bunkerable',
      hasstupidguardmode: 'hasStupidGuardMode',
      preventattackmove: 'preventAttackMove',
    }))
      if (row[key] !== undefined) products[attr] = yes(row[key])
    if (row.cloning !== undefined) products.cloner = yes(row.cloning)
    if (row.unsellable !== undefined) products.sellable = !yes(row.unsellable)
    const grants = [row.secretinfantry, row.secretunits, row.secretbuildings]
    if (grants.some((x) => x !== undefined))
      products.grants = names(grants.join(','))
        .filter((x) => /^[a-z][a-z0-9_.:-]{0,86}$/.test(x))
        .map((x) => 'grant-' + x)
    if (row.prerequisite !== undefined)
      products.requires = names(row.prerequisite).filter((x) => x !== 'none' && x !== '<none>')
    for (const [key, attr] of [
      ['debrisanims', 'debrisAnims'],
      ['explosion', 'explosions'],
    ] as const) {
      const value = row[key]
      if (value === undefined) continue
      products[attr] = value
        .toLowerCase()
        .split(',')
        .map((v) => v.trim())
        .filter(
          (v) =>
            v !== 'none' &&
            /^[a-z][a-z0-9_.:-]{0,95}$/.test(v) &&
            v !== 'prototype' &&
            !Object.hasOwn(Object.prototype, v),
        )
        .slice(0, 128)
    }
    if (row.deathweapon !== undefined) {
      const key = row.deathweapon.trim().toLowerCase()
      products.deathWeapon = key === '<none>' || key === 'none' || !key ? '' : 'gun:' + key
    }
    if (row.deathweapondamagemodifier !== undefined) {
      const percent = Math.round(Number(row.deathweapondamagemodifier) * 100)
      if (Number.isSafeInteger(percent))
        products.deathPercent = bounded(id, 'deathPercent', percent, 0, 10000)
    }
    for (const [key, attr, min] of [
      ['rateup', 'rateUp', 1],
      ['ratedown', 'rateDown', 0],
    ] as const) {
      const n = Number(row[key])
      if (Number.isSafeInteger(n) && n >= min) units[attr] = bounded(id, attr, n, min, 1000000)
    }
    for (const [prefix, attr] of [
      ['', 'stageOverrides'],
      ['elite', 'eliteStageOverrides'],
    ] as const) {
      const edits: Fields = {}
      for (let i = 1; i <= 6; i++) {
        const n = Number(row[prefix + 'stage' + i])
        if (Number.isInteger(n) && n > 0) edits[i] = bounded(id, attr, n, 1, 1000000)
      }
      if (Object.keys(edits).length) units[attr] = edits
    }
    if (row.primary !== undefined) {
      const id = row.primary.trim().toLowerCase()
      units.weapons = id === '<none>' || id === 'none' || !id ? [] : ['gun:' + id]
      units.thresholds = []
    }
    if (row.secondary !== undefined) {
      const id = row.secondary.trim().toLowerCase()
      // Native VirtualScanner is a NeverUse sight helper, not a firing weapon.
      products.secondary =
        id === '<none>' || id === 'none' || id === 'virtualscanner' || !id ? '' : 'gun:' + id
    }
    if (row.factoryplant !== undefined) products.discount = yes(row.factoryplant)
    for (const [key, attr] of Object.entries({
      infantrycostbonus: 'infantryCostBonus',
      unitscostbonus: 'vehicleCostBonus',
      aircraftcostbonus: 'aircraftCostBonus',
      buildingscostbonus: 'structureCostBonus',
      defensescostbonus: 'defenseCostBonus',
    })) {
      const bonus = Math.round(Number(row[key]) * 1000000)
      if (Number.isSafeInteger(bonus) && bonus >= 0)
        products[attr] = bounded(id, attr, bonus, 0, 100000000)
    }
    if (row.infantrygainselfheal !== undefined) products.hospital = Number(row.infantrygainselfheal) > 0
    if (row.unitsgainselfheal !== undefined) products.workshop = Number(row.unitsgainselfheal) > 0
    if (Object.keys(units).length || (motion.nativeSpeed !== undefined && !Object.keys(gun).length))
      edits.push({ id, table: 'units', value: units, ...motion })
    if (Object.keys(products).length) edits.push({ id, table: 'products', value: products })
  }
  for (const [id, list] of veterans)
    edits.push({ table: 'products', id, value: { veteranCountries: [...list] } })
  for (const [key, line] of Object.entries(ini.get('rts.rules') ?? {})) {
    const rule: unknown = JSON.parse(line)
    canonical(rule)
    check(record(rule) && record(rule.value), 'BAD_MAP_RULE ' + key)
    const table = String(rule.table)
    check(
      [
        'units',
        'products',
        'settings',
        'weapons',
        'sides',
        'match',
        'warheads',
        'projectiles',
        'rotation',
      ].includes(table),
      'INVALID_MAP_TABLE ' + key,
    )
    const edit: MapRule = { table, value: rule.value as Fields }
    if (rule.nativeSpeed !== undefined) {
      check(
        (table === 'units' || table === 'weapons') && rule.instance === undefined,
        'BAD_NATIVE_SPEED ' + key,
      )
      edit.nativeSpeed = integer(rule.nativeSpeed, 'nativeSpeed', 0, 100)
    }
    if (rule.when !== undefined) edit.when = identifier(rule.when)
    if (rule.instance !== undefined) {
      check(
        ['units', 'products'].includes(table) && /^[a-z0-9_-]{1,48}$/.test(String(rule.instance)),
        'BAD_INSTANCE ' + key,
      )
      edit.instance = String(rule.instance)
    } else if (table !== 'match') edit.id = identifier(rule.id)
    edits.push(edit)
  }
  return edits
}
