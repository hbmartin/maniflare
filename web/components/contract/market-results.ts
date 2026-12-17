import { FirstCaller } from 'common/api/market-page'
import { Contract, isMultiCpmm } from 'common/contract'
import { ContractMetric } from 'common/contract-metric'
import { formatChance, formatMoney, formatMoneyChange, getMoneyNumber } from 'common/util/format'

/** Whether a resolved market shows the results card in place of its bet buttons. */
export const showsResultsCard = (contract: Contract) =>
  !!contract.isResolved &&
  (contract.outcomeType === 'BINARY' || contract.outcomeType === 'MULTIPLE_CHOICE')

type MarketOutcome = {
  text: string
  /** Which side's colour the outcome is written in, if one won. */
  side?: 'YES' | 'NO'
  cancelled?: boolean
}

/** What a resolved market resolved to, in words. */
export function marketOutcome(contract: Contract): MarketOutcome {
  const { resolution } = contract
  if (resolution === 'CANCEL') return { text: 'Cancelled', cancelled: true }
  if (resolution === 'YES' || resolution === 'NO') return { text: resolution, side: resolution }
  if (resolution === 'MKT') {
    if (isMultiCpmm(contract)) return { text: 'Several answers' }
    const prob = contract.resolutionProbability
    return { text: prob != null ? formatChance(prob) : 'A chance' }
  }
  if (isMultiCpmm(contract)) {
    const answer = contract.answers.find((a) => a.id === resolution)
    if (answer) return { text: answer.isOther ? 'Other' : answer.text }
  }
  return { text: 'Resolved' }
}

type YourResult =
  | { kind: 'won' | 'lost' | 'even'; profit: string; paid: string }
  | { kind: 'refunded'; paid: string }

/**
 * The Member's result on a resolved market, from their summary metric:
 * undefined if they never bet on it. The `kind` is where Stage 5's
 * celebration hooks in.
 */
export function yourResult(
  contract: Contract,
  metric: ContractMetric | undefined
): YourResult | undefined {
  if (!metric || !(metric.totalAmountInvested > 0)) return undefined
  if (contract.resolution === 'CANCEL')
    return { kind: 'refunded', paid: formatMoney(metric.totalAmountInvested) }
  const shown = getMoneyNumber(metric.profit)
  return {
    kind: shown > 0 ? 'won' : shown < 0 ? 'lost' : 'even',
    profit: formatMoneyChange(metric.profit),
    paid: formatMoney(metric.payout),
  }
}

/** "bet YES on Blue at 45%": what the first caller did, and the Chance then. */
export function firstCallerText(contract: Contract, caller: FirstCaller) {
  const answer =
    caller.answerId && isMultiCpmm(contract)
      ? contract.answers.find((a) => a.id === caller.answerId)
      : undefined
  const on = answer ? ` on ${answer.isOther ? 'Other' : answer.text}` : ''
  return `bet ${caller.outcome}${on} at ${formatChance(caller.prob)}`
}
