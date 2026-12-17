import { ArrowRightIcon, RefreshIcon, SearchIcon } from '@heroicons/react/outline'
import clsx from 'clsx'
import { sortBy } from 'lodash'
import Link from 'next/link'
import { useRouter } from 'next/router'
import { useEffect, useMemo, useRef, useState } from 'react'

import { useApiSubscription } from 'client-common/hooks/use-api-subscription'
import { useEvent } from 'client-common/hooks/use-event'
import { APIError } from 'common/api/utils'
import type { User } from 'common/user'
import type { ApiCaller } from 'common/util/api'
import { formatMoney } from 'common/util/format'
import { Page } from 'web/components/layout/page'
import { NavIcon } from 'web/components/nav/nav-icons'
import { BetListItem } from 'web/components/portfolio/bet-list-item'
import {
  betView,
  isClosed,
  loadBetRows,
  matchesBet,
  type BetRow,
  type BetView,
} from 'web/components/portfolio/my-bets'
import styles from 'web/components/portfolio/my-bets.module.css'
import { SEO } from 'web/components/SEO'
import { InfoTip } from 'web/components/widgets/info-tip'
import { useNowAtDeadlines } from 'web/hooks/use-now-at-deadlines'
import { useUser } from 'web/hooks/use-user'
import { api } from 'web/lib/api/api'
import { withServerApi } from 'web/lib/api/server-api'

async function getSnapshot(call: ApiCaller, userId: string, view: BetView) {
  const [portfolio, rows] = await Promise.all([
    call('get-user-portfolio', { userId }),
    loadBetRows(call, userId, view),
  ])
  return { portfolio, rows }
}

export const getServerSideProps = withServerApi<PageProps | { failed: true }>(async (ctx, call) => {
  const auth = await call('me', {})
  const view = betView(ctx.query.tab)
  try {
    const snapshot = await getSnapshot(call, auth.id, view)
    return { props: { auth, view, snapshot } }
  } catch (error) {
    if (error instanceof APIError && (error.code === 401 || error.code === 403)) throw error
    return { props: { failed: true } }
  }
})

const views = [
  ['open', 'Open'],
  ['orders', 'Orders'],
  ['created', 'Created'],
  ['settled', 'Settled'],
] as const

type PageProps = {
  auth: User
  view: BetView
  snapshot: Awaited<ReturnType<typeof getSnapshot>>
}

export default function MyBetsPage(props: PageProps | { failed: true }) {
  const router = useRouter()
  return (
    <Page trackPageView="my bets" className="px-4 pb-10 pt-4 sm:px-6 lg:pt-8" hideFooter>
      <SEO title="My bets" description="Track your bets, limit orders and markets." shouldIgnore />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-[28px] font-bold leading-tight tracking-tight sm:text-4xl">My bets</h1>
        <Link
          href="/me?tab=summary"
          prefetch={false}
          className="text-primary-700 group flex min-h-11 items-center gap-1.5 font-semibold hover:underline"
        >
          Balance & net worth
          <ArrowRightIcon
            className="h-4 w-4 motion-safe:transition-transform motion-safe:group-hover:translate-x-1"
            aria-hidden
          />
        </Link>
      </div>
      {'failed' in props ? (
        <div className="my-6 text-center" role="alert">
          Couldn’t load your bets.{' '}
          <button
            type="button"
            className="text-primary-700 min-h-11 font-semibold hover:underline"
            onClick={() => router.reload()}
          >
            Try again
          </button>
        </div>
      ) : (
        <BetDashboard
          key={props.auth.id + props.view + props.snapshot.portfolio.timestamp}
          {...props}
        />
      )}
      <div className="border-ink-200 mt-6 flex flex-wrap gap-x-5 border-t pt-2">
        {[
          ['Bet history', 'trades'],
          ['Balance log', 'balance-changes'],
          ['Transfers', 'payments'],
        ].map(([label, tab]) => (
          <Link
            key={tab}
            href={'/me?tab=' + tab}
            prefetch={false}
            className="text-primary-700 inline-flex min-h-11 items-center font-semibold hover:underline"
          >
            {label}
          </Link>
        ))}
      </div>
    </Page>
  )
}

