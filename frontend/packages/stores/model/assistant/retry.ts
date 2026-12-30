/** The pauses between tries, in ms: the first comes soon, the last one repeats. */
const pauses = [500, 1000, 2000, 4000, 8000, 15_000, 30_000]

/** Tries something again after a growing pause, or at once when there is a reason to. */
export class Retry {
  private tries = 0
  private waiting: { run: () => void; timer: ReturnType<typeof setTimeout> } | null = null

  later(run: () => void) {
    this.cancel()
    const pause = pauses[Math.min(this.tries, pauses.length - 1)]!
    this.tries += 1
    this.waiting = { run, timer: setTimeout(() => this.runWaiting(), pause) }
  }
  /** Does what waits, if anything does. What has failed before tells nothing any more: the pauses begin anew. */
  now() {
    this.tries = 0
    this.runWaiting()
  }
  private runWaiting() {
    const { waiting } = this
    this.cancel()
    waiting?.run()
  }
  /** It worked: the next failure begins with the first pause. */
  worked() {
    this.tries = 0
  }
  cancel() {
    if (this.waiting) clearTimeout(this.waiting.timer)
    this.waiting = null
  }
}
