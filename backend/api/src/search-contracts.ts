import { convertContract } from 'common/db/convert'
import {
  followedTopicsBasis,
  getMarketSearchRoute,
  MAX_MARKET_SEARCH_OFFSET,
  searchProps,
} from 'common/api/market-search-types'
import { toLiteMarket } from 'common/api/market-types'
import { Contract } from 'common/contract'
import {
  getSearchQueryPagination,
  getSearchResultPage,
  sortLikeSql,
} from 'shared/helpers/search-pagination'
import { getGroupIdFromSlug } from 'shared/supabase/groups'
import { createSupabaseDirectClient, SupabaseDirectClient } from 'shared/supabase/init'
import {
  basicSearchSQL,
  getSearchContractSQL,
  getSearchSort,
  SearchTypes,
} from 'shared/supabase/search-contracts'
import { contractColumnsToSelectWithPrefix, getPrivateUser } from 'shared/utils'
import { z } from 'zod'
import { APIError, type APIHandler } from './helpers/endpoint'

export const searchMarketsLite: APIHandler<'search-markets'> = async (props, auth) => {
  const { includeLiteAnswers } = props
  const contracts = await search(props, auth.uid)
  return contracts.map((c) => toLiteMarket(c, { includeLiteAnswers }))
}

export const searchMarketsFull: APIHandler<'search-markets-full'> = async (props, auth) => {
  return await search(props, auth.uid)
}

export const getRecentMarkets: APIHandler<'recent-markets'> = async (props, auth) => {
  return await search(props, auth.uid)
}

// Followed topics' first page, with the Topics it was read from. Browse
// compares them with the caller's Topics when it comes back, so they must be
// the ones this search used, not a separate read a follow could land between.
export const searchFollowedMarkets: APIHandler<'search-followed-markets'> = async (props, auth) => {
  const groupIds = await followedGroupIds(createSupabaseDirectClient(), auth.uid)
  const contracts = await search({ ...props, topicSlug: 'followed' }, auth.uid, groupIds)
  return { contracts, followedBasis: followedTopicsBasis(groupIds) }
}

const followedGroupIds = (pg: SupabaseDirectClient, userId: string) =>
  pg.map('select group_id from group_members where member_id = $1', [userId], (r) =>
    String(r.group_id)
  )

