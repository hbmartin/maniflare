import { uniqBy } from 'lodash'
import { useRef, useState } from 'react'

import { useEvent } from 'client-common/hooks/use-event'
import { useRequestGeneration } from 'client-common/hooks/use-request-generation'
import { Contract } from 'common/contract'
import { api } from 'web/lib/api/api'
import { isContractBlocked } from 'web/lib/util/contract-blocked'
import { usePrivateUser } from './use-user'

// getContractParams has already read page zero, including when it's empty.
const LIMIT = 10

export const useRelatedMarkets = (contract: Contract, initialContracts: Contract[]) => {
  const [savedContracts, setSavedContracts] = useState(initialContracts)
  const offset = useRef(LIMIT)
  const privateUser = usePrivateUser()
  const generation = useRequestGeneration(contract.id)

  const loadMore = useEvent(async () => {
    const current = ++generation.current
    const { groupContracts } = await api('get-related-markets-by-group', {
      contractId: contract.id,
      limit: LIMIT,
      offset: offset.current,
    })
    if (current !== generation.current) return false
    offset.current += LIMIT
    const next = uniqBy([...savedContracts, ...groupContracts], 'id').filter(
      (c) => !isContractBlocked(privateUser, c) && c.id !== contract.id
    )
    setSavedContracts(next)
    return groupContracts.length > 0
  })

  return { contracts: savedContracts, loadMore }
}
