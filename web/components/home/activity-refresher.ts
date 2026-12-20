type Timer = ReturnType<typeof setTimeout>

/**
 * When Home's club activity is read again. A move (a bet, a comment, a new
 * market, a result) reads `settleMs` after the first one, however many follow
 * meanwhile, so steady activity still reads. A move during a read asks for
 * one more read after it. A new set of params reads at once, and an answer
 * for older params is dropped.
 */
export function createActivityRefresher<P, T>(deps: {
  read: (params: P) => Promise<T>
  apply: (data: T) => void
  onError: (error: unknown) => void
  settleMs: number
  setTimer?: (run: () => void, ms: number) => Timer
  clearTimer?: (timer: Timer) => void
}) {
  const setTimer = deps.setTimer ?? ((run, ms) => setTimeout(run, ms))
  const clearTimer = deps.clearTimer ?? ((timer) => clearTimeout(timer))
  let params: P | undefined
  let generation = 0
  let timer: Timer | undefined
  let reading = false
  let again = false

  const cancelTimer = () => {
    if (timer !== undefined) clearTimer(timer)
    timer = undefined
  }
  function schedule() {
    if (timer === undefined) timer = setTimer(run, deps.settleMs)
  }
  function run() {
    timer = undefined
    if (params === undefined) return
    const mine = ++generation
    reading = true
    again = false
    deps
      .read(params)
      .then(
        (data) => {
          if (mine === generation) deps.apply(data)
        },
        (error) => {
          if (mine === generation) deps.onError(error)
        }
      )
      .finally(() => {
        // A newer read, or a pause, took over.
        if (mine !== generation) return
        reading = false
        if (again) schedule()
      })
  }

  return {
    /** Something moved: read a moment from now, or after the read in flight. */
    move() {
      if (reading) again = true
      else if (params !== undefined) schedule()
    },
    /** Reads now, with these params from now on. */
    now(next: P) {
      params = next
      cancelTimer()
      run()
    },
    /** Reads nothing until `now` again, and drops any answer on its way. */
    pause() {
      params = undefined
      cancelTimer()
      generation++
      reading = false
      again = false
    },
  }
}
