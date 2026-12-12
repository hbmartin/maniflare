import { useRef, useState } from 'react'
import { useEvent } from 'client-common/hooks/use-event'
import { useSafeLayoutEffect } from 'client-common/hooks/use-safe-layout-effect'

/** Where a persistent hook keeps its values between mounts. */
export type PersistentBackend = {
  /** What's stored under `key`, or undefined when nothing is. */
  read: (key: string) => { value: unknown } | undefined
  /** Stores `value` under `key`. Undefined removes it. */
  write: (key: string, value: unknown) => void
}

export function isFunction<T>(
  value: T | ((prevState: T) => T)
): value is (prevState: T) => T {
  return typeof value === 'function'
}

type Entry<T> = { key: string; value: T; loaded: boolean }

/**
 * State this component keeps under `key` in `backend`, so a later mount with
 * the same key starts from it. Each component has its own copy: one doesn't
 * see another's changes until it mounts again.
 *
 * `canRead` says whether the backend may be read yet: not while hydrating, if
 * the server can't know what's stored. Once it can, the stored value shows in
 * the same render as `loaded` turning true.
 *
 * The setter has a stable identity, works out the next value outside React
 * (so an updater runs once and can't be replayed), and writes it to the
 * backend straight away. Setting the value this component already has
 * doesn't render again, but is still written: another component or tab may
 * have written something else since, and the latest set must win. Once the
 * component unmounts, setting does nothing, so a request that lands late
 * can't overwrite what a newer mount has saved.
 */
export function usePersistentState<T>(
  initialValue: T,
  key: string,
  backend: PersistentBackend,
  canRead: boolean
) {
  const load = (): Entry<T> => {
    const stored = canRead ? backend.read(key) : undefined
    return {
      key,
      value: stored ? (stored.value as T) : initialValue,
      loaded: canRead,
    }
  }
  const [entry, setEntry] = useState(load)

  // A new key, or the first render that may read: load it now, during this
  // render, rather than showing the old value for a render first.
  let current = entry
  if (entry.key !== key || (canRead && !entry.loaded)) {
    current = load()
    setEntry(current)
  }

  // A value set but not rendered yet, so calls in a row build on each other.
  const unrendered = useRef<{ key: string; value: T }>(undefined)
  useSafeLayoutEffect(() => {
    const set = unrendered.current
    if (set && (set.key !== entry.key || Object.is(set.value, entry.value)))
      unrendered.current = undefined
  })

  // Reset on mount, so Strict Mode's second mount can set again.
  const unmounted = useRef(false)
  useSafeLayoutEffect(() => {
    unmounted.current = false
    return () => {
      unmounted.current = true
    }
  }, [])

  const setValue = useEvent((next: T | ((prevState: T) => T)) => {
    if (unmounted.current) return
    const set = unrendered.current
    const prev =
      set && set.key === key
        ? set.value
        : current.loaded
        ? current.value
        : readOr(backend, key, current.value)
    const value = isFunction(next) ? next(prev) : next
    backend.write(key, value)
    if (Object.is(value, prev)) return
    unrendered.current = { key, value }
    setEntry({ key, value, loaded: true })
  })

  return [current.value, setValue, current.loaded] as const
}

// Before the first read (a value set while hydrating), what's stored is
// what an update builds on.
function readOr<T>(backend: PersistentBackend, key: string, fallback: T) {
  const stored = backend.read(key)
  return stored ? (stored.value as T) : fallback
}
