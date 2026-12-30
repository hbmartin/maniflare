import { getDisplayProbability } from 'common/calculate'
import { Topic } from 'common/group'
import { ChartAnnotation } from 'common/chart-annotation'
import { sum } from 'lodash'
import { Answer } from './answer'
import { getLiquidity } from './calculate-cpmm'
import { isMultiCpmm } from './cpmm-market'
import { MultiBase64Points } from './chart'
import { ContractComment } from './comment'
import { ContractMetric } from './contract-metric'
import { ENV } from './envs/constants'
import { instanceUrl } from './instance-origin'
import { Fees } from './fees'
import { PollOption } from './poll-option'
import { formatMoney, formatPercent } from './util/format'
import { DAY_MS } from './util/time'

export { isMultiCpmm, MAX_CPMM_PROB, MIN_CPMM_PROB } from './cpmm-market'

type AnyContractType =
  | (CPMM & Binary)
  | (CPMM & PseudoNumeric)
  | QuadraticFunding
  | (CPMM & Stonk)
  | CPMMMulti
  | (NonBet & BountiedQuestion)
  | (NonBet & Poll)
  | CPMMNumber
  | MultiNumeric
  | MultiDate
export type Contract<T extends AnyContractType = AnyContractType> = {
  id: string
  slug: string // auto-generated; must be unique

  creatorId: string
  creatorName: string
  creatorUsername: string
  creatorAvatarUrl?: string
  creatorCreatedTime?: number

  question: string
  /** The rules, or a poll's context: plain text (ADR 0008). */
  description: string
  /** The Members `description` mentions, as a comment's `mentions`. */
  mentions?: string[]
  visibility: Visibility

  createdTime: number // Milliseconds since epoch
  lastUpdatedTime: number // Updated on any change to the market (metadata, bet, comment)
  lastBetTime?: number
  lastCommentTime?: number
  closeTime?: number // When no more trading is allowed
  deleted?: boolean // If true, don't show market anywhere.

  isResolved: boolean
  resolutionTime?: number // When the contract creator resolved the market
  resolution?: string
  resolutionProbability?: number
  resolverId?: string

  closeEmailsSent?: number

  volume: number
  volume24Hours: number
  elasticity: number

  collectedFees: Fees
  uniqueBettorCount: number
  uniqueBettorCountDay: number

  unlistedById?: string
  featuredLabel?: string

  coverImageUrl?: string
  /**
   * The market's cover, shown on its card and page. Stored, it's the
   * creator's pick; a read (convertContract) fills in a guess from the
   * question when there's none (common/util/cover-emoji).
   */
  coverEmoji?: string
  /**
   * Whether `coverEmoji` is the creator's pick, rather than the guess: set
   * by a read (convertContract) and by an edit's broadcast, never stored.
   * A pick stays when the question changes, even one equal to the guess.
   */
  coverEmojiPicked?: boolean
  isRanked?: boolean

  creatorBannedFromBetting?: boolean

  token: ContractToken

  /** @deprecated - no longer used */
  takerAPIOrdersDisabled?: boolean

  /** @deprecated - no more auto-subsidization */
  isSubsidized?: boolean // NOTE: not backfilled, undefined = true
  /** @deprecated - try to use group-contracts table instead */
  groupSlugs?: string[]
  groupSlugsRevision?: number
  /**
   * The market's revision, as of the read: each write in the write coordinator
   * that a page hears of advances it, and its broadcasts carry it. A page
   * drops a broadcast at or below the revision of the read it holds.
   */
  revision?: number
  /**
   * The market revision its answers were read at, by a read that loads them
   * from their table in the same batch as the market: the market's own. A
   * page drops an answer's broadcast at or below it. Never stored.
   */
  answersRevision?: number
  /**
   * Where a market holds the stored copy of its answers instead, as one from
   * a list does: the revision denormalize-answers, the copy's only writer,
   * read it at. It can be older than the market's revision, and a copy from
   * before the job kept one has none. A page drops an answer's broadcast at
   * or below it. As new as answersRevision, it still counts as older: an
   * answer's text and color change without a revision.
   */
  answersCopyRevision?: number
  /** @deprecated - not deprecated, only updated in native column though*/
  popularityScore: number
  /** @deprecated - not deprecated, only updated in native column though*/
  importanceScore: number
  /** @deprecated - not deprecated, only updated in native column though*/
  homePageScoreAdjustment?: number
  /** @deprecated - not deprecated, only updated in native column though*/
  homePageScoreAdjustmentExpiresAt?: number
  /** @deprecated - not deprecated, only updated in native column though*/
  dailyScore: number
  /** @deprecated - not deprecated, only updated in native column though*/
  freshnessScore: number
  /** @deprecated - not deprecated, only updated in native column though*/
  conversionScore: number
  /** @deprecated - not deprecated, only updated in native column though*/
  viewCount: number
  /** @deprecated - not deprecated, only updated in native column though*/
  boosted: boolean
  /** @deprecated - not up-to-date */
  likedByUserCount?: number
} & T

