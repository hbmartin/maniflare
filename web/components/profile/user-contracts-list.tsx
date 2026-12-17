import clsx from 'clsx'
import { User } from 'common/user'
import { shortFormatNumber } from 'common/util/format'
import { ReactNode, useEffect, useState } from 'react'
import { Col } from 'web/components/layout/col'
import { Row } from 'web/components/layout/row'
import {
  LoadingContractResults,
  NoMoreResults,
  SearchErrorNotice,
  useSearchQueryState,
  useSearchResults,
} from 'web/components/search'
import { FILTER_KEY, QUERY_KEY } from 'web/components/search/search-filters'
import { Tooltip } from 'web/components/widgets/tooltip'
import { useUser } from 'web/hooks/use-user'
import { CreateQuestionButton } from '../buttons/create-question-button'
import { UserReviews } from '../reviews/user-reviews'
import { SearchInput } from '../search/search-input'
import { InfoTooltip } from '../widgets/info-tooltip'
import { LoadMoreUntilNotVisible } from 'web/components/widgets/visibility-observer'
import { ContractFilters } from '../search/contract-filters'
import { CombinedResults } from '../contract/combined-results'
import { api } from 'web/lib/api/api'

export function UserContractsList(props: {
  creator: User
  rating?: number
  reviewCount?: number
  averageRating?: number
}) {
  const { creator, rating, reviewCount, averageRating } = props
  const { creatorTraders } = creator
  const { weekly, allTime } = creatorTraders
  const [unresolvedMarkets, setUnresolvedMarkets] = useState<number>(0)

  // The header shows the markets created and the rank; this is only the
  // markets still awaiting a result.
  useEffect(() => {
    api('get-unresolved-markets-count', { userId: creator.id }).then((r) =>
      setUnresolvedMarkets(r.count)
    )
  }, [creator.id])

  const user = useUser()

  const persistPrefix = `user-contracts-list-${creator.id}`

  const [params, updateParams, isReady] = useSearchQueryState({
    defaultFilter: 'all',
    defaultSort: 'newest',
    persistPrefix,
  })

  const { contracts, loading, searchError, retrySearch, shouldLoadMore, loadMoreContracts } =
    useSearchResults({
      persistPrefix,
      searchParams: params,
      includeUsersAndTopics: false,
      isReady,
      additionalFilter: { creatorId: creator.id },
    })

  const query = params[QUERY_KEY]
  const setQuery = (query: string) => updateParams({ [QUERY_KEY]: query })

  const seeClosed = () => updateParams({ [FILTER_KEY]: 'closed' })

  return (
    <Col className={'w-full'}>
      <Row className={'mb-4 gap-8'}>
        {rating && !!reviewCount && reviewCount > 0 && averageRating && (
          <Col>
            <Row className="text-ink-600 gap-0.5 text-sm">
              Rating
              <InfoTooltip
                text={'This average has been weighted to ensure more accurate representation'}
                size="sm"
              />
            </Row>
            <UserReviews
              userId={creator.id}
              rating={rating}
              averageRating={averageRating}
              reviewCount={reviewCount}
            />
          </Col>
        )}
        {unresolvedMarkets > 0 && (
          <Col>
            <div className="text-ink-600 text-sm">Awaiting a result</div>
            <button
              type="button"
              className="text-primary-700 min-h-11 text-left text-lg font-semibold hover:underline sm:text-xl"
              onClick={seeClosed}
            >
              {shortFormatNumber(unresolvedMarkets)} closed
            </button>
          </Col>
        )}
        <MarketStats
          title={'Traders'}
          total={shortFormatNumber(allTime ?? 0)}
          subTitle={
            allTime === 0 ? (
              <></>
            ) : (
              <span className={clsx('text-sm', weekly > 0 ? 'text-teal-700' : 'text-ink-700')}>
                <Tooltip text={'7-day change'}>
                  {weekly > 0 ? '+' : ''}
                  {Math.round((weekly * 100) / allTime)}%
                </Tooltip>
              </span>
            )
          }
        />
      </Row>

      {/* Sticks under the profile's own sticky header (h-12), not behind it. */}
      <Col className="bg-canvas-0 sticky top-[calc(var(--sticky-top,0px)+3rem-1px)] z-10">
        <SearchInput
          value={query}
          setValue={setQuery}
          placeholder={
            creator.id === user?.id ? 'Search your markets' : `Search markets by ${creator.name}`
          }
          loading={loading}
        />
        <ContractFilters params={params} updateParams={updateParams} />
      </Col>
      <Col className="w-full">
        {searchError && <SearchErrorNotice onRetry={retrySearch} loading={loading} />}
        {searchError && !contracts?.length ? null : loading && !contracts ? (
          <LoadingContractResults />
        ) : !contracts || contracts.length === 0 ? (
          <>
            <div className="text-ink-700 mx-2 mt-3 text-center">No markets found</div>
            {creator.id === user?.id && (
              <Row className={'mt-6 justify-center'}>
                <CreateQuestionButton className={'w-full max-w-60'} />
              </Row>
            )}
          </>
        ) : (
          <>
            <CombinedResults contracts={contracts ?? []} searchParams={params} hideAvatars={true} />
            {!searchError && <LoadMoreUntilNotVisible loadMore={loadMoreContracts} />}
            {shouldLoadMore && <LoadingContractResults />}
            {!shouldLoadMore && !searchError && (
              <NoMoreResults params={params} onChange={updateParams} />
            )}
          </>
        )}
      </Col>
    </Col>
  )
}

const MarketStats = (props: { title: string; total: string; subTitle?: ReactNode }) => {
  const { title, total, subTitle } = props
  return (
    <Col className="select-none">
      <div className="text-ink-600 text-sm">{title}</div>
      <Row className="items-center gap-2">
        <span className="text-primary-600 text-lg sm:text-xl">{total}</span>
        {subTitle}
      </Row>
    </Col>
  )
}
