import { sortBy } from 'lodash'

import { FirstCaller } from 'common/api/market-page'
import { Answer } from 'common/answer'
import { Contract, isMultiCpmm } from 'common/contract'
import { ContractMetric } from 'common/contract-metric'
import {
  formatChance,
  formatResolutionPercent,
  formatMoney,
  formatMoneyChange,
  formatMoneyWithDecimals,
  getMoneyNumber,
} from 'common/util/format'
import { versusSide, versusSideProb } from 'common/versus'

/** Whether a resolved market shows the results card in place of its bet buttons. */
export const showsResultsCard = (contract: Contract) =>
  !!contract.isResolved &&
  (contract.outcomeType === 'BINARY' || contract.outcomeType === 'MULTIPLE_CHOICE')

type MarketOutcome = {
  text: string
  /** Which side's colour the outcome is written in, if one won. */
  side?: 'YES' | 'NO'
  cancelled?: boolean
  /** For several answers: which, and how much each paid. */
  answers?: string
}

/** What a resolved market resolved to, in words. */
export function marketOutcome(contract: Contract): MarketOutcome {
  const { resolution } = contract
  if (resolution === 'CANCEL') return { text: 'Cancelled', cancelled: true }
  if (resolution === 'YES' || resolution === 'NO') return { text: resolution, side: resolution }
  if (isMultiCpmm(contract) && (resolution === 'MKT' || resolution === 'CHOOSE_MULTIPLE')) {
    const answers = severalAnswersText(contract)
    return { text: 'Several answers', ...(answers && { answers }) }
  }
  if (resolution === 'MKT') {
    const prob = contract.resolutionProbability
    return { text: prob != null ? formatChance(prob) : 'A chance' }
  }
  if (isMultiCpmm(contract)) {
    const answer = contract.answers.find((a) => a.id === resolution)
    if (answer) return { text: answerName(answer) }
  }
  return { text: 'Resolved' }
}

const answerName = (answer: Answer) => (answer.isOther ? 'Other' : answer.text)

/**
 * A multiple-choice market that resolved to more than one answer, in words.
 * A weighted resolution splits its payout ("Blue 60% · Red 40%"); an
 * independent market resolves each answer on its own ("Blue, Green YES ·
 * Red 30%"). Past `limit` parts, the rest are counted ("+2 more").
 * Undefined if the market has neither.
 */
export function severalAnswersText(contract: Contract, limit = Infinity) {
  const parts = severalAnswersParts(contract)
  if (!parts) return undefined
  const shown = parts.slice(0, limit).join(' · ')
  return parts.length > limit ? `${shown} · +${parts.length - limit} more` : shown
}

function severalAnswersParts(contract: Contract): string[] | undefined {
  if (!isMultiCpmm(contract)) return undefined
  const byId = new Map(contract.answers.map((a) => [a.id, a]))
  const weights = Object.entries(contract.resolutions ?? {}).filter(([, pct]) => pct > 0)
  if (weights.length) {
    return sortBy(weights, ([, pct]) => -pct).map(([id, pct]) => {
      const answer = byId.get(id)
      // A 99.6 / 0.4 split reads ">99% · <1%", never "100% · 0%".
      return `${answer ? answerName(answer) : 'An answer'} ${formatChance(pct / 100)}`
    })
  }
  const yes = contract.answers.filter((a) => a.resolution === 'YES').map(answerName)
  const partly = contract.answers
    .filter((a) => a.resolution === 'MKT' && a.resolutionProbability != null)
    .map((a) => `${answerName(a)} ${formatResolutionPercent(a.resolutionProbability ?? 0)}`)
  const parts = [...(yes.length ? [`${yes.join(', ')} YES`] : []), ...partly]
  if (parts.length) return parts
  return contract.answers.some((a) => a.resolution) ? ['No answer resolved YES'] : undefined
}

type YourResult =
  | { kind: 'won' | 'lost' | 'even'; profit: string; paid: string }
  | { kind: 'refunded'; text: string }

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
    return { kind: 'refunded', text: refundText(cancellationNet(metric)) }
  const shown = getMoneyNumber(metric.profit)
  return {
    kind: shown > 0 ? 'won' : shown < 0 ? 'lost' : 'even',
    profit: formatMoneyChange(metric.profit),
    paid: formatMoney(metric.payout),
  }
}

/**
 * What a Cancellation settled for a Member, as it works it out: what they put
 * in, less what their sales already returned. That can be negative, when they
 * sold for more than they paid: then the difference was taken back.
 */
export const cancellationNet = (metric: ContractMetric) =>
  (metric.totalAmountInvested ?? 0) - (metric.totalAmountSold ?? 0)

/** A Cancellation's net, in words: "You got Ṁ12 back", or "Ṁ5 taken back: …". */
export function refundText(net: number) {
  // The direction comes from the amount settled: Ṁ0.25 back is still
  // something back, and only float noise is nothing.
  if (net > SETTLEMENT_DUST) return `You got ${settledAmount(net)} back`
  if (net < -SETTLEMENT_DUST)
    return `${settledAmount(-net)} taken back: your sales returned more than you paid`
  return 'Nothing to give back: your sales returned what you paid'
}

/** Below this a settlement is float noise, not a payment. */
export const SETTLEMENT_DUST = 0.005

/**
 * An amount a resolution paid or took back: under Ṁ1 to the cent, since
 * whole mana would round Ṁ0.25 to Ṁ0 and Ṁ0.60 to Ṁ1.
 */
export const settledAmount = (amount: number) =>
  Math.abs(amount) < 1 ? formatMoneyWithDecimals(amount) : formatMoney(amount)

/** "bet YES on Blue at 45%": what the first caller did, and the Chance then. */
export function firstCallerText(contract: Contract, caller: FirstCaller) {
  // A versus market reads as backing one answer, whichever answer the Bet
  // was stored on: NO on the first answer backs the second.
  const side = caller.answerId ? versusSide(contract, caller) : undefined
  if (side)
    return `bet on ${answerName(side.answer)} at ${formatChance(
      versusSideProb(caller.outcome, caller.prob)
    )}`
  const answer =
    caller.answerId && isMultiCpmm(contract)
      ? contract.answers.find((a) => a.id === caller.answerId)
      : undefined
  const on = answer ? ` on ${answerName(answer)}` : ''
  return `bet ${caller.outcome}${on} at ${formatChance(caller.prob)}`
}