// Every Market is a mana Market: the token is kept in stored rows and the API.
export type ContractToken = 'MANA'

// Older market rows may omit the currency. An explicit token must be Mana.
export function isManaMarket(market: { token?: unknown }) {
  return (market.token ?? 'MANA') === 'MANA'
}

export type CPMMContract = Contract & CPMM
export type CPMMMultiContract = Contract & CPMMMulti
export type CPMMNumericContract = Contract & CPMMNumber
export type MultiNumericContract = Contract & MultiNumeric
export type MultiDateContract = Contract & MultiDate
export type MarketContract =
  | CPMMContract
  | CPMMMultiContract
  | CPMMNumericContract
  | MultiNumericContract
  | MultiDateContract
export type BinaryContract = Contract & Binary
export type PseudoNumericContract = Contract & PseudoNumeric
export type QuadraticFundingContract = Contract & QuadraticFunding
export type StonkContract = Contract & Stonk
export type BountiedQuestionContract = Contract & BountiedQuestion
export type PollContract = Contract & Poll
export type BinaryOrPseudoNumericContract = BinaryContract | PseudoNumericContract | StonkContract

export type CPMM = {
  mechanism: 'cpmm-1'
  pool: { [outcome: string]: number }
  p: number // probability constant in y^p * n^(1-p) = k
  totalLiquidity: number // for historical reasons, this the total subsidy amount added in Ṁ
  subsidyPool: number // current value of subsidy pool in Ṁ
  prob: number
  probChanges: {
    day: number
    week: number
    month: number
  }
}

export type NonBet = {
  mechanism: 'none'
}

export const NON_BETTING_OUTCOMES: OutcomeType[] = ['BOUNTIED_QUESTION', 'POLL']
export const NO_CLOSE_TIME_TYPES: OutcomeType[] = NON_BETTING_OUTCOMES.concat(['STONK'])

/**
 * Implemented as a set of cpmm-1 binary contracts, one for each answer.
 * The mechanism is stored among the contract's answers, which each
 * reference this contract id.
 *
 * Reserved cpmm-multi-2 semantics (declared now, not yet reachable): a
 * shouldAnswersSumToOne=true answer MAY in the future be individually
 * resolved NO while the market stays open (that answer's
 * `Answer.resolution` set, siblings still unresolved), with probabilities
 * summing to 1 over the *unresolved* answers. No code path creates this
 * state today — resolution of linked markets remains whole-market-only —
 * but integrators adding cpmm-multi-2 support should not assume
 * "shouldAnswersSumToOne ⇒ answers are never individually resolved".
 * (`Answer.resolution` already exists and is populated today for
 * independent markets.) cpmm-multi-1 keeps the whole-market-only
 * guarantee unchanged.
 */
