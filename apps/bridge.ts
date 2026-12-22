import type { Point } from '@ra2remake/engine/modules/tactics/api.js'
export * from '@ra2remake/engine/apps/bridge.js'
import type { Pack } from '@ra2remake/engine/packages/content/index.js'
import type { LocalNames, MapObject } from '@ra2remake/engine/apps/bridge.js'
export type Frame = [number, number, number, number, number, string, number, number?, number?]
// Clip names are opaque keys in the resolved local media stack. Neither
// disk paths nor the audio archive are sent to the presentation client.
export interface SoundGroup {
  clips: string[]
  volume: number
  limit: number
  pitch?: [number, number]
  variation?: number
  range?: number
  delayMs?: [number, number]
  loop?: boolean
  attack?: number
  decay?: number
  interrupt?: boolean
}
export interface UnitBriefing {
  speaker: 'allies' | 'soviet'
  topic: string
  clip: string
  unit?: string
}
export interface SoundCatalog {
  briefings: UnitBriefing[]
  groups: Record<string, SoundGroup>
  eva: Record<string, Record<string, string>>
  globals: Record<string, string>
}
// Time is measured in simulation ticks, sampled at display refresh rate.
export interface Animation {
  smudge?: { crater: boolean; scorch: boolean; large: boolean; force: boolean }
  rate: number
  loop: number
  end: number
  repeats: number
  lastTick?: number
  delay?: number
  reverse?: boolean
  powered?: boolean
  poweredLight?: boolean
  garrisoned?: boolean
  sort?: number
  report?: string
}
export interface ActorStyle {
  abilityKey?: string
  turret?: {
    x: number
    y: number
    offset: number
    barrel: number
    frames: [number, number, number]
    variants: Record<string, number>
    chargeFrames?: number
  }
  voxel?: boolean
  extraLight?: number
  spinning?: boolean
  walkRate?: number
  idleRate?: number
  embeddedShadow?: boolean
  nonHuman?: boolean
  deathByDeployment?: boolean
  prone?: boolean
  naval?: boolean
  windows?: Point[]
  bounds?: { left: number; top: number; right: number; bottom: number }
  layerOrder?: string[]
  hiddenDamaged?: string[]
  delayedFire?: boolean
  lift?: number
  turn?: number
  steady?: boolean

  captureEva?: string
  sounds: Record<string, string>
  explosions: string[]
  fireOffsets: Point[]
  mounts: Record<string, [number, number, number]>
  muzzleShift?: Point
  secondary: string[]
}
export interface TraceStyle {
  report?: string[]
  impactReport?: string
  splashReport?: string
  splash?: string
  flash?: string[]
  occupiedFlash?: string
  infDeath?: number
  houseColor?: boolean
  targetColorAdd?: number
  bigLaser?: boolean
  noImpact?: boolean
  bright?: boolean
  torpedo?: boolean
  invisible?: boolean
  path?:
    | 'strike'
    | 'rocket'
    | 'hornet'
    | 'osprey'
    | 'sonic'
    | 'gas'
    | 'jump'
    | 'grapple'
    | 'disc'
    | 'pulse'
    | 'radiation'
  smoke?: string
  targetFlash?: string
  homing?: boolean

  scorch?: boolean
  crater?: number
  magnetic?: 'tractor' | 'shake'

  beam?: 'bolt' | 'light' | 'wave' | 'psi'
  color?: string
  duration?: number
  projectile?: string
  trail?: string
  arc?: number
  /** Model angles in quarter turns. The missile mesh is pivoted at its exhaust. */
  tilt?: { steps: number; pause: number; initial: number; final: number; body: number }
  impact?: string
}
export interface TextureIndex {
  /** Packed RGB by resolved terrain frame (including TMP variant). */
  radar?: Record<string, number>
  animations?: Record<string, Animation>
  sounds?: SoundCatalog
  actors?: Record<string, ActorStyle>
  traces?: Record<string, TraceStyle>
  /** Unit palette indices 16..31, keyed by the existing lobby swatch. */
  remaps?: Record<string, number[]>
  colors: Record<string, number[]>
  frames: Record<string, Frame>
  sequences: Record<string, string[]>
  warnings: string[]
}

export interface Preview {
  lighting: MapLighting
  expansionContent?: { terrain: boolean; actors: boolean }
  markers: Point[]
  aspect: number
  width: number
  height: number
  rgb: string
}
export type MediaKind = 'art' | 'sound' | 'music'
export interface MissingMedia {
  mod: string
  category: MediaKind
  count: number
  files: string[]
  fallback: number
  destination: string
}
export interface BattleCatalog {
  networkMods?: import('@ra2remake/engine/apps/network.js').ModRef[]
  bots?: import('@ra2remake/engine/apps/bridge.js').BotType[]
  missingMods?: string[]
  unavailable?: Record<string, string[]>
  unitNames?: Record<'ra2' | 'yr', Record<string, LocalNames & { source: string }>>
  available: boolean
  warnings: string[]
  media: MissingMedia[]
  modeLayers?: Pack[]
  packs: Pack[]
  countries: { ra2: Record<string, string>; yr: Record<string, string> }
  // Supported panels and soundtrack names, by logical mod. No file paths.
  panels: Record<string, string[]>
  tracks: Record<string, string[]>
}
// A single decoder for the browser, replay loader and headless match host.
export interface Ambience extends Point {
  clip: string
}
export interface MapCue {
  kind: 'sound' | 'cheer'
  clip: string
  min: number
  max: number
  repeat: boolean
}
export interface Decor extends Point {
  name: string
  frame: number
}
export type DayPeriod = 'dawn' | 'day' | 'dusk' | 'night'
export interface MapLighting {
  period: DayPeriod
  // Only present for a map that actually supplies a clock time.
  clock?: string
  ambient: number
  ground: number
  level: number
  red: number
  green: number
  blue: number
}
export interface Landscape {
  lighting: MapLighting
  theater: string
  width: number
  height: number
  bounds: number[]
  // [rx,ry,altitude,tile ID,subtile] for each cell, in paint order
  surface: number[]
  decorations: Decor[]
  border: MapObject[]
  ambience: Ambience[]
  cues?: MapCue[]
}
