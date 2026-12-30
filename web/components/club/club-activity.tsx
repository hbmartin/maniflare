import clsx from 'clsx'
import Link from 'next/link'
import { memo, useEffect, useRef, useState } from 'react'

import { contractPath, type Contract, type MarketContract } from 'common/contract'
import { useApiSubscription } from 'client-common/hooks/use-api-subscription'
import { useEvent } from 'client-common/hooks/use-event'
import { usePersistentInMemoryState } from 'client-common/hooks/use-persistent-in-memory-state'
import type { MarketRowDetails } from 'common/api/market-row'
import type { CommentWithTotalReplies } from 'common/comment'
import { ContractMention } from 'web/components/contract/contract-mention'
import { ContractStatusLabel } from 'web/components/contract/contract-status-label'
import { FeedBet } from 'web/components/feed/feed-bets'
import { MarketResult } from 'web/components/markets/market-card'
import { useMarketCardDetails } from 'web/components/markets/use-market-card-details'
import { MultiOutcomeLabel } from 'web/components/outcome-label'
import { RelativeTimestamp } from 'web/components/relative-timestamp'
import { Avatar } from 'web/components/widgets/avatar'
import { Skeleton } from 'web/components/widgets/skeleton'
import { Content } from 'web/components/widgets/read-content'
import { UserLink } from 'web/components/widgets/user-link'
import { useIsPageVisible } from 'web/hooks/use-page-visible'
import { usePrivateUser, useUser } from 'web/hooks/use-user'
import { api } from 'web/lib/api/api'
import {
  ACTIVITY_FILTERS,
  ACTIVITY_TOPICS,
  activityItems,
  activityRequest,
  broadcastItemKeys,
  contractsById,
  groupByMarket,
  mergePages,
  typesFor,
  type ActivityFilter,
  type ActivityItem,
  type ActivityPage,
} from 'web/lib/club-activity'

/**
 * The Club's activity, grouped by market: bets, comments, new markets and
 * results. What happens while it's open waits behind an "N new" pill.
 */
export function ClubActivity(props: { topicId?: string }) {
  const { topicId } = props
  const user = useUser()
  const privateUser = usePrivateUser()
  const place = topicId ?? 'club'
  const [filter, setFilter] = usePersistentInMemoryState<ActivityFilter>(
    'all',
    `activity-filter-${place}`
  )
  const [following, setFollowing] = usePersistentInMemoryState(false, `activity-following-${place}`)
  // Bumped to read the activity again from the top.
  const [reload, setReload] = useState(0)
  // What the "N new" pill brought in, which slides in, for the request
  // it came to.
  const [fresh, setFresh] = useState({ requestKey: '', keys: NONE })

  const request = activityRequest({
    filter,
    following,
    topicId,
    userId: user?.id,
    blockedUserIds: privateUser?.blockedUserIds ?? NONE,
    blockedGroupSlugs: privateUser?.blockedGroupSlugs ?? NONE,
    blockedContractIds: privateUser?.blockedContractIds ?? NONE,
  })
  const requestKey = JSON.stringify(request)

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <div role="group" aria-label="Show" className="flex flex-wrap gap-1">
          {ACTIVITY_FILTERS.map((f) => (
            <FilterPill key={f.value} on={filter === f.value} onClick={() => setFilter(f.value)}>
              {f.label}
            </FilterPill>
          ))}
        </div>
        {user && (
          <FilterPill on={following} onClick={() => setFollowing(!following)}>
            Markets I follow
          </FilterPill>
        )}
      </div>
      {user && privateUser !== undefined ? (
        <ActivityResults
          key={`${requestKey}-${reload}`}
          request={request}
          filter={filter}
          following={following}
          fresh={fresh.requestKey === requestKey ? fresh.keys : NONE}
          onReload={(arrived) => {
            setFresh({ requestKey, keys: arrived })
            setReload((n) => n + 1)
          }}
          onShowAll={() => {
            setFilter('all')
            setFollowing(false)
          }}
        />
      ) : (
        <ActivitySkeleton groups={3} />
      )}
    </div>
  )
}

const NONE: string[] = []

