import { memo } from 'react'

import { Contract } from 'common/contract'
import { MarketRow } from 'web/components/markets/market-row'
import { LoadMoreUntilNotVisible } from 'web/components/widgets/visibility-observer'

export const RelatedContracts = memo(function RelatedContracts(props: {
  contracts: Contract[]
  loadMore: () => Promise<boolean>
}) {
  const { contracts, loadMore } = props
  if (!contracts.length) return null

  return (
    <section className="pt-6">
      <h2 className="font-display mb-2 text-xl font-extrabold tracking-tight">Related markets</h2>
      <ul className="flex flex-col gap-3.5 py-2">
        {contracts.map((contract) => (
          <MarketRow key={contract.id} contract={contract} />
        ))}
      </ul>
      <LoadMoreUntilNotVisible loadMore={loadMore} />
    </section>
  )
})
