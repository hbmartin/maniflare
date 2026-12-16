import { omit, uniqBy } from 'lodash'
import { useEffect, useMemo, useRef, useState } from 'react'

import { useEvent } from 'client-common/hooks/use-event'
import { usePersistentInMemoryState } from 'client-common/hooks/use-persistent-in-memory-state'
import { useSafeLayoutEffect } from 'client-common/hooks/use-safe-layout-effect'
import {
  followedTopicsBasis,
  FullMarketSearchResult,
  MARKET_LIST_PAGE_SIZE,
  MAX_MARKET_SEARCH_LIMIT,
  MAX_MARKET_SEARCH_OFFSET,
} from 'common/api/market-search-types'
import { MAX_WATCHED_MARKETS } from 'common/watched-markets'
import { APIParams } from 'common/api/schema'
import { FullUser } from 'common/api/user-types'
import { LiteGroup } from 'common/group'
import {
  getLoadMoreRequestAction,
  getSearchRequestDebounceMs,
  shouldRetryStaleSearchRequest,
} from 'common/search-request-coordination'
import type { SearchAdditionalFilter, SearchParams } from 'web/components/search/search-filters'
import { useDebouncedEffect } from 'web/hooks/use-debounced-effect'
import { useIsPageVisible } from 'web/hooks/use-page-visible'
import { api, searchGroups } from 'web/lib/api/api'
import { searchUsers } from 'web/lib/api/users'
import { useBrowseRefresh } from './use-browse-refresh'

const CONTRACTS_PER_SEARCH_PAGE = MARKET_LIST_PAGE_SIZE
const USERS_PER_PAGE = 100
const TOPICS_PER_PAGE = 100

type SearchState = {
  key?: string
  query?: string
  contracts?: FullMarketSearchResult[]
  users?: FullUser[]
  topics?: LiteGroup[]
  shouldLoadMore: boolean
  followedBasis?: string
}

const EMPTY_SEARCH: SearchState = { shouldLoadMore: true }

export type InitialMarketPage = {
  memberId: string
  contracts: FullMarketSearchResult[]
  shouldLoadMore: boolean
  renderedAt: number
}

type RequestKind = 'search' | 'more' | 'refresh'

/**
 * Whether Browse refreshes these results live, as markets are created: only
 * New, without a search term, and not the recently viewed list. Only there
 * do results come strictly newest first, paged by a cursor that a refresh
 * can follow down to the last market loaded. Other sorts, Random among them,
 * would replace the list, and the reader's place in it.
 */
export const isLiveBrowseView = (params: SearchParams) =>
  params.s === 'newest' && !params.q && params.tf !== 'recent' && params.tf !== 'followed'

