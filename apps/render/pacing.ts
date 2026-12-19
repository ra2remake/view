// The host owns wall time. The simulation is called only for complete,
// consecutive ticks. A slow tick never feeds a larger, unbounded batch
// straight into the next render. Interpolation stops at the latest sample.
export class FrameClock {
  private budget = 0
  constructor(private readonly now: () => number) {}
  reset() {
    this.budget = 0
  }
  get fraction() {
    return Math.min(1, this.budget)
  }
  get pending() {
    return Math.floor(this.budget)
  }
  advance(elapsedMs: number, rate: number, step: () => boolean | void) {
    // Allow one extra, bounded recovery step if a previous frame left
    // multiple ticks pending. This keeps ordinary 24–30 ms frames at
    // the requested rate without a long stall consuming the next frame.
    const recovering = this.pending >= 2
    const earned = (Math.max(0, Math.min(elapsedMs, 180)) * rate) / 1000
    // Keep up to one suspension interval of real-time debt. The extra tick
    // preserves the interpolation remainder at the normal clamp boundary.
    this.budget = Math.min(this.budget + earned, 1 + 0.18 * rate)
    if (this.budget < 1) return 0
    const start = this.now()
    const batch = Math.ceil(rate / 60) + (recovering ? 1 : 0)
    let steps = 0
    while (this.budget >= 1) {
      this.budget--
      steps++
      if (step() === false) {
        this.reset()
        break
      }
      if (this.budget < 1) break
      const work = this.now() - start
      if (work >= 20 || (steps >= batch && work >= 11)) break
    }
    return steps
  }
}
