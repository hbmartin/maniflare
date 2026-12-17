import { omit } from 'lodash'
import { memo, useEffect, useState, type ComponentProps, type ReactNode } from 'react'

import type { MarketRowDetails } from 'common/api/market-row'
import type { Contract } from 'common/contract'
import { useLiveContract } from 'web/hooks/use-contract'
import { useHasContractMetrics } from 'web/hooks/use-has-contract-metrics'
import { api } from 'web/lib/api/api'
import { MarketCard } from './market-card'

/**
 * A market's card, kept up to date as the market changes. Its `actions` are
 * given the live market, so a button beside it (resolve, follow, …) acts on
 * what the card shows. Once the market resolves, unresolves or resolves again
 * while listed, the list's details no longer fit it: the card drops the
 * Member's Position and the biggest winner and reads them again.
 */
export const MarketRow = memo(function MarketRow(
  props: { contract: Contract; actions?: (market: Contract) => ReactNode } & Omit<
    ComponentProps<typeof MarketCard>,
    'market' | 'holding' | 'actions'
  >
) {
  const { contract, actions, details, ...rest } = props
  const market = useLiveContract(contract)
  const holding = useHasContractMetrics(market.id)
  // The resolution the list's details were read for: the one it was listed at.
  const [listedResolutionTime] = useState(() => contract.resolutionTime ?? null)
  const resolutionTime = market.resolutionTime ?? null
  const changed = resolutionTime !== listedResolutionTime
  const reread = useRowDetails(market.id, changed ? resolutionTime : undefined)
  const shown = changed ? (reread ?? withoutResult(details)) : details
  return (
    <MarketCard
      market={market}
      holding={holding}
      details={shown}
      actions={actions?.(market)}
      {...rest}
    />
  )
})

const withoutResult = (details: MarketRowDetails | undefined) =>
  details && (omit(details, ['position', 'winner']) as MarketRowDetails)

// One market's details, read for `forResolutionTime` (null: unresolved), or
// none while it is undefined.
function useRowDetails(id: string, forResolutionTime: number | null | undefined) {
  const [read, setRead] = useState<{ key: string; details: MarketRowDetails }>()
  const key = forResolutionTime === undefined ? undefined : `${id}-${forResolutionTime}`
  useEffect(() => {
    if (key === undefined) return
    let current = true
    api('market-row-snapshots', { ids: [id] }).then(
      (reply) => {
        const details = reply.details.find((d) => d.id === id)
        if (current && details) setRead({ key, details })
      },
      (error) => console.error('Could not read this market’s results', error)
    )
    return () => {
      current = false
    }
  }, [key])
  return key !== undefined && read?.key === key ? read.details : undefined
}