const search = async (
  props: z.infer<typeof searchProps>,
  userId: string,
  // Followed topics: the caller's Topics, when already read.
  followed?: string[]
): Promise<Contract[]> => {
  const {
    term = '',
    filter,
    sort,
    offset,
    limit,
    topicSlug: possibleTopicSlug,
    token,
    gids,
  } = props

  if (limit === 0) {
    return []
  }

  if (offset > MAX_MARKET_SEARCH_OFFSET) {
    throw new APIError(
      400,
      `offset must be <= ${MAX_MARKET_SEARCH_OFFSET}. Use sort=newest with the beforeTime parameter to page through contracts to see our entire market list.`
    )
  }

  const isRecent = possibleTopicSlug === 'recent'
  if (
    props.beforeId !== undefined &&
    (sort !== 'newest' || props.beforeTime === undefined || (isRecent && !term))
  ) {
    throw new APIError(400, 'beforeId requires beforeTime and newest order')
  }
  const isFollowed = possibleTopicSlug === 'followed'
  const topicSlugForGroupIdLookup =
    possibleTopicSlug && !isRecent && !isFollowed ? possibleTopicSlug : undefined
  const pg = createSupabaseDirectClient()
  const groupId = topicSlugForGroupIdLookup
    ? await getGroupIdFromSlug(topicSlugForGroupIdLookup, pg)
    : undefined
  const groupIds = isFollowed
    ? (followed ?? (await followedGroupIds(pg, userId)))
    : await getAllSubTopicsForParentTopicIds(pg, gids)
  if (isFollowed && groupIds.length === 0) {
    return []
  }
  if (topicSlugForGroupIdLookup && !groupId && groupIds.length === 0) {
    return []
  }
  const searchRoute = getMarketSearchRoute({
    filter,
    term,
    topicSlug: topicSlugForGroupIdLookup,
    groupIds,
    sort,
    token,
    isRecent,
    userId,
  })
  if (searchRoute === 'recent') {
    return await pg.map(
      recentContractsSQL,
      [userId, limit, offset, limit * 10 + offset * 5],
      convertContract
    )
  }

  // Filter blocks before cutting a page so they can't displace eligible rows.
  const privateUser = (await getPrivateUser(userId, pg)) ?? undefined
  if (searchRoute === 'basic') {
    return await pg.map(
      basicSearchSQL({
        ...props,
        uid: userId,
        privateUser,
      }),
      null,
      convertContract
    )
  } else {
    const cleanTerm = term.replace(/['"]/g, '')
    const searchArgs = {
      ...props,
      term: cleanTerm,
      uid: userId,
      groupId,
      groupIds,
      privateUser,
    }
    // The full-text tiers would all read the same rows without a term.
    if (!cleanTerm) {
      return await pg.map(getSearchContractSQL(searchArgs), null, convertContract)
    }

    const searchTypes: SearchTypes[] = [
      'prefix',
      'without-stopwords',
      'answer',
      'with-stopwords',
      'description',
    ]

    const multiQuery = searchTypes
      .map((searchType) =>
        getSearchContractSQL({
          ...searchArgs,
          ...getSearchQueryPagination(props),
          searchType,
        })
      )
      .join(';')

    const results = await pg.multi(multiQuery)

    type Match = { data: Contract; searchType: SearchTypes }
    const matchesByType = Object.fromEntries(
      searchTypes.map((searchType, i) => [
        searchType,
        results[i].map((r: Parameters<typeof convertContract>[0]): Match => ({
          data: convertContract(r),
          searchType,
        })),
      ])
    ) as Partial<Record<SearchTypes, Match[]>>
    const contractPrefixMatches = matchesByType.prefix ?? []
    const contractsWithoutStopwords = matchesByType['without-stopwords'] ?? []
    const contractsWithMatchingAnswers = matchesByType.answer ?? []
    const contractsWithStopwords = matchesByType['with-stopwords'] ?? []
    const contractDescriptionMatches = matchesByType.description ?? []

    // The tiers of similar relevance, merged in the database's own order so
    // the page cut below is the page it fetched; answer matches count half.
    const ordering = getSearchSort(sort)
    const contractsOfSimilarRelevance = sortLikeSql(
      [...contractsWithoutStopwords, ...contractsWithMatchingAnswers, ...contractPrefixMatches],
      ordering,
      (match) => match.data,
      (match) => (match.searchType === 'answer' ? 0.5 : 1)
    )

    return getSearchResultPage(
      [
        ...contractsWithStopwords, // most obviously relevant
        ...contractsOfSimilarRelevance, // next most relevant
        ...contractDescriptionMatches, // least obviously relevant
      ].map((c) => c.data),
      { ...props, sort, ordering }
    )
  }
}

// The Markets the User bet on, viewed or liked, most recent first. Each
// source contributes its latest few, as Postgres's get_your_recent_contracts
// did; a like on a comment names no Market and drops out in the join.
const recentContractsSQL = `
  with recent(contract_id, ts) as (
    select * from (
      select contract_id, data ->> 'lastBetTime' from user_contract_metrics
      where user_id = $1 and data ->> 'lastBetTime' is not null
      order by data ->> 'lastBetTime' desc limit $4
    )
    union all
    select * from (
      select contract_id, last_page_view_ts from user_contract_views
      where user_id = $1 and last_page_view_ts is not null
      order by last_page_view_ts desc limit $4
    )
    union all
    select * from (
      select content_id, created_time from user_reactions
      where user_id = $1
      order by created_time desc limit $4
    )
  )
  select ${contractColumnsToSelectWithPrefix('contracts')}, max(recent.ts) as max_ts
  from recent join contracts on contracts.id = recent.contract_id
  group by contracts.id
  order by max_ts desc
  limit $2 offset $3`

const getAllSubTopicsForParentTopicIds = async (
  pg: SupabaseDirectClient,
  groupIds: string | undefined
) => {
  const initialTopIds = groupIds ? groupIds.split(',').filter((id) => id && id.length > 0) : []

  if (initialTopIds.length > 0) {
    const bottomGroupIds = await pg.map(
      `SELECT DISTINCT bottom_id FROM group_groups
                WHERE top_id in ($1:list) and bottom_id not in ($1:list)`,
      [initialTopIds],
      (r) => r.bottom_id
    )
    if (bottomGroupIds.length > 0) {
      return [...initialTopIds, ...bottomGroupIds]
    }
  }
  return initialTopIds
}
