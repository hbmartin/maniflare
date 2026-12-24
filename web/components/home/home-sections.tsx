import { ChevronDownIcon, FireIcon } from '@heroicons/react/20/solid'
import clsx from 'clsx'
import dynamic from 'next/dynamic'
import Link from 'next/link'
import { type ReactNode, useContext, useEffect, useId, useRef, useState } from 'react'

import { contractPath } from 'common/contract'
import type { HomeSummary, NeedsYou, NeedsYouMarket } from 'common/home'
import type { User } from 'common/user'
import { formatMoney, formatMoneyChange } from 'common/util/format'
import { SectionHeading } from 'web/components/layout/section-heading'
import { positionWords } from 'web/components/markets/row-words'
import { TimeText } from 'web/components/widgets/date-text'
import { usePageShownCount } from 'web/hooks/use-page-visible'
import {
  type HomeChoices,
  writeGetStartedDismissed,
  writeGetStartedFolded,
  writeNeedsYouOpen,
} from 'web/lib/home-cookies'
import { api } from 'web/lib/api/api'
import { DateContext, isHydrated } from 'web/lib/member-timezone'
import { checklistSteps, hasPhoto } from './get-started-steps'
import { useHomeSummary } from './use-home-summary'

// The checklist is for new Members: its code loads only when it shows. It
// renders with the page, so the list below it doesn't move.
const GetStarted = dynamic(() => import('./get-started').then((m) => m.GetStarted))

/**
 * Home's sections above the Markets list, kept short so the first markets
 * show on a phone's first screen: Your line, Needs you (two rows, then the
 * rest on request) and the Get started checklist, which a Member can fold to
 * one row. Needs you comes with the page; the rest loads after it. Latest in
 * the club follows the fifth market (markets-page.tsx).
 */
