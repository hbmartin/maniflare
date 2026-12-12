import { usePersistentState } from 'client-common/hooks/use-persistent-state'
import { useIsHydrated } from 'web/hooks/use-is-client'
import { persistentLocalBackend } from 'web/lib/util/persistent-local'

export {
  getPersistentLocalState,
  removePersistentLocalState,
  setPersistentLocalState,
} from 'web/lib/util/persistent-local'

/**
 * Like useState, but kept in localStorage: a later mount with the same key,
 * in this tab or a later visit, starts from the last value set. Each
 * component keeps its own copy.
 *
 * The server can't see localStorage, so while hydrating this shows
 * `initialValue` with `ready` false. The stored value and `ready: true` then
 * arrive in the same render. Components mounted later get both at once.
 */
export const usePersistentLocalState = <T>(initialValue: T, key: string) =>
  usePersistentState(initialValue, key, persistentLocalBackend, useIsHydrated())
