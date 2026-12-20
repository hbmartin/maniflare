import type { ReactNode } from 'react'

import type { Contract } from 'common/contract'
import { MarketRow } from 'web/components/markets/market-row'
import { useMarketCardDetails } from 'web/components/markets/use-market-card-details'

/** A list of market cards, with `actions` beside each card's question. */
export function ContractsTable(props: {
  contracts: Contract[]
  actions?: (contract: Contract) => ReactNode
}) {
  const { contracts, actions } = props
  const details = useMarketCardDetails(contracts.map((c) => c.id))
  return (
    <ul aria-label="Markets" className="flex flex-col gap-3.5 py-2">
      {contracts.map((contract) => (
        <MarketRow
          key={contract.id}
          contract={contract}
          details={details.get(contract.id)}
          // Given the live market, so they act on what the card shows.
          actions={actions}
        />
      ))}
    </ul>
  )
}

/** A market card's shape while the list loads. */
export function LoadingContractRow() {
  return (
    <div aria-hidden className="flex h-[100px] items-center gap-4 px-4 sm:px-6">
      <div className="flex-1">
        <div className="bg-ink-100 h-4 w-5/6 rounded-sm" />
        <div className="bg-ink-100 mt-3 h-3 w-1/2 rounded-sm" />
      </div>
      <div className="border-ink-100 h-14 w-14 rounded-full border-4" />
    </div>
  )
}
