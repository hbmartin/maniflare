import { groupBy, orderBy } from 'lodash'

import type { APIParams, APIResponse } from 'common/api/schema'
import type { Bet } from 'common/bet'
import type { CommentWithTotalReplies } from 'common/comment'
import type { Contract } from 'common/contract'

// Club activity: bets, comments, new markets and results, grouped by market.
// The page reads it from get-site-activity, and counts what arrives live
// behind an "N new" pill instead of moving the list.

export const ACTIVITY_FILTERS = [
  { value: 'all', label: 'All' },
  { value: 'bets', label: 'Bets' },
  { value: 'comments', label: 'Comments' },
  { value: 'markets', label: 'New markets' },
  { value: 'results', label: 'Results' },
] as const
export type ActivityFilter = (typeof ACTIVITY_FILTERS)[number]['value']

type ActivityType = 'bets' | 'comments' | 'markets' | 'results'
const ALL_TYPES: ActivityType[] = ['bets', 'comments', 'markets', 'results']

/** The get-site-activity types a filter reads. */
export const typesFor = (filter: ActivityFilter): ActivityType[] =>
  filter === 'all' ? ALL_TYPES : [filter]

/** The topics whose broadcasts can add activity. */
export const ACTIVITY_TOPICS = [
  'global/new-bet',
  'global/new-comment',
  'global/new-contract',
  'global/updated-contract',
]

/** Bets smaller than this (in either direction) aren't activity. */
const MIN_ACTIVITY_BET = 1

/** Items each type reads per page: about 30 in all. */
const pageLimit = (filter: ActivityFilter) => Math.ceil(30 / typesFor(filter).length)

export type ActivityItem =
  | { key: string; kind: 'bet'; time: number; contractId: string; bet: Bet }
  | {
      key: string
      kind: 'comment'
      time: number
      contractId: string
      comment: CommentWithTotalReplies
    }
  | { key: string; kind: 'market'; time: number; contractId: string }
  | { key: string; kind: 'result'; time: number; contractId: string }

export type ActivityPage = APIResponse<'get-site-activity'>

/** Adds a later page to what's loaded, keeping each row once. */
export function mergePages(prev: ActivityPage | undefined, next: ActivityPage): ActivityPage {
  if (!prev) return next
  const merge = <T extends { id: string }>(a: T[], b: T[]) => {
    const seen = new Set(a.map((x) => x.id))
    return [...a, ...b.filter((x) => !seen.has(x.id))]
  }
  return {
    bets: merge(prev.bets, next.bets),
    comments: merge(prev.comments, next.comments),
    newContracts: merge(prev.newContracts, next.newContracts),
    relatedContracts: merge(prev.relatedContracts, next.relatedContracts),
    resolvedContracts: merge(prev.resolvedContracts, next.resolvedContracts),
    answerTexts: { ...prev.answerTexts, ...next.answerTexts },
    hasMore: next.hasMore,
  }
}

/** The page's items, each with the market it belongs to. */
export function activityItems(page: ActivityPage): ActivityItem[] {
  return [
    ...page.bets.map(
      (bet): ActivityItem => ({
        key: `bet-${bet.id}`,
        kind: 'bet',
        time: bet.createdTime,
        contractId: bet.contractId,
        bet,
      })
    ),
    ...page.comments.map(
      (comment): ActivityItem => ({
        key: `comment-${comment.id}`,
        kind: 'comment',
        time: comment.createdTime,
        contractId: comment.contractId,
        comment,
      })
    ),
    ...page.newContracts.map(
      (c): ActivityItem => ({
        key: `market-${c.id}`,
        kind: 'market',
        time: c.createdTime,
        contractId: c.id,
      })
    ),
    ...page.resolvedContracts.map(
      (c): ActivityItem => ({
        key: resultKey(c.id, c.resolutionTime),
        kind: 'result',
        time: c.resolutionTime ?? c.createdTime,
        contractId: c.id,
      })
    ),
  ]
}

// A market resolved again, after an unresolve, is a new result.
const resultKey = (contractId: string, resolutionTime: number | undefined) =>
  `result-${contractId}-${resolutionTime ?? ''}`

/** Every market the page knows, by id. */
export function contractsById(page: ActivityPage): Record<string, Contract> {
  return Object.fromEntries(
    [...page.relatedContracts, ...page.newContracts, ...page.resolvedContracts].map((c) => [
      c.id,
      c,
    ])
  )
}

/**
 * Items grouped by market, the market with the newest item first, and the
 * newest item first within each. Items on a market the page doesn't know
 * are left out.
 */