export function useSearchResults(props: {
  persistPrefix: string
  searchParams: SearchParams
  includeUsersAndTopics: boolean
  isReady: boolean
  enableLiveRefresh?: boolean
  // The full-page Markets directory supports people, topics and market follows.
  memberId?: string
  initialPage?: InitialMarketPage
  additionalFilter?: SearchAdditionalFilter
  beforeRefreshCommit?: (scroll: 'preserve' | 'restart') => void
}) {
  const { persistPrefix, searchParams, isReady, additionalFilter } = props
  const visible = useIsPageVisible()
  const following = props.memberId && searchParams.t === 'Following' ? props.memberId : undefined
  const directory = !!props.memberId && (searchParams.t === 'Users' || searchParams.t === 'Topics')
  const followedView =
    !!props.memberId && !directory && (!!following || searchParams.tf === 'followed')
  const live = !following && !directory && isLiveBrowseView(searchParams)
  const key = JSON.stringify([searchParams, additionalFilter?.creatorId])
  const [initialState] = useState<SearchState>(() =>
    props.initialPage
      ? {
          key,
          query: searchParams.q,
          contracts: props.initialPage.contracts,
          shouldLoadMore: props.initialPage.shouldLoadMore,
        }
      : EMPTY_SEARCH
  )
  const [state, setState] = usePersistentInMemoryState(
    initialState,
    `${persistPrefix}-contract-search`
  )
  const seeded = initialState !== EMPTY_SEARCH && initialState === state
  useEffect(() => {
    // A server seed can be the whole visit. Cache it before the reader comes back.
    if (seeded) setState(initialState)
  }, [initialState, seeded, setState])
  const hasCurrentResults = state.key === key
  const [loading, setLoading] = useState(false)
  const [failed, setFailed] = useState<{ key: string; kind: RequestKind }>()
  const failure = failed?.key === key ? failed.kind : undefined
  const [refreshRevision, setRefreshRevision] = useState(0)
  const [refreshCheck, setRefreshCheck] = useState(0)
  const refreshPending = useRef(false)
  const pendingFollowedBasis = useRef<string | undefined>(undefined)
  const active = useRef<AbortController | undefined>(undefined)
  const generation = useRef(0)
  const failedGeneration = useRef<number | undefined>(undefined)
  const initialQuery = useRef<string | undefined>(undefined)
  const completedInThisMount = useRef(false)

  useEffect(
    () => () => {
      active.current?.abort()
      active.current = undefined
    },
    []
  )

  const refreshBrowseResults = useEvent(() => {
    if (!isReady || document.hidden) return false
    refreshPending.current = true
    setRefreshCheck((count) => count + 1)
    return true
  })
  // Enqueue the live refresh before checking pending work on visibility.
  useBrowseRefresh(
    !!props.enableLiveRefresh && isReady && live,
    visible,
    refreshBrowseResults,
    seeded && hasCurrentResults
  )

  const readFollowedBasis = useEvent(async (signal: AbortSignal) => {
    const options = { signal, cache: 'no-store' } as const
    if (following) {
      const { followFingerprint } = await api(
        'get-watched-markets',
        { userId: following, term: searchParams.q, limit: 0, includeFollowFingerprint: true },
        options
      )
      if (followFingerprint === undefined) throw new Error('Missing market follow fingerprint')
      return followFingerprint
    }
    return await readMembershipBasis(signal)
  })

  const querySearchResults = useEvent(
    async (kind: RequestKind, withUsersAndTopics = kind === 'search') => {
      if (!isReady) return true
      if (kind === 'more') {
        const action = getLoadMoreRequestAction(
          active.current !== undefined,
          !hasCurrentResults,
          failedGeneration.current,
          generation.current
        )
        if (action !== 'load') return action === 'wait'
        if (!state.shouldLoadMore) return false
      } else if (kind === 'refresh' && active.current) {
        refreshPending.current = true
        return false
      }

      // A new search or refresh reads the current results from the top.
      if (kind !== 'more') {
        refreshPending.current = false
        pendingFollowedBasis.current = undefined
      }
      active.current?.abort()
      const controller = new AbortController()
      active.current = controller
      const requestGeneration = generation.current
      const includePeopleAndTopics = withUsersAndTopics && props.includeUsersAndTopics
      if (kind === 'search') failedGeneration.current = undefined
      if (failure) setLoading(true)
      const loadingTimer =
        kind === 'search'
          ? setTimeout(() => {
              if (active.current === controller) setLoading(true)
            }, 500)
          : undefined

      const { q: term, s: sort, f: filter, ct: contractType, tf, gids, li, hb } = searchParams
      const previous = kind === 'more' ? state.contracts : undefined
      const loaded = kind === 'refresh' && live ? state.contracts : undefined
      const params: APIParams<'search-markets-full'> = {
        term,
        sort,
        filter,
        contractType,
        topicSlug: tf || undefined,
        creatorId: additionalFilter?.creatorId,
        token: 'MANA',
        gids,
        liquidity: li ? parseInt(li) : undefined,
        hasBets: hb,
      }
      try {
        // What a followed list was read from is saved only with the results
        // that commit, so a failed or abandoned refresh is retried on return.
        // Both lists' first pages come with it, read with the page itself:
        // the follows for Following, the member's Topics for Followed topics.
        const pageRead: ResultPage | Promise<ResultPage> = directory
          ? { contracts: [], shouldLoadMore: false }
          : following
            ? fetchFollowed(following, term, previous?.length ?? 0, controller.signal)
            : followedView && kind !== 'more'
              ? fetchFollowedTopics(params, controller.signal)
              : loaded?.length
                ? fetchLoadedWindow(params, loaded, controller.signal)
                : fetchMarketWindow(params, previous, controller.signal)
        const [page, users, topics] = await Promise.all([
          pageRead,
          includePeopleAndTopics && searchParams.t !== 'Topics'
            ? searchUsers(term, USERS_PER_PAGE)
            : undefined,
          includePeopleAndTopics && searchParams.t !== 'Users'
            ? searchGroups({ term, limit: TOPICS_PER_PAGE, type: 'lite' })
            : undefined,
        ])
        const followedBasis = kind === 'more' ? state.followedBasis : page.followedBasis
        if (active.current !== controller) {
          return shouldRetryStaleSearchRequest(
            kind !== 'more',
            requestGeneration,
            generation.current
          )
        }

        if (
          kind === 'refresh' &&
          (followedView ||
            page.contracts.length !== state.contracts?.length ||
            page.contracts.some((contract, i) => contract.id !== state.contracts?.[i]?.id))
        ) {
          props.beforeRefreshCommit?.(followedView ? 'restart' : 'preserve')
          setRefreshRevision((revision) => revision + 1)
        }
        setState({
          key,
          query: term,
          contracts: previous ? [...previous, ...page.contracts] : page.contracts,
          users: includePeopleAndTopics ? users : hasCurrentResults ? state.users : undefined,
          topics: includePeopleAndTopics
            ? topics?.lite
            : hasCurrentResults
              ? state.topics
              : undefined,
          shouldLoadMore: page.shouldLoadMore,
          followedBasis,
        })
        completedInThisMount.current = true
        setFailed(undefined)
        return page.shouldLoadMore
      } catch (error) {
        if (active.current !== controller) {
          return shouldRetryStaleSearchRequest(
            kind !== 'more',
            requestGeneration,
            generation.current
          )
        }
        if (kind === 'search') failedGeneration.current = requestGeneration
        console.error('Error fetching search results:', error)
        setFailed({ key, kind })
        return false
      } finally {
        clearTimeout(loadingTimer)
        if (active.current === controller) {
          active.current = undefined
          setLoading(false)
          if (refreshPending.current) setRefreshCheck((count) => count + 1)
        }
      }
    }
  )

  const invalidate = useEvent(() => {
    generation.current++
    refreshPending.current = false
    pendingFollowedBasis.current = undefined
    active.current?.abort()
    active.current = undefined
    setLoading(false)
  })
  useSafeLayoutEffect(invalidate, [key, isReady, invalidate])

  const checkFollowedResults = useEvent(async (signal: AbortSignal) => {
    if (!hasCurrentResults) return
    try {
      const basis = await readFollowedBasis(signal)
      if (signal.aborted || document.hidden) return
      queueFollowedRefresh(basis)
    } catch (error) {
      if (signal.aborted) return
      console.error('Could not check what the list follows', error)
      setFailed({ key, kind: 'refresh' })
    }
  })
  const queueFollowedRefresh = useEvent((basis: string) => {
    if (state.followedBasis === basis && !active.current) {
      // The list is what the member follows now: an earlier failure is over.
      if (failure === 'refresh') setFailed(undefined)
      return
    }
    pendingFollowedBasis.current = basis
    refreshBrowseResults()
  })
  useEffect(() => {
    if (!followedView || !isReady || !visible) return
    const controller = new AbortController()
    void checkFollowedResults(controller.signal)
    return () => controller.abort()
  }, [followedView, key, isReady, visible, checkFollowedResults])

  const runBrowseRefresh = useEvent(() => {
    if (!isReady || document.hidden || active.current || !refreshPending.current) return
    if (hasCurrentResults) {
      // Outside the live view, the results start again from the top.
      const basis = pendingFollowedBasis.current
      if (basis !== undefined && state.followedBasis === basis) {
        refreshPending.current = false
        pendingFollowedBasis.current = undefined
        return
      }
      void querySearchResults(live || followedView ? 'refresh' : 'search', false)
    } else if (failure === 'search') {
      void querySearchResults('search')
    }
  })
  // Recheck accepted requests when the active request ends or the tab returns.
  useEffect(() => {
    if (visible) runBrowseRefresh()
  }, [refreshCheck, visible, runBrowseRefresh])

  const requestDebounceMs = getSearchRequestDebounceMs(
    searchParams.q,
    completedInThisMount.current ? state.query : undefined,
    initialQuery.current ?? searchParams.q
  )
  useDebouncedEffect(
    () => {
      if (!isReady) return
      initialQuery.current ??= searchParams.q
      if (!hasCurrentResults) void querySearchResults('search')
    },
    // Filter changes and deep links are explicit. Only coalesce typed terms.
    props.memberId ? (requestDebounceMs > 50 && searchParams.q ? 180 : 0) : requestDebounceMs,
    [isReady, key]
  )

  const exclusionsKey = JSON.stringify([
    additionalFilter?.excludeContractIds,
    additionalFilter?.excludeGroupSlugs,
    additionalFilter?.excludeUserIds,
  ])
  const contracts = useMemo(() => {
    if (!hasCurrentResults || !state.contracts) return undefined
    const [contractIds, groupSlugs, userIds] = JSON.parse(exclusionsKey) as (string[] | null)[]
    return uniqBy(
      state.contracts.filter(
        (contract) =>
          !contractIds?.includes(contract.id) &&
          !groupSlugs?.some((slug) => contract.groupSlugs?.includes(slug)) &&
          !userIds?.includes(contract.creatorId)
      ),
      'id'
    )
  }, [hasCurrentResults, state.contracts, exclusionsKey])
  const searchError = failure === 'search' || failure === 'more'
  return {
    contracts,
    users: hasCurrentResults ? state.users : undefined,
    topics: hasCurrentResults ? state.topics : undefined,
    visible,
    loading,
    searchError,
    refreshError: failure === 'refresh',
    refreshRevision,
    retrySearch: () => querySearchResults(failure ?? 'search'),
    shouldLoadMore: !searchError && (!hasCurrentResults || state.shouldLoadMore),
    loadMoreContracts: () => querySearchResults('more'),
    refreshContracts: () => querySearchResults('search', false),
    refreshBrowseResults,
  }
}

