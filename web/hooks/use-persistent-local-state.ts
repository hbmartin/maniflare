import { usePersistentState } from 'client-common/hooks/use-persistent-state'
import { useIsHydrated } from 'web/hooks/use-is-client'
import {
  immediateLocalBackend,
  persistentLocalBackend,
} from 'web/lib/util/persistent-local'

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
 * Use immediate writes for preferences selected in multiple tabs.
 */
export const usePersistentLocalState = <T>(
  initialValue: T,
  key: string,
  options?: { immediate?: boolean }
) =>
  usePersistentState(
    initialValue,
    key,
    options?.immediate ? immediateLocalBackend : persistentLocalBackend,
    useIsHydrated()
  )
