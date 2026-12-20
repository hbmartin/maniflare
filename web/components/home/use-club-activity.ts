import { useEffect, useRef, useState } from 'react'

import { useApiSubscription } from 'client-common/hooks/use-api-subscription'
import { useSafeLayoutEffect } from 'client-common/hooks/use-safe-layout-effect'
import type { APIResponse } from 'common/api/schema'
import { useIsPageVisible, usePageShownCount } from 'web/hooks/use-page-visible'
import { usePrivateUser } from 'web/hooks/use-user'
import { api } from 'web/lib/api/api'
import { createActivityRefresher } from './activity-refresher'
import { latestActivityParams } from './latest-items'

type Activity = APIResponse<'get-site-activity'>
type Params = ReturnType<typeof latestActivityParams>
type Read = { after: Activity | undefined; data: Activity }

// Bets, comments, new markets and results: what Home's ticker and Latest in
// the club show. An updated market counts only when it resolved.
const TOPICS = [
  'global/new-bet',
  'global/new-comment',
  'global/new-contract',
  'global/updated-contract',
]
// A move reads this long after it, however many follow (activity-refresher).
const SETTLE_MS = 1500

/**
 * The Club's latest Activity on Home, for the ticker and Latest in the club
 * alike. The page renders with it, fresh on each visit and filtered for the
 * Member. It's read again once the Member's blocks have loaded (until then,
 * what the server left out stands), when the page is shown again, after the
 * socket reconnects, and a moment after moves.
 */
export function useClubActivity(rendered: Activity | undefined, enabled: boolean) {
  const privateUser = usePrivateUser()
  const shown = usePageShownCount()
  const visible = useIsPageVisible()
  // A read, and the page's activity it began under: a new visit's activity,
  // already filtered, replaces it until the next read, and a read begun
  // before the visit (still out as it came) never shows over it.
  const [read, setRead] = useState<Read>()
  const activity = read && read.after === rendered ? read.data : rendered
  const visit = useRef(rendered)
  useSafeLayoutEffect(() => {
    visit.current = rendered
  }, [rendered])
  const [refresher] = useState(() =>
    createActivityRefresher<Params, Read>({
      read: (params) => {
        const after = visit.current
        return api('get-site-activity', params).then((data) => ({ after, data }))
      },
      apply: setRead,
      onError: (error) => console.error('Could not load the club’s latest', error),
      settleMs: SETTLE_MS,
    })
  )
  const params = JSON.stringify(latestActivityParams(privateUser ?? undefined))
  // The server left out what the Member blocked: until the browser knows
  // their blocks too, nothing is read, so a move can't bring them back.
  const waitForBlocks = privateUser === undefined && activity !== undefined
  useEffect(() => {
    if (!enabled || waitForBlocks) return
    refresher.now(JSON.parse(params))
    return () => refresher.pause()
  }, [enabled, params, waitForBlocks, shown, refresher])
  useApiSubscription({
    topics: TOPICS,
    enabled: enabled && visible,
    onBroadcast: ({ topic, data }) => {
      if (topic === 'global/updated-contract' && !resolvedIn(data.contract)) return
      refresher.move()
    },
    // After a reconnect: whatever moved meanwhile.
    onAcknowledged: () => refresher.move(),
  })
  return activity
}

// Whether a market's update is its resolution, or its undoing.
const resolvedIn = (update: unknown) =>
  !!update &&
  typeof update === 'object' &&
  ('isResolved' in update || 'resolution' in update || 'resolutionTime' in update)
