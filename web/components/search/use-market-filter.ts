import { useMemo } from 'react'

import type { Contract } from 'common/contract'
import type { SearchAdditionalFilter } from './search-filters'

// Both search results and card snapshots may predate a change to blocks.
// Keep the predicate stable when the profile recreates identical lists.
export function useMarketFilter(filter?: SearchAdditionalFilter) {
  const key = JSON.stringify([
    filter?.excludeContractIds ?? [],
    filter?.excludeGroupSlugs ?? [],
    filter?.excludeUserIds ?? [],
  ])
  return useMemo(() => {
    const [ids, groups, creators] = (JSON.parse(key) as string[][]).map((list) => new Set(list))
    return (market: Pick<Contract, 'id' | 'creatorId' | 'groupSlugs'>) =>
      !ids.has(market.id) &&
      !creators.has(market.creatorId) &&
      !market.groupSlugs?.some((slug) => groups.has(slug))
  }, [key])
}