/** The member's Topics, which the Followed topics list is read from. */
async function readMembershipBasis(signal: AbortSignal) {
  const memberships = await api('get-my-group-roles', {}, { signal, cache: 'no-store' })
  return followedTopicsBasis(memberships.map(({ groupId }) => groupId))
}

type ResultPage = {
  contracts: FullMarketSearchResult[]
  shouldLoadMore: boolean
  // A followed list's first page: what it was read from, in the same read as
  // the page. Following's follows, or Followed topics' Topics.
  followedBasis?: string
}

async function fetchFollowed(
  userId: string,
  term: string,
  offset: number,
  signal: AbortSignal
): Promise<ResultPage> {
  const { contracts, totalCount, followFingerprint } = await api(
    'get-watched-markets',
    {
      userId,
      term,
      limit: CONTRACTS_PER_SEARCH_PAGE,
      offset,
      ...(offset === 0 && { includeFollowFingerprint: true }),
    },
    { signal }
  )
  return {
    contracts,
    shouldLoadMore:
      contracts.length > 0 && offset + contracts.length < Math.min(totalCount, MAX_WATCHED_MARKETS),
    followedBasis: followFingerprint,
  }
}

/** Followed topics' first page, and the member's Topics it was read from. */
async function fetchFollowedTopics(
  params: APIParams<'search-markets-full'>,
  signal: AbortSignal
): Promise<ResultPage> {
  const limit = CONTRACTS_PER_SEARCH_PAGE
  const { contracts, followedBasis } = await api(
    'search-followed-markets',
    { ...omit(params, 'topicSlug', 'gids'), offset: 0, limit },
    { signal }
  )
  return { contracts, shouldLoadMore: contracts.length === limit, followedBasis }
}

