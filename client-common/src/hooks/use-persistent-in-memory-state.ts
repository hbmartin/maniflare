import { PersistentBackend, usePersistentState } from 'client-common/hooks/use-persistent-state'

// Values themselves, not JSON: nothing is stringified on set or parsed on
// read. So state from these hooks must never be changed in place.
const store: Record<string, unknown> = {}
const hasOwn = (key: string) => Object.prototype.hasOwnProperty.call(store, key)

const memoryBackend: PersistentBackend = {
  read: (key) => (hasOwn(key) ? { value: store[key] } : undefined),
  write: (key, value) => {
    if (value === undefined) delete store[key]
    else store[key] = value
  },
}

// On the server this module lives across requests, so it's never read there.
const isBrowser = typeof window !== 'undefined'

// The store, keeping the newest of the values set under a key, by `isOlder`:
// one older than what it holds isn't kept, and a mount whose own value is
// newer than the one kept starts from its own. Nothing (null or undefined) is
// neither older nor newer.
const newestBackend = <T>(
  isOlder: (value: T, than: T) => boolean,
  initialValue: T
): PersistentBackend => {
  const older = (value: unknown, than: unknown) =>
    value != null && than != null && isOlder(value as T, than as T)
  return {
    read: (key) => {
      const stored = memoryBackend.read(key)
      return stored && older(stored.value, initialValue) ? undefined : stored
    },
    write: (key, value) => {
      const stored = memoryBackend.read(key)
      if (stored && older(value, stored.value)) return
      memoryBackend.write(key, value)
    },
  }
}

/**
 * Like useState, but a later mount with the same key, during this page
 * session, starts from the last value set: navigating back shows the page as
 * it was. Each component keeps its own copy. With `isOlder`, the store keeps
 * the newest value set instead, as components that read the same thing at
 * different times would otherwise leave it the one that landed last.
 */
export const usePersistentInMemoryState = <T>(
  initialValue: T,
  key: string,
  isOlder?: (value: T, than: T) => boolean
) => {
  const backend = isOlder ? newestBackend(isOlder, initialValue) : memoryBackend
  const [state, setState] = usePersistentState(initialValue, key, backend, isBrowser)
  return [state, setState] as const
}
