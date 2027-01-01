import {
  Connection,
  spectatorLimit,
  type SeatSettings,
  modRef,
  missingMods,
  type Chat,
  type CompetitionBot,
  type Credentials,
  type CreateRoom,
  type LobbyMessage,
  type ModRef,
  type Room,
  type ServerMessage,
  type Start,
} from '@ra2remake/client/index.js'
import { check } from '@ra2remake/engine/packages/contracts/data.js'
import { balanced } from '@ra2remake/engine/apps/lobby.js'
import { defaultPlan, type Catalog } from '@ra2remake/engine/apps/mods.js'
import type { Pack } from '@ra2remake/engine/packages/content/index.js'
import type { Entry } from './bridge.js'

function sharedUserMap(entry: Entry) {
  return (
    entry.sourcePack === 'user' && entry.userMap === true && /^[a-f0-9]{64}$/.test(entry.checksum ?? '')
  )
}
export function networkMap(entry: Entry, enabled: readonly string[]) {
  if (entry.lobby?.requires?.some((id) => !enabled.includes(id))) return false
  return (
    sharedUserMap(entry) ||
    (entry.sourcePack !== 'user' &&
      [entry.sourcePack, ...(entry.additionalProviders ?? [])].some((id) => id && enabled.includes(id)))
  )
}

