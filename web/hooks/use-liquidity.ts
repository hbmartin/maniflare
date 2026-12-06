import { LiquidityProvision } from 'common/liquidity-provision'
import { useEffect, useState } from 'react'
import { api } from 'web/lib/api/api'
import { useApiSubscription } from 'client-common/hooks/use-api-subscription'
import { useIsPageVisible } from './use-page-visible'

// The market's liquidity rows, fetched again on a new subsidy and whenever
// `revision` changes. Pass something that changes with the market's pools
// and pending liquidity: the drizzle rewrites the rows (their pending and LP
// shares) as it puts pending liquidity in, and announces only the pools.
export const useLiquidity = (contractId: string, revision?: string) => {
  const [liquidities, setLiquidities] = useState<
    LiquidityProvision[] | undefined
  >(undefined)

  const isPageVisible = useIsPageVisible()

  useEffect(() => {
    if (isPageVisible) {
      api('market/:id/liquidity', { id: contractId }).then(setLiquidities)
    }
  }, [contractId, isPageVisible, revision])

  useApiSubscription({
    topics: [`contract/${contractId}/new-subsidy`],
    onBroadcast: () => {
      api('market/:id/liquidity', { id: contractId }).then(setLiquidities)
    },
  })

  return liquidities
}
