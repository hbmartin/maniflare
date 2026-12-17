import clsx from 'clsx'
import dynamic from 'next/dynamic'
import type { ReactNode } from 'react'

import type { LivePortfolioMetrics } from 'common/portfolio-metrics'
import type { User } from 'common/user'
import { formatMoney, formatMoneyChange, getMoneyNumber } from 'common/util/format'
import { InfoTip } from 'web/components/widgets/info-tip'

// The chart and the Loan button aren't needed for the first paint. The
// placeholder keeps the chart's room (chart plus range picker), so nothing
// below it moves when it arrives.
const PortfolioChart = dynamic(() => import('./portfolio-chart'), {
  ssr: false,
  loading: () => <div className="h-[11.25rem] sm:h-[13.75rem]" aria-hidden />,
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
  return (
    <section aria-labelledby="money-summary" className="mt-3">
      <h2 id="money-summary" className="sr-only">
        Your money
      </h2>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4">
        <div className="col-span-full flex flex-wrap items-end justify-between gap-2">
          <div>
            <dt className="text-ink-700 flex items-center text-sm font-semibold">
              Net worth
              <InfoTip title="Net worth">
                Your balance plus the value of your positions at today’s chances, minus any loans.
              </InfoTip>
            </dt>
            <dd className="text-ink-1000 text-4xl font-bold tabular-nums leading-tight tracking-tight sm:text-5xl">
              {formatMoney(netWorth)}
            </dd>
          </div>
          <DailyLoan user={user} showChest={false} />
        </div>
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
          name="Betting profit"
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
      <div className="mt-3">
        <PortfolioChart
          userId={user.id}
          mode="netWorth"
          live={portfolio}
          label="Your net worth over time"
        />
      </div>
    </section>
  )
}

function Figure(props: { name: string; help: ReactNode; value: string; sign?: number }) {
  const { name, help, value, sign = 0 } = props
  return (
    <div className="bg-canvas-50 rounded-xl px-3 py-2">
      <dt className="text-ink-700 flex items-center text-sm font-semibold">
        {name}
        <InfoTip title={name}>{help}</InfoTip>
      </dt>
      <dd
        className={clsx(
          'text-xl font-bold tabular-nums leading-tight wrap-anywhere sm:text-2xl',
          sign > 0 ? 'text-teal-700' : sign < 0 ? 'text-scarlet-700' : 'text-ink-1000'
        )}
      >
        {value}
      </dd>
    </div>
  )
}
