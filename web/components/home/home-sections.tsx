import { FireIcon } from '@heroicons/react/20/solid'
import clsx from 'clsx'
import dynamic from 'next/dynamic'
import Link from 'next/link'
import { type ReactNode, useContext, useEffect, useState } from 'react'

import { contractPath } from 'common/contract'
import type { APIResponse } from 'common/api/schema'
import type { HomeSummary, NeedsYou, NeedsYouMarket } from 'common/home'
import type { User } from 'common/user'
import { formatMoney, formatMoneyChange } from 'common/util/format'
import { SectionHeading } from 'web/components/layout/section-heading'
import { positionWords } from 'web/components/markets/row-words'
import { TimeText } from 'web/components/widgets/date-text'
import { usePageShownCount } from 'web/hooks/use-page-visible'
import { writeGetStartedDismissed } from 'web/lib/get-started-cookie'
import { api } from 'web/lib/api/api'
import { DateContext, isHydrated } from 'web/lib/member-timezone'
import { checklistSteps, hasPhoto } from './get-started-steps'
import { LatestInClub } from './latest-in-club'
import { useHomeSummary } from './use-home-summary'

// The checklist is for new Members: its code loads only when it shows. It
// renders with the page, so the list below it doesn't move.
const GetStarted = dynamic(() => import('./get-started').then((m) => m.GetStarted))

/**
 * Home's sections above the Markets list (decision Q22), each shown only
 * when it has something: Your line, Needs you, the Get started checklist and
 * the Club's latest. Needs you comes with the page; the rest loads after it.
 */
export function HomeSections(props: {
  user: User
  needsYou?: NeedsYou
  summary?: HomeSummary
  latest?: APIResponse<'get-site-activity'>
  getStartedDismissed?: boolean
}) {
  const { user } = props
  const summary = useHomeSummary(user, props.summary)
  const needsYou = useNeedsYou(props.needsYou)
  const [dismissed, setDismissed] = useState(props.getStartedDismissed ?? false)
  const dismiss = () => {
    writeGetStartedDismissed(user.id)
    setDismissed(true)
  }
  const steps = summary && checklistSteps(summary.checklist, hasPhoto(user))
  const showChecklist = !dismissed && !!steps?.some((step) => !step.done)
  return (
    <div className="flex flex-col gap-4 px-4 pb-4 pt-3 sm:px-0">
      <YourLine summary={summary} />
      {needsYou && <NeedsYouSection needsYou={needsYou} />}
      {showChecklist && steps && <GetStarted steps={steps} onDismiss={dismiss} />}
      <LatestInClub rendered={props.latest} />
    </div>
  )
}

/** Net worth, Betting profit today and this week, and the streak. */
function YourLine({ summary }: { summary: HomeSummary | undefined }) {
  const streak = summary?.streak ?? 0
  return (
    <section aria-label="Your mana">
      <dl className="grid grid-cols-4 gap-2 sm:gap-4">
        <Figure label="Net worth">
          {summary && (
            <Link href="/me/bets" prefetch={false} className="hover:text-primary-700">
              {formatMoney(summary.netWorth)}
            </Link>
          )}
        </Figure>
        <Figure label="Today">{summary && formatMoneyChange(summary.today)}</Figure>
        <Figure label="This week">{summary && formatMoneyChange(summary.thisWeek)}</Figure>
        {(!summary || streak > 0) && (
          <Figure label={!summary || summary.streakToday ? 'Streak' : 'Bet today'}>
            {summary && (
              <span
                className={clsx(
                  'inline-flex items-center gap-1',
                  !summary.streakToday && 'text-ink-600'
                )}
              >
                <FireIcon aria-hidden className="h-4 w-4 shrink-0" />
                {streak} {streak === 1 ? 'day' : 'days'}
                {!summary.streakToday && <span className="sr-only"> to keep your streak</span>}
              </span>
            )}
          </Figure>
        )}
      </dl>
    </section>
  )
}

function Figure({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col">
      <dt className="text-ink-600 order-last truncate text-xs leading-4">{label}</dt>
      <dd className="text-ink-1000 h-7 truncate text-lg font-bold leading-7 tabular-nums">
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
 * The Member's closed markets that wait for them to resolve, each with
 * Resolve, and their Positions in markets that close within a week.
 */
function NeedsYouSection({ needsYou }: { needsYou: NeedsYou }) {
  const { toResolve } = needsYou
  const closingSoon = useStillOpen(needsYou.closingSoon)
  if (!toResolve.length && !closingSoon.length) return null
  return (
    <section
      aria-labelledby="needs-you-title"
      className="bg-canvas-0 border-ink-200 rounded-2xl border px-4 py-3"
    >
      <SectionHeading id="needs-you-title">Needs you</SectionHeading>
      <ul className="divide-ink-100 divide-y">
        {toResolve.map((market) => (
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
              className="bg-primary-500 hover:bg-primary-solid-hover inline-flex min-h-11 shrink-0 items-center rounded-xl px-4 font-semibold text-white"
            >
              Resolve
            </Link>
          </li>
        ))}
        {closingSoon.map((market) => (
          <li key={market.id} className="py-2.5">
            <MarketLink market={market} />
            <p className="text-ink-600 text-sm">
              Closes <TimeText time={market.closeTime} format="deadline" />
              {market.position && ' · ' + positionWords(market.position)}
            </p>
          </li>
        ))}
      </ul>
    </section>
  )
}

function MarketLink({ market }: { market: NeedsYouMarket }) {
  return (
    <Link
      href={contractPath(market)}
      prefetch={false}
      className="text-ink-1000 hover:text-primary-700 font-semibold wrap-anywhere"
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