function BetDashboard({ auth, view, snapshot }: PageProps) {
  const user = useUser()
  const [{ portfolio, rows }, setSnapshot] = useState(snapshot)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  const generation = useRef(0)
  const refresh = useEvent(async () => {
    const request = ++generation.current
    setBusy(true)
    try {
      const data = await getSnapshot(api, auth.id, view)
      if (request !== generation.current) return
      setSnapshot(data)
      setFailed(false)
    } catch {
      if (request === generation.current) setFailed(true)
    } finally {
      if (request === generation.current) setBusy(false)
    }
  })
  useEffect(() => {
    const onVisibility = () => {
      if (!document.hidden) void refresh()
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      ++generation.current
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [refresh])
  const previousBalance = useRef(user?.balance)
  useEffect(() => {
    if (user?.balance !== previousBalance.current && !document.hidden) void refresh()
    previousBalance.current = user?.balance
  }, [user?.balance, refresh])
  useApiSubscription({
    topics: [`user/${auth.id}/orders`, `user-unlisted-orders/${auth.id}`],
    enabled: view === 'orders',
    onBroadcast: refresh,
  })
  const onCancelled = (id: string) => {
    setSnapshot((current) => ({
      ...current,
      rows: current.rows.filter((row) => row.key !== id),
    }))
  }

  return (
    <>
      <dl className="bg-primary-50 mt-3 grid grid-cols-2 gap-2 rounded-2xl px-4 pb-4 pt-2.5 sm:px-6 sm:pb-5 sm:pt-3">
        <div>
          <dt className="text-ink-700 flex items-center text-sm font-semibold">
            Balance
            <InfoTip title="Balance">
              Mana you have available to spend on bets or new markets.
            </InfoTip>
          </dt>
          <dd className="text-ink-1000 text-2xl font-bold tabular-nums leading-tight tracking-tight wrap-anywhere sm:text-3xl">
            {formatMoney(portfolio.balance)}
          </dd>
        </div>
        <div className="border-primary-200 border-l pl-4 sm:pl-6">
          <dt className="text-ink-700 flex items-center text-sm font-semibold">
            Net worth
            <InfoTip title="Net worth">
              Your balance plus the value of your positions, minus loans. This changes as market
              chances move.
            </InfoTip>
          </dt>
          <dd className="text-primary-700 text-2xl font-bold tabular-nums leading-tight tracking-tight wrap-anywhere sm:text-3xl">
            {formatMoney(portfolio.balance + portfolio.investmentValue)}
          </dd>
        </div>
      </dl>
      <nav aria-label="Bet views" className="border-ink-200 mt-3 grid grid-cols-4 border-b">
        {views.map(([tab, label]) => (
          <Link
            key={tab}
            href={tab === 'open' ? '/me/bets' : '/me/bets?tab=' + tab}
            scroll={false}
            prefetch={false}
            aria-current={view === tab ? 'page' : undefined}
            className={clsx(
              'flex min-h-12 items-center justify-center border-b-[3px] font-semibold motion-safe:transition-colors',
              view === tab
                ? 'text-primary-700 border-primary-500'
                : 'text-ink-600 hover:text-ink-900 hover:border-ink-300 border-transparent'
            )}
          >
            {label}
          </Link>
        ))}
      </nav>
      {failed && (
        <div role="alert" className="text-scarlet-700 py-2">
          We couldn’t refresh your bets. Your last update is still shown.{' '}
          <button type="button" onClick={refresh} className="min-h-11 underline">
            Try again
          </button>
        </div>
      )}
      <BetList
        rows={rows}
        user={auth}
        view={view}
        refresh={refresh}
        busy={busy}
        onCancelled={onCancelled}
      />
    </>
  )
}

const pageSize = 25
function BetList(props: {
  rows: BetRow[]
  user: User
  view: BetView
  refresh: () => void
  onCancelled: (id: string) => void
  busy: boolean
}) {
  const { rows, user, view, refresh, busy } = props
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState(view === 'created' ? 'action' : 'recent')
  const [limit, setLimit] = useState(pageSize)
  const deadlines = useMemo(
    () =>
      rows.flatMap((r) =>
        [r.closeTime, r.type === 'order' ? r.expiresAt : null].filter((t): t is number => t != null)
      ),
    [rows]
  )
  const now = useNowAtDeadlines(deadlines)
  const filtered = useMemo(
    () =>
      sortBy(
        rows.filter((row) => matchesBet(row, query, now)),
        [
          (row) => {
            if (sort === 'action')
              return row.type === 'market' && !row.resolved && row.canResolve && isClosed(row, now)
                ? 0
                : row.type === 'draft'
                  ? 1
                  : 2
            if (sort === 'closing')
              return !isClosed(row, now) && row.closeTime ? row.closeTime : Infinity
            if (sort === 'profit' && row.type === 'position') return -row.profit
            if (sort === 'loss' && row.type === 'position') return row.profit
            return 0
          },
          (row) => -row.time,
        ]
      ),
    [rows, query, now, sort]
  )
  const positions = view === 'open' || view === 'settled'
  return (
    <section className={clsx(styles.enter, '@container')} aria-label={view + ' bets'}>
      {rows.length > 0 && (
        <div className="mt-4 flex flex-wrap gap-2">
          <label className="bg-canvas-50 border-ink-200 focus-within:ring-primary-500 flex min-h-11 min-w-0 flex-[2_1_12rem] items-center gap-2 rounded-xl border px-3 focus-within:ring-2">
            <SearchIcon className="text-ink-600 h-5 w-5 shrink-0" aria-hidden />
            <input
              type="search"
              aria-label="Search my bets"
              placeholder="Search my bets"
              value={query}
              className="placeholder:text-ink-600 min-w-0 flex-1 border-0 bg-transparent p-0 outline-hidden focus:ring-0"
              onChange={(event) => {
                setQuery(event.target.value)
                setLimit(pageSize)
              }}
            />
          </label>
          <select
            aria-label="Sort by"
            value={sort}
            onChange={(event) => setSort(event.target.value)}
            className="border-ink-200 bg-canvas-0 min-h-11 flex-1 rounded-xl font-semibold"
          >
            {view === 'created' && <option value="action">Needs attention</option>}
            <option value="recent">Newest first</option>
            {view !== 'settled' && <option value="closing">Closing soon</option>}
            {positions && <option value="profit">Highest profit</option>}
            {positions && <option value="loss">Lowest profit</option>}
          </select>
        </div>
      )}
      <div className="text-ink-600 flex min-h-12 items-center justify-between gap-2 text-sm font-semibold">
        <div className="flex items-center">
          <span role="status">
            {filtered.length}{' '}
            {positions
              ? filtered.length === 1
                ? 'bet'
                : 'bets'
              : view === 'created'
                ? 'markets & drafts'
                : filtered.length === 1
                  ? 'open limit order'
                  : 'open limit orders'}
          </span>
          {positions && (
            <InfoTip title="Profit">
              Profit includes any earlier sales and the value of your remaining shares, minus what
              you spent. Open bets are estimates at current chances. Selling can move the chance.
              Cancelled bets count as zero profit.
            </InfoTip>
          )}
          {view === 'orders' && (
            <InfoTip title="Limit orders">
              A limit order waits for the YES chance you set. It can fill in parts. Cancelling stops
              only the unfilled portion.
            </InfoTip>
          )}
        </div>
        <button
          type="button"
          onClick={refresh}
          disabled={busy}
          aria-label="Refresh my bets"
          className="hover:bg-ink-50 grid h-11 w-11 place-items-center rounded-full"
        >
          <RefreshIcon
            className={clsx('h-5 w-5', busy && 'motion-safe:animate-spin')}
            aria-hidden
          />
        </button>
      </div>
      {filtered.length > 0 ? (
        <>
          <ul className="divide-ink-200 border-ink-200 divide-y border-y">
            {filtered.slice(0, limit).map((row) => (
              <BetListItem
                key={row.key}
                row={row}
                userId={user.id}
                now={now}
                onCancelled={props.onCancelled}
              />
            ))}
          </ul>
          {filtered.length > limit && (
            <button
              type="button"
              className="text-primary-700 hover:bg-primary-50 mt-2 min-h-11 w-full rounded-xl font-semibold"
              onClick={() => setLimit((n) => n + pageSize)}
            >
              Show more
            </button>
          )}
        </>
      ) : query ? (
        <div className="py-8 text-center">
          <p>No matches in this view.</p>
          <button
            type="button"
            onClick={() => setQuery('')}
            className="text-primary-700 min-h-11 font-semibold"
          >
            Clear search
          </button>
        </div>
      ) : (
        <EmptyBets view={view} user={user} />
      )}
    </section>
  )
}

function EmptyBets({ view, user }: { view: BetView; user: User }) {
  const message = {
    open: user.lastBetTime ? 'No open bets' : 'Your first bet will appear here',
    orders: 'No open limit orders',
    created: 'No markets or drafts yet',
    settled: 'No settled bets yet',
  }
  const hints = {
    open: 'Choose a market and make a prediction to track it here.',
    orders: 'Set a limit order on a market to buy only at a chance you choose.',
    created: 'Start a market for the club or save a draft to finish later.',
    settled: 'See your final profit here when a market resolves or you sell all your shares.',
  }
  const create = view === 'created' && !user.isBannedFromPosting
  return (
    <div className="mx-auto max-w-sm px-2 py-6 text-center sm:py-10">
      <span className="bg-primary-50 text-primary-700 mx-auto grid h-14 w-14 place-items-center rounded-2xl">
        <NavIcon name={create ? 'plus-circled' : 'portfolio'} className="h-8 w-8" />
      </span>
      <h2 className="mt-4 text-xl font-bold leading-tight">{message[view]}</h2>
      <p className="text-ink-600 mt-1">{hints[view]}</p>
      <Link
        href={create ? '/create' : '/'}
        prefetch={false}
        className="bg-primary-500 hover:bg-primary-solid-hover mt-5 inline-flex min-h-11 items-center rounded-xl px-5 font-semibold text-white motion-safe:transition-colors"
      >
        {create ? 'Create a market' : 'Browse open markets'}
      </Link>
    </div>
  )
}
