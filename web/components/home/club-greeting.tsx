import Link from 'next/link'
import { type ReactNode, useContext } from 'react'

import type { CardMarket } from 'common/api/market-card'
import { contractPath } from 'common/contract'
import type { MarketToResolve } from 'common/home'
import { calendarDaysBetween } from 'common/util/dates'
import { DAY_MS } from 'common/util/time'
import { useClubClock } from 'web/components/club-style/club-season'
import { DateContext } from 'web/lib/member-timezone'

/**
 * Home's greeting, in place of a plain title: "Evening, Harold." and one
 * line about the Club right now, or the Member's own closed market that waits
 * for them to resolve it. Its h1 stays "Markets", the page's name. Everything
 * it says comes with the page, so it renders the same on the server and in
 * the browser.
 */
export function ClubGreeting(props: {
  name: string
  toResolve: MarketToResolve | undefined
  markets: CardMarket[]
  renderedAt: number
  tip?: ReactNode
}) {
  const { name, toResolve, markets, renderedAt, tip } = props
  const { hour } = useClubClock()
  const { timeZone } = useContext(DateContext)
  return (
    <header className="px-4 pt-2 sm:px-0 sm:pt-3 lg:pt-6">
      {/* The page's name sits at the end of the greeting's row, out of its
          way. One row, always: a long name is cut short rather than pushing
          the page's name, and the markets, down a line. */}
      <div className="flex items-center justify-between gap-x-3">
        <div className="order-last flex shrink-0 items-center gap-0.5">
          <h1 className="font-display text-primary-700 text-xs font-extrabold uppercase tracking-[0.2em]">
            Markets
          </h1>
          {tip}
        </div>
        <p className="font-display text-ink-1000 min-w-0 truncate text-2xl font-extrabold leading-tight tracking-[-0.035em] sm:text-[34px]">
          {salutation(hour)}, {name}.
        </p>
      </div>
      {/* On a phone the ticker says what's happening, so the first market
          shows on the first screen. A market to resolve shows on both. */}
      {toResolve ? (
        <Link
          href={contractPath(toResolve) + '#resolve'}
          prefetch={false}
          className="text-primary-700 block py-1 font-semibold leading-snug hover:underline max-sm:min-h-11 max-sm:py-2.5"
        >
          {resolveLine(toResolve)}
        </Link>
      ) : (
        <p className="text-ink-700 leading-snug max-sm:hidden">
          {clubLine({ markets, now: renderedAt, timeZone })}
        </p>
      )}
    </header>
  )
}

export function salutation(hour: number) {
  if (hour >= 5 && hour < 12) return 'Morning'
  if (hour >= 12 && hour < 17) return 'Afternoon'
  if (hour >= 17 && hour < 22) return 'Evening'
  return 'Up late'
}

/** The Member's own closed market, and who waits for them to resolve it. */
export function resolveLine({ question, waiting }: Pick<MarketToResolve, 'question' | 'waiting'>) {
  return waiting > 0
    ? `“${short(question)}” is closed and ${waiting === 1 ? '1 member is' : `${waiting} members are`} waiting on your call.`
    : `“${short(question)}” is closed. Your call.`
}

/** What's happening, in a line: a swing, a deadline, or a nudge. */
export function clubLine(props: {
  markets: CardMarket[]
  now: number
  /** The Member's, for which day a market closes on. */
  timeZone: string
}) {
  const { markets, now, timeZone } = props
  const open = markets.filter(
    (m) => !m.isResolved && (m.closeTime === undefined || m.closeTime > now)
  )
  const swing = open
    .filter((m) => m.value.kind === 'chance' && now - m.createdTime >= DAY_MS)
    .map((m) => ({ m, change: m.value.kind === 'chance' ? m.value.change : 0 }))
    .sort((a, b) => Math.abs(b.change) - Math.abs(a.change))[0]
  if (swing && Math.abs(swing.change) >= 5)
    return `“${short(swing.m.question)}” ${swing.change > 0 ? 'jumped' : 'dropped'} ${Math.abs(swing.change)} points today.`
  const soon = open
    .filter((m) => m.closeTime !== undefined && m.closeTime - now < 7 * DAY_MS)
    .sort((a, b) => (a.closeTime ?? 0) - (b.closeTime ?? 0))[0]
  if (soon?.closeTime) {
    // Calendar days in the Member's timezone: half past midnight is tomorrow.
    const days = calendarDaysBetween(now, soon.closeTime, timeZone)
    return `“${short(soon.question)}” closes ${days < 1 ? 'today' : days === 1 ? 'tomorrow' : `in ${days} days`}. Get your bets in.`
  }
  return 'Fresh markets, same old family. Place a bet to get in the game.'
}

// A question cut at a word, so the line stays a line or two.
function short(question: string, max = 44) {
  if (question.length <= max) return question
  const cut = question.slice(0, max)
  return cut.slice(0, Math.max(cut.lastIndexOf(' '), 24)).replace(/[\s,.;:!?]+$/, '') + '…'
}