/** The activity while it loads, in its shape: a market and its lines. */
function ActivitySkeleton(props: { groups: number }) {
  return (
    <div role="status" className="flex flex-col gap-3">
      <span className="sr-only">Loading…</span>
      {Array.from({ length: props.groups }, (_, i) => (
        <div
          key={i}
          className="bg-canvas-0 border-ink-200 flex flex-col gap-3 rounded-xl border p-3 sm:px-4"
        >
          <Skeleton className="h-4 w-3/5 rounded-sm" />
          {[0, 1].map((line) => (
            <div key={line} className="flex items-center gap-2 py-1">
              <Skeleton className="h-6 w-6 shrink-0 rounded-full" />
              <Skeleton className={clsx('h-3.5 rounded-sm', line ? 'w-1/2' : 'w-2/3')} />
            </div>
          ))}
        </div>
      ))}
    </div>
  )
}

function FilterPill(props: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  const { on, onClick, children } = props
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={clsx(
        'min-h-9 rounded-full border px-3 text-sm font-semibold transition-colors',
        on
          ? 'border-primary-solid bg-primary-solid text-on-primary'
          : 'border-ink-300 text-ink-700 hover:bg-canvas-50 bg-canvas-0'
      )}
    >
      {children}
    </button>
  )
}

// Remounts when the request changes. Pages follow each other by offset, and
// what arrives live is only counted until the Member asks to see it.
function ActivityResults(props: {
  request: ReturnType<typeof activityRequest>
  filter: ActivityFilter
  following: boolean
  /** The items the "N new" pill brought in, which slide in. */
  fresh: string[]
  onReload: (arrived: string[]) => void
  onShowAll: () => void
}) {
  const { request, filter, following, fresh, onReload, onShowAll } = props
  const [offset, setOffset] = useState(0)
  const [attempt, setAttempt] = useState(0)
  const [page, setPage] = useState<ActivityPage>()
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(false)
  const [pending, setPending] = useState<ActivityPage['activityUpdate']>()
  const top = useRef<HTMLDivElement>(null)
  const load = useEvent((offset: number) =>
    api('get-site-activity', { ...request, offset, withActivityCursor: offset === 0 })
  )

  useEffect(() => {
    let current = true
    setLoading(true)
    setError(false)
    load(offset)
      .then((data) => {
        if (!current) return
        setPage((prev) => mergePages(prev, data))
        setLoading(false)
      })
      .catch(() => {
        if (!current) return
        setLoading(false)
        setError(true)
      })
    return () => {
      current = false
    }
  }, [offset, attempt, load])

  const items = page ? activityItems(page) : []
  const known = page ? contractsById(page) : {}
  const groups = groupByMarket(items, known)
  // A result shows the Member's result and the biggest winner, as the
  // resolved market card does (decision Q41).
  const results = useMarketCardDetails(
    groups.filter((g) => g.items.some((i) => i.kind === 'result')).map((g) => g.contract.id)
  )

  const visible = useIsPageVisible()
  const cursor = page?.activityCursor
  const wasHidden = useRef(!visible)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const inFlight = useRef<AbortController>(undefined)
  const dirty = useRef(false)
  const failures = useRef(0)

  const probe = useEvent(async () => {
    timer.current = undefined
    if (!visible || !cursor || inFlight.current) return
    dirty.current = false
    const controller = new AbortController()
    inFlight.current = controller
    try {
      const { activityUpdate } = await api(
        'get-site-activity',
        { ...request, offset: 0, activityAfter: cursor },
        { signal: controller.signal }
      )
      if (controller.signal.aborted) return
      failures.current = 0
      setPending(activityUpdate)
    } catch {
      if (controller.signal.aborted) return
      if (failures.current >= FIRST_PAGE_CHECK_RETRIES) {
        failures.current = 0
      } else {
        failures.current += 1
        dirty.current = true
      }
    } finally {
      if (inFlight.current === controller) {
        inFlight.current = undefined
        if (dirty.current && visible)
          timer.current = setTimeout(probe, FIRST_PAGE_CHECK_DELAY_MS * 2 ** failures.current)
      }
    }
  })
  const scheduleCheck = useEvent(() => {
    dirty.current = true
    if (visible && !timer.current && !inFlight.current)
      timer.current = setTimeout(probe, FIRST_PAGE_CHECK_DELAY_MS)
  })
  useEffect(() => {
    if (!visible) wasHidden.current = true
    else if (cursor && wasHidden.current) {
      wasHidden.current = false
      scheduleCheck()
    }
  }, [visible, cursor, scheduleCheck])
  useEffect(
    () => () => {
      clearTimeout(timer.current)
      timer.current = undefined
      inFlight.current?.abort()
      inFlight.current = undefined
      dirty.current = false
      failures.current = 0
    },
    []
  )

  useApiSubscription({
    topics: ACTIVITY_TOPICS,
    enabled: !!cursor,
    onBroadcast: ({ topic, data }) => {
      const scope = {
        types: typesFor(filter),
        blockedUserIds: request.blockedUserIds ?? NONE,
        blockedContractIds: request.blockedContractIds ?? NONE,
      }
      const contract =
        topic === 'global/updated-contract'
          ? (data as { contract?: Partial<Contract> }).contract
          : undefined
      if (
        contract?.resolution !== undefined ||
        contract?.visibility !== undefined ||
        contract?.deleted ||
        broadcastItemKeys(topic, data, scope).length
      )
        scheduleCheck()
    },
  })

  const showNew = () => {
    top.current?.scrollIntoView({ block: 'start', behavior: 'smooth' })
    onReload(pending?.keys ?? NONE)
  }

  return (
    <div ref={top} className="flex scroll-mt-4 flex-col gap-3">
      <div
        aria-live="polite"
        className="sticky top-[calc(var(--sticky-top,0px)+0.5rem)] z-10 flex justify-center empty:hidden"
      >
        {pending && pending.keys.length > 0 && (
          <button
            type="button"
            onClick={showNew}
            className="motion-arrive bg-primary-solid hover:bg-primary-solid-hover min-h-11 rounded-full px-4 text-sm font-semibold text-on-primary shadow-md"
          >
            {pending.keys.length}
            {pending.hasMore ? '+' : ''} new
          </button>
        )}
      </div>

      {page && groups.length === 0 ? (
        <EmptyActivity
          filter={filter}
          following={following}
          hasOlder={page.hasMore}
          onShowAll={onShowAll}
        />
      ) : (
        <ul className="flex flex-col gap-3">
          {groups.map(({ contract, items }) => (
            <MarketActivity
              key={contract.id}
              contract={contract}
              items={items}
              answerTexts={page?.answerTexts ?? NO_TEXTS}
              details={results.get(contract.id)}
              fresh={fresh}
            />
          ))}
        </ul>
      )}

      {loading ? (
        <ActivitySkeleton groups={page ? 1 : 3} />
      ) : error ? (
        <div role="alert" className="text-center">
          Couldn’t load activity.{' '}
          <button
            type="button"
            className="text-primary-700 min-h-11 font-semibold hover:underline"
            onClick={() => setAttempt((n) => n + 1)}
          >
            Try again
          </button>
        </div>
      ) : (
        page?.hasMore && (
          <button
            type="button"
            className="text-primary-700 hover:bg-primary-50 min-h-11 rounded-xl font-semibold"
            onClick={() => setOffset((n) => n + request.limit)}
          >
            Show older activity
          </button>
        )
      )}
    </div>
  )
}

