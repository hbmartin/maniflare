'use client'
import { useEvent } from 'client-common/hooks/use-event'
import { usePersistentInMemoryState } from 'client-common/hooks/use-persistent-in-memory-state'
import { useSafeLayoutEffect } from 'client-common/hooks/use-safe-layout-effect'
import clsx from 'clsx'
import { FullMarketSearchResult } from 'common/api/market-search-types'
import { FullUser } from 'common/api/user-types'
import { Contract, isMultiCpmm } from 'common/contract'
import { LiteGroup } from 'common/group'
import {
  getLoadMoreRequestAction,
  getSearchRequestDebounceMs,
  shouldRetryStaleSearchRequest,
} from 'common/search-request-coordination'
import { buildArray } from 'common/util/array'
import { capitalize, groupBy, sample, uniqBy } from 'lodash'
import { FocusEvent, ReactNode, useEffect, useRef, useState } from 'react'
import { Button } from 'web/components/buttons/button'
import { AddContractToGroupButton } from 'web/components/topics/add-contract-to-group-modal'
import { useDebouncedEffect } from 'web/hooks/use-debounced-effect'
import { usePersistentLocalState } from 'web/hooks/use-persistent-local-state'
import { usePersistentQueriesState } from 'web/hooks/use-persistent-query-state'
import { api, searchGroups } from 'web/lib/api/api'
import { track } from 'web/lib/service/analytics'
import { searchUsers } from 'web/lib/api/users'
import { Col } from './layout/col'
import { Row } from './layout/row'

import { APIParams, APIResponse } from 'common/api/schema'
import { SEARCH_TOPICS_TO_SUBTOPICS } from 'common/topics'
import { removeEmojis } from 'common/util/string'
import { DAY_MS } from 'common/util/time'
import { isEqual } from 'lodash'
import { LoadMoreUntilNotVisible } from 'web/components/widgets/visibility-observer'
import { useAPIGetter } from 'web/hooks/use-api-getter'
import { useIsMobile } from 'web/hooks/use-is-mobile'
import { useIsPageVisible } from 'web/hooks/use-page-visible'
import { useUser } from 'web/hooks/use-user'
import { CombinedResults } from './contract/combined-results'
import { LoadingContractRow } from './contract/contracts-table'
import { Spacer } from './layout/spacer'
import { ContractFilters } from './search/contract-filters'
import { SearchInput } from './search/search-input'
import { UserResults } from './search/user-results'
import { BrowseTopicPills } from './topics/browse-topic-pills'
import { Carousel } from './widgets/carousel'
import { LiveRegion } from './widgets/live-region'

const CONTRACTS_PER_SEARCH_PAGE = 40
const MIN_MARKETS_FOR_TOPIC_ROW = 10

const USERS_PER_PAGE = 100
const TOPICS_PER_PAGE = 100

export const SORTS = [
  { label: 'Best', value: 'score' },
  { label: 'Hot', value: 'freshness-score' },
  { label: 'Liquidity', value: 'liquidity' },
  { label: 'Subsidy', value: 'subsidy' },
  { label: 'New', value: 'newest' },
  { label: 'Closing soon', value: 'close-date' },
  { label: 'Daily change', value: 'daily-score' },
  { label: '24h volume', value: '24-hour-vol' },
  { label: 'Total traders', value: 'most-popular' },
  { label: 'Last activity', value: 'last-updated' },
  { label: 'Just resolved', value: 'resolve-date' },
  { label: 'Bounty amount', value: 'bounty-amount' },
  { label: 'High %', value: 'prob-descending' },
  { label: 'Low %', value: 'prob-ascending' },
  { label: 'Mid %', value: 'prob-50' },
  { label: '🎲 Random!', value: 'random' },
] as const

export const predictionMarketSorts = new Set([
  'daily-score',
  '24-hour-vol',
  'liquidity',
  'subsidy',
  'close-date',
  'resolve-date',
  'most-popular',
  'prob-descending',
  'prob-ascending',
  'prob-50',
  'freshness-score',
])

export const bountySorts = new Set(['bounty-amount'])

const probSorts = new Set(['prob-descending', 'prob-ascending', 'prob-50'])

export const BOUNTY_MARKET_SORTS = SORTS.filter(
  (item) => !predictionMarketSorts.has(item.value)
)

export const POLL_SORTS = BOUNTY_MARKET_SORTS.filter(
  (item) => !bountySorts.has(item.value)
)

export const PREDICTION_MARKET_SORTS = SORTS.filter(
  (item) => !bountySorts.has(item.value) && !probSorts.has(item.value)
)

export const PREDICTION_MARKET_PROB_SORTS = SORTS.filter(
  (item) => !bountySorts.has(item.value)
)

export type Sort = (typeof SORTS)[number]['value']

export const FILTERS = [
  { label: 'Any status', value: 'all' },
  { label: 'Open', value: 'open' },
  { label: 'Closing in 7 days', value: 'closing-week' },
  { label: 'Closing in 30 days', value: 'closing-month' },
  { label: 'Closing in 90 days', value: 'closing-90-days' },
  { label: 'Closed', value: 'closed' },
  { label: 'Resolved', value: 'resolved' },
  { label: 'Uncertain', value: 'uncertain' },
] as const

export type Filter = (typeof FILTERS)[number]['value']

export const CONTRACT_TYPES = [
  { label: 'Any type', value: 'ALL' },
  { label: 'Yes/No', value: 'BINARY' },
  { label: 'Multiple Choice', value: 'MULTIPLE_CHOICE' },
  { label: 'Set', value: 'INDEPENDENT_MULTIPLE_CHOICE' },
  { label: 'Dependent MC', value: 'DEPENDENT_MULTIPLE_CHOICE' },
  { label: 'Numeric', value: 'PSEUDO_NUMERIC' },
  { label: 'Date', value: 'DATE' },
  { label: 'Bounty', value: 'BOUNTIED_QUESTION' },
  { label: 'Stock', value: 'STONK' },
  { label: 'Poll', value: 'POLL' },
] as const