export type CPMMMulti = {
  mechanism: 'cpmm-multi-1' | 'cpmm-multi-2'
  outcomeType: 'MULTIPLE_CHOICE'
  shouldAnswersSumToOne: boolean
  addAnswersMode?: add_answers_mode

  totalLiquidity: number // for historical reasons, this the total subsidy amount added in Ṁ
  subsidyPool: number // current value of subsidy pool in Ṁ
  specialLiquidityPerAnswer?: number // Special liquidity mode, where initial ante is copied into each answer's pool, with a min probability, and only one answer can resolve YES. shouldAnswersSumToOne must be false.

  // Answers chosen on resolution, with the weights of each answer.
  // Weights sum to 100 if shouldAnswersSumToOne is true. Otherwise, range from 0 to 100 for each answerId.
  resolutions?: { [answerId: string]: number }

  // What each answer opened at, by answer id, where the creator set the
  // starting probabilities. Absent for markets that opened at an even split.
  initialProbabilities?: { [answerId: string]: number }

  // NOTE: This field is stored in the answers table and must be denormalized to the client.
  answers: Answer[]
  sort?: SortType
}

export type CPMMNumber = {
  mechanism: 'cpmm-multi-1' | 'cpmm-multi-2'
  outcomeType: 'NUMBER'
  shouldAnswersSumToOne: true
  addAnswersMode: 'DISABLED'
  max: number
  min: number

  totalLiquidity: number // for historical reasons, this the total subsidy amount added in Ṁ
  subsidyPool: number // current value of subsidy pool in Ṁ

  // Answers chosen on resolution, with the weights of each answer.
  // Weights sum to 100 if shouldAnswersSumToOne is true. Otherwise, range from 0 to 100 for each answerId.
  resolutions?: { [answerId: string]: number }

  // NOTE: This field is stored in the answers table and must be denormalized to the client.
  answers: Answer[]
  sort?: SortType
}

export type add_answers_mode = 'DISABLED' | 'ONLY_CREATOR' | 'ANYONE'

export type QuadraticFunding = {
  outcomeType: 'QUADRATIC_FUNDING'
  mechanism: 'qf'
  answers: any[]
  // Mapping of how much each user has contributed to the matching pool
  // Note: Our codebase assumes every contract has a pool, which is why this isn't just a constant
  pool: { M$: number }

  // Used when the funding round pays out
  resolution?: 'MKT' | 'CANCEL'
  resolutions?: { [outcome: string]: number } // Used for MKT resolution.
}

export type Binary = {
  outcomeType: 'BINARY'
  initialProbability: number
  resolutionProbability?: number // Used for BINARY markets resolved to MKT
  resolution?: resolution
}

export type PseudoNumeric = {
  outcomeType: 'PSEUDO_NUMERIC'
  min: number
  max: number
  isLogScale: boolean
  resolutionValue?: number

  // same as binary market; map everything to probability
  initialProbability: number
  resolutionProbability?: number
}

export type Number = {
  outcomeType: 'NUMBER'
  answers: Answer[]
  min: number
  max: number
  resolution?: string | 'MKT' | 'CANCEL'
  resolutions?: { [outcome: string]: number } // Used for MKT resolution.
}

export type MultiNumeric = {
  mechanism: 'cpmm-multi-1' | 'cpmm-multi-2'
  outcomeType: 'MULTI_NUMERIC'
  unit: string
  answers: Answer[]
  shouldAnswersSumToOne: boolean
  addAnswersMode: 'DISABLED'
  totalLiquidity: number
  subsidyPool: number
  resolutions?: { [answerId: string]: number }
  resolution?: string | 'CHOOSE_MULTIPLE' | 'CANCEL'
  sort?: SortType
}

export type MultiDate = Omit<MultiNumeric, 'outcomeType' | 'unit'> & {
  outcomeType: 'DATE'
  timezone: string
  display?: 'clock'
}

export type Stonk = {
  outcomeType: 'STONK'
  initialProbability: number
}

