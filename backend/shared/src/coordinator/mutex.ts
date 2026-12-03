/**
 * Runs one function at a time, in the order they arrive. A caller that waits
 * longer than its timeout gives up with `onTimeout()`'s error, and its
 * function never runs.
 */
export class Mutex {
  private tail: Promise<void> = Promise.resolve()
  private waiting = 0

  /** Callers queued or running. */
  get size() {
    return this.waiting
  }

  run<T>(
    fn: () => Promise<T>,
    opts: { timeoutMs: number; onTimeout: () => Error }
  ): Promise<T> {
    const previous = this.tail
    let release!: () => void
    this.tail = new Promise<void>((resolve) => (release = resolve))
    this.waiting++
    const done = () => {
      this.waiting--
      release()
    }

    return new Promise<T>((resolve, reject) => {
      let timedOut = false
      const timer = setTimeout(() => {
        timedOut = true
        reject(opts.onTimeout())
      }, opts.timeoutMs)
      void previous.then(async () => {
        clearTimeout(timer)
        if (timedOut) return done()
        try {
          resolve(await fn())
        } catch (e) {
          reject(e)
        } finally {
          done()
        }
      })
    })
  }
}