export const DEFAULT_SORT = 'score'
export const DEFAULT_SORTS = ['freshness-score', 'newest']
export const DEFAULT_BOUNTY_SORTS = ['bounty-amount']

export const DEFAULT_FILTERS = []
export const DEFAULT_FILTER = 'all'

export const DEFAULT_CONTRACT_TYPE = 'ALL'
export const DEFAULT_CONTRACT_TYPES = []

export const DEFAULT_TIER = '00000'

export type ContractTypeType = (typeof CONTRACT_TYPES)[number]['value']
type SearchType = 'Users' | 'Questions' | undefined

export type SearchParams = {
  [QUERY_KEY]: string
  [SORT_KEY]: Sort
  [FILTER_KEY]: Filter
  [CONTRACT_TYPE_KEY]: ContractTypeType
  [SEARCH_TYPE_KEY]: SearchType
  [TOPIC_FILTER_KEY]: string
  [GROUP_IDS_KEY]: string
  [LIQUIDITY_KEY]: string // empty string or stringified number
  [HAS_BETS_KEY]: '0' | '1'
}

export const QUERY_KEY = 'q'
export const SORT_KEY = 's'
export const FILTER_KEY = 'f'
export const CONTRACT_TYPE_KEY = 'ct'
export const SEARCH_TYPE_KEY = 't'
export const MARKET_TIER_KEY = 'mt'
export const TOPIC_FILTER_KEY = 'tf'
export const GROUP_IDS_KEY = 'gids'
export const LIQUIDITY_KEY = 'li'
export const HAS_BETS_KEY = 'hb'

export type SearchAdditionalFilter = {
  creatorId?: string
  excludeContractIds?: string[]
  excludeGroupSlugs?: string[]
  excludeUserIds?: string[]
}

type SearchState = {
  contracts: FullMarketSearchResult[] | undefined
  users: FullUser[] | undefined
  topics: LiteGroup[] | undefined
  shouldLoadMore: boolean
}

type SearchProps = {
  persistPrefix: string
  defaultSort?: Sort
  defaultFilter?: Filter
  defaultContractType?: ContractTypeType
  defaultSearchType?: SearchType
  additionalFilter?: SearchAdditionalFilter
  highlightContractIds?: string[]
  onContractClick?: (contract: Contract) => void
  hideActions?: boolean
  headerClassName?: string
  isWholePage?: boolean
  // used to determine if search params should be updated in the URL
  useUrlParams?: boolean
  autoFocus?: boolean
  emptyState?: ReactNode
  hideSearch?: boolean
  hideContractFilters?: boolean
  topicSlug?: string
  contractsOnly?: boolean
  hideSearchTypes?: boolean
  hideAvatars?: boolean
  initialTopics?: LiteGroup[]
  showTopicsFilterPills?: boolean
  refreshOnVisible?: boolean
  showHotTopics?: boolean
  // Extra pills rendered as their own row below the sort/filter controls.
  extraFilterPills?: ReactNode
}

// Collect all group IDs from SEARCH_TOPICS_TO_SUBTOPICS to filter out duplicates
const getDefaultTopicGroupIds = (): Set<string> => {
  const groupIds = new Set<string>()
  Object.values(SEARCH_TOPICS_TO_SUBTOPICS).forEach((subtopics) => {
    subtopics.forEach((subtopic) => {
      subtopic.groupIds.forEach((id) => groupIds.add(id))
    })
  })
  return groupIds
}

// Collect all subtopic names (without emojis) to filter out duplicates
const getDefaultTopicNames = (): Set<string> => {
  const names = new Set<string>()
  // Add parent topic names
  Object.keys(SEARCH_TOPICS_TO_SUBTOPICS).forEach((topic) => {
    names.add(removeEmojis(topic).toLowerCase().trim())
  })
  // Add subtopic names
  Object.values(SEARCH_TOPICS_TO_SUBTOPICS).forEach((subtopics) => {
    subtopics.forEach((subtopic) => {
      names.add(removeEmojis(subtopic.name).toLowerCase().trim())
    })
  })
  return names
}

const DEFAULT_TOPIC_GROUP_IDS = getDefaultTopicGroupIds()
const DEFAULT_TOPIC_NAMES = getDefaultTopicNames()

