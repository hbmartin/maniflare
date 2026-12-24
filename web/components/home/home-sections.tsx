import { FireIcon } from '@heroicons/react/20/solid'
import clsx from 'clsx'
import dynamic from 'next/dynamic'
import Link from 'next/link'
import { type ReactNode, useState } from 'react'

import type { HomeSummary } from 'common/home'
import type { User } from 'common/user'
import { formatMoney, formatMoneyChange } from 'common/util/format'
import {
  type HomeChoices,
  writeGetStartedDismissed,
  writeGetStartedFolded,
} from 'web/lib/home-cookies'
import { checklistSteps, hasPhoto } from './get-started-steps'

// The checklist is for new Members: its code loads only when it shows. It
// renders with the page, so the list below it doesn't move.
const GetStarted = dynamic(() => import('./get-started').then((m) => m.GetStarted))

/**
 * Home's sections above the Markets list, kept short so the first markets
 * show on a phone's first screen: Your line and the Get started checklist,
 * which a Member can fold to one row. Latest in the club follows the fifth
 * market (markets-page.tsx).
 */
export function HomeSections(props: {
  user: User
  summary: HomeSummary | undefined
  choices?: HomeChoices
}) {
  const { user, summary, choices } = props
  const [dismissed, setDismissed] = useState(choices?.getStartedDismissed ?? false)
  // Unset until the Member folds or opens it: then the screen's width decides.
  const [folded, setFolded] = useState(choices?.getStartedFolded)
  const dismiss = () => {
    writeGetStartedDismissed(user.id)
    setDismissed(true)
  }
  const fold = (next: boolean) => {
    writeGetStartedFolded(user.id, next)
    setFolded(next)
  }
  const steps = summary && checklistSteps(summary.checklist, hasPhoto(user))
  const showChecklist = !dismissed && !!steps?.some((step) => !step.done)
  return (
    <div className="flex flex-col gap-2.5 px-4 pb-2.5 pt-2 sm:gap-4 sm:px-0 sm:pb-4 sm:pt-3">
      <YourLine summary={summary} />
      {showChecklist && steps && (
        <GetStarted steps={steps} folded={folded} onFold={fold} onDismiss={dismiss} />
      )}
    </div>
  )
}

/**
 * Your line, as a card: Net worth with its last two weeks drawn beside it
 * and where it ranks in the Club, then Betting profit today and this week,
 * and the streak. A day without a move says so.
 */
function YourLine({ summary }: { summary: HomeSummary | undefined }) {
  const streak = summary?.streak ?? 0
  const quiet = !!summary && summary.today === 0 && !summary.streakToday
  // Without a streak there's nothing to put in a fourth column.
  const showStreak = !summary || streak > 0
  return (
    <section aria-label="Your mana" className="sticker px-4 py-2.5 sm:py-3">
      <dl
        className={clsx(
          'grid gap-2 sm:gap-4',
          showStreak
            ? 'grid-cols-[minmax(0,1.5fr)_repeat(3,minmax(0,1fr))]'
            : 'grid-cols-[minmax(0,1.5fr)_repeat(2,minmax(0,1fr))]'
        )}
      >
        <Figure
          label={
            <>
              <span>Net worth</span>
              {summary?.rank !== undefined && summary.members !== undefined && (
                <span className="text-ink-1000 bg-highlight-300 ml-1.5 rounded-full px-1.5 font-bold dark:text-[#1d1913]">
                  #{summary.rank}
                  <span className="sr-only"> of {summary.members} in the club</span>
                </span>
              )}
            </>
          }
          big
        >
          {summary && (
            <span className="relative flex items-center gap-2">
              {summary.history && <Sparkline points={summary.history} />}
              <Link href="/me/bets" prefetch={false} className="hover:text-primary-700 relative">
                {formatMoney(summary.netWorth)}
              </Link>
            </span>
          )}
        </Figure>
        <Figure label="Today">
          {summary &&
            (quiet ? (
              <span className="text-ink-600 text-base font-semibold">
                Quiet<span className="sr-only">, no change yet</span>
              </span>
            ) : (
              formatMoneyChange(summary.today)
            ))}
        </Figure>
        <Figure label="This week">{summary && formatMoneyChange(summary.thisWeek)}</Figure>
        {showStreak && (
          <Figure label={!summary || summary.streakToday ? 'Streak' : 'Bet today'}>
            {summary && (
              <span
                className={clsx(
                  'inline-flex items-center gap-1',
                  !summary.streakToday && 'text-ink-600'
                )}
              >
                <FireIcon aria-hidden className="h-4 w-4 shrink-0 text-orange-500" />
                {streak}
                <span className="text-sm">{streak === 1 ? 'day' : 'days'}</span>
                {!summary.streakToday && <span className="sr-only"> to keep your streak</span>}
              </span>
            )}
          </Figure>
        )}
      </dl>
    </section>
  )
}

function Figure(props: { label: ReactNode; children: ReactNode; big?: boolean }) {
  const { label, children, big } = props
  return (
    <div className="flex min-w-0 flex-col">
      <dt className="text-ink-600 order-last truncate text-xs leading-5">{label}</dt>
      <dd
        className={clsx(
          'font-display text-ink-1000 h-8 truncate font-extrabold leading-8 tracking-[-0.02em] tabular-nums',
          big ? 'text-[22px] sm:text-2xl' : 'text-lg'
        )}
      >
        {children ?? (
          <span
            aria-hidden
            className="motion-shimmer bg-ink-100 inline-block h-4 w-16 max-w-full rounded-sm"
          />
        )}
      </dd>
    </div>
  )
}

/**
 * Net worth over the last two weeks, as a small line, up in teal, down in
 * rose: faint behind the figure on a phone, beside it from 640px up.
 */
function Sparkline({ points }: { points: number[] }) {
  const min = Math.min(...points)
  const max = Math.max(...points)
  // Flat, it would read as an underline.
  if (points.length < 2 || min === max) return null
  const span = max - min || 1
  const w = 52
  const h = 18
  const line = points
    .map(
      (p, i) =>
        `${((i / (points.length - 1)) * w).toFixed(1)},${(h - 2 - ((p - min) / span) * (h - 4)).toFixed(1)}`
    )
    .join(' ')
  const up = points[points.length - 1] >= points[0]
  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      aria-hidden
      preserveAspectRatio="none"
      className={clsx(
        'max-sm:absolute max-sm:inset-0 max-sm:h-full max-sm:w-full max-sm:opacity-30 sm:order-last sm:h-[18px] sm:w-[52px] sm:shrink-0',
        up ? 'text-teal-600' : 'text-scarlet-600'
      )}
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <polyline points={line} />
    </svg>
  )
}
