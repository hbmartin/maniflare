import { Answer, MAX_ANSWERS, MAX_ANSWER_LENGTH } from 'common/answer'
import { getAnswerProbability, getProbability } from 'common/calculate'
import {
  Contract,
  isMultiCpmm,
  MAX_DESCRIPTION_LENGTH,
  MAX_QUESTION_LENGTH,
  MultiContract,
  RESOLUTIONS,
  VISIBILITIES,
} from 'common/contract'
import { MINIMUM_BOUNTY } from 'common/economy'
import { instanceUrl } from 'common/instance-origin'
import { MAX_ID_LENGTH } from 'common/group'
import { uploadedImagePath } from 'common/market-banner'
import { MARKET_LINK_RELATIONS } from 'common/market-links'
import { MAX_MULTI_NUMERIC_ANSWERS } from 'common/multi-numeric'
import { MAX_ANSWER_PROB, MIN_ANSWER_PROB } from 'common/new-contract'
import { getMappedValue } from 'common/pseudo-numeric'
import { liquidityTiers } from 'common/tier'
import { isCoverEmoji } from 'common/util/cover-emoji-choices'
import { removeUndefinedProps } from 'common/util/object'
import { randomStringRegex } from 'common/util/random'
import { z } from 'zod'
import { coerceBoolean, plainTextSchema } from './zod-types'

export type LiteMarket = {
  // Unique identifier for this market
  id: string

  // Attributes about the creator
  creatorId: string
  creatorUsername: string
  creatorName: string
  createdTime: number
  creatorAvatarUrl?: string

  // Market attributes. All times are in milliseconds since epoch
  closeTime?: number
  question: string
  slug: string
  url: string
  outcomeType: string
  mechanism: string

  pool?: { [outcome: string]: number }
  probability?: number
  p?: number
  totalLiquidity?: number
  answers?: {
    id: string
    text: string
    probability: number
  }[]
  // For pseudo-numeric
  value?: number
  min?: number
  max?: number

  volume: number
  volume24Hours: number

  isResolved: boolean
  resolution?: string
  resolutionTime?: number
  resolutionProbability?: number
  resolverId?: string

  uniqueBettorCount: number
  lastUpdatedTime?: number
  lastBetTime?: number
}
export type ApiAnswer = Omit<
  Answer & {
    probability: number
    pool: { YES: number; NO: number }
  },
  'prob' | 'poolYes' | 'poolNo'
>
export type FullMarket = LiteMarket & {
  // bets?: Bet[]
  // comments?: Comment[]

  // multi markets only
  answers?: ApiAnswer[]
  shouldAnswersSumToOne?: boolean
  addAnswersMode?: 'ANYONE' | 'ONLY_CREATOR' | 'DISABLED'

  // poll only
  options?: { text: string; votes: number }[]

  // bounty only
  totalBounty?: number
  bountyLeft?: number

  description: string
  /** The same as description, which used to be rich text. */
  textDescription: string
  coverImageUrl?: string
  groupSlugs?: string[]
}