export function HomeSections(props: {
  user: User
  needsYou?: NeedsYou
  summary?: HomeSummary
  choices?: HomeChoices
}) {
  const { user, choices } = props
  const summary = useHomeSummary(user, props.summary)
  const needsYou = useNeedsYou(props.needsYou)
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
      {needsYou && (
        <NeedsYouSection
          needsYou={needsYou}
          open={choices?.needsYouOpen ?? false}
          onOpen={(open) => writeNeedsYouOpen(user.id, open)}
        />
      )}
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
                <span className="text-ink-1000 bg-highlight-300 ml-1.5 rounded-full px-1.5 font-bold dark:text-[#15161f]">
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

// Needs you shows this many rows until the Member asks for the rest.
const NEEDS_YOU_ROWS = 2

/**
 * The Member's closed markets that wait for them to resolve, each with
 * Resolve, then their Positions in markets that close within a week. The
 * first two show; "N more" shows the rest, remembered in this browser.
 */
function NeedsYouSection(props: {
  needsYou: NeedsYou
  open: boolean
  onOpen: (open: boolean) => void
}) {
  const { needsYou, onOpen } = props
  const [open, setOpen] = useState(props.open)
  const listId = useId()
  // The rows "N more" reveals come before it: focus moves to the first of
  // them, so Tab goes on through them rather than past.
  const list = useRef<HTMLUListElement>(null)
  const focusRevealed = useRef(false)
  useEffect(() => {
    if (!open || !focusRevealed.current) return
    focusRevealed.current = false
    list.current?.children[NEEDS_YOU_ROWS]?.querySelector<HTMLElement>('a')?.focus()
  }, [open])
  const { toResolve } = needsYou
  const closingSoon = useStillOpen(needsYou.closingSoon)
  const total = toResolve.length + closingSoon.length
  if (!total) return null
  const shown = (index: number) => open || index < NEEDS_YOU_ROWS
  const more = total - NEEDS_YOU_ROWS
  return (
    <section aria-labelledby="needs-you-title" className="sticker px-4 pb-1.5 pt-2.5 sm:py-3">
      <SectionHeading id="needs-you-title" className="max-sm:text-lg">
        Your move
      </SectionHeading>
      <ul id={listId} ref={list} className="divide-ink-100 divide-y">
        {toResolve.map(
          (market, i) =>
            shown(i) && (
              <li key={market.id} className="flex items-center gap-3 py-2.5">
                <div className="min-w-0 flex-1">
                  <MarketLink market={market} />
                  <p className="text-ink-600 text-sm">
                    Closed <TimeText time={market.closeTime} format="date" /> · {waiting(market)}
                  </p>
                </div>
                <Link
                  href={contractPath(market) + '#resolve'}
                  prefetch={false}
                  aria-label={'Resolve ' + market.question}
                  className="bg-primary-700 dark:bg-primary-500 hover:bg-primary-solid-hover border-ink-1000 dark:border-ink-300 font-display sticker-press inline-flex min-h-11 shrink-0 items-center rounded-xl border-2 px-4 font-extrabold text-white shadow-[3px_3px_0_rgb(var(--color-ink-1000))]"
                >
                  Resolve
                </Link>
              </li>
            )
        )}
        {closingSoon.map(
          (market, i) =>
            shown(toResolve.length + i) && (
              <li key={market.id} className="py-2.5">
                <MarketLink market={market} />
                <p className="text-ink-600 text-sm">
                  Closes <TimeText time={market.closeTime} format="deadline" />
                  {market.position && ' · ' + positionWords(market.position)}
                </p>
              </li>
            )
        )}
      </ul>
      {more > 0 && (
        <button
          type="button"
          aria-expanded={open}
          aria-controls={listId}
          className="text-primary-700 inline-flex min-h-11 items-center gap-1 text-sm font-semibold"
          onClick={() => {
            focusRevealed.current = !open
            setOpen(!open)
            onOpen(!open)
          }}
        >
          {open ? 'Show less' : `${more} more`}
          <ChevronDownIcon aria-hidden className={clsx('h-4 w-4', open && 'rotate-180')} />
        </button>
      )}
    </section>
  )
}

function MarketLink({ market }: { market: NeedsYouMarket }) {
  return (
    <Link
      href={contractPath(market)}
      prefetch={false}
      className="font-display text-ink-1000 hover:text-primary-700 font-bold tracking-[-0.01em] wrap-anywhere"
    >
      {market.question}
    </Link>
  )
}

/**
 * Needs you: with the page, unless the server couldn't read it, then read
 * again each time the page is shown, as markets close and get resolved.
 */
function useNeedsYou(rendered: NeedsYou | undefined) {
  const shown = usePageShownCount()
  const [fetched, setFetched] = useState<NeedsYou>()
  const hasRendered = rendered !== undefined
  useEffect(() => {
    if (hasRendered && shown === 0) return
    let current = true
    api('home-needs-you', {}).then(
      (data) => {
        if (current) setFetched(data)
      },
      (error) => console.error('Could not load what needs you', error)
    )
    return () => {
      current = false
    }
  }, [hasRendered, shown])
  return fetched ?? rendered
}

// setTimeout fires at once for a delay past 2^31 - 1 ms (about 24.8 days).
const MAX_DELAY_MS = 2 ** 31 - 1

/**
 * The markets that haven't closed yet, kept current: one that closes while
 * Home is open leaves Closing soon then. The page renders with the time the
 * server did, so the browser hydrates with the same list.
 */
function useStillOpen(markets: NeedsYouMarket[]) {
  const { renderedAt } = useContext(DateContext)
  const [now, setNow] = useState(() => (isHydrated() ? Date.now() : renderedAt))
  const open = markets.filter((market) => market.closeTime > now)
  const nextClose = open.length ? Math.min(...open.map((market) => market.closeTime)) : undefined
  useEffect(() => {
    setNow(Date.now())
    if (nextClose === undefined) return
    const timer = setTimeout(
      () => setNow(Date.now()),
      Math.min(Math.max(nextClose - Date.now() + 1, 0), MAX_DELAY_MS)
    )
    return () => clearTimeout(timer)
  }, [nextClose])
  return open
}

const waiting = ({ waiting }: NeedsYouMarket) =>
  waiting === 0
    ? 'No one is holding shares in it'
    : waiting === 1
      ? '1 member is waiting'
      : `${waiting} members are waiting`
