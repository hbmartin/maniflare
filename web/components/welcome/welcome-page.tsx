import clsx from 'clsx'
import Link from 'next/link'
import { type ReactNode, useRef, useState } from 'react'

import { useEvent } from 'client-common/hooks/use-event'
import { contractPath } from 'common/contract'
import { afterWelcome } from 'common/auth/auth-pages'
import type { User } from 'common/user'
import { formatChance, formatMoney } from 'common/util/format'
import type { Welcome, WelcomeMarket } from 'common/welcome'
import { buttonClass } from 'web/components/buttons/button'
import { PageHeader } from 'web/components/layout/page-header'
import { SectionHeading } from 'web/components/layout/section-heading'
import { SEO } from 'web/components/SEO'
import { GlowBackdrop } from 'web/components/motion/glow-backdrop'
import { useTracking } from 'web/hooks/use-tracking'
import { api } from 'web/lib/api/api'
import { leaveWelcome } from 'web/lib/auth/client'
import { track } from 'web/lib/service/analytics'
import { timesOutOfTen } from './chance-words'
import { FirstBetCard } from './first-bet-card'
import styles from './welcome.module.css'

// How long the glow behind the page drifts before it holds still: under
// the five seconds after which moving content needs a pause control.
const GLOW_SECONDS = 4

/**
 * The welcome page (decision Q29): one page a new Member reads once, after
 * picking a username. Mana is play money, what a Chance means with the
 * busiest open Market as the example, and a first bet on it. Skip floats
 * over it all. The server cleared the Member's welcome flag as it rendered
 * the page (`cleared`); if it couldn't, the page clears it after the first
 * bet or on the way out. Then it goes on to `next`.
 */
export function WelcomePage(props: {
  user: User
  welcome: Welcome
  next: string
  cleared?: boolean
}) {
  const { user, welcome, next, cleared = false } = props
  const { startingMana, market } = welcome
  const [leaving, setLeaving] = useState(false)
  const clearing = useRef<Promise<void> | null>(null)
  useTracking('view welcome page')

  // Once is enough: after the first bet, after Skip, or on the way on. Every
  // caller shares the one request, so leaving waits for a bet's clear too.
  const clearWelcome = useEvent((): Promise<void> => {
    if (cleared) return Promise.resolve()
    clearing.current ??= api('me/update', { shouldShowWelcome: false }).then(
      () => undefined,
      (e: unknown) => {
        clearing.current = null
        console.error('Could not clear the welcome', e)
      }
    )
    return clearing.current
  })

  const leave = useEvent(async (how: 'skip' | 'done') => {
    if (leaving) return
    setLeaving(true)
    void track(how === 'skip' ? 'welcome skip' : 'welcome done')
    await clearWelcome()
    leaveWelcome(next)
  })

  const onward = afterWelcome(next)
  const done = {
    label: next === '/' ? 'Go to Markets' : 'Continue',
    onClick: () => void leave('done'),
    loading: leaving,
  }

  return (
    <div data-slot="welcome-backdrop" className={styles.backdrop}>
      {/* Fixed to the screen, so the shader draws a screenful, not the page. */}
      <GlowBackdrop className="fixed inset-0 -z-10" burstSeconds={GLOW_SECONDS} />
      <SEO title="Welcome" description="How the club works, and a first bet." url="/welcome" />
      <LeaveLink
        href={onward}
        leaving={leaving}
        onLeave={() => void leave('skip')}
        className={clsx(buttonClass('md', 'gray-outline'), styles.skip, 'shadow-sm')}
      >
        Skip
      </LeaveLink>
      <main
        id="main-content"
        className="text-ink-1000 mx-auto flex w-full max-w-180 flex-col gap-8 px-4 pb-16 sm:px-6"
      >
        {/* Room on the right for Skip. */}
        <PageHeader title="Welcome" className="pr-20" />
        <p className="text-ink-700 -mt-6 text-lg">
          You’re in, @{user.username}. Here’s how the club works, in a minute.
        </p>
        <PlayMoney startingMana={startingMana} />
        <WhatAChanceMeans market={market} />
        {market ? (
          <Section id="welcome-first-bet" title="Your first bet">
            <FirstBetCard
              market={market}
              balance={user.balance}
              onBet={() => void clearWelcome()}
              done={done}
            />
          </Section>
        ) : (
          <NoMarketYet done={done} href={onward} />
        )}
      </main>
    </div>
  )
}

