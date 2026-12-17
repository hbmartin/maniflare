import { keyBy, orderBy } from 'lodash'

import type { APIResponse } from 'common/api/schema'
import type { Bet } from 'common/bet'
import type { ContractComment } from 'common/comment'
import type { Contract } from 'common/contract'

export type LatestItem =
  | { kind: 'bet'; id: string; time: number; contract: Contract; bet: Bet }
  | { kind: 'comment'; id: string; time: number; contract: Contract; comment: ContractComment }
  | { kind: 'market'; id: string; time: number; contract: Contract }

/**
 * The newest `count` of the Club's Activity (bets, comments and new
 * markets), newest first. An item whose market didn't come with it is left
 * out.
 */
export function latestItems(activity: APIResponse<'get-site-activity'>, count: number) {
  const { bets, comments, newContracts, relatedContracts } = activity
  const contracts = keyBy([...relatedContracts, ...newContracts], 'id')
  const items: LatestItem[] = [
    ...bets.flatMap((bet) => {
      const contract = contracts[bet.contractId]
      return contract
        ? [{ kind: 'bet' as const, id: 'bet-' + bet.id, time: bet.createdTime, contract, bet }]
        : []
    }),
    ...comments.flatMap((comment) => {
      const contract = contracts[comment.contractId]
      return contract
        ? [
            {
              kind: 'comment' as const,
              id: 'comment-' + comment.id,
              time: comment.createdTime,
              contract,
              comment,
            },
          ]
        : []
    }),
    ...newContracts.map((contract) => ({
      kind: 'market' as const,
      id: 'market-' + contract.id,
      time: contract.createdTime,
      contract,
    })),
  ]
  return orderBy(items, (item) => item.time, 'desc').slice(0, count)
}
