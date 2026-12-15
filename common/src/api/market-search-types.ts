import { z } from 'zod'
import type { Contract } from '../contract'
import { coerceBoolean } from './zod-types'

export type FullMarketSearchResult = Contract

export const FIRESTORE_DOC_REF_ID_REGEX = /^[a-zA-Z0-9_-]{1,}$/

export const MAX_MARKET_SEARCH_OFFSET = 1000
export const MAX_MARKET_SEARCH_LIMIT = 1000
export const MARKET_LIST_PAGE_SIZE = 40

export const searchProps = z
  .object({
    term: z.string().optional(),
    filter: z
      .union([
        z.literal('open'),
        z.literal('closing-90-days'),
        z.literal('closing-week'),
        z.literal('closing-month'),
        z.literal('closing-day'),
        z.literal('closed'),
        z.literal('resolved'),
        z.literal('all'),
        z.literal('uncertain'),
      ])
      .default('all'),
    sort: z
      .union([
        z.literal('newest'),
        z.literal('score'),
        z.literal('daily-score'),
        z.literal('freshness-score'),
        z.literal('24-hour-vol'),
        z.literal('most-popular'),
        z.literal('liquidity'),
        z.literal('subsidy'),
        z.literal('last-updated'),
        z.literal('close-date'),
        z.literal('resolve-date'),
        z.literal('random'),
        z.literal('bounty-amount'),
        z.literal('prob-descending'),
        z.literal('prob-ascending'),
        z.literal('prob-50'),
      ])
      .default('score'),
    contractType: z
      .union([
        z.literal('ALL'),
        z.literal('BINARY'),
        z.literal('MULTIPLE_CHOICE'),
        z.literal('DEPENDENT_MULTIPLE_CHOICE'),
        z.literal('INDEPENDENT_MULTIPLE_CHOICE'),
        z.literal('FREE_RESPONSE'),
        z.literal('PSEUDO_NUMERIC'),
        z.literal('BOUNTIED_QUESTION'),
        z.literal('STONK'),
        z.literal('POLL'),
        z.literal('NUMBER'),
        z.literal('MULTI_NUMERIC'),
        z.literal('DATE'),
      ])
      .default('ALL'),
    offset: z.coerce.number().gte(0).default(0),
    limit: z.coerce.number().gt(0).lte(MAX_MARKET_SEARCH_LIMIT).default(100),
    // For sort=newest, pass the last result's createdTime and id. A time
    // without an id excludes all results at that timestamp.
    beforeTime: z.coerce.number().optional(),
    beforeId: z.string().regex(FIRESTORE_DOC_REF_ID_REGEX).optional(),
    topicSlug: z
      .string()
      .regex(FIRESTORE_DOC_REF_ID_REGEX)
      .or(z.literal('recent'))
      .or(z.literal('followed'))
      .optional(),
    creatorId: z.string().regex(FIRESTORE_DOC_REF_ID_REGEX).optional(),
    token: z.union([z.literal('MANA'), z.literal('ALL')]).default('MANA'),
    gids: z.string().optional(),
    liquidity: z.coerce.number().finite().optional(),
    hasBets: z.union([z.literal('1'), z.literal('0')]).optional(),
    includeLiteAnswers: coerceBoolean.optional(),
  })
  .strict()

type SearchProps = z.infer<typeof searchProps>

// Followed topics: the search by the Topics the caller belongs to. Its first
// page comes with the Topics it was read from, so Browse can tell whether
// they've changed since without a second read that might see newer ones.
export const searchFollowedProps = searchProps.omit({ topicSlug: true, gids: true })

/** What a Followed topics list was read from: the caller's Topic ids. */
export const followedTopicsBasis = (groupIds: readonly string[]) =>
  JSON.stringify([...groupIds].sort())

export type MarketSearchRoute = 'basic' | 'recent' | 'filtered'

export const getMarketSearchRoute = ({
  term,
  topicSlug,
  groupIds,
  sort,
  token,
  isRecent,
  userId,
}: Pick<SearchProps, 'filter' | 'sort' | 'token'> & {
  term: string
  topicSlug?: string
  groupIds: readonly string[]
  isRecent: boolean
  userId?: string
}): MarketSearchRoute => {
  const isDefaultSearch =
    !term &&
    !topicSlug &&
    groupIds.length === 0 &&
    (sort === 'score' || sort === 'freshness-score') &&
    (token === 'MANA' || token === 'ALL') &&
    !isRecent

  if (isDefaultSearch) {
    return 'basic'
  }
  if (isRecent && !term && userId) {
    return 'recent'
  }
  return 'filtered'
}
