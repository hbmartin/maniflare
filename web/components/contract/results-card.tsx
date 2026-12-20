import dynamic from 'next/dynamic'
import clsx from 'clsx'
import { ReactNode, useId, useState } from 'react'

import { MarketFace, MarketPageDetails } from 'common/api/market-page'
import { Bet } from 'common/bet'
import { Contract } from 'common/contract'
import { calledIt } from 'common/called-it'
import { ContractMetric } from 'common/contract-metric'
import { User } from 'common/user'
import { formatMoney, formatMoneyChange } from 'common/util/format'
import { Button } from 'web/components/buttons/button'
import type { RevealResult } from 'web/components/club-style/resolution-reveal'
import { Col } from 'web/components/layout/col'
import { Row } from 'web/components/layout/row'
import { Avatar } from 'web/components/widgets/avatar'
import { DateTime } from 'web/components/widgets/date-time'
import { Skeleton } from 'web/components/widgets/skeleton'
import { UserLink } from 'web/components/widgets/user-link'
import { firstCallerText, marketOutcome, yourResult } from './market-results'
import { YourBetsList } from './your-position-card'

// Loaded only on a win; it fills the result's box from behind, so nothing
// moves when it arrives.
const WinCelebration = dynamic(
  () => import('web/components/motion/win-celebration').then((m) => m.WinCelebration),
  { ssr: false }
)

// Loaded only for a Member who bet on a resolved market.
const ResolutionReveal = dynamic(
  () => import('web/components/club-style/resolution-reveal').then((m) => m.ResolutionReveal),
  { ssr: false }
)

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
  // Whether `metric` is the server's for this resolution. Until then the
  // card shows neither a result nor "you didn't bet", and doesn't celebrate:
  // a stored metric can still hold the open Position's profit.
  metricState: 'loading' | 'failed' | 'ready'
  onRetryMetric: () => void
  user: User | null | undefined
  yourNewBets: Bet[]
  // The market's chart, as the page above it would show it.
  chart: ReactNode
}) {
  const { contract, details, metric, metricState, onRetryMetric, user, yourNewBets, chart } = props
  const headingId = useId()
  const [showBets, setShowBets] = useState(false)
  const outcome = marketOutcome(contract)
  const result = user && metricState === 'ready' ? yourResult(contract, metric) : undefined
  const { firstCaller, biggestWinner } = details ?? {}
  // A win's confetti waits for the reveal to land.
  const [revealed, setRevealed] = useState(false)
  const reveal: RevealResult | undefined =
    result?.kind === 'won'
      ? {
          kind: 'won',
          // "Called it" is for a win that paid at least double, as on cards.
          text:
            metric && calledIt({ invested: metric.totalAmountInvested, profit: metric.profit })
              ? `You called it. +${formatMoney(metric.profit)}`
              : `You won ${formatMoney(metric?.profit ?? 0)}.`,
        }
      : result?.kind === 'lost'
        ? { kind: 'lost', text: `Ouch. ${result.profit}. Next one’s yours.` }
        : result?.kind === 'even'
          ? { kind: 'other', text: 'You broke even.' }
          : undefined

  return (
    <section aria-labelledby={headingId} className="sticker flex flex-col gap-5 p-4 sm:p-5">
      <Col className="gap-1">
        {user && reveal && (
          <ResolutionReveal
            marketId={contract.id}
            userId={user.id}
            question={contract.question}
            outcome={outcome}
            result={reveal}
            onRevealed={() => setRevealed(true)}
          />
        )}
        <h2 id={headingId} className="flex flex-wrap items-center gap-x-3">
          <span className="text-ink-700 text-base font-semibold">Resolved</span>
          {/* The outcome, stamped. */}
          <span
            className={clsx('club-stamp club-slam my-1 text-4xl', !outcome.side && 'text-ink-900')}
            data-side={outcome.side}
          >
            {outcome.text}
          </span>
        </h2>
        {contract.resolutionTime != null && (
          <DateTime
            time={contract.resolutionTime}
            format="date"
            className="text-ink-600 self-start text-sm"
            focusable
          />
        )}
        {outcome.answers && <p className="text-ink-700">{outcome.answers}</p>}
        {outcome.cancelled && (
          <p className="text-ink-700">
            The market was cancelled: each Member got back what they paid, less what their sales
            returned.
          </p>
        )}
      </Col>

      <div className="grid gap-4 sm:grid-cols-3">
        {user && (
          // A win celebrates, once (decision Q34); a loss gets a kind line.
          <Col
            className="relative isolate gap-1"
            data-result={metricState === 'ready' ? (result?.kind ?? 'none') : metricState}
            aria-busy={metricState === 'loading'}
          >
            {result?.kind === 'won' && revealed && (
              <WinCelebration marketId={contract.id} userId={user.id} />
            )}
            <h3 className="text-ink-600 text-sm">Your result</h3>
            {metricState === 'loading' ? (
              <div role="status">
                <Skeleton className="h-7 w-32 rounded" />
                <span className="sr-only">Loading your result…</span>
              </div>
            ) : metricState === 'failed' ? (
              <p className="text-ink-700">
                Couldn’t load your result.{' '}
                <button
                  type="button"
                  className="text-primary-700 font-semibold hover:underline"
                  onClick={onRetryMetric}
                >
                  Try again
                </button>
              </p>
            ) : !result ? (
              <p className="text-ink-700">You didn’t bet on this market.</p>
            ) : result.kind === 'refunded' ? (
              <p className="text-ink-900 text-lg font-semibold tabular-nums">{result.text}</p>
            ) : (
              <>
                {result.kind === 'won' ? (
                  <p className="font-display text-xl font-extrabold text-teal-700 tabular-nums">
                    Betting profit {result.profit}
                  </p>
                ) : (
                  <p className="text-ink-900 text-lg font-semibold tabular-nums">
                    Betting profit {result.profit}
                  </p>
                )}
                <p className="text-ink-600 text-sm tabular-nums">Total payout {result.paid}</p>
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
              <DateTime time={firstCaller.time} format="date" focusable />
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
