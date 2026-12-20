import clsx from 'clsx'
import dynamic from 'next/dynamic'
import { type ReactNode, useState } from 'react'

import type { LivePortfolioMetrics } from 'common/portfolio-metrics'
import type { User } from 'common/user'
import { formatMoney, formatMoneyChange, getMoneyNumber } from 'common/util/format'
import { useHomeSummary } from 'web/components/home/use-home-summary'
import { InfoTip } from 'web/components/widgets/info-tip'

// The chart and the Loan button aren't needed for the first paint. The
// placeholder fills the chart’s space while it loads.
const PortfolioChart = dynamic(() => import('./portfolio-chart'), {
  ssr: false,
  loading: () => (
    <p
      className="text-ink-600 grid h-[11.25rem] place-items-center text-sm sm:h-[13.75rem]"
      role="status"
    >
      Loading net worth chart…
    </p>
  ),
})
const DailyLoan = dynamic(() => import('web/components/home/daily-loan').then((m) => m.DailyLoan), {
  ssr: false,
})

/**
 * A Member's money on My bets: Net worth, large, then the Balance, what's in
 * positions, Betting profit and Total gain, all live (GLOSSARY.md), and the
 * Net worth chart.
 */
export function MoneySummary(props: { portfolio: LivePortfolioMetrics; user: User }) {
  const { portfolio, user } = props
  const { netWorth, balance, bettingProfit, totalGain } = portfolio
  const [showHistory, setShowHistory] = useState(false)
  return (
    <section
      aria-labelledby="money-summary"
      className="bg-canvas-0 border-ink-200 mt-2 rounded-2xl border p-3 sm:p-4"
    >
      <h2 id="money-summary" className="sr-only">
        Your money
      </h2>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <p className="text-ink-600 text-sm">
          Net worth is your balance plus the value of your positions, minus loans.
        </p>
        <DailyLoan user={user} showChest={false} />
      </div>
      <dl className="grid grid-cols-2 gap-2 lg:grid-cols-5">
        <Figure
          name="Net worth"
          help="Your balance plus the value of your positions at today’s chances, minus any loans."
          value={formatMoney(netWorth)}
          total
        />
        <Figure
          name="Balance"
          help="Mana you can bet or send right now."
          value={formatMoney(balance)}
        />
        <Figure
          name="In positions"
          help="What your open positions are worth at today’s chances, minus any loans: your net worth less your balance."
          value={formatMoney(netWorth - balance)}
        />
        <Figure
          name="Betting profit (all time)"
          help="What your bets have won or lost: your net worth minus all mana you received any other way, such as your starting mana, bonuses and transfers."
          value={formatMoneyChange(bettingProfit)}
          sign={Math.sign(getMoneyNumber(bettingProfit))}
        />
        <Figure
          name="Total gain"
          help="How much your net worth has grown since you joined, from any source: your net worth minus your starting mana."
          value={formatMoneyChange(totalGain)}
          sign={Math.sign(getMoneyNumber(totalGain))}
        />
      </dl>
      <details onToggle={(event) => setShowHistory(event.currentTarget.open)}>
        <summary className="text-primary-700 min-h-11 cursor-pointer pt-3 font-semibold">
          Net worth history and club stats
        </summary>
        {showHistory && <PortfolioHistory user={user} portfolio={portfolio} />}
      </details>
    </section>
  )
}

function PortfolioHistory(props: { user: User; portfolio: LivePortfolioMetrics }) {
  const { user, portfolio } = props
  const summary = useHomeSummary(user, undefined)
  return (
    <div className="mt-2 space-y-3">
      {summary && (
        <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Figure name="Profit today" value={formatMoneyChange(summary.today)} />
          <Figure name="Profit this week" value={formatMoneyChange(summary.thisWeek)} />
          <Figure
            name="Betting streak"
            value={`${summary.streak} ${summary.streak === 1 ? 'day' : 'days'}`}
          />
          {summary.rank !== undefined && summary.members !== undefined && (
            <Figure name="Net worth rank" value={`#${summary.rank} of ${summary.members}`} />
          )}
        </dl>
      )}
      <PortfolioChart
        userId={user.id}
        mode="netWorth"
        live={portfolio}
        label="Your net worth over time"
      />
    </div>
  )
}

function Figure(props: {
  name: string
  help?: ReactNode
  value: string
  sign?: number
  total?: boolean
}) {
  const { name, help, value, sign = 0, total } = props
  return (
    <div
      className={clsx(
        'min-w-0 rounded-xl px-3 py-2',
        total
          ? 'bg-highlight-100 dark:bg-highlight-900/40 col-span-2 lg:col-span-1'
          : 'bg-canvas-50'
      )}
    >
      <dt className="text-ink-700 flex items-center text-sm font-semibold">
        {name}
        {help && <InfoTip title={name}>{help}</InfoTip>}
      </dt>
      <dd
        className={clsx(
          'text-xl font-bold tabular-nums leading-tight wrap-anywhere sm:text-2xl',
          sign > 0 ? 'text-teal-700' : sign < 0 ? 'text-ink-700' : 'text-ink-1000'
        )}
      >
        {value}
      </dd>
    </div>
  )
}
