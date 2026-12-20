import clsx from 'clsx'
import { sortBy, uniqBy } from 'lodash'
import dynamic from 'next/dynamic'
import { ReactNode, useId, useState } from 'react'

import { useBetsOnce, useUnfilledBets } from 'client-common/hooks/use-bets'
import { Bet, LimitBet } from 'common/bet'
import {
  BinaryContract,
  Contract,
  CPMMContract,
  CPMMMultiContract,
  isBinaryMulti,
  isMultiCpmm,
  MultiContract,
  tradingAllowed,
} from 'common/contract'
import { ContractMetric, isSummary } from 'common/contract-metric'
import { User } from 'common/user'
import { formatMoney } from 'common/util/format'
import { ContractBetsTable } from 'web/components/bet/contract-bets-table'
import { OrderTable } from 'web/components/bet/order-book'
import { SellSharesModal } from 'web/components/bet/sell-row'
import { BetsSummary } from 'web/components/bet/user-bet-summary'
import { Button } from 'web/components/buttons/button'
import { getAnswerColor } from 'web/components/charts/contract/answer-colors'
import { Col } from 'web/components/layout/col'
import { Row } from 'web/components/layout/row'
import { InfoTip } from 'web/components/widgets/info-tip'
import { LoadingContent } from 'web/components/widgets/loading-content'
import { useIsPageVisible } from 'web/hooks/use-page-visible'
import { api } from 'web/lib/api/api'
import {
  getPositionLines,
  hasPositionLines,
  loanOn,
  PositionLine,
  positionSentence,
  profitWithPercent,
  settledSentence,
  showsLoan,
} from './your-position-lines'

// Loaded when the Member opens it: it mounts only then. If its code doesn't
// arrive, the Member is told and can try again.
const MarketLoanModal = dynamic(
  () => import('web/components/bet/market-loan-modal').then((m) => m.MarketLoanModal),
  { ssr: false, loading: (props) => <LoadingContent {...props} floating /> }
)

/**
 * The Member's Position on a market, in one card: a sentence and its figures
 * for each Position held, then Sell, their Bets in place, Loan when it
 * applies and their open Limit orders. Shown only while they hold something
 * or have an order waiting.
 */
export function YourPositionCard(props: {
  contract: Contract
  metrics: ContractMetric[] | undefined
  user: User
  // The Member's Bets made since the page loaded.
  yourNewBets: Bet[]
}) {
  const { contract, metrics, user, yourNewBets } = props
  const headingId = useId()
  const [showBets, setShowBets] = useState(false)
  const [loanOpen, setLoanOpen] = useState(false)

  const isCpmm1 = contract.mechanism === 'cpmm-1'
  const isMulti = isMultiCpmm(contract)
  const unfilledBets = useUnfilledBets(
    contract.id,
    (params) => api('bets', params),
    useIsPageVisible,
    { enabled: isCpmm1 || isMulti }
  )
  const myOrders = (unfilledBets ?? []).filter(
    (bet) => bet.userId === user.id && !bet.silent
  ) as LimitBet[]

  const summary = metrics?.find(isSummary)
  const lines = getPositionLines(contract, metrics)
  const otherKindHeld = !hasPositionLines(contract) && !!summary?.hasShares
  const held = lines.length > 0 || otherKindHeld
  const shown = held || myOrders.length > 0
  // Seen empty since the page opened: the card slides in when it first
  // shows, after a first bet, rather than with the page (decision Q34).
  const [wasEmpty, setWasEmpty] = useState(false)
  const loaded = metrics !== undefined && (unfilledBets !== undefined || !(isCpmm1 || isMulti))
  if (loaded && !shown && !wasEmpty) setWasEmpty(true)
  if (!shown) return null

  const bannedCreator = !!contract.creatorBannedFromBetting && user.id === contract.creatorId
  const canSell = !bannedCreator && tradingAllowed(contract)
  const loan = loanOn(contract, metrics)
  const offerLoan = held && showsLoan(contract, user, loan)

  return (
    // A betting slip: a marigold stub, notched where it would tear off, and
    // a new one prints out of the slot (club.css, club-motion.css).
    <section
      aria-labelledby={headingId}
      className={clsx('club-ticket flex flex-col', wasEmpty && 'club-print')}
      style={{ ['--stub-height' as string]: '2.75rem' }}
    >
      <div className="club-ticket-stub flex h-11 items-center justify-between px-4">
        <h2 id={headingId} className="font-display text-base font-extrabold tracking-[-0.01em]">
          Your position
        </h2>
        <span
          aria-hidden
          className="font-display text-xs font-extrabold uppercase tracking-[0.2em]"
        >
          Ticket
        </span>
      </div>
      <div className="flex flex-col gap-4 p-4">
        {lines.map((line) => (
          <PositionLineView
            key={line.key}
            contract={contract}
            line={line}
            user={user}
            canSell={canSell && tradingAllowed(contract, line.answer)}
          />
        ))}
        {otherKindHeld && summary && (
          <BetsSummary
            metric={summary}
            answerMetrics={metrics}
            areYourBets
            hideShare
            contract={contract}
            includeSellButton={canSell ? user : undefined}
          />
        )}
        {!held && (
          <p className="text-ink-700">No position yet. Your limit orders wait to be filled.</p>
        )}
        {(summary || offerLoan) && (
          <Row className="flex-wrap gap-2">
            {summary && (
              <Button
                color="gray-outline"
                size="sm"
                className="min-h-11"
                aria-expanded={showBets}
                onClick={() => setShowBets((shown) => !shown)}
              >
                {showBets ? 'Hide your bets' : 'Your bets'}
              </Button>
            )}
            {offerLoan && (
              <Button
                color="gray-outline"
                size="sm"
                className="min-h-11"
                onClick={() => setLoanOpen(true)}
              >
                Loan
              </Button>
            )}
          </Row>
        )}
        {offerLoan && (
          <p className="text-ink-600 -mt-2 text-sm">
            {loan > 0
              ? `${formatMoney(loan)} of your loans is on this market. It’s repaid when you sell or the market resolves.`
              : 'This position can back your daily loan, repaid when you sell or the market resolves.'}
          </p>
        )}
        {showBets && summary && (
          <YourBetsList contract={contract} metric={summary} yourNewBets={yourNewBets} />
        )}
        {myOrders.length > 0 && (
          <Col className="gap-1">
            <h3 className="text-ink-900 text-sm font-semibold">Your limit orders</h3>
            <div className="overflow-x-auto">
              <OrderTable
                limitBets={sortBy(
                  myOrders,
                  (bet) => -bet.limitProb,
                  (bet) => -bet.createdTime
                )}
                contract={contract as BinaryContract | MultiContract}
                isYou
                showAnswers={isMulti}
              />
            </div>
          </Col>
        )}
        {loanOpen && (
          <MarketLoanModal
            user={user}
            isOpen={loanOpen}
            setOpen={setLoanOpen}
            contractId={contract.id}
          />
        )}
      </div>
    </section>
  )
}

