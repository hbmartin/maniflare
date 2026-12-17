import { Contract } from 'common/contract'
import { LoadMoreUntilNotVisible } from 'web/components/widgets/visibility-observer'
import { LoadingIndicator } from '../widgets/loading-indicator'
import { ContractsTable } from './contracts-table'

/** Markets embedded in a comment or description: a market card each. */
export function ContractsGrid(props: {
  contracts: Contract[] | undefined
  loadMore?: () => Promise<boolean>
}) {
  const { contracts, loadMore } = props
  if (contracts === undefined) {
    return <LoadingIndicator />
  }

  if (contracts.length === 0) {
    return null // handle empty state outside of component
  }

  return (
    <div className="border-ink-200 bg-canvas-0 overflow-hidden rounded-2xl border">
      <ContractsTable contracts={contracts} />
      {loadMore && <LoadMoreUntilNotVisible loadMore={loadMore} />}
    </div>
  )
}