export type BountiedQuestion = {
  outcomeType: 'BOUNTIED_QUESTION'
  totalBounty: number
  bountyLeft: number
  /** @deprecated */
  bountyTxns?: string[]

  // Special mode where bounty pays out automatically in proportion to likes over 48 hours.
  isAutoBounty?: boolean
}

export type PollVoterVisibility = 'creator' | 'everyone'
export type PollType = 'single' | 'multi-select' | 'ranked-choice'

export type Poll = {
  outcomeType: 'POLL'
  options: PollOption[]
  resolutions?: string[]
  voterVisibility?: PollVoterVisibility
  pollType?: PollType // Default: 'single' for backwards compatibility
  maxSelections?: number // For multi-select: max options user can pick (defaults to all)
}

export type MultiContract =
  | CPMMMultiContract
  | CPMMNumericContract
  | MultiNumericContract
  | MultiDateContract

type AnyOutcomeType =
  | Binary
  | QuadraticFunding
  | Stonk
  | BountiedQuestion
  | Poll
  | Number
  | CPMMMulti
  | PseudoNumeric
  | MultiNumeric
  | MultiDate

export type OutcomeType = AnyOutcomeType['outcomeType']
export type resolution = 'YES' | 'NO' | 'MKT' | 'CANCEL'
export const RESOLUTIONS = ['YES', 'NO', 'MKT', 'CANCEL'] as const
// Outcome types a user can create through create-market.
export const CREATEABLE_OUTCOME_TYPES = [
  'BINARY',
  'MULTIPLE_CHOICE',
  'PSEUDO_NUMERIC',
  'STONK',
  'BOUNTIED_QUESTION',
  'POLL',
  'NUMBER',
  'MULTI_NUMERIC',
  'DATE',
] as const

export const CREATEABLE_NON_PREDICTIVE_OUTCOME_TYPES = ['POLL', 'BOUNTIED_QUESTION']

export type CreateableOutcomeType = (typeof CREATEABLE_OUTCOME_TYPES)[number]

export const renderResolution = (resolution: string, prob?: number) => {
  return (
    {
      YES: 'YES',
      NO: 'NO',
      CANCEL: 'Cancelled',
      MKT: formatPercent(prob ?? 0),
    }[resolution] || resolution
  )
}

export function contractPathWithoutContract(creatorUsername: string, slug: string) {
  return `/${creatorUsername}/${slug}`
}

export function contractUrl(contract: Contract) {
  return instanceUrl(contractPath(contract))
}

export function contractPool(contract: Contract) {
  return contract.mechanism === 'cpmm-1'
    ? formatMoney(contract.totalLiquidity)
    : isMultiCpmm(contract)
      ? formatMoney(
          sum(contract.answers.map((a) => getLiquidity({ YES: a.poolYes, NO: a.poolNo })))
        )
      : 'Empty pool'
}

// For sites that only have the mechanism string (destructured, raw, or compound `|| 'cpmm-1'`).
export const isMultiCpmmMechanism = (mechanism: string): boolean =>
  mechanism === 'cpmm-multi-1' || mechanism === 'cpmm-multi-2'

// Raw-SQL fragment for the same predicate (the TS helpers can't reach SQL string literals).
export const MULTI_CPMM_MECHANISMS_SQL = `('cpmm-multi-1', 'cpmm-multi-2')`

export const isBinaryMulti = (contract: Contract) =>
  isMultiCpmm(contract) &&
  contract.outcomeType !== 'NUMBER' &&
  contract.outcomeType !== 'MULTI_NUMERIC' &&
  contract.outcomeType !== 'DATE' &&
  contract.answers.length === 2 &&
  contract.addAnswersMode === 'DISABLED' &&
  contract.shouldAnswersSumToOne
// contract.createdTime > 1708574059795 // In case we don't want to convert pre-commit contracts