function PositionLineView(props: {
  contract: Contract
  line: PositionLine
  user: User
  canSell: boolean
}) {
  const { contract, line, user, canSell } = props
  if (line.settled)
    return (
      <p className="text-ink-800">
        {line.answer && (
          <span
            aria-hidden
            className="mr-2 inline-block h-2.5 w-2.5 rounded-full"
            style={{ backgroundColor: getAnswerColor(line.answer) }}
          />
        )}
        {settledSentence(line)}{' '}
        <span className="text-ink-600 tabular-nums">
          ({profitWithPercent(line.profit, line.spent)})
        </span>
      </p>
    )
  return (
    <Col className="gap-3">
      <p className="text-ink-800">
        {line.answer && (
          <span
            aria-hidden
            className="mr-2 inline-block h-2.5 w-2.5 rounded-full"
            style={{ backgroundColor: getAnswerColor(line.answer) }}
          />
        )}
        {positionSentence(line)}
      </p>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4">
        <Figure
          label="Value now"
          tip="What these shares are worth at the current chance. For example, 10 YES shares at a 70% chance are worth about Ṁ7. Selling can move the chance."
        >
          {formatMoney(line.value)}
        </Figure>
        <Figure label={`Payout if ${line.outcome}`}>{formatMoney(line.shares)}</Figure>
        <Figure label="Spent">{formatMoney(line.spent)}</Figure>
        <Figure label="Profit">{profitWithPercent(line.profit, line.spent)}</Figure>
      </dl>
      {canSell && <SellButton contract={contract} line={line} user={user} />}
    </Col>
  )
}

function Figure(props: { label: string; tip?: string; children: ReactNode }) {
  const { label, tip, children } = props
  return (
    <div className="min-w-0">
      <dt className="text-ink-600 flex items-center text-sm">
        {label}
        {tip && (
          <InfoTip title={label} className="-my-2">
            {tip}
          </InfoTip>
        )}
      </dt>
      <dd className="font-display text-ink-1000 text-lg font-extrabold tracking-[-0.01em] tabular-nums">
        {children}
      </dd>
    </div>
  )
}

function SellButton(props: { contract: Contract; line: PositionLine; user: User }) {
  const { contract, line, user } = props
  const [open, setOpen] = useState(false)
  const { answer } = line
  const other =
    answer && isBinaryMulti(contract)
      ? (contract as CPMMMultiContract).answers.find((a) => a.id !== answer.id)
      : undefined
  // On a two-answer market, YES on one answer backs it and NO backs the other.
  const pseudonym =
    answer && other
      ? {
          YES: { pseudonymName: answer.text, pseudonymColor: getAnswerColor(answer) },
          NO: { pseudonymName: other.text, pseudonymColor: getAnswerColor(other) },
        }
      : undefined
  return (
    <>
      <Button
        color="gray-outline"
        size="sm"
        className="min-h-11 self-start"
        aria-label={answer ? `Sell your ${answer.text} position` : undefined}
        onClick={() => setOpen(true)}
      >
        Sell
      </Button>
      {open && (
        <SellSharesModal
          contract={contract as CPMMContract | MultiContract}
          metric={line.metric}
          user={user}
          shares={line.shares}
          sharesOutcome={line.outcome}
          setOpen={setOpen}
          answerId={answer?.id}
          binaryPseudonym={pseudonym}
        />
      )}
    </>
  )
}

/** The Member's Bets on a market, newest first, loaded when first shown. */
export function YourBetsList(props: {
  contract: Contract
  metric: ContractMetric
  yourNewBets: Bet[]
  className?: string
}) {
  const { contract, metric, yourNewBets, className } = props
  const staticBets = useBetsOnce((params) => api('bets', params), {
    contractId: contract.id,
    userId: metric.userId,
    order: 'asc',
  })
  const bets = sortBy(uniqBy([...yourNewBets, ...(staticBets ?? [])], 'id'), 'createdTime')
  if (!staticBets) return <p className={clsx('text-ink-600 text-sm', className)}>Loading…</p>
  if (!bets.some((bet) => !bet.isRedemption && bet.amount !== 0))
    return <p className={clsx('text-ink-600 text-sm', className)}>No bets yet.</p>
  return (
    <div className={clsx('overflow-x-auto', className)}>
      <ContractBetsTable contractMetric={metric} contract={contract} bets={bets} isYourBets />
    </div>
  )
}
