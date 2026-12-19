import type { LocalMatch } from '@ra2remake/engine/apps/local-match.js'
import type { PlayerIntent } from '@ra2remake/engine/packages/contracts/protocol.js'
export type MatchPort = Pick<LocalMatch, 'observe' | 'send'>
// Bind an authorized seat. Re-resolve the output after replay seek.
export function seatView(port: MatchPort, player: number) {
  return Object.freeze({
    query: () => port.observe(player).query(),
    subscribe: (...args: Parameters<ReturnType<MatchPort['observe']>['subscribe']>) =>
      port.observe(player).subscribe(...args),
    send: (intent: PlayerIntent) => port.send(player, intent),
  })
}
