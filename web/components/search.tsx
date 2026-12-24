'use client'
import { useEvent } from 'client-common/hooks/use-event'
import { useSafeLayoutEffect } from 'client-common/hooks/use-safe-layout-effect'
import clsx from 'clsx'
import { Contract, isMultiCpmm } from 'common/contract'
import { LiteGroup } from 'common/group'
import { capitalize, groupBy, sample } from 'lodash'
import { FocusEvent, ReactNode, useEffect, useRef, useState } from 'react'
import { Button } from 'web/components/buttons/button'
import { api } from 'web/lib/api/api'
import { track } from 'web/lib/service/analytics'
import { Col } from './layout/col'
import { Row } from './layout/row'

import { SEARCH_TOPICS_TO_SUBTOPICS } from 'common/topics'
import { removeEmojis } from 'common/util/string'
import { DAY_MS } from 'common/util/time'
import { useRouter } from 'next/router'
import { LoadMoreUntilNotVisible } from 'web/components/widgets/visibility-observer'
import { useAPIGetter } from 'web/hooks/use-api-getter'
import { useIsMobile } from 'web/hooks/use-is-mobile'
import { usePageShownCount } from 'web/hooks/use-page-visible'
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
import { useBrowseSearchQueryState, useSearchQueryState } from './search/search-query-state'
import { useSearchResults } from './search/use-search-results'
import {
  Sort,
  Filter,
  ContractTypeType,
  SearchType,
  SearchParams,
  QUERY_KEY,
  FILTER_KEY,
  CONTRACT_TYPE_KEY,
  SEARCH_TYPE_KEY,
  TOPIC_FILTER_KEY,
  GROUP_IDS_KEY,
  HAS_BETS_KEY,
  SearchAdditionalFilter,
} from 'web/components/search/search-filters'

export { useSearchQueryState } from './search/search-query-state'
export { useSearchResults } from './search/use-search-results'

const MIN_MARKETS_FOR_TOPIC_ROW = 10

type SearchProps = {
  persistPrefix: string
  defaultSort?: Sort
  defaultFilter?: Filter
  defaultContractType?: ContractTypeType
  defaultSearchType?: SearchType
  additionalFilter?: SearchAdditionalFilter
  emptyTopicAction?: ReactNode
  highlightContractIds?: string[]
  onContractClick?: (contract: Contract) => void
  hideActions?: boolean
  headerClassName?: string
  searchAction?: ReactNode
  isWholePage?: boolean
  // used to determine if search params should be updated in the URL
  useUrlParams?: boolean
  autoFocus?: boolean | 'desktop'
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
  return props.useUrlParams ? (
    <SearchWithUrlState {...props} />
  ) : (
    <SearchWithLocalState {...props} />
  )
}

function SearchWithLocalState(props: SearchProps) {
  const queryState = useSearchQueryState(props)
  return <SearchContent {...props} queryState={queryState} />
}

function SearchWithUrlState(props: SearchProps) {
  const router = useRouter()
  const [params, update, ready, resetBrowse] = useBrowseSearchQueryState(props, router.isReady)
  return <SearchContent {...props} queryState={[params, update, ready]} resetBrowse={resetBrowse} />
}

