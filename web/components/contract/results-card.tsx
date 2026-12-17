import clsx from 'clsx'
import { ReactNode, useId, useState } from 'react'

import { MarketFace, MarketPageDetails } from 'common/api/market-page'
import { Bet } from 'common/bet'
import { Contract } from 'common/contract'
import { ContractMetric } from 'common/contract-metric'
import { User } from 'common/user'
import { formatMoney, formatMoneyChange } from 'common/util/format'
import { Button } from 'web/components/buttons/button'
import { Col } from 'web/components/layout/col'
import { WinCelebration } from 'web/components/motion/win-celebration'
import { Row } from 'web/components/layout/row'
import { Avatar } from 'web/components/widgets/avatar'
import { DateTime } from 'web/components/widgets/date-time'
import { UserLink } from 'web/components/widgets/user-link'
import { firstCallerText, marketOutcome, yourResult } from './market-results'
import { YourBetsList } from './your-position-card'

/**
 * A resolved market's results, in place of its bet buttons: the outcome and
 * when, the Member's own result, the biggest winner, the first caller and
 * the final chart.
 */
export function ResultsCard(props: {
  contract: Contract
  details: MarketPageDetails | undefined
  // The Member's summary metric on the market, if they bet on it.
  metric: ContractMetric | undefined
  user: User | null | undefined
  yourNewBets: Bet[]
  // The market's chart, as the page above it would show it.
  chart: ReactNode
}) {
  const { contract, details, metric, user, yourNewBets, chart } = props
  const headingId = useId()
  const [showBets, setShowBets] = useState(false)
  const outcome = marketOutcome(contract)
  const result = user ? yourResult(contract, metric) : undefined
  const { firstCaller, biggestWinner } = details ?? {}

  return (
    <section
      aria-labelledby={headingId}
      className="border-ink-200 bg-canvas-0 flex flex-col gap-5 rounded-xl border p-4 sm:p-5"
    >
      <Col className="gap-1">
        <h2 id={headingId} className="flex flex-wrap items-baseline gap-x-2">
          <span className="text-ink-700 text-base font-semibold">Resolved</span>
          <span
            className={clsx(
              'text-4xl font-bold tracking-tight',
              outcome.side === 'YES'
                ? 'text-teal-700'
                : outcome.side === 'NO'
                  ? 'text-scarlet-700'
                  : 'text-ink-900'
            )}
          >
            {outcome.text}
          </span>
        </h2>
        {contract.resolutionTime != null && (
          <DateTime
            time={contract.resolutionTime}
            format="date"
            className="text-ink-600 self-start text-sm"
          />
        )}
        {outcome.cancelled && (
          <p className="text-ink-700">Every bet was refunded, so nobody won or lost.</p>
        )}
      </Col>

      <div className="grid gap-4 sm:grid-cols-3">
        {user && (
          // A win celebrates, once (decision Q34); a loss gets a kind line.
          <Col className="relative isolate gap-1" data-result={result?.kind ?? 'none'}>
            {result?.kind === 'won' && <WinCelebration marketId={contract.id} userId={user.id} />}
            <h3 className="text-ink-600 text-sm">Your result</h3>
            {!result ? (
              <p className="text-ink-700">You didn’t bet on this market.</p>
            ) : result.kind === 'refunded' ? (
              <p className="text-ink-900 text-lg font-semibold tabular-nums">
                {result.paid} refunded
              </p>
            ) : (
              <>
                {result.kind === 'won' ? (
                  <p className="text-lg font-semibold text-teal-700 tabular-nums">
                    You won {formatMoney(metric?.profit ?? 0)}
                  </p>
                ) : (
                  <p className="text-ink-900 text-lg font-semibold tabular-nums">{result.profit}</p>
                )}
                <p className="text-ink-600 text-sm tabular-nums">Paid {result.paid}</p>
                {result.kind === 'lost' && (
                  <p className="text-ink-700 text-sm">
                    Not this time. The next market is a fresh start.
                  </p>
                )}
              </>
            )}
            {result && metric && (
              <Button
                color="gray-white"
                size="sm"
                className="text-primary-700 -ml-3 min-h-11 self-start"
                aria-expanded={showBets}
                onClick={() => setShowBets((shown) => !shown)}
              >
                {showBets ? 'Hide your bets' : 'Your bets'}
              </Button>
            )}
          </Col>
        )}
        {biggestWinner && (
          <Col className="gap-1">
            <h3 className="text-ink-600 text-sm">Biggest winner</h3>
            <Face face={biggestWinner} />
            <p className="text-ink-900 text-sm font-semibold tabular-nums">
              {formatMoneyChange(biggestWinner.profit)}
            </p>
          </Col>
        )}
        {firstCaller && (
          <Col className="gap-1">
            <h3 className="text-ink-600 text-sm">First caller</h3>
            <Face face={firstCaller} />
            <p className="text-ink-700 text-sm">
              {firstCallerText(contract, firstCaller)} ·{' '}
              <DateTime time={firstCaller.time} format="date" />
            </p>
          </Col>
        )}
      </div>

      {showBets && metric && (
        <YourBetsList contract={contract} metric={metric} yourNewBets={yourNewBets} />
      )}

      <div className="min-w-0">{chart}</div>
    </section>
  )
}

function Face(props: { face: MarketFace }) {
  const { face } = props
  return (
    <Row className="min-w-0 items-center gap-2">
      <Avatar username={face.username} avatarUrl={face.avatarUrl} size="sm" />
      <UserLink
        user={{ id: face.id, name: face.name, username: face.username }}
        className="text-ink-900 truncate font-semibold"
      />
    </Row>
  )
}
