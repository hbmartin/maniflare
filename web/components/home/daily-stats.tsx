import clsx from 'clsx'
import { User } from 'common/user'
import { ReactNode } from 'react'
import { Row } from 'web/components/layout/row'
import { QuestsOrStreak } from 'web/components/home/quests-or-streak'
import { TokenNumber } from 'web/components/widgets/token-number'
import { DailyLeagueStat } from './daily-league-stat'
import { DailyPredictleStat } from './daily-predictle-stat'
import { DailyProfit } from './daily-profit'
import { DailyLoan } from './daily-loan'
import { dailyStatsClass } from 'web/components/home/daily-stat-style'

export function DailyStats(props: {
  user: User | null | undefined
  showBalance?: boolean
  className?: string
  children?: ReactNode
}) {
  const { user, showBalance, className, children } = props
  return (
    <Row className={clsx('flex-wrap items-center gap-2 sm:gap-3', className)}>
      <QuestsOrStreak user={user} />
      <DailyLeagueStat userId={user?.id} />
      <DailyPredictleStat />
      <div className={showBalance && user ? 'flex max-w-full gap-2 sm:gap-3' : 'contents'}>
        {showBalance && user && (
          <dl className={dailyStatsClass}>
            <dt className="text-ink-600 text-xs">Balance</dt>
            <dd className="order-first">
              <TokenNumber amount={user.balance} numberType="animated" isInline />
            </dd>
          </dl>
        )}
        <DailyProfit user={user} />
      </div>
      {user && <DailyLoan user={user} />}
      {children}
    </Row>
  )
}
