import { omit, pick } from 'lodash'

import type { Contract } from '../contract'

const rowFields = [
  'id',
  'slug',
  'creatorName',
  'creatorUsername',
  'creatorAvatarUrl',
  'question',
  'visibility',
  'createdTime',
  'lastUpdatedTime',
  'closeTime',
  'isResolved',
  'resolution',
  'resolutionProbability',
  'resolutionTime',
  'resolverId',
  'resolutions',
  'uniqueBettorCount',
  'mechanism',
  'outcomeType',
  'answers',
  'pool',
  'p',
  'probChanges',
  'min',
  'max',
  'isLogScale',
  'bountyLeft',
  'groupSlugsRevision',
  // The cover: a row read replaces it too, so an edit's sticks.
  'coverEmoji',
  'coverImageUrl',
  // What a row read holds of the market's writes (Contract.revision), and
  // of its answers': read from their table (Contract.answersRevision), or
  // the stored copy's (Contract.answersCopyRevision).
  'revision',
  'answersRevision',
  'answersCopyRevision',
] as const

type RowFields<T> = T extends Contract
  ? Pick<T, Extract<keyof T, (typeof rowFields)[number]>>
  : never
export type MarketRowData = RowFields<Contract>

export function toMarketRowData(contract: Contract): MarketRowData {
  return pick(contract, rowFields) as MarketRowData
}

export function applyMarketRowData(contract: Contract, row: MarketRowData): Contract {
  // Replace optional fields as well, for example when an updated row loses its close time.
  return { ...omit(contract, rowFields), ...row } as Contract
}

/** A Member on a row: a face, ringed in the side they hold on a yes/no market. */
export type RowFace = { id: string; name: string; avatarUrl?: string; side?: 'YES' | 'NO' }

/**
 * The caller's Position in a row's Market: its value at the current Chance
 * and its profit, or once the Market resolved, what it paid and its result.
 */
export type RowPosition = {
  value: number
  profit: number
  /** Once the Market resolved: all the caller put in, for "Called it". */
  invested?: number
  /** The side held: on a multiple-choice market, of `answer`. */
  outcome?: 'YES' | 'NO'
  /** A multiple-choice market's one answer held. */
  answer?: string
  /** How many answers are held, when more than one. */
  answerCount?: number
}

/**
 * What a row shows beyond the Market itself, read for a page of rows at
 * once: its comment count, whether the caller has opened it, its latest
 * bettors, the caller's Position and, once resolved, its biggest winner.
 */
export type MarketRowDetails = {
  id: string
  comments: number
  seen: boolean
  bettors: RowFace[]
  position?: RowPosition
  winner?: RowFace & { profit: number }
}