export function Search(props: SearchProps) {
  const {
    defaultSort,
    defaultFilter,
    defaultContractType,
    defaultSearchType,
    additionalFilter,
    onContractClick,
    hideActions,
    highlightContractIds,
    headerClassName,
    persistPrefix,
    isWholePage,
    useUrlParams,
    autoFocus,
    hideContractFilters,
    topicSlug = '',
    contractsOnly,
    hideSearch,
    hideSearchTypes,
    hideAvatars,
    showTopicsFilterPills,
    refreshOnVisible,
    showHotTopics,
    initialTopics,
    extraFilterPills,
  } = props

  // Filter hot topics to exclude duplicates of default topics and subtopics
  const hotTopics = (initialTopics ?? [])
    .filter((topic) => {
      // Filter out if the topic's ID is in any default subtopic groupIds
      if (DEFAULT_TOPIC_GROUP_IDS.has(topic.id)) return false
      // Filter out if the topic's name matches a default topic or subtopic name
      const normalizedName = removeEmojis(topic.name).toLowerCase().trim()
      if (DEFAULT_TOPIC_NAMES.has(normalizedName)) return false
      return true
    })
    .slice(0, 30)

  const isMobile = useIsMobile()
  const user = useUser()
  const [searchParams, setSearchParams, isReady] = useSearchQueryState({
    defaultSort,
    defaultFilter,
    defaultContractType,
    defaultSearchType,
    useUrlParams,
    persistPrefix,
  })

  const query = searchParams[QUERY_KEY]
  const searchType = searchParams[SEARCH_TYPE_KEY]
  const filter = searchParams[FILTER_KEY]
  const contractType = searchParams[CONTRACT_TYPE_KEY]
  const groupIds = searchParams[GROUP_IDS_KEY]
  const hasBets = searchParams[HAS_BETS_KEY] === '1'
  if (topicSlug) searchParams[TOPIC_FILTER_KEY] = topicSlug

  const topicFilter = searchParams[TOPIC_FILTER_KEY]
  const selectedFollowed = topicFilter === 'followed'
  const showSearchTypes =
    !!query && !hideSearchTypes && !contractsOnly && !selectedFollowed
  const {
    contracts,
    users,
    topics,
    loading,
    searchError,
    retrySearch,
    shouldLoadMore,
    loadMoreContracts,
    refreshContracts,
  } = useSearchResults({
    persistPrefix,
    searchParams: searchParams,
    includeUsersAndTopics: showSearchTypes,
    isReady,
    additionalFilter,
  })
  const visible = useIsPageVisible()
  useEffect(() => {
    if (visible && refreshOnVisible) {
      refreshContracts()
    }
  }, [visible, refreshOnVisible])

  const showTopics = topics && topics.length > 0 && query && query.length > 0
  const showUsers = users && users.length > 0 && query && query.length > 0
  const searchInputId = `${persistPrefix}-search-input`
  const searchResultsId = `${persistPrefix}-search-results`
  const searchInstructionsId = `${persistPrefix}-search-instructions`
  const totalResults =
    (contracts?.length ?? 0) + (topics?.length ?? 0) + (users?.length ?? 0)
  const searchAnnouncement =
    query.length === 0
      ? ''
      : loading
      ? `Searching for ${query}`
      : `${totalResults} results for ${query}`

  const onChange = (changes: Partial<SearchParams>) => {
    setSearchParams(changes)
    if (isWholePage) window.scrollTo(0, 0)
  }

  const setQuery = (query: string) => onChange({ [QUERY_KEY]: query })
  const nonTopicSearchKey = JSON.stringify({
    ...searchParams,
    [GROUP_IDS_KEY]: '',
    [TOPIC_FILTER_KEY]: '',
  })
  const hasCurrentContracts = contracts !== undefined
  const hasEnoughMarkets = (contracts?.length ?? 0) >= MIN_MARKETS_FOR_TOPIC_ROW
  const [topicRowSearchKey, setTopicRowSearchKey] = useState<string>()
  useSafeLayoutEffect(() => {
    if (showTopicsFilterPills && hasCurrentContracts) {
      setTopicRowSearchKey(hasEnoughMarkets ? nonTopicSearchKey : undefined)
    }
  }, [
    showTopicsFilterPills,
    hasCurrentContracts,
    hasEnoughMarkets,
    nonTopicSearchKey,
  ])

  // Keep controls and their scroll position while a topic replaces results.
  // A different text search or other filter starts with its own result count.
  const showTopicRow =
    showTopicsFilterPills &&
    (hasCurrentContracts
      ? hasEnoughMarkets
      : !searchError && topicRowSearchKey === nonTopicSearchKey)
  const hasTopicFilter = !!(groupIds || topicFilter)
  const showClearTopic =
    showTopicsFilterPills && !showTopicRow && hasTopicFilter

  const focusedTopic = useRef<HTMLButtonElement | undefined>(undefined)
  const clearTopicButton = useRef<HTMLButtonElement>(null)
  const changeTopic = (
    changes: Partial<SearchParams>,
    trigger: HTMLButtonElement
  ) => {
    focusedTopic.current =
      document.activeElement === trigger ? trigger : undefined
    onChange(changes)
  }
  const onTopicBlur = (event: FocusEvent<HTMLElement>) => {
    if (event.target === focusedTopic.current && event.relatedTarget) {
      focusedTopic.current = undefined
    }
  }
  useSafeLayoutEffect(() => {
    const trigger = focusedTopic.current
    if (!trigger) return
    if (!trigger.isConnected) {
      focusedTopic.current = undefined
      if (document.activeElement === document.body) {
        const next =
          clearTopicButton.current ?? document.getElementById(searchInputId)
        next?.focus({ preventScroll: true })
      }
    } else if (hasCurrentContracts || searchError) {
      focusedTopic.current = undefined
    }
  }, [
    showTopicRow,
    showClearTopic,
    hasCurrentContracts,
    searchError,
    searchInputId,
  ])

  const clearTopicFilter = (trigger: HTMLButtonElement) => {
    track('select search topic', { topic: 'all' })
    changeTopic({ [GROUP_IDS_KEY]: '', [TOPIC_FILTER_KEY]: '' }, trigger)
  }

  const answersMatchingQuery = contracts?.flatMap((c) =>
    isMultiCpmm(c)
      ? c.answers
          .filter((a) => a.text.toLowerCase().includes(query.toLowerCase()))
          .slice(0, 2)
      : []
  )
  const answersByContractId =
    query !== '' ? groupBy(answersMatchingQuery, 'contractId') : undefined
  const emptyContractsState =
    props.emptyState ??
    (filter !== 'all' || contractType !== 'ALL' ? (
      <Col className="mt-2 items-center gap-3">
        <span className="text-ink-700 text-center">
          No questions found under this filter.
        </span>
        <Button
          onClick={() =>
            onChange({
              [FILTER_KEY]: 'all',
              [CONTRACT_TYPE_KEY]: 'ALL',
              [TOPIC_FILTER_KEY]: '',
            })
          }
          color="gray-outline"
        >
          Clear filter
        </Button>
      </Col>
    ) : query ? (
      <NoResults />
    ) : (
      <Col className="text-ink-700 mx-2 my-6 text-center">
        No questions yet.
        {topicSlug && (
          <Row className={'mt-2 w-full items-center justify-center'}>
            <AddContractToGroupButton groupSlug={topicSlug} />
          </Row>
        )}
      </Col>
    ))
  const ALL_PARENT_TOPICS = Object.keys(SEARCH_TOPICS_TO_SUBTOPICS)

  const selectedTopic = groupIds
    ? ALL_PARENT_TOPICS.find((topic) =>
        SEARCH_TOPICS_TO_SUBTOPICS[topic].some((subtopic) =>
          groupIds.split(',').some((id) => subtopic.groupIds.includes(id))
        )
      )
    : undefined
  const selectedSubTopic = selectedTopic
    ? SEARCH_TOPICS_TO_SUBTOPICS[selectedTopic].find(
        (subtopic) => groupIds === subtopic.groupIds.join(',')
      )
    : undefined
  const selectedAll = !hasTopicFilter
  const knownTopicName = initialTopics?.find(
    (topic) => topic.slug === topicFilter
  )?.name
  const { data: lookedUpTopic } = useAPIGetter(
    'group/:slug',
    showClearTopic && topicFilter && !selectedFollowed && !knownTopicName
      ? { slug: topicFilter }
      : undefined
  )
  const activeTopicName = selectedFollowed
    ? 'Followed'
    : topicFilter
    ? removeEmojis(
        knownTopicName ||
          (lookedUpTopic?.slug === topicFilter ? lookedUpTopic.name : '') ||
          topicFilter.replace(/[-_]+/g, ' ')
      )
    : removeEmojis(selectedSubTopic?.name ?? selectedTopic ?? 'Selected topics')
  const {
    data: followedGroupsData,
    loading: isLoadingFollowedGroups,
    refresh: refreshFollowedGroups,
  } = useAPIGetter(
    'search-my-groups',
    {
      limit: 150,
      type: 'lite',
      term: query,
    },
    undefined,
    undefined,
    !!user && selectedFollowed
  )
  const [followedCount, setFollowedCount] = useState<number>(0)
  // Refresh the followed count when the page is visible
  useEffect(() => {
    if (visible && selectedFollowed && user?.id) {
      api('get-my-group-roles', {}).then((memberships) => {
        setFollowedCount(memberships.length)
      })
    }
  }, [visible, selectedFollowed, user?.id])

  // Refresh groups that they're following if the followed count changes
  useEffect(() => {
    if (visible && selectedFollowed) {
      refreshFollowedGroups()
      refreshContracts()
    }
  }, [followedCount])

  const usersFollowedGroups = followedGroupsData?.lite
  const followedGroupsCount = followedGroupsData?.lite?.length ?? 0
  const shouldLoadTrendingTopics =
    !!user &&
    (user.createdTime > Date.now() - DAY_MS ||
      (followedGroupsCount < 5 && !!followedGroupsData))
  const shouldShowTrendingTopics = selectedFollowed && shouldLoadTrendingTopics
  const shouldShowALotOfTrendingTopics =
    shouldShowTrendingTopics && contracts?.length === 0

  const { data: trendingTopicsData, loading: isLoadingTrendingTopics } =
    useAPIGetter(
      'search-groups',
      {
        limit: 100,
        type: 'lite',
        term: query,
      },
      undefined,
      undefined,
      shouldLoadTrendingTopics
    )
  const trendingTopics = trendingTopicsData?.lite.filter(
    (topic) => !(usersFollowedGroups ?? []).some((t) => t.id === topic.id)
  )

  return (
    <Col className="w-full">
      <Col className={clsx('bg-canvas-0 sticky top-0 z-20', headerClassName)}>
        <Col
          className={clsx((showTopicRow || !showTopicsFilterPills) && 'mb-2')}
        >
          {showTopicRow && (
            <Row
              className="border-ink-100 dark:border-ink-200 items-baseline gap-4 border-b pb-2"
              onBlurCapture={onTopicBlur}
            >
              <button
                type="button"
                aria-pressed={selectedAll}
                className={clsx(
                  'shrink-0 font-medium',
                  selectedAll ? 'text-primary-600' : 'text-ink-500'
                )}
                onClick={(event) => {
                  if (!selectedAll) clearTopicFilter(event.currentTarget)
                }}
              >
                All
              </button>
              <Carousel
                fadeEdges
                showArrowsOnHover
                labelsParentClassName="gap-4 items-baseline"
                className="min-w-0 flex-1"
              >
                {!!user?.id && (
                  <button
                    type="button"
                    aria-pressed={selectedFollowed}
                    className={clsx(
                      'font-medium',
                      selectedFollowed ? 'text-primary-600' : 'text-ink-500'
                    )}
                    onClick={(event) => {
                      if (!selectedFollowed) {
                        track('select search topic', { topic: 'followed' })
                        const changes: Partial<SearchParams> = {
                          [TOPIC_FILTER_KEY]: 'followed',
                          [GROUP_IDS_KEY]: '',
                        }
                        changeTopic(changes, event.currentTarget)
                      }
                    }}
                  >
                    Followed
                  </button>
                )}
                {ALL_PARENT_TOPICS.map((topic) => (
                  <button
                    key={topic}
                    type="button"
                    aria-pressed={selectedTopic === topic}
                    className={clsx(
                      'whitespace-nowrap font-medium',
                      selectedTopic === topic
                        ? 'text-primary-600'
                        : 'text-ink-500'
                    )}
                    onClick={(event) => {
                      if (selectedTopic != topic) {
                        track('select search topic', { topic })
                        // Join all group IDs for this topic's subtopics
                        const allGroupIds = SEARCH_TOPICS_TO_SUBTOPICS[topic]
                          .map((subtopic) => subtopic.groupIds)
                          .flat()
                        const changes: Partial<SearchParams> = {
                          [GROUP_IDS_KEY]: allGroupIds.join(','),
                          [TOPIC_FILTER_KEY]: '', // Clear direct topicSlug when a parent topic is selected
                        }
                        changeTopic(changes, event.currentTarget)
                      }
                    }}
                  >
                    {removeEmojis(topic)}
                  </button>
                ))}
                {showHotTopics &&
                  hotTopics.map((topic) => {
                    const isSelected = topicFilter === topic.slug
                    return (
                      <button
                        key={topic.id}
                        type="button"
                        aria-pressed={isSelected}
                        className={clsx(
                          'whitespace-nowrap font-medium',
                          isSelected ? 'text-primary-600' : 'text-ink-500'
                        )}
                        onClick={(event) => {
                          if (!isSelected) {
                            track('select search topic', { topic: topic.slug })
                            const changes: Partial<SearchParams> = {
                              [TOPIC_FILTER_KEY]: topic.slug,
                              [GROUP_IDS_KEY]: '',
                            }
                            changeTopic(changes, event.currentTarget)
                          }
                        }}
                      >
                        {removeEmojis(topic.name)}
                      </button>
                    )
                  })}
              </Carousel>
            </Row>
          )}
        </Col>
        {!hideSearch && (
          <>
            <div id={searchInstructionsId} className="sr-only">
              Search for markets, users, and topics. Results update below as you
              type.
            </div>
            <SearchInput
              value={query}
              setValue={setQuery}
              placeholder={
                searchType === 'Users'
                  ? 'Search users'
                  : searchType === 'Questions' || contractsOnly
                  ? 'Search questions'
                  : isMobile
                  ? 'Search'
                  : 'Search questions, users, and topics'
              }
              // eslint-disable-next-line jsx-a11y/no-autofocus -- intentional: only true when opening the search popover, where focusing the input is expected
              autoFocus={autoFocus}
              loading={loading}
              inputId={searchInputId}
              listboxId={searchResultsId}
              instructionsId={searchInstructionsId}
              expanded={query.length > 0 && totalResults > 0}
            />
            <LiveRegion message={searchAnnouncement} />
          </>
        )}

        {showClearTopic && (
          <Row className="mt-2 flex-wrap items-baseline gap-x-2 gap-y-1 text-sm">
            <span className="text-ink-600">Topic: {activeTopicName}</span>
            <button
              ref={clearTopicButton}
              type="button"
              className="text-primary-700 border-primary-200 hover:bg-primary-50 rounded-full border px-3 py-0.5"
              onBlur={onTopicBlur}
              onClick={(event) => clearTopicFilter(event.currentTarget)}
            >
              Clear topic filter
            </button>
          </Row>
        )}

        {/* Subtopics row */}
        {selectedTopic &&
          Object.keys(SEARCH_TOPICS_TO_SUBTOPICS).some(
            (topic) => topic === selectedTopic
          ) && (
            <Carousel fadeEdges labelsParentClassName="gap-1 mt-3 mb-1.5 ">
              <button
                onClick={() => {
                  onChange({
                    [GROUP_IDS_KEY]: SEARCH_TOPICS_TO_SUBTOPICS[selectedTopic]
                      .map((subtopic) => subtopic.groupIds)
                      .flat()
                      .join(','),
                  })
                }}
                className={clsx(
                  'text-ink-500 whitespace-nowrap px-3 py-0.5 text-sm',
                  !selectedSubTopic &&
                    'text-primary-700 bg-primary-50 dark:bg-primary-100 rounded-full font-medium'
                )}
              >
                All
              </button>
              {SEARCH_TOPICS_TO_SUBTOPICS[selectedTopic]
                .filter(({ hideFromSearch }) => !hideFromSearch)
                .map(({ name, groupIds }) => (
                  <button
                    key={name}
                    className={clsx(
                      'text-ink-500 whitespace-nowrap px-3 py-0.5 text-sm',
                      searchParams[GROUP_IDS_KEY] === groupIds.join(',') &&
                        'text-primary-700 bg-primary-50 dark:bg-primary-100 rounded-full font-medium '
                    )}
                    onClick={() => {
                      if (searchParams[GROUP_IDS_KEY] === groupIds.join(',')) {
                        onChange({
                          [GROUP_IDS_KEY]: SEARCH_TOPICS_TO_SUBTOPICS[
                            selectedTopic
                          ]
                            .map((subtopic) => subtopic.groupIds)
                            .flat()
                            .join(','),
                        })
                      } else {
                        track('select search subtopic', { subtopic: name })
                        onChange({ [GROUP_IDS_KEY]: groupIds.join(',') })
                      }
                    }}
                  >
                    {removeEmojis(name)}
                  </button>
                ))}
            </Carousel>
          )}

        {!hideContractFilters && (
          <ContractFilters
            params={searchParams}
            updateParams={onChange}
            topicSlug={topicSlug}
            className={
              searchType && searchType !== 'Questions' ? 'invisible' : ''
            }
            extraFilterPills={extraFilterPills}
          />
        )}
      </Col>
      <Spacer h={1} />
      <div id={searchResultsId} role="listbox" aria-labelledby={searchInputId}>
        {selectedFollowed && (
          <Col className="mb-2">
            <>
              <Row className="text-ink-500 items-center gap-1 text-sm">
                <hr className="border-ink-300 ml-2 grow sm:ml-0" />
                <span>Your Followed Topics</span>
                <hr className="border-ink-300 mr-2 grow sm:mr-0" />
              </Row>
              {usersFollowedGroups ? (
                <BrowseTopicPills
                  className={'relative w-full px-2 py-1'}
                  topics={usersFollowedGroups}
                  clipOnMobile={true}
                />
              ) : isLoadingFollowedGroups ? (
                <div className="text-ink-500 px-2 py-3 text-sm">
                  Loading your followed topics...
                </div>
              ) : null}
            </>

            {shouldShowTrendingTopics && (
              <>
                <Row className="text-ink-500 items-center gap-1 text-sm">
                  <hr className="border-ink-300 ml-2 grow sm:ml-0" />
                  <span>Explore Topics To Follow</span>
                  <hr className="border-ink-300 mr-2 grow sm:mr-0" />
                </Row>
                {trendingTopics ? (
                  <BrowseTopicPills
                    className={'relative w-full px-2 py-1'}
                    topics={trendingTopics}
                    clipOnMobile={!shouldShowALotOfTrendingTopics}
                    initialShown={
                      shouldShowALotOfTrendingTopics ? 20 : undefined
                    }
                  />
                ) : isLoadingTrendingTopics ? (
                  <div className="text-ink-500 px-2 py-3 text-sm">
                    Loading trending topics...
                  </div>
                ) : null}
              </>
            )}
          </Col>
        )}
        {showSearchTypes && (
          <Col>
            {showTopics && (
              <>
                <Row className="text-ink-500 items-center gap-1 text-sm">
                  <hr className="border-ink-300 ml-2 grow sm:ml-0" />
                  <span>
                    {!query || !topics?.length
                      ? ''
                      : topics.length >= 100
                      ? '100+'
                      : `${topics.length}`}{' '}
                    {!query || !topics?.length ? 'Topics' : 'topics'}
                  </span>
                  <hr className="border-ink-300 mr-2 grow sm:mr-0" />
                </Row>
                <BrowseTopicPills
                  className={'relative w-full px-2 pb-4'}
                  topics={topics}
                />
              </>
            )}
            {showUsers && <UserResults userResults={users} />}
            {(showTopics || showUsers) && (
              <Row className="text-ink-500 items-center gap-1 text-sm">
                <hr className="border-ink-300 ml-2 grow sm:ml-0" />
                <span>
                  {!query || !contracts?.length
                    ? ''
                    : contracts.length >= 100
                    ? '100+'
                    : shouldLoadMore && !loading
                    ? `${contracts.length}+`
                    : `${contracts.length}`}{' '}
                  {!query || !contracts?.length ? 'Questions' : 'questions'}
                </span>
                <hr className="border-ink-300 mr-2 grow sm:mr-0" />
              </Row>
            )}
          </Col>
        )}

        {searchError && (
          <SearchErrorNotice onRetry={retrySearch} loading={loading} />
        )}
        {!contracts ? (
          searchError ? null : (
            <LoadingContractResults />
          )
        ) : contracts.length === 0 ? (
          emptyContractsState
        ) : (
          <>
            {contracts ? (
              <CombinedResults
                contracts={contracts}
                searchParams={searchParams}
                onContractClick={onContractClick}
                highlightContractIds={highlightContractIds}
                answersByContractId={answersByContractId}
                hideAvatars={hideAvatars}
                hideActions={hideActions}
                hasBets={hasBets}
              />
            ) : null}
            {!searchError && (
              <LoadMoreUntilNotVisible loadMore={loadMoreContracts} />
            )}
            {shouldLoadMore && <LoadingContractResults />}
            {!shouldLoadMore && !searchError && (
              <NoMoreResults params={searchParams} onChange={onChange} />
            )}
          </>
        )}
      </div>
    </Col>
  )
}

