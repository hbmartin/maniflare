import { memo, type ComponentProps } from 'react'

import type { Contract } from 'common/contract'
import { useLiveContract } from 'web/hooks/use-contract'
import { useHasContractMetrics } from 'web/hooks/use-has-contract-metrics'
import { MarketCard } from './market-card'

/** A market's card, kept up to date as the market changes. */
export const MarketRow = memo(function MarketRow(
  props: { contract: Contract } & Omit<ComponentProps<typeof MarketCard>, 'market' | 'holding'>
) {
  const { contract, ...rest } = props
  const market = useLiveContract(contract)
  const holding = useHasContractMetrics(market.id)
  return <MarketCard market={market} holding={holding} {...rest} />
})
