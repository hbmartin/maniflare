import { useEffect, useState } from 'react'

import type { CardMarket } from 'common/api/market-card'
import type { Contract } from 'common/contract'
import { useHasPassed } from 'web/components/widgets/date-text'

type Listed = { market: CardMarket } | Contract

/**
 * The listed market still trading with the most traded today, if any was:
 * it wears the Hot tag. Picked as of the page's render time at first, so
 * the server and the browser pick the same one, and again as the one
 * picked closes, so the tag moves on to the next though nothing else
 * changed on the page.
 */
export function useHotMarket(contracts: Listed[] | undefined, renderTime: number) {
  const [asOf, setAsOf] = useState(renderTime)
  const hot = hottest(contracts, asOf)
  const closed = useHasPassed(hot?.closeTime ?? Number.MAX_SAFE_INTEGER)
  useEffect(() => {
    if (closed) setAsOf(Date.now())
  }, [closed])
  return hot?.id
}

function hottest(contracts: Listed[] | undefined, now: number) {
  let hot: { id: string; volume: number; closeTime?: number } | undefined
  for (const item of contracts ?? []) {
    const market = 'market' in item ? item.market : item
    const volume = market.volume24Hours ?? 0
    const trading = !market.isResolved && (market.closeTime === undefined || market.closeTime > now)
    if (trading && volume > (hot?.volume ?? 0))
      hot = { id: market.id, volume, closeTime: market.closeTime }
  }
  return hot
}
