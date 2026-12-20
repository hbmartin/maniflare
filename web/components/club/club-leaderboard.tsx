import { ArrowSmallDownIcon, ArrowSmallUpIcon, XMarkIcon } from '@heroicons/react/24/outline'
import clsx from 'clsx'
import Link from 'next/link'
import { useEffect } from 'react'

import {
  monthOf,
  type ClubLeaderboard,
  type ClubLeaderboardEntry,
  type ClubLeaderboardKind,
  type ClubLeaderboardPeriod,
} from 'common/club-leaderboard'
import { clearAPIGetterCache } from 'client-common/hooks/use-api-getter'
import { usePersistentInMemoryState } from 'client-common/hooks/use-persistent-in-memory-state'
import { formatMoneyChange, formatWithCommas } from 'common/util/format'
import { buttonClass } from 'web/components/buttons/button'
import { TopicPillSelector } from 'web/components/topics/topic-selector'
import { NoTopicsYet, useClubHasTopics } from 'web/components/topics/no-topics'
import { Avatar } from 'web/components/widgets/avatar'
import { ChoicesToggleGroup } from 'web/components/widgets/choices-toggle-group'
import { useAPIGetter } from 'web/hooks/use-api-getter'
import { usePageShownCount } from 'web/hooks/use-page-visible'
import { useShowInvites } from 'web/hooks/use-show-invites'
import { useTopicFromRouter } from 'web/hooks/use-topic-from-router'
import { useUser } from 'web/hooks/use-user'
import { useMemberTimezone } from 'web/lib/member-timezone'

const KINDS: Record<string, ClubLeaderboardKind> = {
  'Betting profit': 'profit',
  'Total gain': 'total-gain',
}
const PERIODS: Record<string, ClubLeaderboardPeriod> = {
  'All time': 'all-time',
  'This month': 'month',
}

/**
 * Every Member, ranked live. `initial` is the default view (Betting profit,
 * all time, every topic), rendered on the server; the others load here. The
 * choices last for the tab session, but the figures are read again on every
 * visit and whenever the page is shown again: they move with every Bet.
 */
