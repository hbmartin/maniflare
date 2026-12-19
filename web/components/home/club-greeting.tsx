import type { ReactNode } from 'react'

import type { CardMarket } from 'common/api/market-card'
import type { NeedsYou } from 'common/home'
import { DAY_MS } from 'common/util/time'
import { useClubClock } from 'web/components/club-style/club-season'

/**
 * Home's greeting, in place of a plain title: "Evening, Harold." and one
 * line about the Club right now. Its h1 stays "Markets", the page's name.
 * Everything it says comes with the page, so it renders the same on the
 * server and in the browser.
 */
export function ClubGreeting(props: {
  name: string
  needsYou: NeedsYou | undefined
  markets: CardMarket[]
  renderedAt: number
  tip?: ReactNode
}) {
  const { name, needsYou, markets, renderedAt, tip } = props
  const { hour } = useClubClock()
  return (
    <header className="px-4 pb-1 pt-4 sm:px-0 lg:pt-8">
      <div className="flex items-center gap-1">
        <h1 className="font-display text-primary-700 text-xs font-extrabold uppercase tracking-[0.2em]">
          Markets
        </h1>
        {tip}
      </div>
      <p className="font-display text-ink-1000 text-[28px] font-extrabold leading-tight tracking-[-0.035em] sm:text-[34px]">
        {salutation(hour)}, {name}.
      </p>
      <p className="text-ink-700 mt-0.5 leading-snug">
        {clubLine({ needsYou, markets, now: renderedAt })}
      </p>
    </header>
  )
}

export function salutation(hour: number) {
  if (hour >= 5 && hour < 12) return 'Morning'
  if (hour >= 12 && hour < 17) return 'Afternoon'
  if (hour >= 17 && hour < 22) return 'Evening'
  return 'Up late'
}

/** What's happening, in a line: a call to make, a swing, a deadline, or a nudge. */
export function clubLine(props: {
  needsYou: NeedsYou | undefined
  markets: CardMarket[]
  now: number
}) {
  const { needsYou, markets, now } = props
  const toResolve = needsYou?.toResolve[0]
  if (toResolve) {
    const { waiting } = toResolve
    return waiting > 0
      ? `“${short(toResolve.question)}” is closed and ${waiting === 1 ? '1 member is' : `${waiting} members are`} waiting on your call.`
      : `“${short(toResolve.question)}” is closed. Your call.`
  }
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
    const days = Math.floor((soon.closeTime - now) / DAY_MS)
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
