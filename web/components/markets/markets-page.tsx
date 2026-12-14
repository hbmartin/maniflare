import Link from 'next/link'
import { useRouter } from 'next/router'
import { useRef } from 'react'

import { useSafeLayoutEffect } from 'client-common/hooks/use-safe-layout-effect'
import { groupPath } from 'common/group'
import { buildArray } from 'common/util/array'
import { SEO } from 'web/components/SEO'
import { HomeQuestions } from 'web/components/home/home-questions'
import { Page } from 'web/components/layout/page'
import { DowntimeBanner } from 'web/components/nav/banner'
import { MobileClubHeader } from 'web/components/nav/mobile-club-header'
import { useBrowseSearchQueryState } from 'web/components/search/search-query-state'
import { useSearchResults } from 'web/components/search/use-search-results'
import { useFollowedRefresh } from './use-followed-refresh'
import { LiveRegion } from 'web/components/widgets/live-region'
import { LoadMoreUntilNotVisible } from 'web/components/widgets/visibility-observer'
import { usePrivateUser, useUser } from 'web/hooks/use-user'
import { MarketControls } from './market-controls'
import { MarketRow } from './market-row'
import { MemberAvatar } from './member-avatar'

export function MarketsPage({ home = false }: { home?: boolean }) {
  const user = useUser()
  return (
    <Page
      trackPageView={home ? 'home' : 'questions page'}
      className="min-w-0 sm:px-4 lg:pb-10 lg:pl-8"
      hideFooter
    >
      <SEO
        title="Markets"
        description="Explore markets and see what your club predicts."
        url={home ? '/home' : '/browse'}
      />
      <MobileClubHeader />
      <DowntimeBanner />
      <HomeQuestions>{user && <Markets key={user.id} memberId={user.id} />}</HomeQuestions>
    </Page>
  )
}

const defaults = { defaultSort: 'newest', defaultFilter: 'open' } as const

