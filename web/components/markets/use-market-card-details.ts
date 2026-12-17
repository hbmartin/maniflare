import { chunk } from 'lodash'
import { useEffect, useState } from 'react'

import type { MarketRowDetails } from 'common/api/market-row'
import { MARKET_LIST_PAGE_SIZE } from 'common/api/market-search-types'
import { api } from 'web/lib/api/api'

const NO_DETAILS = new Map<string, MarketRowDetails>()

/**
 * What the cards of a list show beyond each market (MarketRowDetails): its
 * comments, latest bettors, the Member's Position and, resolved, the
 * biggest winner. Read once per market, a page of markets at a time, as
 * the list grows. Home's list keeps its rows live instead
 * (useMarketRowSnapshots).
 */
export function useMarketCardDetails(ids: string[] | undefined) {
  const [details, setDetails] = useState(NO_DETAILS)
  const key = ids?.join(',') ?? ''
  useEffect(() => {
    const missing = key ? key.split(',').filter((id) => !details.has(id)) : []
    if (!missing.length) return
    let current = true
    for (const batch of chunk(missing, MARKET_LIST_PAGE_SIZE)) {
      api('market-row-snapshots', { ids: batch }).then(
        (reply) => {
          if (!current) return
          setDetails((previous) => {
            const next = new Map(previous)
            for (const d of reply.details) next.set(d.id, d)
            return next
          })
        },
        (error) => console.error('Could not load what these markets show', error)
      )
    }
    return () => {
      current = false
    }
    // `details` only skips what is already read; the list's ids drive the reads.
  }, [key])
  return details
}
