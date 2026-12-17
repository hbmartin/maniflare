import { ArrowSmallDownIcon, ArrowSmallUpIcon, XMarkIcon } from '@heroicons/react/24/outline'
import clsx from 'clsx'
import Link from 'next/link'

import type {
  ClubLeaderboard,
  ClubLeaderboardEntry,
  ClubLeaderboardKind,
  ClubLeaderboardPeriod,
} from 'common/club-leaderboard'
import { usePersistentInMemoryState } from 'client-common/hooks/use-persistent-in-memory-state'
import { formatMoneyChange, formatWithCommas } from 'common/util/format'
import { buttonClass } from 'web/components/buttons/button'
import { TopicPillSelector } from 'web/components/topics/topic-selector'
import { NoTopicsYet, useClubHasTopics } from 'web/components/topics/no-topics'
import { Avatar } from 'web/components/widgets/avatar'
import { useAPIGetter } from 'web/hooks/use-api-getter'
import { useShowInvites } from 'web/hooks/use-show-invites'
import { useTopicFromRouter } from 'web/hooks/use-topic-from-router'
import { useUser } from 'web/hooks/use-user'
import { useMemberTimezone } from 'web/lib/member-timezone'

const KINDS: { value: ClubLeaderboardKind; label: string }[] = [
  { value: 'profit', label: 'Betting profit' },
  { value: 'total-gain', label: 'Total gain' },
]
const PERIODS: { value: ClubLeaderboardPeriod; label: string }[] = [
  { value: 'all-time', label: 'All time' },
  { value: 'month', label: 'This month' },
]

/**
 * Every Member, ranked live. `initial` is the default view (Betting profit,
 * all time, every topic), rendered on the server; the others load here.
 */
export function ClubLeaderboardView(props: { initial: ClubLeaderboard }) {
  const { initial } = props
  const user = useUser()
  const timeZone = useMemberTimezone()
  const showInvites = useShowInvites(true)
  const hasTopics = useClubHasTopics()
  const { topic, setTopicSlug, topicLoading } = useTopicFromRouter()
  const [kind, setKind] = usePersistentInMemoryState<ClubLeaderboardKind>(
    'profit',
    'club-leaderboard-kind'
  )
  const [chosenPeriod, setPeriod] = usePersistentInMemoryState<ClubLeaderboardPeriod>(
    'all-time',
    'club-leaderboard-period'
  )
  // A topic ranks all time only.
  const period = topic ? 'all-time' : chosenPeriod
  const isDefault = kind === 'profit' && period === 'all-time' && !topic && !topicLoading
  const { data, error, loading, refresh } = useAPIGetter(
    'club-leaderboard',
    isDefault || topicLoading
      ? undefined
      : {
          kind,
          period,
          ...(period === 'month' ? { timeZone } : {}),
          ...(topic ? { topicId: topic.id } : {}),
        },
    undefined,
    'club-leaderboard'
  )
  const board = isDefault ? initial : loading || topicLoading ? undefined : data
  const mine = board?.entries.find((e) => e.userId === user?.id)

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="text-ink-600 max-w-md text-sm">
          {kind === 'profit'
            ? 'What each member has won or lost betting'
            : 'How much each member’s net worth has grown since they joined, from bets and everything else'}
          {topic ? ` on ${topic.name} markets.` : period === 'month' ? ', this month.' : '.'}
        </p>
        {showInvites && (
          <Link href="/me/invitations" className={buttonClass('sm', 'indigo')}>
            Invite
          </Link>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <Segmented label="Rank by" options={KINDS} value={kind} onChange={setKind} />
        <Segmented
          label="Period"
          options={PERIODS}
          value={period}
          onChange={setPeriod}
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

      {mine && board && <YourRank entry={mine} of={board.entries.length} />}

      {board ? (
        <LeaderboardTable entries={board.entries} highlightUserId={user?.id} />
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

function Segmented<T extends string>(props: {
  label: string
  options: { value: T; label: string }[]
  value: T
  onChange: (value: T) => void
  disabled?: boolean
}) {
  const { label, options, value, onChange, disabled } = props
  return (
    <div
      role="radiogroup"
      aria-label={label}
      aria-disabled={disabled || undefined}
      className={clsx(
        'bg-canvas-50 border-ink-200 inline-flex rounded-full border p-0.5',
        disabled && 'opacity-60'
      )}
    >
      {options.map((o) => {
        const on = o.value === value
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={on}
            disabled={disabled}
            onClick={() => onChange(o.value)}
            className={clsx(
              'min-h-9 whitespace-nowrap rounded-full px-3 text-sm font-semibold transition-colors',
              on ? 'bg-canvas-0 text-ink-1000 shadow-sm' : 'text-ink-600 hover:text-ink-900',
              disabled && 'cursor-not-allowed'
            )}
          >
            {o.label}
          </button>
        )
      })}
    </div>
  )
}

function YourRank(props: { entry: ClubLeaderboardEntry; of: number }) {
  const { entry, of } = props
  return (
    <div className="bg-canvas-50 border-ink-200 flex flex-wrap items-center justify-between gap-2 rounded-xl border px-4 py-3">
      <span className="text-ink-700 text-sm">Your rank</span>
      <span className="flex items-center gap-3">
        <RankMove change={entry.rankChange} />
        <span className="text-ink-1000 text-lg font-semibold tabular-nums">
          #{formatWithCommas(entry.rank)}{' '}
          <span className="text-ink-500 text-sm font-normal">of {formatWithCommas(of)}</span>
        </span>
      </span>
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

function LeaderboardTable(props: { entries: ClubLeaderboardEntry[]; highlightUserId?: string }) {
  const { entries, highlightUserId } = props
  if (entries.length === 0)
    return <p className="text-ink-600 py-8 text-center">No members to rank yet.</p>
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
            {e.rank}
          </span>
          <Avatar username={e.username} avatarUrl={e.avatarUrl} size="sm" noLink />
          <span className="flex min-w-0 flex-1 flex-col">
            <Link
              href={`/${e.username}`}
              className="text-ink-1000 font-semibold wrap-anywhere hover:underline"
            >
              {e.username}
            </Link>
            {!e.hasBets && <span className="text-ink-500 text-xs">no bets yet</span>}
          </span>
          <RankMove change={e.rankChange} />
          <span className="text-ink-1000 w-24 shrink-0 text-right font-semibold tabular-nums">
            {formatMoneyChange(e.score)}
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
          <div className="bg-ink-200 h-4 w-6 animate-pulse rounded-sm" />
          <div className="bg-ink-200 h-8 w-8 animate-pulse rounded-full" />
          <div className="bg-ink-200 h-4 w-32 animate-pulse rounded-sm" />
          <div className="bg-ink-200 ml-auto h-4 w-16 animate-pulse rounded-sm" />
        </div>
      ))}
    </div>
  )
}

const SKELETON_ROWS = [0, 1, 2, 3, 4, 5, 6, 7]