export function groupByMarket(items: ActivityItem[], known: Record<string, Contract>) {
  const groups = Object.entries(
    groupBy(
      items.filter((i) => known[i.contractId]),
      (i) => i.contractId
    )
  ).map(([contractId, group]) => ({
    contract: known[contractId],
    items: orderBy(group, (i) => i.time, 'desc'),
  }))
  return orderBy(groups, (g) => g.items[0].time, 'desc')
}

/** What the page shows: the scope new items are counted against. */
type ActivityScope = {
  types: ActivityType[]
  /** Only these markets count (following, or a topic); all when undefined. */
  contractIds?: Set<string>
  /** With "Markets I follow": the Member, whose new markets they follow. */
  followerId?: string
  blockedUserIds: string[]
  blockedContractIds: string[]
}

/**
 * The keys of the items a broadcast adds to `scope`, as activityItems would
 * key them: what the "N new" pill counts.
 */
export function broadcastItemKeys(topic: string, data: any, scope: ActivityScope): string[] {
  const { types, contractIds, followerId, blockedUserIds, blockedContractIds } = scope
  const shows = (contractId: string, userId: string | undefined) =>
    !blockedContractIds.includes(contractId) &&
    !(userId && blockedUserIds.includes(userId)) &&
    (!contractIds || contractIds.has(contractId))

  switch (topic) {
    case 'global/new-bet': {
      if (!types.includes('bets')) return []
      return ((data?.bets ?? []) as Bet[])
        .filter(
          (b) =>
            !b.isApi &&
            !b.isRedemption &&
            Math.abs(b.amount) >= MIN_ACTIVITY_BET &&
            shows(b.contractId, b.userId)
        )
        .map((b) => `bet-${b.id}`)
    }
    case 'global/new-comment': {
      const comment = data?.comment as CommentWithTotalReplies | undefined
      if (!types.includes('comments') || !comment || comment.hidden || comment.isApi) return []
      return shows(comment.contractId, comment.userId) ? [`comment-${comment.id}`] : []
    }
    case 'global/new-contract': {
      const contract = data?.contract as Contract | undefined
      if (!types.includes('markets') || !contract) return []
      const following = !!followerId && contract.creatorId === followerId
      const visible =
        !blockedContractIds.includes(contract.id) &&
        !blockedUserIds.includes(contract.creatorId) &&
        (!contractIds || following)
      return visible ? [`market-${contract.id}`] : []
    }
    case 'global/updated-contract': {
      const contract = data?.contract as Partial<Contract> & { id: string }
      if (!types.includes('results') || !contract?.resolutionTime || !contract.resolution) return []
      return shows(contract.id, undefined) ? [resultKey(contract.id, contract.resolutionTime)] : []
    }
    default:
      return []
  }
}

/**
 * Whether a broadcast may add items the page can't count by itself: when
 * the page is scoped (a topic, or Markets I follow), an item on a market it
 * doesn't list may still belong, and only the server knows the market's
 * topics and follows. The page asks it, by reading its first page again.
 */
export function broadcastNeedsCheck(topic: string, data: any, scope: ActivityScope): boolean {
  if (!scope.contractIds) return false
  const counted = new Set(broadcastItemKeys(topic, data, scope))
  const anywhere = broadcastItemKeys(topic, data, {
    ...scope,
    contractIds: undefined,
    followerId: undefined,
  })
  return anywhere.some((key) => !counted.has(key))
}

/**
 * The keys of a fresh first page's items that the page doesn't show: what
 * arrived since it loaded, in its scope. Items on markets the fresh page
 * doesn't know are left out, as the list leaves them out.
 */
export function newItemKeys(fresh: ActivityPage, shown: Set<string>): string[] {
  const known = contractsById(fresh)
  return activityItems(fresh)
    .filter((item) => known[item.contractId] && !shown.has(item.key))
    .map((item) => item.key)
}

/** The get-site-activity request for a page of `filter` at `offset`. */
export function activityRequest(options: {
  filter: ActivityFilter
  following: boolean
  topicId?: string
  userId?: string
  blockedUserIds: string[]
  blockedGroupSlugs: string[]
  blockedContractIds: string[]
}): APIParams<'get-site-activity'> & { limit: number } {
  const { filter, following, topicId, userId, ...blocked } = options
  return {
    limit: pageLimit(filter),
    types: typesFor(filter),
    minBetAmount: MIN_ACTIVITY_BET,
    onlyFollowedContracts: following,
    userId,
    ...(topicId ? { topicIds: [topicId] } : {}),
    ...blocked,
  }
}
