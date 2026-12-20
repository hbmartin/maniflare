import { useEffect, useRef, useState } from 'react'

import { useApiSubscription } from 'client-common/hooks/use-api-subscription'
import { usePersistentInMemoryState } from 'client-common/hooks/use-persistent-in-memory-state'
import type { APIResponse } from 'common/api/schema'
import { useIsPageVisible, usePageShownCount } from 'web/hooks/use-page-visible'
import { usePrivateUser } from 'web/hooks/use-user'
import { api } from 'web/lib/api/api'
import { latestActivityParams } from './latest-items'

type Activity = APIResponse<'get-site-activity'>

// Bets, comments, new markets and results: what Home's ticker and Latest in
// the club show. An updated market counts only when it resolved.
const TOPICS = [
  'global/new-bet',
  'global/new-comment',
  'global/new-contract',
  'global/updated-contract',
]
// A burst of moves reads once, this long after the last.
const SETTLE_MS = 1500

/**
 * The Club's latest Activity on Home, for the ticker and Latest in the club
 * alike. The page renders with it. It's read again once the Member's blocks
 * have loaded (until then, what the server left out stands), when the page
 * is shown again, after the socket reconnects, and a moment after each move.
 */
export function useClubActivity(rendered: Activity | undefined, enabled: boolean) {
  const privateUser = usePrivateUser()
  const shown = usePageShownCount()
  const visible = useIsPageVisible()
  const [activity, setActivity] = usePersistentInMemoryState<Activity | undefined>(
    rendered,
    'home-club-latest'
  )
  // Bumped by each move and reconnect.
  const [moves, setMoves] = useState(0)
  const readAtMoves = useRef(moves)
  const params = JSON.stringify(latestActivityParams(privateUser ?? undefined))
  // The server left out what the Member blocked: until the browser knows
  // their blocks too, nothing is read, so a move can't bring them back.
  const waitForBlocks = privateUser === undefined && activity !== undefined
  useEffect(() => {
    if (!enabled || waitForBlocks) return
    let current = true
    const delay = moves !== readAtMoves.current ? SETTLE_MS : 0
    const timer = setTimeout(() => {
      readAtMoves.current = moves
      api('get-site-activity', JSON.parse(params)).then(
        (data) => {
          if (current) setActivity(data)
        },
        (error) => console.error('Could not load the club’s latest', error)
      )
    }, delay)
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [enabled, params, waitForBlocks, shown, moves, setActivity])
  useApiSubscription({
    topics: TOPICS,
    enabled: enabled && visible,
    onBroadcast: ({ topic, data }) => {
      if (topic === 'global/updated-contract' && !resolvedIn(data.contract)) return
      setMoves((m) => m + 1)
    },
    // After a reconnect: whatever moved meanwhile.
    onAcknowledged: () => setMoves((m) => m + 1),
  })
  return activity
}

// Whether a market's update is its resolution, or its undoing.
const resolvedIn = (update: unknown) =>
  !!update &&
  typeof update === 'object' &&
  ('isResolved' in update || 'resolution' in update || 'resolutionTime' in update)
