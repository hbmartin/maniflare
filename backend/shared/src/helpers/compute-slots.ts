// Bounds how many costly computations an isolate runs at once. A slot is
// normally freed by the release function it comes with, in a finally. But the
// Workers runtime cancels a request whose client disconnects, and its finally
// never runs. So a slot held for staleMs counts as free: by then its request
// has either finished or been cancelled.
export const createComputeSlots = (props: { max: number; staleMs: number }) => {
  const { max, staleMs } = props
  const slots = new Map<symbol, { owner?: string; startedAt: number }>()

  /**
   * Takes a slot and returns the function that frees it, or undefined when
   * every slot is taken or `owner` already holds one.
   */
  const tryAcquire = (owner?: string) => {
    const now = Date.now()
    for (const [slot, { startedAt }] of slots)
      if (now - startedAt >= staleMs) slots.delete(slot)
    if (slots.size >= max) return undefined
    if (
      owner !== undefined &&
      [...slots.values()].some((slot) => slot.owner === owner)
    )
      return undefined
    const slot = Symbol()
    slots.set(slot, { owner, startedAt: now })
    return () => {
      slots.delete(slot)
    }
  }

  return { tryAcquire }
}