/**
 * The main (first) answer of a versus market, which the UI treats as the YES
 * side. Bets can be stored against either answer; use `versusSide` in
 * common/versus to work out which side a bet, order or position backs.
 */
export const getMainBinaryMCAnswer = (contract: Contract) =>
  isBinaryMulti(contract) && isMultiCpmm(contract) ? contract.answers[0] : undefined

/**
 * Probability of the side a bet backs, given a price quoted for the answer
 * the bet was placed on. Same as `versusSideProb` in common/versus.
 */
export const getBinaryMCProb = (prob: number, outcome: 'YES' | 'NO' | string) =>
  outcome === 'YES' ? prob : 1 - prob

export function getBinaryProbPercent(contract: BinaryContract) {
  return formatPercent(getDisplayProbability(contract))
}

export function tradingAllowed(contract: Contract, answer?: Answer) {
  return (
    !contract.isResolved &&
    (!contract.closeTime || contract.closeTime > Date.now()) &&
    contract.mechanism !== 'none' &&
    (!answer || !answer.resolution)
  )
}

export const MAX_QUESTION_LENGTH = 120
export const MAX_DESCRIPTION_LENGTH = 16000

export const CPMM_MIN_POOL_QTY = 0.01
export const NUMBER_BUCKETS_MAX = 50
export const NUMBER_CREATION_ENABLED = false
// cpmm-multi-2 kill-switch: with it on, every new multiple choice market opens
// as cpmm-multi-2 (opensAsCpmmMulti2), with or without starting probabilities;
// numeric and date markets stay cpmm-multi-1. Reads are always safe (p ?? 0.5),
// so only the creation path is flagged. Turning it off makes new markets
// cpmm-multi-1 again; markets already open keep the mechanism they have.
export const CPMM_MULTI_2_CREATION_ENABLED = true
// Separately gates converting an existing cpmm-multi-1 market to cpmm-multi-2
// the first time a user adds liquidity to it. Unlike creation, that changes how
// a live market trades (limit-order fills, liquidity adds) under positions and
// orders placed against v1, so it stays off until v2 has run on new markets.
export const CPMM_MULTI_2_CONVERSION_ENABLED = false
// Whether a market is of the kind that can convert to cpmm-multi-2: a
// cpmm-multi-1 multiple choice market. Not numeric or date markets, which take
// bets across several answers at once (multi-bet), which cpmm-multi-2 refuses
// for now.
//
// Conversion is the one thing that has to tell the two mechanisms apart, so
// this is the one place that compares against 'cpmm-multi-1' on purpose.
// Everything else asks isMultiCpmm, which covers both. Takes the two fields
// alone so it can also be asked of a row read under a lock.
export const isCpmmMulti1MultipleChoice = (contract: { mechanism: string; outcomeType: string }) =>
  contract.mechanism === 'cpmm-multi-1' && contract.outcomeType === 'MULTIPLE_CHOICE'
// Whether adding liquidity converts this market to cpmm-multi-2.
export const convertsToCpmmMulti2 = (contract: Contract) =>
  CPMM_MULTI_2_CONVERSION_ENABLED && isCpmmMulti1MultipleChoice(contract)
// What converting a market to cpmm-multi-2 writes to its row: the mechanism
// and nothing else. A cpmm-multi-1 answer is a cpmm-multi-2 answer with p =
// 0.5, which answers.p already holds, so pools, p and probabilities stay as
// they are. A user's liquidity add writes this when the switch above is on.
export const CPMM_MULTI_2_CONVERSION_UPDATE = {
  mechanism: 'cpmm-multi-2',
} as const

// Whole-market liquidity on an independent multiple choice market (a user's
// add, a house subsidy, the extra at creation) goes at once to the answers
// open at the time, as their own pending subsidy, and the provision records
// them (answerIds). Off, it goes to the market's pending pool with a provision
// that names no answer, as it did before. Payouts read both kinds either way.
//
// Code from before this flag reads a recorded provision as amount / all
// answers, in every answer. So this goes on only once no instance of such
// code is serving (API and scheduler): deploy with it off, check every
// instance runs that deploy, then turn it on and deploy again. To roll back,
// turn it off and deploy. Never go back to code from before this flag once a
// provision has been recorded.
export const INDEPENDENT_LIQUIDITY_EARMARK_ENABLED = true

