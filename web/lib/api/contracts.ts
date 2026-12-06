import { chunk } from 'lodash'

import { type Contract } from 'common/contract'
import { api } from 'web/lib/api/api'

// Markets by id, a hundred to a call; ids with no market are left out.
export async function getContracts(ids: string[], publicOnly = false) {
  if (ids.length === 0) return [] as Contract[]
  const lists = await Promise.all(
    chunk(ids, 100).map((part) => api('markets-by-ids', { ids: part }))
  )
  const contracts = lists.flat()
  return publicOnly
    ? contracts.filter((c) => c.visibility === 'public')
    : contracts
}

export async function getContract(id: string) {
  const [contract] = await getContracts([id])
  return contract ?? null
}

// The public markets among contractIds tagged with any of topicSlugs and
// none of ignoreSlugs.
export async function getPublicContractIdsInTopics(
  contractIds: string[],
  topicSlugs: string[],
  ignoreSlugs?: string[]
) {
  const lists = await Promise.all(
    chunk(contractIds, 500).map((ids) =>
      api('markets-in-topics', {
        topicSlugs,
        ignoreSlugs,
        contractIds: ids,
        limit: ids.length,
      })
    )
  )
  return lists.flat()
}
