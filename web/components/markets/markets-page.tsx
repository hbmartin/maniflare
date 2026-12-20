import dynamic from 'next/dynamic'
import Link from 'next/link'
import { useRouter } from 'next/router'
import { useContext, useEffect, useRef, useState } from 'react'

import { useEvent } from 'client-common/hooks/use-event'
import { useSafeLayoutEffect } from 'client-common/hooks/use-safe-layout-effect'
import { cardMarket, type CardMarket } from 'common/api/market-card'
import type { MarketRowDetails } from 'common/api/market-row'
import type { Contract } from 'common/contract'
import { groupPath } from 'common/group'
import type { APIResponse } from 'common/api/schema'
import type { HomeSummary, NeedsYou } from 'common/home'
import type { User } from 'common/user'
import { buildArray } from 'common/util/array'
import { SEO } from 'web/components/SEO'
import { HomeQuestions } from 'web/components/home/home-questions'
import { ClubGreeting } from 'web/components/home/club-greeting'
import { ClubTicker } from 'web/components/home/club-ticker'
import { HomeSections } from 'web/components/home/home-sections'
import { LatestInClub } from 'web/components/home/latest-in-club'
import { useClubActivity } from 'web/components/home/use-club-activity'
import { Page } from 'web/components/layout/page'
import { DowntimeBanner } from 'web/components/nav/banner'
import {
  isDefaultMarketsSearch,
  marketsSearchDefaults,
  useBrowseSearchQueryState,
} from 'web/components/search/search-query-state'
import { type InitialMarketPage, useSearchResults } from 'web/components/search/use-search-results'
import { LiveRegion } from 'web/components/widgets/live-region'
import { LoadMoreUntilNotVisible } from 'web/components/widgets/visibility-observer'
import { usePrivateUser, useUser } from 'web/hooks/use-user'
import type { HomePageProps } from 'web/lib/api/server-api'
import type { HomeChoices } from 'web/lib/home-cookies'
import { DateContext } from 'web/lib/member-timezone'
import { ChanceTip, MarketControls, MarketsHeading } from './market-controls'
import { MarketCard } from './market-card'
import { MemberAvatar } from './member-avatar'
import { useMarketCards } from './use-market-cards'
import { useMarketRowSnapshots } from './use-market-row-snapshots'

// Only an empty topics directory shows it.
const TopicsDirectoryEmpty = dynamic(() =>
  import('web/components/topics/no-topics').then((m) => m.TopicsDirectoryEmpty)
)

// What Home renders with: the first page of the list, what its rows show
// besides, and Needs you.
type HomeData = {
  cardPilot?: HomePageProps['cardPilot']
  initialMarkets?: InitialMarketPage
  rowDetails?: MarketRowDetails[]
  needsYou?: NeedsYou
  summary?: HomeSummary
  latest?: APIResponse<'get-site-activity'>
  choices?: HomeChoices
}

// Latest in the club follows this many markets, or the list if it's shorter.
const LATEST_AFTER = 5

// One list, with Latest in the club in it after the fifth card, so a card
// never changes parent as a live refresh moves it past that point: React
// would rebuild it, losing focus and the reader's place. Each card is a
// sticker of its own, with room between.
const LIST_CLASS = 'flex flex-col gap-3 px-3 pt-2 sm:px-0 sm:pt-3'