async function fetchMarketWindow(
  params: APIParams<'search-markets-full'>,
  previous: FullMarketSearchResult[] | undefined,
  signal: AbortSignal
) {
  const count = CONTRACTS_PER_SEARCH_PAGE
  const endpoint = params.topicSlug === 'recent' ? 'recent-markets' : 'search-markets-full'
  const useCursor = params.sort === 'newest' && (endpoint !== 'recent-markets' || !!params.term)
  const contracts: FullMarketSearchResult[] = []
  let offset = previous?.length ?? 0
  let last = previous?.at(-1)
  let shouldLoadMore = useCursor || offset <= MAX_MARKET_SEARCH_OFFSET
  while (shouldLoadMore && contracts.length < count) {
    const limit = Math.min(MAX_MARKET_SEARCH_LIMIT, count - contracts.length)
    const pagination =
      useCursor && last
        ? { offset: 0, beforeTime: last.createdTime, beforeId: last.id }
        : { offset }
    const page = await api(endpoint, { ...params, ...pagination, limit }, { signal })
    contracts.push(...page)
    offset += page.length
    last = page.at(-1)
    shouldLoadMore = page.length === limit && (useCursor || offset <= MAX_MARKET_SEARCH_OFFSET)
  }
  return { contracts, shouldLoadMore }
}

/**
 * A live refresh of the loaded markets (see isLiveBrowseView): the newest
 * markets, down to the last one loaded. Markets created since go on top and
 * none drops off the bottom. It pages on by the newest-first cursor until a
 * market older than the window shows there are more, or the results end.
 */
async function fetchLoadedWindow(
  params: APIParams<'search-markets-full'>,
  loaded: FullMarketSearchResult[],
  signal: AbortSignal
) {
  const last = loaded[loaded.length - 1]
  // The server's order: newest first, then by id within a millisecond.
  const inWindow = (contract: FullMarketSearchResult) =>
    contract.createdTime > last.createdTime ||
    (contract.createdTime === last.createdTime && contract.id <= last.id)
  const contracts: FullMarketSearchResult[] = []
  let cursor: FullMarketSearchResult | undefined
  for (;;) {
    // One more than was loaded, so that without new markets one page shows
    // whether there are more.
    const limit = Math.min(
      MAX_MARKET_SEARCH_LIMIT,
      Math.max(CONTRACTS_PER_SEARCH_PAGE, loaded.length + 1 - contracts.length)
    )
    const pagination = cursor
      ? { offset: 0, beforeTime: cursor.createdTime, beforeId: cursor.id }
      : { offset: 0 }
    const page = await api('search-markets-full', { ...params, ...pagination, limit }, { signal })
    const past = page.findIndex((contract) => !inWindow(contract))
    if (past >= 0)
      return {
        contracts: [...contracts, ...page.slice(0, past)],
        shouldLoadMore: true,
      }
    contracts.push(...page)
    if (page.length < limit) return { contracts, shouldLoadMore: false }
    cursor = page[page.length - 1]
  }
}
