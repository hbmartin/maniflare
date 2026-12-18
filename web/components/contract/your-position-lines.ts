import { sumBy } from 'lodash'

import { Answer } from 'common/answer'
import { getProbability } from 'common/calculate'
import { BinaryContract, Contract, isMultiCpmm } from 'common/contract'
import { ContractMetric, isSummary } from 'common/contract-metric'
import { canTakeLoans, isMarketEligibleForLoan } from 'common/loans'
import {
  formatChance,
  formatResolutionPercent,
  formatMoney,
  formatMoneyChange,
  formatPercentOfShown,
  formatShares,
} from 'common/util/format'
import { cancellationNet, refundText, settledAmount, SETTLEMENT_DUST } from './market-results'

// Fewer shares than this read as none: formatShares writes them as 0.
const MIN_SHARES = 0.05

/**
 * One Position the card describes: a yes/no market's, or one answer's on a
 * multiple-choice market.
 */
export type PositionLine = {
  key: string
  /** The answer held, on a multiple-choice market. */
  answer?: Answer
  outcome: 'YES' | 'NO'
  shares: number
  /** Position value: each share at the current Chance. */
  value: number
  /** What is still invested in the shares held. */
  spent: number
  /**
   * The metric's profit. On a settled line, what the resolution paid less
   * what was spent, except after a Cancellation, which leaves none.
   */
  profit: number
  metric: ContractMetric
  /**
   * An answer of an independent multiple-choice market that resolved while
   * the others stay open: how it resolved and what it paid. A Cancellation
   * pays less than zero when it takes back what sales returned over what was
   * paid. Such a line has nothing left to sell or to win.
   */
  settled?: { resolution: string; paid: number }
}

/** Whether the Position card describes `contract`'s Positions line by line. */
export const hasPositionLines = (contract: Contract) =>
  contract.outcomeType === 'BINARY' || contract.outcomeType === 'MULTIPLE_CHOICE'

/**
 * The Positions a Member holds on `contract`, from their metrics on it: one
 * on a yes/no market, one per answer held on a multiple-choice market, in
 * answer order. Empty for any other kind of market.
 */
export function getPositionLines(
  contract: Contract,
  metrics: ContractMetric[] | undefined
): PositionLine[] {
  if (!metrics?.length || !hasPositionLines(contract)) return []
  if (contract.outcomeType === 'BINARY') {
    const summary = metrics.find(isSummary)
    const line = summary && toLine(summary, getProbability(contract as BinaryContract))
    return line ? [line] : []
  }
  if (!isMultiCpmm(contract)) return []
  return contract.answers.flatMap((answer) => {
    const metric = metrics.find((m) => m.answerId === answer.id)
    const line = metric && toLine(metric, answer.prob, answer)
    if (!line) return []
    return [answer.resolution ? settle(line, answer, metric) : line]
  })
}

function settle(line: PositionLine, answer: Answer, metric: ContractMetric): PositionLine {
  const resolution = answer.resolution as string
  const yes = metric.totalShares?.YES ?? 0
  const no = metric.totalShares?.NO ?? 0
  const prob = answer.resolutionProbability ?? answer.prob
  const paid =
    resolution === 'YES'
      ? yes
      : resolution === 'NO'
        ? no
        : resolution === 'MKT'
          ? prob * yes + (1 - prob) * no
          : cancellationNet(metric)
  // A Cancellation leaves the Member as if they never bet: no profit (the
  // metric's 0), whatever it paid less what the shares held cost.
  const profit = resolution === 'CANCEL' ? metric.profit : paid - line.spent
  return { ...line, value: paid, profit, settled: { resolution, paid } }
}

function toLine(metric: ContractMetric, prob: number, answer?: Answer): PositionLine | undefined {
  const yes = metric.totalShares?.YES ?? 0
  const no = metric.totalShares?.NO ?? 0
  if (Math.max(yes, no) < MIN_SHARES) return undefined
  const outcome = yes >= no ? 'YES' : 'NO'
  return {
    key: answer?.id ?? 'market',
    ...(answer && { answer }),
    outcome,
    shares: Math.abs(yes - no),
    value: prob * yes + (1 - prob) * no,
    spent: metric.invested,
    profit: metric.profit,
    metric,
  }
}

/** The plain sentence the card opens a Position with. */
export function positionSentence(line: Pick<PositionLine, 'answer' | 'outcome' | 'shares'>) {
  const { answer, outcome, shares } = line
  const held = `You hold ${formatShares(shares)} ${outcome} ${shares === 1 ? 'share' : 'shares'}`
  const pays = `${shares === 1 ? 'It pays' : 'They pay'} ${formatMoney(shares)}`
  if (!answer) return `${held}. ${pays} if this resolves ${outcome}.`
  const name = answer.isOther ? 'Other' : answer.text
  return `${held} on ${name}. ${pays} if ${name} ${outcome === 'YES' ? 'wins' : 'doesn’t win'}.`
}

/** "Blue resolved YES · paid you Ṁ120": a settled answer, in words. */
export function settledSentence(line: Pick<PositionLine, 'answer' | 'settled'>) {
  const { answer, settled } = line
  if (!answer || !settled) return ''
  const name = answer.isOther ? 'Other' : answer.text
  const { resolution, paid } = settled
  if (resolution === 'CANCEL') return `${name} was cancelled · ${refundText(paid)}`
  const paidText = paid > SETTLEMENT_DUST ? `paid you ${settledAmount(paid)}` : 'paid nothing'
  if (resolution === 'MKT') {
    const { resolutionProbability: recorded } = answer
    const at = recorded != null ? formatResolutionPercent(recorded) : formatChance(answer.prob)
    return `${name} resolved at ${at} · ${paidText}`
  }
  return `${name} resolved ${resolution} · ${paidText}`
}

/** "+Ṁ6 (+30%)": the profit, and its share of the Spent figure shown. */
export function profitWithPercent(profit: number, spent: number) {
  const percent = formatPercentOfShown(profit, spent)
  return percent ? `${formatMoneyChange(profit)} (${percent})` : formatMoneyChange(profit)
}

/**
 * The Loans the Member has on `contract`, free and margin together: on a
 * multiple-choice market they are kept per answer.
 */
export const loanOn = (contract: Contract, metrics: ContractMetric[] | undefined) =>
  sumBy(
    (metrics ?? []).filter((m) => (isMultiCpmm(contract) ? !isSummary(m) : isSummary(m))),
    (m) => (m.loan ?? 0) + (m.marginLoan ?? 0)
  )

/**
 * Whether the card offers Loan: when this Position can back the Member's
 * daily loan (the market rules in common/loans), or already does.
 */
export function showsLoan(
  contract: Contract,
  user: { bonusEligibility?: string } | null | undefined,
  loan: number
) {
  if (loan > 0) return true
  if (!user || contract.token !== 'MANA' || contract.isResolved) return false
  if (!canTakeLoans(user)) return false
  return isMarketEligibleForLoan({
    visibility: contract.visibility,
    isRanked: contract.isRanked,
    uniqueBettorCount: contract.uniqueBettorCount ?? 0,
    createdTime: contract.createdTime,
  }).eligible
}
