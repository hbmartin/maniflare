import {
  PersistentBackend,
  usePersistentState,
} from 'client-common/hooks/use-persistent-state'

export { isFunction } from 'client-common/hooks/use-persistent-state'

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

/**
 * Like useState, but a later mount with the same key, during this page
 * session, starts from the last value set: navigating back shows the page as
 * it was. Each component keeps its own copy.
 */
export const usePersistentInMemoryState = <T>(initialValue: T, key: string) => {
  const [state, setState] = usePersistentState(
    initialValue,
    key,
    memoryBackend,
    isBrowser
  )
  return [state, setState] as const
}

export const removePersistentInMemoryState = (key: string) => {
  delete store[key]
}