const NoResults = () => {
  const [message] = useState(
    sample([
      'no questions found x.x',
      'no questions found u_u',
      'no questions found T_T',
      'no questions found :c',
      'no questions found :(',
      'no questions found :(',
      'no questions found :(',
      'that search is too bananas for me 🍌',
      'only nothingness',
    ])
  )

  return (
    <span className="text-ink-700 mx-2 my-6 text-center">
      {capitalize(message)}
    </span>
  )
}

export const LoadingContractResults = () => {
  return (
    <Col className="w-full">
      <LoadingContractRow />
      <LoadingContractRow />
      <LoadingContractRow />
    </Col>
  )
}

export const SearchErrorNotice = (props: {
  onRetry: () => void
  loading: boolean
}) => {
  const { onRetry, loading } = props
  return (
    <Col role="alert" className="text-ink-700 my-6 items-center gap-3">
      <span>Questions couldn’t load. Please try again.</span>
      <Button color="gray-outline" onClick={onRetry} loading={loading}>
        Retry
      </Button>
    </Col>
  )
}

export const NoMoreResults = (props: {
  params: SearchParams
  onChange: (changes: Partial<SearchParams>) => void
}) => {
  const { params, onChange } = props
  const showReset =
    params[FILTER_KEY] !== 'all' || params[CONTRACT_TYPE_KEY] !== 'ALL'

  return (
    <div className="text-ink-500 mx-2 my-8 text-center">
      {showReset ? 'No more results under this filter. ' : 'No more results. '}
      {showReset && (
        <button
          className="text-primary-500 hover:underline focus:underline"
          onClick={() => {
            onChange({
              [FILTER_KEY]: 'all',
              [CONTRACT_TYPE_KEY]: 'ALL',
            })
          }}
        >
          Clear filter
        </button>
      )}
    </div>
  )
}