// Withdrawing liquidity from the answers' pools of a linked (sum-to-one)
// cpmm-multi-2 market (removeCpmmMulti2SumToOneLiquidity, remove-liquidity).
// Off, such a market gives back only its pending liquidity. The
// pools give anything back only on a market that keeps LP shares
// (marketUsesLpUnits). Nothing else reads it, so it can go off again at any
// time.
// On for dev only. ENV is PROD when NEXT_PUBLIC_ENV is unset.
export const LINKED_MULTI_POOL_WITHDRAWAL_ENABLED = ENV === 'DEV'

// LP shares: ownership units of a market's liquidity (the `shares` of its
// contract_liquidity rows; not YES or NO shares). With this on, liquidity
// added to a market that keeps them (usesLpUnits) is first its provider's
// own pending liquidity (the row's `pending`), and is issued LP shares part
// by part as the drizzle puts it into the pools, at what the pools are worth
// then (common/src/liquidity-units.ts). Off, an add to a market that keeps
// no LP shares yet is recorded as it always was: a row of its amount, counted
// at par, in pending liquidity that belongs to every provider. An add to a
// market that already keeps them (a row carries `shares`) is its provider's
// own pending liquidity either way (marketKeepsLpUnits), as a par row there
// would take a share of what the earlier providers' LP shares are worth.
//
// It only decides how NEW adds are recorded. Whatever reads the rows (the
// drizzle, a withdrawal, resolution, cancellation, the site) goes by the
// `shares` and `pending` they carry, so it can go off again at any time.
// Deploy the scheduler before the API whenever this or the code behind it
// changes: a scheduler from before it would put a row's pending liquidity
// into the pools without issuing its LP shares.
// On for dev only (see LINKED_MULTI_POOL_WITHDRAWAL_ENABLED). On dev, deploy
// the main scheduler before the API, then web.
export const LP_UNITS_ENABLED = ENV === 'DEV'

// The markets that keep LP shares: binary markets, and cpmm-multi-2 markets
// whose answers sum to one. Independent answers are paid out answer by
// answer, and cpmm-multi-1 markets take liquidity at a loss, so both keep
// counting each row's amount. Never write `shares` on their rows: a row
// with shares counts those and not its amount.
export const usesLpUnits = (contract: { mechanism: string; shouldAnswersSumToOne?: boolean }) =>
  contract.mechanism === 'cpmm-1' ||
  (contract.mechanism === 'cpmm-multi-2' && !!contract.shouldAnswersSumToOne)

// Whether a market's liquidity is accounted in LP shares now: one that keeps
// them, once the switch is on or any of its rows carries shares.
export const marketUsesLpUnits = (
  contract: { mechanism: string; shouldAnswersSumToOne?: boolean },
  liquidities: { shares?: number }[],
  lpUnitsEnabled: boolean = LP_UNITS_ENABLED
) => usesLpUnits(contract) && (lpUnitsEnabled || liquidities.some((l) => l.shares !== undefined))

export type Visibility = 'public' | 'unlisted'
export const VISIBILITIES = ['public', 'unlisted'] as const

export const SORTS = [
  { label: 'High %', value: 'prob-desc' },
  { label: 'Mid %', value: 'prob-mid' },
  { label: 'Low %', value: 'prob-asc' },
  { label: 'Oldest', value: 'old' },
  { label: 'Newest', value: 'new' },
  { label: 'Trending', value: 'liquidity' },
  { label: 'A-Z', value: 'alphabetical' },
] as const

export type SortType = (typeof SORTS)[number]['value']