export function MarketsPage(props: HomeData) {
  const { initialMarkets, rowDetails, needsYou, summary, latest, choices } = props
  const user = useUser()
  const mine = initialMarkets?.memberId === user?.id
  const initialPage = mine ? initialMarkets : undefined
  const pilot = props.cardPilot?.memberId === user?.id ? props.cardPilot : undefined
  const directory = useRouter().query.t === 'Topics'
  return (
    <Page trackPageView="home" className="min-w-0 sm:px-4 lg:px-8 lg:pb-10" hideFooter>
      <SEO
        title={directory ? 'Topics' : 'Markets'}
        description="Explore markets and see what your club predicts."
        url={directory ? '/?t=Topics' : '/'}
      />
      <DowntimeBanner />
      <HomeQuestions hasServerResults={!!initialPage || !!pilot?.initial}>
        {user && (
          <Markets
            key={user.id}
            user={user}
            cardPilot={pilot}
            initialMarkets={initialPage}
            rowDetails={mine ? rowDetails : undefined}
            needsYou={needsYou}
            summary={summary}
            latest={latest}
            choices={choices}
          />
        )}
      </HomeQuestions>
    </Page>
  )
}

function Markets(props: HomeData & { user: User }) {
  const { user, initialMarkets, rowDetails, needsYou, summary, latest, choices } = props
  const memberId = user.id
  const router = useRouter()
  const profile = usePrivateUser()
  const [params, update, routerReady, reset] = useBrowseSearchQueryState(
    marketsSearchDefaults,
    router.isReady
  )
  const initialPage = isDefaultMarketsSearch(params) ? initialMarkets : undefined
  const pilot = props.cardPilot && isDefaultMarketsSearch(params) ? props.cardPilot : undefined
  const [initialRenderTime, setInitialRenderTime] = useState(
    initialPage?.renderedAt ?? pilot?.renderedAt
  )
  useEffect(() => setInitialRenderTime(undefined), [])
  const ready = routerReady && profile?.id === memberId
  const prefix = 'browse-' + memberId
  const controls = useRef<HTMLDivElement>(null)
  // What stays in view of the controls: all of them from 640px up, only the
  // tabs on a phone.
  const pinnedControls = () => {
    const all = controls.current
    if (!all || getComputedStyle(all).position === 'sticky') return all
    return all.querySelector<HTMLElement>('[data-pinned]') ?? all
  }
  const results = useRef<HTMLDivElement>(null)
  // The market a refresh keeps in place, by id: found again once it commits.
  const anchor = useRef<{ id: string; top: number } | 'restart' | undefined>(undefined)
  const directory = params.t === 'Topics'
  // Home's ticker and Latest in the club share it; the Topics directory shows neither.
  const activity = useClubActivity(latest, !directory)
  const following = params.t === 'Following'
  // Members are listed on the Club's Leaderboard now.
  const toLeaderboard = params.t === 'Users'
  useEffect(() => {
    if (toLeaderboard) void router.replace('/club/leaderboard')
  }, [toLeaderboard, router])
  const beforeRefreshCommit = (scroll: 'restart' | 'preserve') => {
    if (scroll === 'restart') {
      anchor.current = 'restart'
      return
    }
    if (!results.current || !window.scrollY) return
    const edge = pinnedControls()?.getBoundingClientRect().bottom ?? 0
    const inView = (row: HTMLElement) => {
      const { top, bottom } = row.getBoundingClientRect()
      return bottom > edge && top < window.innerHeight
    }
    // The card the Member is on, if it's in view; else the first in view.
    const focused = document.activeElement?.closest<HTMLElement>('[data-market-id]')
    const row =
      focused && results.current.contains(focused) && inView(focused)
        ? focused
        : Array.from(results.current.querySelectorAll<HTMLElement>('[data-market-id]')).find(inView)
    if (row)
      anchor.current = { id: row.dataset.marketId ?? '', top: row.getBoundingClientRect().top }
  }
  const additionalFilter = {
    excludeContractIds: profile?.blockedContractIds,
    excludeGroupSlugs: profile?.blockedGroupSlugs,
    excludeUserIds: buildArray(profile?.blockedUserIds, profile?.blockedByUserIds),
  }
  const legacy = useSearchResults({
    persistPrefix: prefix,
    memberId,
    initialPage,
    searchParams: params,
    includeUsersAndTopics: directory || (!!params.q && !params.t && !params.tf && !params.gids),
    isReady: ready && !pilot,
    enableLiveRefresh: true,
    additionalFilter,
    beforeRefreshCommit,
  })
  const snapshots = useMarketCards({
    enabled: ready && !!pilot,
    memberId,
    additionalFilter,
    initial: props.cardPilot?.initial,
    beforeMove: () => beforeRefreshCommit('preserve'),
  })
  const {
    searchError,
    refreshError,
    loading,
    retrySearch,
    shouldLoadMore,
    loadMoreContracts,
    refreshRevision,
  } = pilot ? snapshots : legacy
  const { users, topics } = legacy
  const contracts = pilot ? snapshots.cards : legacy.contracts
  const getMarketRow = useMarketRowSnapshots(
    pilot ? undefined : legacy.contracts,
    ready && !pilot,
    prefix
  )
  const [initialDetails] = useState(() => new Map(rowDetails?.map((d) => [d.id, d])))
  // Back to the start of the list, under the sections above it, if the
  // reader has scrolled past it.
  const listStart = useRef<HTMLDivElement>(null)
  const scrollToTop = () => {
    const start = listStart.current
    if (!start) return
    // The controls stick under the phone header, when it shows.
    const pinned = pinnedControls()
    const header = pinned ? parseFloat(getComputedStyle(pinned).top) || 0 : 0
    const offset = start.getBoundingClientRect().top - header
    if (offset < 0) window.scrollBy(0, offset)
  }
  const warmed = useRef(false)
  const warmMarket = useEvent((priority = false) => {
    if (warmed.current || document.hidden) return
    const { connection } = navigator as Navigator & {
      connection?: { saveData?: boolean; effectiveType?: string }
    }
    if (
      connection?.saveData ||
      (!priority && connection?.effectiveType && connection.effectiveType !== '4g')
    )
      return
    warmed.current = true
    void router.prefetch('/[username]/[contractSlug]', undefined, { priority }).catch(() => {
      warmed.current = false
    })
  })
  const warmMarketOnFocus = useEvent(() => warmMarket(true))
  const firstMarket = pilot ? snapshots.cards?.[0]?.market.id : legacy.contracts?.[0]?.id
  useEffect(() => {
    if (!routerReady || directory || !firstMarket || warmed.current) return
    // The first frame paints the rows. After that, this shared route can wait for idle.
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        idle =
          typeof requestIdleCallback === 'function'
            ? requestIdleCallback(() => warmMarket(), { timeout: 600 })
            : undefined
        if (idle === undefined) timer = setTimeout(() => warmMarket(), 0)
      })
    })
    let idle: number | undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    return () => {
      cancelAnimationFrame(frame)
      if (idle !== undefined) cancelIdleCallback(idle)
      clearTimeout(timer)
    }
  }, [routerReady, directory, firstMarket, warmMarket])
  useSafeLayoutEffect(() => {
    const previous = anchor.current
    anchor.current = undefined
    if (previous === 'restart') return scrollToTop()
    const row =
      previous &&
      results.current?.querySelector<HTMLElement>(`[data-market-id="${CSS.escape(previous.id)}"]`)
    if (row) {
      const shift = row.getBoundingClientRect().top - previous.top
      if (shift) window.scrollBy(0, shift)
    }
  }, [refreshRevision])

  const title = directory ? 'Topics' : 'Markets'
  const pending = !contracts && !searchError
  // The whole topics directory, empty: the Club has no topics yet.
  const noTopicsYet = params.t === 'Topics' && !params.q
  const count = directory ? ((users ?? topics)?.length ?? 0) : (contracts?.length ?? 0)
  const change: typeof update = (changes) => {
    update(changes)
    scrollToTop()
  }
  const hotId = hottest(contracts, initialRenderTime ?? Date.now())
  // The greeting speaks of the markets the page came with, so the server
  // and the browser say the same.
  const [greetingMarkets] = useState(() =>
    pilot?.initial
      ? pilot.initial.cards.map((c) => c.market)
      : (initialPage?.contracts ?? []).map((c) => cardMarket(c))
  )
  const { renderedAt: greetingTime } = useContext(DateContext)
  const card = (contract: NonNullable<typeof contracts>[number]) => (
    <MarketCard
      key={'market' in contract ? contract.market.id : contract.id}
      {...('market' in contract ? contract : withDetails(getMarketRow(contract), initialDetails))}
      initialRenderTime={initialRenderTime}
      onFocus={warmMarketOnFocus}
      hot={hotId === ('market' in contract ? contract.market.id : contract.id)}
    />
  )
  // What follows the list: loading more, the empty states, and its end.
  const listEnd = contracts && (
    <>
      {ready && shouldLoadMore && <LoadMoreUntilNotVisible loadMore={loadMoreContracts} />}
      {!searchError && !shouldLoadMore && count === 0 && noTopicsYet && <TopicsDirectoryEmpty />}
      {!searchError && !shouldLoadMore && count === 0 && !noTopicsYet && (
        <div className="bg-canvas-0 border-ink-200 flex flex-col items-center gap-3 border-y px-5 py-12 text-center sm:rounded-2xl sm:border">
          <h2 className="text-xl font-bold">
            {following && !params.q
              ? 'No followed markets yet'
              : 'No matching ' + title.toLowerCase()}
          </h2>
          <p className="text-ink-600">
            {following
              ? 'Open a market and select Follow. Betting or commenting follows it too.'
              : reset
                ? 'Try a different search or clear your filters.'
                : 'Be the first to create a market.'}
          </p>
          {reset ? (
            <button
              type="button"
              className="text-primary-700 min-h-11 font-semibold"
              onClick={reset}
            >
              Clear filters
            </button>
          ) : (
            <Link
              href="/create"
              prefetch={false}
              className="text-primary-700 inline-flex min-h-11 items-center font-semibold"
            >
              Create a market
            </Link>
          )}
        </div>
      )}
      {!searchError && !shouldLoadMore && contracts.length > 0 && (
        <p className="text-ink-600 py-6 text-center text-sm">
          That’s every market. Start some trouble:{' '}
          <Link href="/create" prefetch={false} className="text-primary-700 font-semibold">
            ask the club something
          </Link>
          .
        </p>
      )}
    </>
  )
  return (
    <>
      {directory ? (
        <MarketsHeading title={title} directory={directory} />
      ) : (
        <>
          <ClubTicker activity={activity} />
          <ClubGreeting
            name={user.username}
            needsYou={needsYou}
            markets={greetingMarkets}
            renderedAt={greetingTime}
            tip={<ChanceTip />}
          />
        </>
      )}
      {/* Hidden rather than gone while searching or in the Topics view, so
          typing doesn't reload them and Back to markets finds them as left. */}
      <div hidden={!!params.q || directory}>
        <HomeSections user={user} needsYou={needsYou} summary={summary} choices={choices} />
      </div>
      <div ref={listStart} />
      <div ref={controls} className="max-sm:contents sm:sticky sm:top-(--sticky-top) sm:z-10">
        <MarketControls
          title={title}
          params={params}
          update={change}
          reset={reset}
          disabled={!ready}
        />
      </div>
      <div ref={results} id={prefix + '-search-results'} aria-busy={pending} className="min-w-0">
        <LiveRegion
          message={
            pending
              ? loading
                ? 'Searching…'
                : ''
              : searchError
                ? ''
                : pilot && snapshots.behind && !refreshError
                  ? 'Updating markets…'
                  : count + (shouldLoadMore ? ' or more ' : ' ') + title.toLowerCase()
          }
        />
        {(searchError || refreshError) && (
          <div role="alert" className="bg-canvas-0 flex items-center justify-between gap-4 p-5">
            <p>
              {refreshError
                ? 'Couldn’t refresh. Showing the last available results.'
                : 'Couldn’t load results.'}
            </p>
            <button
              className="text-primary-700 min-h-11 font-semibold"
              disabled={loading}
              onClick={retrySearch}
            >
              Try again
            </button>
          </div>
        )}
        {pending && <MarketSkeleton />}
        {contracts && (
          <>
            {((users?.length ?? 0) > 0 || (topics?.length ?? 0) > 0) && (
              <div className="flex flex-wrap gap-2 px-4 py-3 sm:px-0">
                {topics?.slice(0, directory ? 100 : 3).map((g) => (
                  <Link
                    key={g.id}
                    href={groupPath(g.slug)}
                    prefetch={false}
                    className="text-primary-700 bg-primary-50 hover:bg-primary-100 inline-flex min-h-10 items-center rounded-full px-3 font-semibold wrap-anywhere"
                  >
                    # {g.name}
                  </Link>
                ))}
                {users?.slice(0, 5).map((u) => (
                  <Link
                    key={u.id}
                    href={'/' + u.username}
                    prefetch={false}
                    className="bg-canvas-0 border-ink-200 hover:bg-primary-50 inline-flex min-h-10 items-center gap-1.5 rounded-full border px-3 font-semibold wrap-anywhere"
                  >
                    <MemberAvatar name={u.name || u.username} id={u.id} url={u.avatarUrl} />
                    {u.name || u.username}
                  </Link>
                ))}
                {!directory && (topics?.length ?? 0) > 3 && (
                  <button className="text-primary-700 px-2" onClick={() => change({ t: 'Topics' })}>
                    All matching topics
                  </button>
                )}
              </div>
            )}
            {count === 0 && listEnd}
          </>
        )}
        {/* Latest in the club stays whether or not the markets have loaded:
            its activity is read on its own. */}
        {(!!contracts?.length || !directory) && (
          <ul aria-label="Market results" className={LIST_CLASS}>
            {[
              ...(contracts ?? []).slice(0, LATEST_AFTER).map(card),
              ...(directory
                ? []
                : [
                    <li key="latest" data-latest hidden={!!params.q} className="py-1 empty:hidden">
                      <LatestInClub activity={activity} />
                    </li>,
                  ]),
              ...(contracts ?? []).slice(LATEST_AFTER).map(card),
            ]}
          </ul>
        )}
        {contracts && count > 0 && listEnd}
      </div>
    </>
  )
}