export function ClubLeaderboardView(props: { initial: ClubLeaderboard }) {
  const { initial } = props
  const user = useUser()
  const timeZone = useMemberTimezone()
  const showInvites = useShowInvites(true)
  const hasTopics = useClubHasTopics()
  const { topic, setTopicSlug, topicLoading } = useTopicFromRouter()
  const [chosenKind, setKind] = usePersistentInMemoryState<ClubLeaderboardKind>(
    'profit',
    'club-leaderboard-kind'
  )
  const [chosenPeriod, setPeriod] = usePersistentInMemoryState<ClubLeaderboardPeriod>(
    'all-time',
    'club-leaderboard-period'
  )
  // A topic ranks by Betting profit, all time only.
  const kind = topic ? 'profit' : chosenKind
  const period = topic ? 'all-time' : chosenPeriod
  const shown = usePageShownCount()
  const isDefault = kind === 'profit' && period === 'all-time' && !topic && !topicLoading
  // The server's copy is fresh until the page is hidden and shown again.
  const useInitial = isDefault && shown === 0
  const { data, error, loading, refresh } = useAPIGetter(
    'club-leaderboard',
    useInitial || topicLoading
      ? undefined
      : {
          kind,
          period,
          ...(period === 'month' ? { month: monthOf(new Date(), timeZone), timeZone } : {}),
          ...(topic ? { topicId: topic.id } : {}),
        },
    undefined,
    'club-leaderboard'
  )
  // Read again when the page comes back into view. The first time, the
  // default view switches from the server's copy to a request of its own.
  useEffect(() => {
    if (shown > 1 || (shown === 1 && !isDefault)) void refresh()
  }, [shown])
  // Each visit reads fresh figures: forget this one's when leaving.
  useEffect(() => () => clearAPIGetterCache('club-leaderboard'), [])
  const board = useInitial ? initial : loading || topicLoading ? undefined : data
  const mine = board?.entries.find((e) => e.userId === user?.id)
  const rankedCount = board?.entries.filter((e) => e.rank !== null).length ?? 0

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="text-ink-600 max-w-md text-sm">
          {topic ? (
            <>
              <span className="text-ink-1000 font-semibold">
                Betting profit on {topic.name} markets:
              </span>{' '}
              what each member who bet on them has won or lost, all time. Total gain covers all of a
              member’s Mana, so it isn’t split by topic.
            </>
          ) : kind === 'profit' ? (
            `What each member has won or lost betting${period === 'month' ? ', this month.' : '.'}`
          ) : (
            `How much each member’s net worth has grown since they joined, from bets and everything else${period === 'month' ? ', this month.' : '.'}`
          )}
        </p>
        {showInvites && (
          <Link href="/me/invitations" className={buttonClass('sm', 'indigo')}>
            Invite
          </Link>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <ChoicesToggleGroup
          ariaLabel="Rank by"
          choicesMap={KINDS}
          currentChoice={kind}
          setChoice={(next) => setKind(next as ClubLeaderboardKind)}
          disabledOptions={topic ? ['total-gain'] : undefined}
        />
        <ChoicesToggleGroup
          ariaLabel="Period"
          choicesMap={PERIODS}
          currentChoice={period}
          setChoice={(next) => setPeriod(next as ClubLeaderboardPeriod)}
          disabled={!!topic}
        />
        {hasTopics === false && !topic ? (
          <NoTopicsYet asFilter onCreate={(created) => setTopicSlug(created.slug)} />
        ) : (
          <span className="inline-flex items-center gap-1">
            <TopicPillSelector
              topic={topic}
              setTopic={(next) => setTopicSlug(next?.slug ?? null)}
            />
            {topic && (
              <button
                type="button"
                aria-label="Show all topics"
                onClick={() => setTopicSlug(null)}
                className="text-ink-500 hover:text-ink-800 rounded-full p-2"
              >
                <XMarkIcon className="h-4 w-4" />
              </button>
            )}
          </span>
        )}
      </div>

      {mine && board && (
        <YourRank
          entry={mine}
          of={rankedCount}
          measure={kind === 'profit' ? 'Betting profit' : 'Total gain'}
        />
      )}

      {board ? (
        <LeaderboardTable
          entries={board.entries}
          highlightUserId={user?.id}
          empty={topic ? `No one has bet on ${topic.name} markets yet.` : 'No members to rank yet.'}
        />
      ) : error ? (
        <div role="alert" className="flex flex-col items-center gap-2 py-10 text-center">
          <p className="text-ink-700">Couldn’t load the leaderboard.</p>
          <button
            type="button"
            className="text-primary-700 min-h-11 font-semibold hover:underline"
            onClick={refresh}
          >
            Try again
          </button>
        </div>
      ) : (
        <LeaderboardSkeleton />
      )}
    </div>
  )
}

function YourRank(props: { entry: ClubLeaderboardEntry; of: number; measure: string }) {
  const { entry, of, measure } = props
  return (
    <div className="bg-canvas-50 border-ink-200 flex flex-wrap items-center justify-between gap-2 rounded-xl border px-4 py-3">
      <div>
        <div className="text-ink-900 text-sm font-semibold">Your rank</div>
        <div className="text-ink-600 text-xs">{measure}</div>
      </div>
      {entry.rank === null ? (
        <span className="text-ink-600 text-sm">No history for this period</span>
      ) : (
        <span className="flex items-center gap-3">
          <RankMove change={entry.rankChange} />
          <span className="text-ink-1000 text-lg font-semibold tabular-nums">
            #{formatWithCommas(entry.rank)}{' '}
            <span className="text-ink-500 text-sm font-normal">of {formatWithCommas(of)}</span>
          </span>
        </span>
      )}
    </div>
  )
}

/** Places moved this week: "▲2", "▼1", or nothing when unchanged or new. */
function RankMove(props: { change: number | null }) {
  const { change } = props
  if (!change) return null
  const up = change > 0
  const places = Math.abs(change)
  return (
    <span
      title={`${up ? 'Up' : 'Down'} ${places} ${places === 1 ? 'place' : 'places'} this week`}
      className={clsx(
        'inline-flex items-center text-xs font-semibold tabular-nums',
        up ? 'text-teal-700' : 'text-rose-700'
      )}
    >
      {up ? (
        <ArrowSmallUpIcon className="h-4 w-4" aria-hidden />
      ) : (
        <ArrowSmallDownIcon className="h-4 w-4" aria-hidden />
      )}
      <span className="sr-only">{up ? 'up' : 'down'} </span>
      {places}
      <span className="sr-only"> this week</span>
    </span>
  )
}

function LeaderboardTable(props: {
  entries: ClubLeaderboardEntry[]
  highlightUserId?: string
  empty: string
}) {
  const { entries, highlightUserId, empty } = props
  if (entries.length === 0) return <p className="text-ink-600 py-8 text-center">{empty}</p>
  return (
    <ol
      aria-label="Leaderboard"
      className="bg-canvas-0 border-ink-200 divide-ink-100 divide-y overflow-hidden rounded-xl border"
    >
      {entries.map((e) => (
        <li
          key={e.userId}
          className={clsx(
            'flex items-center gap-3 px-3 py-2.5 sm:px-4',
            e.userId === highlightUserId && 'bg-primary-50'
          )}
        >
          <span className="text-ink-600 w-8 shrink-0 text-sm font-semibold tabular-nums">
            {e.rank ?? '–'}
          </span>
          <Avatar
            username={e.username}
            userId={e.userId}
            avatarUrl={e.avatarUrl}
            size="sm"
            noLink
          />
          <span className="flex min-w-0 flex-1 flex-col">
            <Link
              href={`/${e.username}`}
              className="text-ink-1000 font-semibold wrap-anywhere hover:underline"
            >
              {e.username}
            </Link>
            {!e.hasBets ? (
              <span className="text-ink-500 text-xs">no bets yet</span>
            ) : e.score === null ? (
              <span className="text-ink-500 text-xs">no history for this period</span>
            ) : null}
          </span>
          <RankMove change={e.rankChange} />
          <span className="text-ink-1000 w-24 shrink-0 text-right font-semibold tabular-nums">
            {e.score === null ? '–' : formatMoneyChange(e.score)}
          </span>
        </li>
      ))}
    </ol>
  )
}

function LeaderboardSkeleton() {
  return (
    <div
      aria-busy
      className="bg-canvas-0 border-ink-200 divide-ink-100 divide-y overflow-hidden rounded-xl border"
    >
      {SKELETON_ROWS.map((i) => (
        <div key={i} className="flex items-center gap-3 px-4 py-3">
          <div className="bg-ink-200 h-4 w-6 motion-shimmer rounded-sm" />
          <div className="bg-ink-200 h-8 w-8 motion-shimmer rounded-full" />
          <div className="bg-ink-200 h-4 w-32 motion-shimmer rounded-sm" />
          <div className="bg-ink-200 ml-auto h-4 w-16 motion-shimmer rounded-sm" />
        </div>
      ))}
    </div>
  )
}

const SKELETON_ROWS = [0, 1, 2, 3, 4, 5, 6, 7]
