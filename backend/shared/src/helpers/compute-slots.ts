// Bounds how many costly computations an isolate runs at once. A slot is
// normally freed by the release function it comes with, in a finally. A
// disconnected Worker request may be cancelled before its finally runs, so the
// slot is also freed when its request's signal aborts. A request can end with
// neither (the runtime kills it at the CPU limit, or its signal never aborts),
// so a slot held for staleMs counts as free too. Make staleMs longer than any
// request can run: a computation still running then loses its slot.
export const createComputeSlots = (props: { max: number; staleMs: number }) => {
  const { max, staleMs } = props
  const slots = new Map<
    symbol,
    { owner?: string; startedAt: number; release: () => void }
  >()

  /** Takes a slot unless the isolate or the owner is already at its limit. */
  const tryAcquire = (signal: AbortSignal, owner?: string) => {
    signal.throwIfAborted()
    const now = Date.now()
    for (const { startedAt, release } of [...slots.values()])
      if (now - startedAt >= staleMs) release()
    if (slots.size >= max) return undefined
    if (
      owner !== undefined &&
      [...slots.values()].some((slot) => slot.owner === owner)
    )
      return undefined

    const slot = Symbol()
    const release = () => {
      if (slots.delete(slot)) signal.removeEventListener('abort', release)
    }
    slots.set(slot, { owner, startedAt: now, release })
    signal.addEventListener('abort', release, { once: true })
    return release
  }

  return { tryAcquire }
}