function Markets({ memberId }: { memberId: string }) {
  const router = useRouter()
  const profile = usePrivateUser()
  const [params, update, ready, reset] = useBrowseSearchQueryState(defaults, router.isReady)
  const prefix = 'browse-' + memberId
  const controls = useRef<HTMLDivElement>(null)
  const results = useRef<HTMLDivElement>(null)
  const anchor = useRef<{ row: HTMLElement; top: number } | undefined>(undefined)
  const directory = params.t === 'Topics' || params.t === 'Users'
  const following = params.t === 'Following'
  const {
    contracts,
    users,
    topics,
    searchError,
    refreshError,
    loading,
    retrySearch,
    shouldLoadMore,
    loadMoreContracts,
    refreshRevision,
    visible,
    refreshBrowseResults,
  } = useSearchResults({
    persistPrefix: prefix,
    memberId,
    searchParams: params,
    includeUsersAndTopics: directory || (!!params.q && !params.t && !params.tf && !params.gids),
    isReady: ready,
    enableLiveRefresh: true,
    additionalFilter: {
      excludeContractIds: profile?.blockedContractIds,
      excludeGroupSlugs: profile?.blockedGroupSlugs,
      excludeUserIds: buildArray(profile?.blockedUserIds, profile?.blockedByUserIds),
    },
    beforeRefreshCommit: () => {
      if (!results.current || !window.scrollY) return
      const edge = controls.current?.getBoundingClientRect().bottom ?? 0
      for (const row of results.current.querySelectorAll<HTMLElement>('[data-market-id]')) {
        const { top, bottom } = row.getBoundingClientRect()
        if (bottom > edge && top < window.innerHeight) {
          anchor.current = { row, top }
          return
        }
      }
    },
  })
  useFollowedRefresh({
    persistPrefix: prefix,
    memberId,
    view: following ? 'following' : !directory && params.tf === 'followed' ? 'followed' : undefined,
    visible,
    ready,
    refresh: refreshBrowseResults,
  })
  // The page code is shared by all markets. Start loading it alongside
  // the search request. Strict proxy prefetch keeps member data on demand.
  const warmed = useRef(false)
  useSafeLayoutEffect(() => {
    if (!ready || directory || warmed.current || document.hidden) return
    const { connection } = navigator as Navigator & {
      connection?: { saveData?: boolean; effectiveType?: string }
    }
    if (connection?.saveData || connection?.effectiveType?.includes('2g')) return
    warmed.current = true
    void router.prefetch('/[username]/[contractSlug]', undefined, { priority: true }).catch(() => {
      // A regular navigation can retry if the connection was interrupted.
      warmed.current = false
    })
  }, [ready, directory, router])
  useSafeLayoutEffect(() => {
    const previous = anchor.current
    anchor.current = undefined
    if (previous?.row.isConnected) {
      const shift = previous.row.getBoundingClientRect().top - previous.top
      if (shift) window.scrollBy(0, shift)
    }
  }, [refreshRevision])

  const title = directory ? (params.t === 'Topics' ? 'Topics' : 'Members') : 'Markets'
  const pending = !contracts && !searchError
  const count = directory ? ((users ?? topics)?.length ?? 0) : (contracts?.length ?? 0)
  const change: typeof update = (changes) => {
    update(changes)
    controls.current?.closest('.page-scroll-container')?.scrollTo(0, 0)
    window.scrollTo(0, 0)
  }
  return (
    <>
      <div ref={controls} className="sticky top-0 z-10">
        <MarketControls title={title} params={params} update={change} reset={reset} />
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
                {users?.slice(0, directory ? 100 : 3).map((u) => (
                  <Link
                    key={u.id}
                    href={'/' + u.username}
                    prefetch={false}
                    className="bg-canvas-0 border-ink-200 hover:bg-primary-50 inline-flex min-h-10 items-center gap-1.5 rounded-full border px-3 font-semibold wrap-anywhere"
                  >
                    <MemberAvatar name={u.name || u.username} url={u.avatarUrl} />
                    {u.name || u.username}
                  </Link>
                ))}
                {!directory && (topics?.length ?? 0) > 3 && (
                  <button className="text-primary-700 px-2" onClick={() => change({ t: 'Topics' })}>
                    All matching topics
                  </button>
                )}
                {!directory && (users?.length ?? 0) > 3 && (
                  <button className="text-primary-700 px-2" onClick={() => change({ t: 'Users' })}>
                    All matching members
                  </button>
                )}
              </div>
            )}
            {contracts.length > 0 && (
              <ul
                aria-label="Market results"
                className="divide-ink-200 border-ink-200 bg-canvas-0 divide-y overflow-hidden border-y sm:rounded-2xl sm:border"
              >
                {contracts.map((contract) => (
                  <MarketRow key={contract.id} contract={contract} />
                ))}
              </ul>
            )}
            {shouldLoadMore && <LoadMoreUntilNotVisible loadMore={loadMoreContracts} />}
            {!searchError && !shouldLoadMore && count === 0 && (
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
                      : 'Be the first to ask a question.'}
                </p>
                {reset ? (
                  <button className="text-primary-700 min-h-11 font-semibold" onClick={reset}>
                    Clear filters
                  </button>
                ) : (
                  <Link href="/create" className="text-primary-700 py-2 font-semibold">
                    Create a market
                  </Link>
                )}
              </div>
            )}
            {!searchError && !shouldLoadMore && contracts.length > 0 && (
              <p className="text-ink-600 py-5 text-center text-sm">You’re all caught up</p>
            )}
          </>
        )}
      </div>
    </>
  )
}

function MarketSkeleton() {
  return (
    <div aria-hidden className="bg-canvas-0 divide-ink-100 divide-y sm:rounded-2xl">
      {[1, 2, 3, 4, 5].map((n) => (
        <div key={n} className="flex h-[106px] items-center gap-4 px-4 sm:px-6">
          <div className="flex-1">
            <div className="bg-ink-100 h-4 w-5/6 rounded-sm" />
            <div className="bg-ink-100 mt-3 h-3 w-1/2 rounded-sm" />
          </div>
          <div className="border-ink-100 h-14 w-14 rounded-full border-4" />
        </div>
      ))}
    </div>
  )
}