export function toLiteMarket(
  contract: Contract,
  props: { includeLiteAnswers?: boolean } = { includeLiteAnswers: false }
): LiteMarket {
  const {
    id,
    creatorId,
    creatorUsername,
    creatorName,
    createdTime,
    creatorAvatarUrl,
    closeTime,
    question,
    slug,
    outcomeType,
    mechanism,
    volume,
    volume24Hours,
    isResolved,
    resolution,
    resolutionTime,
    resolutionProbability,
    resolverId,
    uniqueBettorCount,
    lastUpdatedTime,
    lastBetTime,
    lastCommentTime,
    token,
  } = contract
  const { includeLiteAnswers } = props

  const { p, totalLiquidity } = contract as any

  const probability =
    outcomeType === 'BINARY' || outcomeType === 'PSEUDO_NUMERIC'
      ? getProbability(contract)
      : undefined

  let numericValues = {}
  if (contract.outcomeType === 'PSEUDO_NUMERIC') {
    const value = getMappedValue(contract, contract.prob)
    const { min, max, isLogScale } = contract
    numericValues = { value, min, max, isLogScale }
  }
  const answers =
    includeLiteAnswers && isMultiCpmm(contract)
      ? contract.answers?.map((answer) => ({
          id: answer.id,
          text: answer.text,
          probability: getAnswerProbability(contract, answer.id),
        }))
      : undefined

  return removeUndefinedProps({
    id,
    creatorId,
    creatorUsername,
    creatorName,
    createdTime,
    creatorAvatarUrl,
    closeTime: resolutionTime && closeTime ? Math.min(resolutionTime, closeTime) : closeTime,
    question,
    slug,
    url: instanceUrl(`/${creatorUsername}/${slug}`),
    pool: 'pool' in contract ? contract.pool : undefined,
    probability,
    p,
    totalLiquidity,
    outcomeType,
    mechanism,
    volume,
    volume24Hours,
    isResolved,
    resolution,
    resolutionTime,
    resolutionProbability,
    resolverId,
    uniqueBettorCount,
    lastUpdatedTime,
    lastBetTime,
    lastCommentTime,
    ...numericValues,
    token,
    answers,
  })
}

export function toFullMarket(contract: Contract): FullMarket {
  const liteMarket = toLiteMarket(contract)
  const { outcomeType } = contract
  const answers = isMultiCpmm(contract)
    ? contract.answers.map((answer) => augmentAnswerWithProbability(contract, answer))
    : undefined

  let multiValues = {}
  if (isMultiCpmm(contract)) {
    multiValues = {
      shouldAnswersSumToOne: contract.shouldAnswersSumToOne,
      addAnswersMode: contract.addAnswersMode,
    }
  } else if (outcomeType === 'MULTIPLE_CHOICE') {
    multiValues = {
      shouldAnswersSumToOne: true,
      addAnswersMode: 'DISABLED',
    }
  }
  const options =
    outcomeType === 'POLL'
      ? contract.options.map(({ text, votes }) => ({ text, votes }))
      : undefined

  const bountyValues =
    outcomeType === 'BOUNTIED_QUESTION'
      ? {
          totalBounty: contract.totalBounty,
          bountyLeft: contract.bountyLeft,
        }
      : {}

  const { description, coverImageUrl, groupSlugs } = contract

  return {
    ...liteMarket,
    ...bountyValues,
    ...multiValues,
    answers,
    options,
    description,
    coverImageUrl,
    groupSlugs,
    textDescription: description,
  }
}

function augmentAnswerWithProbability(contract: MultiContract, answer: Answer): ApiAnswer {
  const probability = getAnswerProbability(contract, answer.id)
  const { poolYes, poolNo, prob: _, ...other } = answer
  const pool = {
    YES: poolYes,
    NO: poolNo,
  }
  return {
    ...other,
    pool,
    probability,
  }
}

// ZOD TYPES

// create market

export const createBinarySchema = z.object({
  outcomeType: z.enum(['BINARY', 'STONK']),
  initialProb: z.number().min(1).max(99).optional(),
})

export const createNumericSchema = z.object({
  outcomeType: z.enum(['PSEUDO_NUMERIC']),
  min: z.number().safe(),
  max: z.number().safe(),
  initialValue: z.number().safe(),
  isLogScale: z.boolean().optional(),
})

// An answer's own fields, each capped, as when an answer is added or edited:
// a list's copy of a market's answers (denormalize-answers) writes each
// answer within one SQL statement of at most 90,000 bytes.
const MAX_ANSWER_IMAGE_URL_LENGTH = 2_000
const answerText = (max = MAX_ANSWER_LENGTH) => z.string().trim().min(1).max(max)