const NO_TEXTS: Record<string, string> = {}

const FIRST_PAGE_CHECK_DELAY_MS = 2000
const FIRST_PAGE_CHECK_RETRIES = 3

function EmptyActivity(props: {
  filter: ActivityFilter
  following: boolean
  hasOlder: boolean
  onShowAll: () => void
}) {
  const { filter, following, hasOlder, onShowAll } = props
  const filtered = following || filter !== 'all'
  const what = {
    all: 'activity',
    bets: 'bets',
    comments: 'comments',
    markets: 'new markets',
    results: 'results',
  }[filter]
  return (
    <div className="bg-canvas-0 border-ink-200 flex flex-col items-center gap-2 rounded-xl border px-5 py-10 text-center">
      <h2 className="text-lg font-semibold">
        {following ? `No ${what} on markets you follow` : `No ${what} yet`}
      </h2>
      <p className="text-ink-600">
        {hasOlder
          ? 'Nothing recent matches. Older activity may.'
          : following
            ? 'Betting on or commenting on a market follows it.'
            : 'Bets, comments, new markets and results show here as they happen.'}
      </p>
      {filtered ? (
        <button
          type="button"
          className="text-primary-700 min-h-11 font-semibold hover:underline"
          onClick={onShowAll}
        >
          Clear your filters
        </button>
      ) : (
        <Link href="/create" className="text-primary-700 py-2 font-semibold hover:underline">
          Create a market
        </Link>
      )}
    </div>
  )
}