function PlayMoney(props: { startingMana: number }) {
  const { startingMana } = props
  return (
    <Section id="welcome-mana" title="Play money">
      <p>
        Mana (Ṁ) is the club’s play money. You bet with it, and you win more when you’re right. It
        can’t be bought, and it isn’t worth real money.
      </p>
      <Link
        href="/how-it-works#simulator"
        target="_blank"
        rel="noopener"
        className="text-primary-700 inline-flex min-h-11 items-center self-start font-semibold underline"
      >
        Practice with the bet simulator<span className="sr-only"> (opens in a new tab)</span>
      </Link>
      {startingMana > 0 ? (
        <div className="bg-canvas-0 border-ink-200 flex flex-col rounded-2xl border p-4 sm:p-5">
          <span className="text-4xl font-bold tabular-nums">{formatMoney(startingMana)}</span>
          <span className="text-ink-600 text-sm">From your invitation, to start with</span>
        </div>
      ) : (
        <p>Your invitation came without mana. An Admin can send you some.</p>
      )}
    </Section>
  )
}

function WhatAChanceMeans(props: { market: WelcomeMarket | null }) {
  const { market } = props
  return (
    <Section id="welcome-chance" title="What a chance means">
      <p>
        Each market asks whether something will happen, and shows its chance: what the club expects,
        set by members’ bets. 70% means the market expects it {timesOutOfTen(0.7)}. If you think
        it’s more likely than that, buy YES. If you think it’s less likely, buy NO.
      </p>
      {market && <ExampleMarket market={market} />}
    </Section>
  )
}

function ExampleMarket(props: { market: WelcomeMarket }) {
  const { market } = props
  return (
    <figure className="bg-canvas-0 border-ink-200 flex flex-col gap-2 rounded-2xl border p-4 sm:p-5">
      <figcaption className="text-ink-600 text-sm">
        {market.traders > 0 ? 'The busiest market right now' : 'A market open now'}
      </figcaption>
      <Link
        href={contractPath(market)}
        prefetch={false}
        className="text-ink-1000 text-lg font-semibold wrap-anywhere hover:underline"
      >
        {market.question}
      </Link>
      <p className="flex flex-wrap items-baseline gap-x-2">
        <span className="text-primary-700 text-3xl font-bold tabular-nums">
          {formatChance(market.prob)}
        </span>
        <span className="text-ink-700">chance</span>
      </p>
      <p className="text-ink-700">
        The club expects it {timesOutOfTen(market.prob)}.
        {market.traders > 0 && (
          <span className="text-ink-600 ml-2 text-sm tabular-nums">
            {market.traders === 1 ? '1 trader' : `${market.traders} traders`}
          </span>
        )}
      </p>
    </figure>
  )
}

function NoMarketYet(props: {
  done: { label: string; onClick: () => void; loading: boolean }
  href: string
}) {
  const { done, href } = props
  return (
    <div className="bg-canvas-0 border-ink-200 flex flex-col gap-4 rounded-2xl border p-4 sm:p-5">
      <p>
        No market is open yet, so there’s no first bet to try. Markets show on the Markets page as
        members create them.
      </p>
      <LeaveLink
        href={href}
        leaving={done.loading}
        onLeave={done.onClick}
        className={clsx(buttonClass('lg', 'indigo'), 'self-start')}
      >
        {done.label}
      </LeaveLink>
    </div>
  )
}

/**
 * A way off the page, as a link to where it goes, so it works before the
 * page's script has loaded. Once it has, a plain click clears the welcome
 * first (`onLeave`), then goes on.
 */
function LeaveLink(props: {
  href: string
  leaving: boolean
  onLeave: () => void
  className: string
  children: ReactNode
}) {
  const { href, leaving, onLeave, className, children } = props
  return (
    <Link
      href={href}
      prefetch={false}
      aria-disabled={leaving || undefined}
      className={clsx(className, leaving && 'pointer-events-none opacity-60')}
      onClick={(event) => {
        // A new tab or window is just a link.
        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey) return
        event.preventDefault()
        onLeave()
      }}
    >
      {children}
    </Link>
  )
}

function Section(props: { id: string; title: string; children: ReactNode }) {
  const { id, title, children } = props
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3">
      <SectionHeading id={id}>{title}</SectionHeading>
      {children}
    </section>
  )
}