export const createMultiSchema = z.object({
  outcomeType: z.enum(['MULTIPLE_CHOICE']),
  answers: z.array(answerText()).max(MAX_ANSWERS),
  answerShortTexts: z.array(answerText()).max(MAX_ANSWERS).optional(),
  answerImageUrls: z.array(answerText(MAX_ANSWER_IMAGE_URL_LENGTH)).max(MAX_ANSWERS).optional(),
  addAnswersMode: z.enum(['DISABLED', 'ONLY_CREATOR', 'ANYONE']).default('DISABLED'),
  shouldAnswersSumToOne: z.boolean().optional(),
  // Starting probability of each answer, in percent, in the same order as
  // `answers`. Defaults to an even split. For answers that sum to one these
  // must add up to 100 — or to less than 100 when the market has an 'Other'
  // answer, which takes the remainder.
  answerProbs: z
    .array(z.number().gte(MIN_ANSWER_PROB).lte(MAX_ANSWER_PROB))
    .max(MAX_ANSWERS)
    .optional(),
})

export const createNumberSchema = z.object({
  outcomeType: z.enum(['NUMBER']),
  min: z.number().safe(),
  max: z.number().safe(),
  precision: z.number().gt(0),
})

export const createMultiNumericSchema = z.object({
  outcomeType: z.enum(['MULTI_NUMERIC']),
  answers: z.array(answerText()).max(MAX_MULTI_NUMERIC_ANSWERS),
  midpoints: z.array(z.number().safe()).max(MAX_MULTI_NUMERIC_ANSWERS),
  shouldAnswersSumToOne: z.boolean(),
  addAnswersMode: z.enum(['DISABLED']).default('DISABLED'),
  unit: z.string(),
})

export const createMultiDateSchema = z.object({
  outcomeType: z.enum(['DATE']),
  answers: z.array(answerText()).max(MAX_MULTI_NUMERIC_ANSWERS),
  midpoints: z.array(z.number().safe()).max(MAX_MULTI_NUMERIC_ANSWERS),
  shouldAnswersSumToOne: z.boolean(),
  addAnswersMode: z.enum(['DISABLED']).default('DISABLED'),
  timezone: z.string(),
})

export const createBountySchema = z.object({
  outcomeType: z.enum(['BOUNTIED_QUESTION']),
  totalBounty: z.number().min(MINIMUM_BOUNTY),
  isAutoBounty: z.boolean().optional(),
})

const POLL_TYPES = ['single', 'multi-select', 'ranked-choice'] as const

export const createPollSchema = z.object({
  outcomeType: z.enum(['POLL']),
  answers: z.array(answerText()).min(2).max(MAX_ANSWERS),
  voterVisibility: z.enum(['creator', 'everyone']).optional(),
  pollType: z.enum(POLL_TYPES).default('single').optional(),
  // For multi-select: max number of options user can select (defaults to all if not specified)
  maxSelections: z.number().min(1).optional(),
})

// The rich-text fields rules once came in (ADR 0008). The create schema is an
// intersection, which would drop unknown fields without a word, so these are
// refused by name.
const removedRichTextField = z
  .undefined({ invalid_type_error: 'Rules are plain text: send them as description.' })
  .optional()

export const coverEmojiSchema = z.string().refine(isCoverEmoji, 'Pick one of the cover emoji')

// A new market's cover image is one uploaded here, as the path POST
// /api/upload gave it: a card shows no other image, and a path names no
// origin, so it outlasts a new domain.
export const coverImageSchema = z
  .string()
  .max(300)
  .refine((url) => uploadedImagePath(url) === url, 'Upload the cover image first')

