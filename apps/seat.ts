import type { LocalMatch } from '@ra2remake/engine/apps/local-match.js'
import type { PlayerIntent } from '@ra2remake/engine/packages/contracts/protocol.js'
export { defeatViews } from '@ra2remake/engine/apps/network.js'
export type MatchPort = Pick<LocalMatch, 'observe' | 'send'>
// Bind an authorized seat. Re-resolve the output after replay seek.
export function seatView(
  port: MatchPort & Partial<Pick<LocalMatch, 'overview'>>,
  player: number,
  inspect = false,
) {
  const observe = () => (player === 0 && port.overview ? port.overview() : port.observe(player, inspect))
  return Object.freeze({
    query: () => observe().query(),
    subscribe: (...args: Parameters<ReturnType<MatchPort['observe']>['subscribe']>) =>
      observe().subscribe(...args),
    send: (intent: PlayerIntent) => !inspect && player !== 0 && port.send(player, intent),
  })
}
