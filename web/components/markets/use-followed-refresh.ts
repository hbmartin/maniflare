import { useEffect } from 'react'

import { useEvent } from 'client-common/hooks/use-event'
import { usePersistentInMemoryState } from 'client-common/hooks/use-persistent-in-memory-state'
import { api } from 'web/lib/api/api'

export type FollowedView = 'following' | 'followed'
type Basis = Partial<Record<FollowedView, string>>
const NO_BASIS: Basis = {}

// Following and Followed topics don't refresh on a timer: only New does (see
// isLiveBrowseView), because a refresh starts a list again from the top and
// loses the reader's place. They start again when they're shown and what they
// list has changed: the member's Topics for Followed topics, or the markets
// they follow for Following (following a market, and trading, commenting or
// answering on it, on any device).
export function useFollowedRefresh(props: {
  persistPrefix: string
  memberId: string
  view: FollowedView | undefined
  visible: boolean
  ready: boolean
  refresh: () => boolean
}) {
  const { persistPrefix, memberId, view, visible, ready } = props
  // What each list was loaded from. Kept with the results, so coming Back to
  // an unchanged list keeps it, and the reader's place in it.
  const [loaded, setLoaded] = usePersistentInMemoryState<Basis>(
    NO_BASIS,
    `${persistPrefix}-followed-basis`
  )
  const compare = useEvent((view: FollowedView, basis: string) => {
    const previous = loaded[view]
    if (previous === basis) return
    // The first check records what the list was just loaded from. A refresh
    // the list can't take yet (a hidden tab) is checked again on return.
    if (previous === undefined || props.refresh()) setLoaded((old) => ({ ...old, [view]: basis }))
  })
  useEffect(() => {
    if (!view || !visible || !ready) return
    let current = true
    const basis =
      view === 'following'
        ? // The count and the newest follow change with every follow added or
          // removed.
          api('get-watched-markets', { userId: memberId, limit: 1 }, { cache: 'no-store' }).then(
            ({ contracts, totalCount }) => `${totalCount} ${contracts[0]?.id ?? ''}`
          )
        : api('get-my-group-roles', {}, { cache: 'no-store' }).then((memberships) =>
            JSON.stringify(memberships.map(({ groupId }) => groupId).sort())
          )
    basis
      .then((key) => {
        if (current) compare(view, key)
      })
      .catch((error: unknown) => {
        if (current) console.error('Could not check what the list follows', error)
      })
    return () => {
      current = false
    }
  }, [view, memberId, visible, ready, compare])
}