// The listed market still trading with the most traded today, if any was:
// it wears the Hot tag. `now` is the page's render time at first, so the
// server and the browser pick the same one.
function hottest(contracts: ({ market: CardMarket } | Contract)[] | undefined, now: number) {
  let hot: { id: string; volume: number } | undefined
  for (const item of contracts ?? []) {
    const market = 'market' in item ? item.market : item
    const volume = market.volume24Hours ?? 0
    const trading = !market.isResolved && (market.closeTime === undefined || market.closeTime > now)
    if (trading && volume > (hot?.volume ?? 0)) hot = { id: market.id, volume }
  }
  return hot?.id
}

// A row's details from the page, until the browser reads its own.
const withDetails = <R extends { market: { id: string }; details?: MarketRowDetails }>(
  row: R,
  initial: Map<string, MarketRowDetails>
) => (row.details ? row : { ...row, details: initial.get(row.market.id) })

function MarketSkeleton() {
  return (
    <div aria-hidden className="flex flex-col gap-3.5 px-3 pt-3 sm:px-0">
      {[1, 2, 3, 4, 5].map((n) => (
        <div key={n} className="sticker flex h-[106px] items-center gap-4 px-4 sm:px-6">
          <div className="flex-1">
            <div className="bg-ink-100 h-4 w-5/6 rounded-sm" />
            <div className="bg-ink-100 mt-3 h-3 w-1/2 rounded-sm" />
          </div>
          <div className="bg-ink-100 h-[54px] w-[66px] rounded-xl" />
        </div>
      ))}
    </div>
  )
}