const MarketActivity = memo(function MarketActivity(props: {
  contract: Contract
  items: ActivityItem[]
  answerTexts: Record<string, string>
  details: MarketRowDetails | undefined
  fresh: string[]
}) {
  const { contract, items, answerTexts, details, fresh } = props
  // New items slide in: a market that's new to the list all at once.
  const allFresh = items.every((item) => fresh.includes(item.key))
  return (
    <li
      className={clsx(
        'bg-canvas-0 border-ink-200 flex flex-col gap-2 rounded-xl border p-3 sm:px-4',
        allFresh && 'motion-arrive'
      )}
    >
      <ContractMention contract={contract} trackingLocation="club activity" />
      <ul className="flex flex-col gap-1">
        {items.map((item) => (
          <li
            key={item.key}
            className={clsx(!allFresh && fresh.includes(item.key) && 'motion-arrive')}
          >
            {item.kind === 'bet' ? (
              <FeedBet
                className="border-none px-0! py-1!"
                contract={contract as MarketContract}
                bet={item.bet}
                avatarSize="xs"
                hideActions
              />
            ) : item.kind === 'comment' ? (
              <CommentLine contract={contract} comment={item.comment} />
            ) : item.kind === 'market' ? (
              <MarketCreatedLine contract={contract} />
            ) : (
              <ResultLine contract={contract} answerTexts={answerTexts} details={details} />
            )}
          </li>
        ))}
      </ul>
    </li>
  )
})

function CommentLine(props: { contract: Contract; comment: CommentWithTotalReplies }) {
  const { contract, comment } = props
  return (
    <div className="flex flex-col gap-1 py-1">
      <div className="text-ink-600 flex flex-wrap items-center gap-x-2 text-sm">
        <Avatar
          size="xs"
          username={comment.userUsername}
          name={comment.userName}
          userId={comment.userId}
          avatarUrl={comment.userAvatarUrl}
        />
        <UserLink
          user={{ id: comment.userId, name: comment.userName, username: comment.userUsername }}
          className="text-ink-900 font-semibold"
        />
        <Link href={`${contractPath(contract)}#${comment.id}`} className="hover:underline">
          {comment.replyToCommentId ? 'replied' : 'commented'}
        </Link>
        <RelativeTimestamp time={comment.createdTime} />
      </div>
      <Content
        size="sm"
        className="line-clamp-4 pl-8"
        content={comment.content}
        mentions={comment.mentions}
      />
    </div>
  )
}

function MarketCreatedLine(props: { contract: Contract }) {
  const { contract } = props
  return (
    <div className="text-ink-600 flex flex-wrap items-center gap-x-2 py-1 text-sm">
      <Avatar
        size="xs"
        username={contract.creatorUsername}
        name={contract.creatorName}
        userId={contract.creatorId}
        avatarUrl={contract.creatorAvatarUrl}
      />
      <UserLink
        user={{
          id: contract.creatorId,
          name: contract.creatorName,
          username: contract.creatorUsername,
        }}
        className="text-ink-900 font-semibold"
      />
      <span>created this market</span>
      <RelativeTimestamp time={contract.createdTime} />
    </div>
  )
}

function ResultLine(props: {
  contract: Contract
  answerTexts: Record<string, string>
  details: MarketRowDetails | undefined
}) {
  const { contract, answerTexts, details } = props
  const { resolution, resolutionTime } = contract
  if (!resolution) return null
  return (
    <div className="py-1">
      <div className="text-ink-600 flex flex-wrap items-center gap-x-1 text-sm">
        <span className="text-ink-900 font-semibold">Resolved</span>
        <span className="font-semibold">
          {contract.mechanism === 'cpmm-multi-1' ? (
            <MultiOutcomeLabel
              answerText={answerTexts[resolution] ?? ''}
              resolution={resolution}
              truncate="short"
            />
          ) : (
            <ContractStatusLabel contract={contract} />
          )}
        </span>
        {resolutionTime && <RelativeTimestamp time={resolutionTime} />}
      </div>
      <MarketResult market={contract} details={details} className="mt-1" />
    </div>
  )
}
