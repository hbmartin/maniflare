import { keyBy, orderBy } from 'lodash'

import type { APIParams, APIResponse } from 'common/api/schema'
import type { Bet } from 'common/bet'
import type { ContractComment } from 'common/comment'
import type { Contract } from 'common/contract'
import type { PrivateUser } from 'common/user'

export type LatestItem =
  | { kind: 'bet'; id: string; time: number; contract: Contract; bet: Bet }
  | { kind: 'comment'; id: string; time: number; contract: Contract; comment: ContractComment }
  | { kind: 'market'; id: string; time: number; contract: Contract }
  | { kind: 'result'; id: string; time: number; contract: Contract; outcome: string }

/** How many items Home's Latest in the club shows. */
export const LATEST_COUNT = 3

// How many of each kind Home asks for: more than it shows, so the newest
// three of all four kinds are there to choose from, with room to spare.
const LATEST_FETCH = 10

type Blocks = Pick<PrivateUser, 'blockedUserIds' | 'blockedContractIds' | 'blockedGroupSlugs'>

/**
 * The request for Home's Latest in the club, leaving out what the Member
 * blocked. The server and the browser both ask with it.
 */
export function latestActivityParams(blocks: Partial<Blocks> | undefined) {
  const { blockedUserIds, blockedContractIds, blockedGroupSlugs } = blocks ?? {}
  return {
    limit: LATEST_FETCH,
    types: ['bets', 'comments', 'markets', 'results'],
    minBetAmount: 1,
    blockedUserIds: blockedUserIds?.length ? blockedUserIds : undefined,
    blockedContractIds: blockedContractIds?.length ? blockedContractIds : undefined,
    blockedGroupSlugs: blockedGroupSlugs?.length ? blockedGroupSlugs : undefined,
  } satisfies APIParams<'get-site-activity'>
}

/**
 * The newest `count` of the Club's Activity (bets, comments, new markets and
 * results), newest first. An item whose market didn't come with it is left
 * out.
 */
export function latestItems(activity: APIResponse<'get-site-activity'>, count: number) {
  const { bets, comments, newContracts, relatedContracts, resolvedContracts, answerTexts } =
    activity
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
    ...resolvedContracts.flatMap((contract) =>
      contract.resolution && contract.resolutionTime
        ? [
            {
              kind: 'result' as const,
              // A market resolved again (after an unresolve) is a new result.
              id: `result-${contract.id}-${contract.resolutionTime}`,
              time: contract.resolutionTime,
              contract,
              outcome: outcomeWord(contract.resolution, answerTexts),
            },
          ]
        : []
    ),
  ]
  return orderBy(items, (item) => item.time, 'desc').slice(0, count)
}

/**
 * Who a result is by when it isn't the market's creator: the Mod or Admin
 * who resolved it. Undefined for the creator, and for any other item.
 */
export const resolverOf = (item: LatestItem) =>
  item.kind === 'result' &&
  item.contract.resolverId &&
  item.contract.resolverId !== item.contract.creatorId
    ? item.contract.resolverId
    : undefined

/** What a result did to its market: "cancelled" for a Cancellation, else "resolved". */
export const resultVerb = (contract: Pick<Contract, 'resolution'>) =>
  contract.resolution === 'CANCEL' ? 'cancelled' : 'resolved'

// What a market resolved to, in the words its result label uses.
function outcomeWord(resolution: string, answerTexts: Record<string, string>) {
  if (resolution === 'YES') return 'Yes'
  if (resolution === 'NO') return 'No'
  if (resolution === 'CANCEL') return ''
  if (resolution === 'MKT' || resolution === 'CHOOSE_MULTIPLE') return 'Partial'
  return answerTexts[resolution] ?? 'an answer'
}
