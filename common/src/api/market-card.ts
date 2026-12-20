import { pick, sortBy } from 'lodash'

import type { Answer } from '../answer'
import { getAnswerProbability, getDisplayProbability } from '../calculate'
import { clampChange, type Contract, isMultiCpmm } from '../contract'
import { getFormattedMappedValue } from '../pseudo-numeric'
import { formatChance, formatMoney, formatResolutionPercent } from '../util/format'
import type { MarketRowDetails } from './market-row'

/** A list value is display-only. It never carries pools or tradeable answers. */
export type CardChoice = Pick<Answer, 'id' | 'index' | 'isOther' | 'text'> & { chance: number }

type CardValue =
  | { kind: 'choices'; choices: CardChoice[]; more: number }
  | { kind: 'chance'; probability: number; change: number }
  | { kind: 'label'; text: string; side?: 'YES' | 'NO' }

const fields = [
  'id',
  'slug',
  'creatorId',
  'creatorName',
  'creatorUsername',
  'creatorAvatarUrl',
  'question',
  'visibility',
  'createdTime',
  'closeTime',
  'resolutionTime',
  'resolverId',
  'mechanism',
  'isResolved',
  'resolution',
  'uniqueBettorCount',
  'groupSlugs',
  'coverEmoji',
  'coverImageUrl',
  'volume24Hours',
] as const

export type CardMarket = Omit<Pick<Contract, (typeof fields)[number]>, 'volume24Hours'> &
  // Cards stored before it was copied have none: they aren't Hot.
  Partial<Pick<Contract, 'volume24Hours'>> & {
    revision: number
    value: CardValue
  }

export type MarketCardView = {
  market: CardMarket
  details: MarketRowDetails
  holding: boolean
}

export type MarketCardPage = {
  cards: MarketCardView[]
  missingIds: string[]
  next?: { beforeTime: number; beforeId: string }
}

export function cardMarket(market: Contract, matches?: Answer[]): CardMarket {
  return {
    ...pick(market, fields),
    revision: market.revision ?? 0,
    value: cardValue(market, matches),
  }
}

function cardValue(market: Contract, matches?: Answer[]): CardValue {
  // A legacy search result can arrive without its embedded answers. Keep
  // the kind label until a table-backed read supplies the choices.
  if (
    isMultiCpmm(market) &&
    market.answers &&
    (matches?.length || (!market.isResolved && market.outcomeType === 'MULTIPLE_CHOICE'))
  ) {
    const matched = !!matches?.length
    const answers = matched ? matches : market.answers.filter((a) => !a.resolution)
    const choices = answers.map((a) => ({
      id: a.id,
      index: a.index,
      ...(a.isOther && { isOther: true }),
      text: a.shortText || a.text,
      chance: getAnswerProbability(market, a.id),
    }))
    if (matched) return { kind: 'choices', choices, more: 0 }
    if (choices.length) {
      const leaders = sortBy(choices, (c) => -c.chance).slice(0, 2)
      return { kind: 'choices', choices: leaders, more: choices.length - leaders.length }
    }
  }
  const label = (text: string): CardValue => ({ kind: 'label', text })
  if (market.resolution === 'CANCEL') return label('Canceled')
  if (market.outcomeType === 'BINARY' || market.outcomeType === 'STONK') {
    if (market.resolution === 'YES' || market.resolution === 'NO')
      return { kind: 'label', text: market.resolution, side: market.resolution }
    const probability = getDisplayProbability(market)
    const change = Math.round(100 * clampChange(probability, market.probChanges?.day ?? 0))
    return { kind: 'chance', probability, change }
  }
  if (market.outcomeType === 'PSEUDO_NUMERIC')
    return label(getFormattedMappedValue(market, getDisplayProbability(market)))
  if (market.outcomeType === 'BOUNTIED_QUESTION')
    return label(formatMoney(market.bountyLeft) + ' left')
  if (market.outcomeType === 'POLL') return label('Poll')
  if (market.isResolved && 'answers' in market && market.answers) {
    const winner = market.answers.find((a) => a.id === market.resolution)
    if (winner) return label(winner.isOther ? 'Other' : winner.text)
    const several = severalAnswersText(market, 2)
    if (several) return label(several)
  }
  return label(
    market.outcomeType === 'DATE'
      ? 'Date'
      : market.outcomeType === 'MULTIPLE_CHOICE'
        ? 'Choice'
        : 'Numeric'
  )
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