// All non-visual room state belongs to the view. Any front end can use
// the same compatibility decisions and bind a seat to its own renderer.
export class OnlineLobby {
  readonly connection = new Connection((message) => this.update(message))
  readonly maps = new Map<string, Entry>()
  readonly shared = new Set<string>()
  welcome: Extract<ServerMessage, { type: 'welcome' }> | undefined
  directory: CompetitionBot[] = []
  refreshBots() {
    if (this.room && this.host && this.room.phase === 'lobby') {
      this.directory = []
      this.connection.send({ type: 'catalog', room: this.room.id, revision: this.room.revision })
    }
  }
  rooms: Room[] = []
  room: Room | undefined
  messages: Chat[] = []
  gallery: Extract<ServerMessage, { type: 'public' }> | undefined
  history: Extract<ServerMessage, { type: 'history' }>['entries'] | undefined
  constructor(
    readonly mods: ModRef[],
    entries: Entry[],
    private readonly changed: (m: LobbyMessage) => void,
  ) {
    for (const entry of entries)
      if (sharedUserMap(entry) || (entry.sourcePack && entry.sourcePack !== 'user'))
        this.maps.set(entry.hash, entry)
  }
  get user() {
    return this.welcome?.user
  }
  get host() {
    return !!this.user && this.room?.host === this.user
  }
  get own() {
    return this.room?.seats.find((s) => s.user && s.user === this.user)
  }
  get watching() {
    return !!this.room?.audience.some((s) => s.user === this.user)
  }
  canWatch(room: Room) {
    return (
      room.policies.spectators !== 'off' &&
      room.audience.length < spectatorLimit &&
      !room.seats.some((s) => s.user && s.user === this.user) &&
      room.phase !== 'ended'
    )
  }
  prepare(ready: boolean) {
    if (this.room) this.connection.send({ type: 'prepare', ready, revision: this.room.revision })
  }
  confirm(accept: boolean) {
    if (this.room) this.connection.send({ type: 'confirm', accept, revision: this.room.revision })
  }
  customize(seat: number, settings: Partial<SeatSettings>) {
    this.connection.send({ type: 'customize', seat, settings })
  }
  configure(room: CreateRoom) {
    if (this.room) this.connection.send({ type: 'configure', room, revision: this.room.revision })
  }
  search(query: string, offset = 0) {
    this.connection.send({ type: 'search', query, offset })
  }
  get minimumPlayers() {
    return Math.max(2, this.maps.get(this.room?.launch.map.hash ?? '')?.lobby?.minPlayers ?? 1)
  }
  get canStart() {
    return (
      this.host &&
      this.room?.phase === 'lobby' &&
      this.room.seats.filter((s) => s.bot || s.user).length >= this.minimumPlayers &&
      balanced(
        this.maps.get(this.room.launch.map.hash)?.lobby,
        this.room.seats.filter((s) => s.bot || s.user).map((s) => s.player),
      ) &&
      this.room.seats.every((s) => !s.user || (s.connected && s.ready))
    )
  }
  connect(address: string, user: string, imports: readonly Pack[] = [], credentials: Credentials = {}) {
    this.reset()
    // An imported declarative MOD can only match a package already on the server.
    // Only its ID, version and digest cross the wire.
    const mods = [...this.mods, ...imports.map((pack) => modRef(pack))]
    this.connection.connect(address, user, { mods, maps: [...this.maps.keys()], ...credentials })
  }
  close() {
    this.connection.close()
    this.reset()
  }
  private reset() {
    this.directory = []
    this.welcome = undefined
    this.room = undefined
    this.rooms = []
    this.messages = []
    this.gallery = undefined
    this.history = undefined
    this.shared.clear()
  }
  private update(message: LobbyMessage) {
    switch (message.type) {
      case 'welcome':
        this.welcome = message
        for (const map of message.maps) this.shared.add(map)
        break
      case 'rooms':
        this.rooms = message.rooms
        break
      case 'catalog':
        if (this.room?.id !== message.room || this.room.revision !== message.revision) return
        this.directory = message.bots
        break
      case 'room': {
        if (this.room?.id !== message.room.id) this.messages = []
        const changed = this.room?.id !== message.room.id || this.room?.revision !== message.room.revision
        this.room = message.room
        const owner = this.welcome?.extensions?.provider
        if (changed) {
          this.directory = []
          if (
            owner &&
            this.room.launch.enabled.includes(owner) &&
            this.room.restored === undefined &&
            !this.maps.get(this.room.launch.map.hash)?.lobby?.disableBots
          )
            this.refreshBots()
        }
        this.gallery = undefined
        this.history = undefined
        break
      }
      case 'chat':
        this.messages.push({ user: message.user, text: message.text, time: message.time })
        if (this.messages.length > 100) this.messages.shift()
        break
      case 'public':
        this.history = undefined
        this.gallery = message
        break
      case 'history':
        this.gallery = undefined
        this.history = message.entries
        break
      case 'left':
        this.room = undefined
        this.messages = []
        this.gallery = undefined
        this.history = undefined
        break
      case 'disconnect':
        this.reset()
        break
    }
    this.changed(message)
  }
  missing(room: Room) {
    return missingMods(room.mods, this.welcome?.mods ?? [])
  }
  seats(room: Room) {
    return room.seats.filter(
      (s) =>
        !s.closed &&
        !s.bot &&
        !s.connected &&
        (!s.user || s.user === this.user) &&
        (room.phase === 'lobby' || (room.phase === 'paused' && s.user === this.user)),
    )
  }
  create(room: CreateRoom) {
    const missing = room.enabled.filter((id) => !this.welcome?.mods.some((m) => m.id === id))
    if (missing.length) {
      this.changed({ type: 'error', code: 'MISSING_MODS', missing })
      return
    }
    if (!this.shared.has(room.map)) {
      this.changed({ type: 'error', code: 'MISSING_MAP' })
      return
    }
    this.connection.send({ type: 'create', room })
  }
  browse() {
    this.gallery = undefined
    this.history = undefined
    this.connection.send({ type: 'rooms' })
  }
  join(room: Room, seat: number) {
    this.connection.send({ type: 'join', room: room.id, seat })
  }
  chat(text: string) {
    if (text.trim()) this.connection.send({ type: 'chat', text: text.trim() })
  }
  selection(start: Start, list: Catalog) {
    const { launch } = start.room
    const entry = this.maps.get(launch.map.hash)
    check(entry && this.shared.has(entry.hash) && networkMap(entry, launch.enabled), 'MISSING_MAP')
    const plan = defaultPlan(list, { order: launch.enabled, enabled: launch.enabled })
    check(
      plan.enabled.join() === launch.enabled.join() && !this.missing(start.room).length,
      'MISSING_MODS',
    )
    return {
      entry,
      plan,
      colors: launch.colors.slice(),
      params: new URLSearchParams({ ...launch.options, map: entry.hash }),
    }
  }
}
