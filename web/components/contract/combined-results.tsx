import { Answer } from 'common/answer'
import { FullMarketSearchResult } from 'common/api/market-search-types'
import { Contract } from 'common/contract'
import { MarketRow } from 'web/components/markets/market-row'
import { useMarketCardDetails } from 'web/components/markets/use-market-card-details'
import type { SearchParams } from 'web/components/search/search-filters'
import { Action } from './contract-table-action'

type CombinedResultsProps = {
  contracts: FullMarketSearchResult[]
  searchParams: SearchParams
  onContractClick?: (contract: Contract) => void
  highlightContractIds?: string[]
  answersByContractId?: { [contractId: string]: Answer[] }
  hideAvatars?: boolean
  hideActions?: boolean
  hasBets?: boolean
}

// Given the live market, so it acts on what the card shows.
const renderAction = (market: Contract) => <Action contract={market} />

/** Search results, a topic's markets and a profile's Markets: a market card each. */
export function CombinedResults(props: CombinedResultsProps) {
  const {
    contracts,
    onContractClick,
    highlightContractIds,
    answersByContractId,
    hideAvatars,
    hideActions,
  } = props
  const details = useMarketCardDetails(contracts.map((c) => c.id))

  if (!contracts.length) return null

  return (
    <ul
      aria-label="Markets"
      className="divide-ink-200 border-ink-200 bg-canvas-0 divide-y overflow-hidden border-y sm:rounded-2xl sm:border"
    >
      {contracts.map((contract) => (
        <MarketRow
          key={contract.id}
          contract={contract}
          details={details.get(contract.id)}
          answers={answersByContractId?.[contract.id]}
          hideCreator={hideAvatars}
          actions={hideActions ? undefined : renderAction}
          onSelect={onContractClick ? () => onContractClick(contract) : undefined}
          selected={highlightContractIds?.includes(contract.id)}
        />
      ))}
    </ul>
  )
}
