// A disconnected Worker request may be cancelled before its finally runs.
// Release its own slot on abort as well as on normal completion.
export const createComputeSlots = ({ max }: { max: number }) => {
  const slots = new Map<symbol, string | undefined>()

  /** Takes a slot unless the isolate or the owner is already at its limit. */
  const tryAcquire = (signal: AbortSignal, owner?: string) => {
    signal.throwIfAborted()
    if (slots.size >= max) return undefined
    if (owner !== undefined && [...slots.values()].includes(owner))
      return undefined

    const slot = Symbol()
    const release = () => {
      if (slots.delete(slot)) signal.removeEventListener('abort', release)
    }
    slots.set(slot, owner)
    signal.addEventListener('abort', release, { once: true })
    return release
  }

  return { tryAcquire }
}
