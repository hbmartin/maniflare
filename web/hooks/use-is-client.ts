import { useSyncExternalStore } from 'react'

const neverChanges = () => () => {}

/**
 * False on the server and while hydrating, true from then on: content that
 * only the browser can render waits for this. After hydration React renders
 * again with true; components mounted later get true on their first render.
 */
export const useIsHydrated = () =>
  useSyncExternalStore(
    neverChanges,
    () => true,
    () => false
  )

export const useIsClient = useIsHydrated
