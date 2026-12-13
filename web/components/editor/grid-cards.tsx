import { ContractsGrid } from '../contract/contracts-grid'
import { useContracts } from 'web/hooks/use-contract'
import { LoadingIndicator } from '../widgets/loading-indicator'
import type { GridCardsProps } from './grid-cards-renderer'

export default function GridCards(attrs: GridCardsProps) {
  const { contractIds } = attrs
  const ids = typeof contractIds === 'string' ? contractIds.split(',').filter(Boolean) : []

  const contracts = useContracts(ids)
  const loaded = contracts.every((c) => c !== undefined)

  return (
    <div className=" not-prose font-normal">
      {loaded ? (
        <ContractsGrid contracts={contracts} breakpointColumns={{ default: 2, 650: 1 }} />
      ) : (
        <LoadingIndicator />
      )}
    </div>
  )
}