export const MINUTES_ALLOWED_TO_UNRESOLVE = 10

export function contractPath(contract: { creatorUsername: string; slug: string }) {
  return `/${contract.creatorUsername}/${contract.slug}`
}

export type ContractParams = {
  contract: Contract
  lastBetTime?: number
  pointsString?: string
  multiPointsString?: MultiBase64Points
  /** The time of the latest bet among the rows pointsString / multiPointsString were made from. The points say nothing about the market after it */
  pointsLatestBetTime?: number
  comments: ContractComment[]
  totalComments: number
  totalPositions: number
  totalBets: number
  /** How many answers the market has. A big market's contract holds only its top answers until the live contract loads */
  totalAnswers?: number
  topContractMetrics: ContractMetric[]
  relatedContracts: Contract[]
  chartAnnotations: ChartAnnotation[]
  topics: Topic[]
  pinnedComments: ContractComment[]
}

export type MaybeAuthedContractParams =
  | {
      state: 'authed'
      seoDescription: string
      params: ContractParams
    }
  | {
      state: 'deleted'
    }

export const MAX_STONK_PROB = 0.95
export const MIN_STONK_PROB = 0.2

export const isMarketRanked = (contract: Contract) =>
  contract.isRanked != false && contract.visibility === 'public' && contract.deleted !== true

export const PROFIT_CUTOFF_TIME = 1715805887741
export const DPM_CUTOFF_TIMESTAMP = '2023-08-01 18:06:58.813000 +00:00'
export const getAdjustedProfit = (
  contract: Contract,
  profit: number,
  answers: Answer[] | undefined,
  answerId: string | null
) => {
  if (isMultiCpmm(contract)) {
    // Null answerId stands for the summary of all answer metrics
    if (!answerId) {
      return isMarketRanked(contract) &&
        contract.resolutionTime &&
        contract.resolutionTime <= PROFIT_CUTOFF_TIME &&
        contract.createdTime > Date.parse(DPM_CUTOFF_TIMESTAMP)
        ? 9 * profit
        : isMarketRanked(contract)
          ? undefined
          : -1 * profit
    }
    const answer = answers?.find((a) => a.id === answerId)
    if (!answer) {
      console.log(
        `answer with id ${answerId} not found, but is required for cpmm-multi-1 contract: ${contract.id}`
      )
      return undefined
    }
    return isMarketRanked(contract) &&
      answer.resolutionTime &&
      answer.resolutionTime <= PROFIT_CUTOFF_TIME &&
      contract.createdTime > Date.parse(DPM_CUTOFF_TIMESTAMP)
      ? 9 * profit
      : isMarketRanked(contract)
        ? undefined
        : -1 * profit
  }

  return isMarketRanked(contract) &&
    contract.resolutionTime &&
    contract.resolutionTime <= PROFIT_CUTOFF_TIME
    ? 9 * profit
    : isMarketRanked(contract)
      ? undefined
      : -1 * profit
}

export const nativeContractColumnsArray = [
  'data',
  'importance_score',
  'home_page_score_adjustment',
  'home_page_score_adjustment_expires_at',
  'freshness_score',
  'view_count',
  'daily_score',
  'revision',
]

export const clampChange = (currentProb: number, probChange: number) => {
  if (probChange < 0.01 && probChange > -0.01) return 0

  if (probChange > 0) {
    // For positive changes, clamp to min of change and current probability
    return Math.min(probChange, currentProb)
  } else {
    // For negative changes, clamp to min of absolute change and (1 - currentProb)
    return -Math.min(Math.abs(probChange), 1 - currentProb)
  }
}

export const dayProbChange = (contract: CPMMContract) => {
  const { createdTime } = contract
  if (Date.now() - createdTime < DAY_MS) {
    return 0
  }
  const change = Math.abs(
    Math.round(clampChange(contract.prob, contract.probChanges?.day ?? 0) * 100)
  )
  return change > 2 ? change : 0
}
