import { Answer } from 'common/answer'
import { FullMarketSearchResult } from 'common/api/market-search-types'
import { Contract } from 'common/contract'
import { buildArray } from 'common/util/array'
import { Key } from 'react'
import type { SearchParams } from 'web/components/search/search-filters'
import {
  actionColumn,
  liquidityColumn,
  probColumn,
  traderColumn,
} from './contract-table-col-formats'
import { ContractRow } from './contracts-table'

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

export function CombinedResults(props: CombinedResultsProps) {
  const {
    contracts,
    onContractClick,
    highlightContractIds,
    answersByContractId,
    hideAvatars,
    hideActions,
    hasBets,
  } = props

  if (!contracts.length) return null

  const contractDisplayColumns = buildArray([
    traderColumn,
    liquidityColumn,
    probColumn,
    !hideActions && actionColumn,
  ])

  return (
    <>
      {contracts.map((contract) => (
        <ContractRow
          key={contract.id as Key}
          contract={contract}
          onClick={onContractClick ? () => onContractClick(contract) : undefined}
          highlighted={highlightContractIds?.includes(contract.id)}
          answers={answersByContractId?.[contract.id]}
          hideAvatar={hideAvatars}
          columns={contractDisplayColumns}
          showPosition={hasBets}
        />
      ))}
    </>
  )
}