const FRESH_SEARCH_CHANGED_STATE: SearchState = {
  contracts: undefined,
  users: undefined,
  topics: undefined,
  shouldLoadMore: true,
}

export const useSearchResults = (props: {
  persistPrefix: string
  searchParams: SearchParams
  includeUsersAndTopics: boolean
  isReady: boolean
  additionalFilter?: SearchAdditionalFilter
}) => {
  const { persistPrefix, searchParams, isReady, additionalFilter } = props

  const [state, setState] = usePersistentInMemoryState<SearchState>(
    FRESH_SEARCH_CHANGED_STATE,
    `${persistPrefix}-contract-search`
  )
  const [loading, setLoading] = useState(false)
  const [failedSearch, setFailedSearch] = useState<{
    key: string
    fresh: boolean
  }>()
  const [lastSearchParams, setLastSearchParams] =
    usePersistentInMemoryState<SearchParams | null>(
      null,
      `${persistPrefix}-last-search-params`
    )

  const requestId = useRef(0)
  const paramsGeneration = useRef(0)
  const failedParamsGeneration = useRef<number | undefined>(undefined)
  const freshRequestAbortController = useRef<AbortController | undefined>(
    undefined
  )
  const initialQuery = useRef<string | undefined>(undefined)
  const completedInThisMount = useRef(false)

  useEffect(
    () => () => {
      freshRequestAbortController.current?.abort()
    },
    []
  )

  // Helper function to check if search parameters have meaningfully changed
  const searchParamsChanged = (
    current: SearchParams,
    previous: SearchParams | null
  ): boolean => {
    if (!previous) return true

    return (Object.keys(current) as (keyof SearchParams)[]).some(
      (key) => current[key] !== previous[key]
    )
  }

  const requestParamsChanged = () =>
    searchParamsChanged(searchParams, lastSearchParams)

  const querySearchResults = useEvent(
    async (freshQuery?: boolean, contractsOnly?: boolean) => {
      if (!isReady) return true
      // A visibility callback can be queued while the user changes filters.
      // Wait for the fresh page instead of paging new params from the old
      // offset. If that fresh request fails, stop the observer's timer loop.
      if (!freshQuery) {
        const action = getLoadMoreRequestAction(
          freshRequestAbortController.current !== undefined,
          requestParamsChanged(),
          failedParamsGeneration.current,
          paramsGeneration.current
        )
        if (action !== 'load') return action === 'wait'
      }
      const {
        q: query,
        s: sort,
        f: filter,
        ct: contractType,
        tf: topicSlug,
        gids,
        li: liquidity,
        hb: hasBets,
      } = searchParams

      const includeUsersAndTopics =
        !contractsOnly && props.includeUsersAndTopics

      if (freshQuery || state.shouldLoadMore) {
        const requestSearchKey = serializedSearchParams
        // Keep a failed load-more observer unmounted until its retry finishes,
        // so remounting it cannot start a duplicate request at the same offset.
        if (failedSearch?.key === requestSearchKey) setLoading(true)
        // A no-op load-more must not cancel an active fresh search. Only
        // replace the controller after we know this invocation will request.
        if (freshQuery) freshRequestAbortController.current?.abort()
        const abortController = new AbortController()
        if (freshQuery) {
          freshRequestAbortController.current = abortController
          failedParamsGeneration.current = undefined
        }
        const requestParamsGeneration = paramsGeneration.current
        const id = ++requestId.current
        const shouldRetryAfterStaleResult = () =>
          shouldRetryStaleSearchRequest(
            !!freshQuery,
            requestParamsGeneration,
            paramsGeneration.current
          )
        const finishFreshRequest = () => {
          if (
            freshQuery &&
            freshRequestAbortController.current === abortController
          ) {
            freshRequestAbortController.current = undefined
          }
        }
        let timeoutId: NodeJS.Timeout | undefined
        if (freshQuery) {
          timeoutId = setTimeout(() => {
            if (id === requestId.current) {
              setLoading(true)
            }
          }, 500)
        }
        try {
          const endpoint =
            topicSlug === 'recent' ? 'recent-markets' : 'search-markets-full'
          const useCursor =
            !freshQuery && sort === 'newest' && !!state.contracts?.length
          const marketApiParams: APIParams<'search-markets-full'> = {
            term: query,
            filter,
            sort,
            contractType,
            ...(useCursor
              ? {
                  offset: 0,
                  beforeTime:
                    state.contracts![state.contracts!.length - 1]?.createdTime,
                }
              : {
                  offset: freshQuery ? 0 : state.contracts?.length ?? 0,
                }),
            limit: CONTRACTS_PER_SEARCH_PAGE,
            topicSlug: topicSlug !== '' ? topicSlug : undefined,
            creatorId: additionalFilter?.creatorId,
            token: 'MANA',
            gids,
            liquidity: liquidity === '' ? undefined : parseInt(liquidity),
            hasBets,
          }
          const searchPromises: Promise<
            | APIResponse<'recent-markets'>
            | APIResponse<'search-markets-full'>
            | APIResponse<'search-users'>
            | APIResponse<'search-groups'>
          >[] = [
            api(endpoint, marketApiParams, {
              signal: abortController.signal,
            }),
          ]

          if (includeUsersAndTopics) {
            searchPromises.push(
              searchUsers(query, USERS_PER_PAGE),
              searchGroups({
                term: query,
                limit: TOPICS_PER_PAGE,
                type: 'lite',
              })
            )
          }

          const results = await Promise.all(searchPromises)

          if (id === requestId.current) {
            const newContracts = results[0] as FullMarketSearchResult[]
            const newUsers = includeUsersAndTopics
              ? (results[1] as FullUser[])
              : undefined
            const newTopics = includeUsersAndTopics
              ? (results[2] as APIResponse<'search-groups'>)
              : undefined

            const freshContracts = freshQuery
              ? newContracts
              : buildArray(state.contracts, newContracts)

            const shouldLoadMore =
              newContracts.length === CONTRACTS_PER_SEARCH_PAGE

            setState({
              contracts: freshContracts,
              users: includeUsersAndTopics ? newUsers : state.users,
              topics: includeUsersAndTopics ? newTopics?.lite : state.topics,
              shouldLoadMore,
            })

            // Store the search params that were used for this query
            if (freshQuery) {
              setLastSearchParams(searchParams)
              completedInThisMount.current = true
            }

            clearTimeout(timeoutId)
            finishFreshRequest()
            setFailedSearch(undefined)
            setLoading(false)

            return shouldLoadMore
          }
          finishFreshRequest()
          return shouldRetryAfterStaleResult()
        } catch (error) {
          clearTimeout(timeoutId)
          finishFreshRequest()
          if (error instanceof Error && error.name === 'AbortError') {
            return false
          }
          if (id !== requestId.current) return shouldRetryAfterStaleResult()
          if (freshQuery) {
            failedParamsGeneration.current = requestParamsGeneration
          }
          console.error('Error fetching search results:', error)
          setFailedSearch({ key: requestSearchKey, fresh: !!freshQuery })
          setLoading(false)
        }
      }
      return false
    }
  )

  const invalidateCurrentRequests = useEvent(() => {
    // Load-more requests intentionally do not replace the fresh-request abort
    // controller, but their result must still become stale as soon as params
    // change. Advance the generation before checking for a controller.
    paramsGeneration.current++
    requestId.current++
    // Pagination retries also set loading, but have no fresh controller.
    // Their stale completion cannot clear the busy state after invalidation.
    setLoading(false)
    const controller = freshRequestAbortController.current
    if (!controller) return

    // Invalidate before aborting so even an already-resolved continuation
    // cannot publish stale state. The debounced effect issues any replacement
    // required by the new params.
    freshRequestAbortController.current = undefined
    controller.abort()
  })

  const serializedSearchParams = JSON.stringify(searchParams)
  useSafeLayoutEffect(() => {
    // Invalidate a superseded request immediately. Waiting for the next
    // debounced request would let the old response land during that delay.
    invalidateCurrentRequests()
  }, [serializedSearchParams, invalidateCurrentRequests])

  // The URL query reaches searchParams a render after isReady, so the query
  // the page mounted with is whatever the first debounced pass over ready
  // params sees. Until then the current query stands in for it, which keeps
  // a deep-linked load as responsive as a blank one.
  // lastSearchParams outlives this mount, so until a request completes here
  // it may describe an earlier visit, and a deep-linked query would look
  // typed next to it.
  const requestDebounceMs = getSearchRequestDebounceMs(
    searchParams[QUERY_KEY],
    completedInThisMount.current ? lastSearchParams?.[QUERY_KEY] : undefined,
    initialQuery.current ?? searchParams[QUERY_KEY]
  )
  useDebouncedEffect(
    () => {
      // Whether this pass issues the first request or finds results restored
      // from an earlier visit, the query it sees is the one this mount
      // committed to, so typing after it waits like a keystroke.
      if (isReady && initialQuery.current === undefined) {
        initialQuery.current = searchParams[QUERY_KEY]
      }
      // One effect avoids duplicate initial requests. Term typing waits long
      // enough for ordinary keystroke bursts to settle; filter changes stay
      // responsive.
      if (state.contracts === undefined || requestParamsChanged()) {
        querySearchResults(true)
      }
    },
    requestDebounceMs,
    [isReady, serializedSearchParams]
  )

  // Persistent results are shared by the component key, so never render
  // stale params' rows while a replacement loads.
  const hasCurrentResults = !requestParamsChanged()
  const contracts =
    hasCurrentResults && state.contracts
      ? uniqBy(
          state.contracts.filter((c) => {
            return (
              !additionalFilter?.excludeContractIds?.includes(c.id) &&
              !additionalFilter?.excludeGroupSlugs?.some((slug) =>
                c.groupSlugs?.includes(slug)
              ) &&
              !additionalFilter?.excludeUserIds?.includes(c.creatorId)
            )
          }),
          'id'
        )
      : undefined

  const searchError = failedSearch?.key === serializedSearchParams
  return {
    contracts,
    users: hasCurrentResults ? state.users : undefined,
    topics: hasCurrentResults ? state.topics : undefined,
    loading,
    searchError,
    retrySearch: () => querySearchResults(failedSearch?.fresh ?? true),
    shouldLoadMore: searchError
      ? false
      : hasCurrentResults
      ? state.shouldLoadMore
      : true,
    loadMoreContracts: () => querySearchResults(false, true),
    refreshContracts: () => querySearchResults(true, true),
  }
}

