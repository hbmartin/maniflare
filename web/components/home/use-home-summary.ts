import { useEffect, useRef, useState } from 'react'

import { usePersistentInMemoryState } from 'client-common/hooks/use-persistent-in-memory-state'
import type { HomeSummary } from 'common/home'
import type { User } from 'common/user'
import { usePageShownCount } from 'web/hooks/use-page-visible'
import { api } from 'web/lib/api/api'
import { useMemberTimezone } from 'web/lib/member-timezone'

/**
 * Your line's figures: the ones read since Home mounted, else the server's
 * render, else the last ones this page session read. They're read again when
 * the balance changes (a bet, a payout) and when the page is shown again.
 * Coming back to Home renders fresh figures, which beat the stored ones.
 */
export function useHomeSummary(user: User, rendered: HomeSummary | undefined) {
  const timeZone = useMemberTimezone()
  const shown = usePageShownCount()
  const [fetched, setFetched] = useState<HomeSummary>()
  const [stored, setStored] = usePersistentInMemoryState<HomeSummary | undefined>(
    undefined,
    'home-summary-' + user.id
  )
  // For a later Home the server couldn't render figures for.
  useEffect(() => {
    if (rendered) setStored(rendered)
  }, [rendered, setStored])
  const { id, balance } = user
  // The page rendered with the figures: read them again only once something
  // changes.
  const renderedFresh = useRef(rendered !== undefined)
  useEffect(() => {
    if (renderedFresh.current) {
      renderedFresh.current = false
      return
    }
    let current = true
    api('home-summary', { timeZone }).then(
      (data) => {
        if (!current) return
        setFetched(data)
        setStored(data)
      },
      (error) => console.error('Could not load your net worth', error)
    )
    return () => {
      current = false
    }
  }, [id, balance, timeZone, shown, setStored])
  return fetched ?? rendered ?? stored
}