function SearchContent(
  props: SearchProps & {
    queryState: ReturnType<typeof useSearchQueryState>
    resetBrowse?: () => void
  }
) {
  const {
    queryState,
    additionalFilter,
    onContractClick,
    hideActions,
    highlightContractIds,
    headerClassName,
    searchAction,
    persistPrefix,
    isWholePage,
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
    resetBrowse,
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
  const [params, setSearchParams, isReady] = queryState
  const searchParams = topicSlug ? { ...params, [TOPIC_FILTER_KEY]: topicSlug } : params

  const query = searchParams[QUERY_KEY]
  const searchType = searchParams[SEARCH_TYPE_KEY]
  const filter = searchParams[FILTER_KEY]
  const contractType = searchParams[CONTRACT_TYPE_KEY]
  const groupIds = searchParams[GROUP_IDS_KEY]
  const hasBets = searchParams[HAS_BETS_KEY] === '1'

  const topicFilter = searchParams[TOPIC_FILTER_KEY]
  const selectedFollowed = topicFilter === 'followed'
  const showSearchTypes = !!query && !hideSearchTypes && !contractsOnly && !selectedFollowed

  const headerRef = useRef<HTMLDivElement>(null)
  const resultsRef = useRef<HTMLDivElement>(null)
  const anchor = useRef<{ row: HTMLElement; top: number } | undefined>(undefined)
  const captureResultAnchor = () => {
    if (!resultsRef.current || window.scrollY === 0) return
    const headerBottom = headerRef.current?.getBoundingClientRect().bottom ?? 0
    for (const row of resultsRef.current.querySelectorAll<HTMLElement>('[data-market-id]')) {
      const { top, bottom } = row.getBoundingClientRect()
      if (bottom > headerBottom && top < window.innerHeight) {
        anchor.current = { row, top }
        break
      }
    }
  }
  const {
    contracts,
    users,
    topics,
    visible,
    loading,
    searchError,
    refreshError,
    refreshRevision,
    retrySearch,
    shouldLoadMore,
    loadMoreContracts,
    refreshContracts,
    refreshBrowseResults,
  } = useSearchResults({
    persistPrefix,
    searchParams: searchParams,
    includeUsersAndTopics: showSearchTypes,
    isReady,
    enableLiveRefresh: !!props.useUrlParams && !!user,
    additionalFilter,
    beforeRefreshCommit: captureResultAnchor,
  })
  useSafeLayoutEffect(() => {
    const previous = anchor.current
    anchor.current = undefined
    if (previous?.row.isConnected) {
      const shift = previous.row.getBoundingClientRect().top - previous.top
      if (shift) window.scrollBy(0, shift)
    }
  }, [refreshRevision])
  // Only when the page comes back into view: on mount the search above is
  // already reading the same list, and a refresh then fetched it twice.
  const shownCount = usePageShownCount()
  useEffect(() => {
    if (shownCount && refreshOnVisible) {
      refreshContracts()
    }
  }, [shownCount, refreshOnVisible])

  const showTopics = topics && topics.length > 0 && query && query.length > 0
  const showUsers = users && users.length > 0 && query && query.length > 0
  const searchInputId = `${persistPrefix}-search-input`
  const searchResultsId = `${persistPrefix}-search-results`
  const searchInstructionsId = `${persistPrefix}-search-instructions`
  const totalResults = (contracts?.length ?? 0) + (topics?.length ?? 0) + (users?.length ?? 0)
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
  }, [showTopicsFilterPills, hasCurrentContracts, hasEnoughMarkets, nonTopicSearchKey])

  // Keep controls and their scroll position while a topic replaces results.
  // A different text search or other filter starts with its own result count.
  const showTopicRow =
    showTopicsFilterPills &&
    (hasCurrentContracts
      ? hasEnoughMarkets
      : !searchError && topicRowSearchKey === nonTopicSearchKey)
  const hasTopicFilter = !!(groupIds || topicFilter)
  const showClearTopic = showTopicsFilterPills && !showTopicRow && hasTopicFilter

  const focusedTopic = useRef<HTMLButtonElement | undefined>(undefined)
  const clearTopicButton = useRef<HTMLButtonElement>(null)
  const changeTopic = (changes: Partial<SearchParams>, trigger: HTMLButtonElement) => {
    focusedTopic.current = document.activeElement === trigger ? trigger : undefined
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
        const next = clearTopicButton.current ?? document.getElementById(searchInputId)
        next?.focus({ preventScroll: true })
      }
    } else if (hasCurrentContracts || searchError) {
      focusedTopic.current = undefined
    }
  }, [showTopicRow, showClearTopic, hasCurrentContracts, searchError, searchInputId])

  const clearTopicFilter = (trigger: HTMLButtonElement) => {
    track('select search topic', { topic: 'all' })
    changeTopic({ [GROUP_IDS_KEY]: '', [TOPIC_FILTER_KEY]: '' }, trigger)
  }

  const answersMatchingQuery = contracts?.flatMap((c) =>
    isMultiCpmm(c)
      ? c.answers.filter((a) => a.text.toLowerCase().includes(query.toLowerCase())).slice(0, 2)
      : []
  )
  const answersByContractId = query !== '' ? groupBy(answersMatchingQuery, 'contractId') : undefined
  const emptyContractsState =
    props.emptyState ??
    (filter !== 'all' || contractType !== 'ALL' ? (
      <Col className="mt-2 items-center gap-3">
        <span className="text-ink-700 text-center">No markets found under this filter.</span>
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
        No markets yet.
        {topicSlug && props.emptyTopicAction && (
          <Row className={'mt-2 w-full items-center justify-center'}>{props.emptyTopicAction}</Row>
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
  const knownTopicName = initialTopics?.find((topic) => topic.slug === topicFilter)?.name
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
  const followedMembership = useRef<{ userId: string; ids: string } | undefined>(undefined)
  // Browse can accept a refresh while another request is still active.
  const refreshFollowedResults = useEvent(() => {
    void refreshFollowedGroups()
    if (props.useUrlParams) return refreshBrowseResults()
    if (!isReady) return false
    void refreshContracts()
    return true
  })
  const userId = user?.id
  useEffect(() => {
    if (!visible || !selectedFollowed || !userId || !isReady) return
    let current = true
    api('get-my-group-roles', {}, { cache: 'no-store' })
      .then((memberships) => {
        if (!current) return
        const ids = JSON.stringify(memberships.map(({ groupId }) => groupId).sort())
        const previous = followedMembership.current
        if (previous?.userId === userId && previous.ids === ids) return
        // If Browse cannot accept the refresh yet, check again on return.
        if (refreshFollowedResults()) followedMembership.current = { userId, ids }
      })
      .catch((error) => {
        if (current) console.error('Could not load followed Topics', error)
      })
    return () => {
      current = false
    }
  }, [visible, selectedFollowed, userId, isReady, refreshFollowedResults])

  const usersFollowedGroups = followedGroupsData?.lite
  const followedGroupsCount = followedGroupsData?.lite?.length ?? 0
  const shouldLoadTrendingTopics =
    !!user &&
    (user.createdTime > Date.now() - DAY_MS || (followedGroupsCount < 5 && !!followedGroupsData))
  const shouldShowTrendingTopics = selectedFollowed && shouldLoadTrendingTopics
  const shouldShowALotOfTrendingTopics = shouldShowTrendingTopics && contracts?.length === 0

  const { data: trendingTopicsData, loading: isLoadingTrendingTopics } = useAPIGetter(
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
      <Col
        ref={headerRef}
        className={clsx('sticky top-[var(--sticky-top,0px)] z-20', headerClassName ?? 'club-paper')}
      >
        <Col className={clsx((showTopicRow || !showTopicsFilterPills) && 'mb-2')}>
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
                      selectedTopic === topic ? 'text-primary-600' : 'text-ink-500'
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
              Search for markets, members, and topics. Results update below as you type.
            </div>
            <Row className="items-center gap-2">
              <SearchInput
                value={query}
                setValue={setQuery}
                placeholder={
                  searchType === 'Users'
                    ? 'Search members'
                    : searchType === 'Questions' || contractsOnly
                      ? 'Search markets'
                      : isMobile
                        ? 'Search'
                        : 'Search markets, members, and topics'
                }
                // eslint-disable-next-line jsx-a11y/no-autofocus -- Search popovers and desktop Browse explicitly opt in to input focus.
                autoFocus={autoFocus}
                loading={loading}
                inputId={searchInputId}
                listboxId={searchResultsId}
                instructionsId={searchInstructionsId}
                expanded={query.length > 0 && totalResults > 0}
              />
              {searchAction}
            </Row>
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
          Object.keys(SEARCH_TOPICS_TO_SUBTOPICS).some((topic) => topic === selectedTopic) && (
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
                          [GROUP_IDS_KEY]: SEARCH_TOPICS_TO_SUBTOPICS[selectedTopic]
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
            className={searchType && searchType !== 'Questions' ? 'invisible' : ''}
            extraFilterPills={extraFilterPills}
          />
        )}
        {resetBrowse && (
          <button
            type="button"
            className="text-primary-700 self-start px-2 pb-2 text-sm hover:underline"
            onClick={() => {
              resetBrowse()
              window.scrollTo(0, 0)
            }}
          >
            Reset Browse
          </button>
        )}
      </Col>
      <Spacer h={1} />
      <div ref={resultsRef} id={searchResultsId} role="listbox" aria-labelledby={searchInputId}>
        {selectedFollowed && (
          <Col className="mb-2">
            <>
              <Row className="text-ink-500 items-center gap-1 text-sm">
                <hr className="border-ink-300 ml-2 grow sm:ml-0" />
                <span>Your followed topics</span>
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
                  <span>Explore topics to follow</span>
                  <hr className="border-ink-300 mr-2 grow sm:mr-0" />
                </Row>
                {trendingTopics ? (
                  <BrowseTopicPills
                    className={'relative w-full px-2 py-1'}
                    topics={trendingTopics}
                    clipOnMobile={!shouldShowALotOfTrendingTopics}
                    initialShown={shouldShowALotOfTrendingTopics ? 20 : undefined}
                  />
                ) : isLoadingTrendingTopics ? (
                  <div className="text-ink-500 px-2 py-3 text-sm">Loading trending topics...</div>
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
                <BrowseTopicPills className={'relative w-full px-2 pb-4'} topics={topics} />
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
                  {!query || !contracts?.length ? 'Markets' : 'markets'}
                </span>
                <hr className="border-ink-300 mr-2 grow sm:mr-0" />
              </Row>
            )}
          </Col>
        )}

        {(searchError || refreshError) && (
          <SearchErrorNotice onRetry={retrySearch} loading={loading} refreshing={refreshError} />
        )}
        {contracts && contracts.length > 0 && (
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
        )}
        {shouldLoadMore && (
          <>
            {contracts && <LoadMoreUntilNotVisible loadMore={loadMoreContracts} />}
            <LoadingContractResults />
          </>
        )}
        {!shouldLoadMore &&
          !searchError &&
          contracts &&
          (contracts.length === 0 ? (
            emptyContractsState
          ) : (
            <NoMoreResults params={searchParams} onChange={onChange} />
          ))}
      </div>
    </Col>
  )
}

const NoResults = () => {
  const [message] = useState(
    sample([
      'no markets found x.x',
      'no markets found u_u',
      'no markets found T_T',
      'no markets found :c',
      'no markets found :(',
      'no markets found :(',
      'no markets found :(',
      'that search is too bananas for me',
      'only nothingness',
    ])
  )

  return <span className="text-ink-700 mx-2 my-6 text-center">{capitalize(message)}</span>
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
  refreshing?: boolean
}) => {
  const { onRetry, loading, refreshing } = props
  return (
    <Col role="alert" className="text-ink-700 my-6 items-center gap-3">
      <span>
        {refreshing
          ? 'Couldn’t refresh markets. Please try again.'
          : 'Markets couldn’t load. Please try again.'}
      </span>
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
  const showReset = params[FILTER_KEY] !== 'all' || params[CONTRACT_TYPE_KEY] !== 'ALL'

  return (
    <div className="text-ink-500 mx-2 my-8 text-center">
      {showReset ? 'No more results under this filter. ' : 'No more results. '}
      {showReset && (
        <button
          className="text-primary-600 hover:underline focus:underline"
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
