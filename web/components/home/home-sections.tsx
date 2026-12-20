import { ChevronDownIcon } from '@heroicons/react/20/solid'
import clsx from 'clsx'
import dynamic from 'next/dynamic'
import Link from 'next/link'
import { useContext, useEffect, useId, useRef, useState } from 'react'

import { contractPath } from 'common/contract'
import type { HomeSummary, NeedsYou, NeedsYouMarket } from 'common/home'
import type { User } from 'common/user'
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

/** Member updates below the market list. */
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
  const [folded, setFolded] = useState(choices?.getStartedFolded ?? true)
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
    <section
      aria-labelledby="needs-you-title"
      className="bg-canvas-0 border-ink-200 rounded-2xl border px-4 pb-1.5 pt-2.5 sm:py-3"
    >
      <SectionHeading id="needs-you-title" className="max-sm:text-lg">
        {toResolve.length ? 'Your move' : 'Your bets closing soon'}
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
                  className="bg-primary-700 dark:bg-primary-500 hover:bg-primary-solid-hover inline-flex min-h-11 shrink-0 items-center rounded-xl px-4 font-semibold text-white"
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