export const useSearchQueryState = (props: {
  persistPrefix: string
  defaultSort?: Sort
  defaultFilter?: Filter
  defaultContractType?: ContractTypeType
  defaultSearchType?: SearchType
  useUrlParams?: boolean
  defaultTopicFilter?: string
  defaultLiquidityTier?: string
}) => {
  const {
    persistPrefix,
    defaultSort,
    defaultFilter,
    defaultContractType,
    defaultSearchType,
    useUrlParams,
    defaultTopicFilter,
    defaultLiquidityTier,
  } = props

  const defaults = {
    [QUERY_KEY]: '',
    [SORT_KEY]: defaultSort ?? 'score',
    [FILTER_KEY]: defaultFilter ?? 'all',
    [CONTRACT_TYPE_KEY]: defaultContractType ?? 'ALL',
    [SEARCH_TYPE_KEY]: defaultSearchType,
    [TOPIC_FILTER_KEY]: defaultTopicFilter ?? '',
    [GROUP_IDS_KEY]: '',
    [LIQUIDITY_KEY]: defaultLiquidityTier ?? '',
    [HAS_BETS_KEY]: '0' as '0' | '1',
  }

  const useHook = useUrlParams ? usePersistentQueriesState : useNothing
  const [queryState, updateQueryState, queryReady] = useHook(
    defaults,
    persistPrefix
  )
  const [localState, updateLocalState, localReady] = useLocalPartialUpdater(
    defaults,
    persistPrefix
  )

  // copy query state -> local state iff we are using query params and any params are set
  // only do this once on first load.
  useEffect(() => {
    if (
      queryReady &&
      localReady &&
      useUrlParams &&
      !isEqual(queryState, defaults)
    ) {
      updateLocalState(queryState)
    }
  }, [queryReady, localReady])

  const setState = useEvent((newState: Partial<SearchParams>) => {
    updateLocalState(newState)
    if (useUrlParams) updateQueryState(newState)
  })

  return [localState, setState, queryReady && localReady] as const
}

// shim for hook rules and types
const useNothing = <T,>(x: T, _: string) =>
  [x, (_: Partial<T>) => {}, true] as const satisfies any[]

const useLocalPartialUpdater = <T extends Record<string, string | undefined>>(
  defaults: T,
  persistPrefix: string
) => {
  const [state, setState, ready] = usePersistentLocalState(
    defaults,
    searchLocalKey(persistPrefix)
  )

  const updateState = (
    newState: Partial<T> | ((prevState: T) => Partial<T>)
  ) => {
    if (typeof newState === 'function') {
      setState((prevState) => ({ ...prevState, ...newState(prevState) }))
    } else {
      setState((prevState) => ({ ...prevState, ...newState }))
    }
  }

  // the first copy of data from local state may be missing values, so we return the full state
  return [{ ...defaults, ...state }, updateState, ready] as const
}

export const searchLocalKey = (persistPrefix: string) =>
  `${persistPrefix}-local-state`