export const createMarketProps = z
  .object({
    question: z.string().min(1).max(MAX_QUESTION_LENGTH),
    description: plainTextSchema(MAX_DESCRIPTION_LENGTH).optional(),
    descriptionHtml: removedRichTextField,
    descriptionMarkdown: removedRichTextField,
    descriptionJson: removedRichTextField,
    closeTime: z
      .union([z.date(), z.number()])
      .refine(
        (date) => (typeof date === 'number' ? date : date.getTime()) > Date.now(),
        'Close time must be in the future.'
      )
      .optional(),
    // Explicit POLL "Never" overrides a linked parent's deadline. Omission
    // keeps the existing close-time default/inheritance behavior.
    neverCloses: z.boolean().optional(),
    groupIds: z.array(z.string().min(1).max(MAX_ID_LENGTH)).optional(),
    visibility: z.enum(VISIBILITIES).default('public').optional(),
    utcOffset: z.number().optional(),
    extraLiquidity: z.number().min(1).optional(),
    liquidityTier: z.number().min(liquidityTiers[0]),
    idempotencyKey: z.string().regex(randomStringRegex).length(10).optional(),
    takerAPIOrdersDisabled: coerceBoolean.optional(),
    // The market this one is about (see common/market-links). Without an
    // explicit close time, ordinary markets and polls inherit its deadline.
    // Polls can request neverCloses; STONKs/bounties keep native defaults.
    linkedToContractId: z.string().min(1).max(MAX_ID_LENGTH).optional(),
    linkRelation: z.enum(MARKET_LINK_RELATIONS).optional(),
    coverEmoji: coverEmojiSchema.optional(),
    coverImageUrl: coverImageSchema.optional(),
  })
  .and(
    z.union([
      createMultiSchema,
      createNumericSchema,
      createBountySchema,
      createPollSchema,
      createBinarySchema,
      createNumberSchema,
      createMultiNumericSchema,
      createMultiDateSchema,
    ])
  )
  .superRefine(({ neverCloses, outcomeType, closeTime }, ctx) => {
    if (!neverCloses) return
    if (outcomeType !== 'POLL')
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Only polls can explicitly request neverCloses.',
        path: ['neverCloses'],
      })
    if (closeTime !== undefined)
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Choose either neverCloses or closeTime, not both.',
        path: ['closeTime'],
      })
  })

export const updateMarketProps = z
  .object({
    contractId: z.string(),
    question: z.string().min(1).max(MAX_QUESTION_LENGTH).optional(),
    visibility: z.enum(['unlisted', 'public']).optional(),
    closeTime: z.number().optional(),
    addAnswersMode: z.enum(['ONLY_CREATOR', 'ANYONE']).optional(),
    coverImageUrl: z.string().or(z.null()).optional(),
    // Empty clears the pick, so the card guesses again.
    coverEmoji: z.literal('').or(coverEmojiSchema).optional(),
    sort: z.string().optional(),
    description: plainTextSchema(MAX_DESCRIPTION_LENGTH).optional(),
    display: z.enum(['clock', 'default']).optional(),
    homePageScoreAdjustment: z.number().gte(-1).lte(1).nullable().optional(),
    homePageScoreAdjustmentDays: z.number().int().positive().optional(),
    creatorBannedFromBetting: z.boolean().optional(),
  })
  .strict()

// resolve market

export const resolveBinarySchema = z
  .object({
    outcome: z.enum(RESOLUTIONS),
    probabilityInt: z.number().gte(0).lte(100).optional(),

    // To resolve one answer of multiple choice. Only independent answers supported (shouldAnswersSumToOne = false)
    answerId: z.string().optional(),
  })
  .passthrough() // overlaps with pseudo-numeric

// For multiple choice with shouldAnswersSumToOne = true
export const resolveMultiSchema = z.union([
  z.object({
    outcome: z.literal('CANCEL'),
  }),
  z.object({
    outcome: z.literal('CHOOSE_ONE'),
    answerId: z.string(),
  }),
  z.object({
    outcome: z.literal('CHOOSE_MULTIPLE'),
    resolutions: z.array(
      z.object({
        answerId: z.string(),
        pct: z.number().gte(0).lte(100),
      })
    ),
  }),
])

export const resolvePseudoNumericSchema = z.union([
  z.object({
    outcome: z.literal('CANCEL'),
  }),
  z.object({
    outcome: z.literal('MKT'),
    value: z.number(),
    probabilityInt: z.number().gte(0).lte(100),
  }),
])

export const resolveMarketProps = z
  .object({
    contractId: z.string(),
  })
  .and(z.union([resolveBinarySchema, resolveMultiSchema, resolvePseudoNumericSchema]))
