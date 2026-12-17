import { keyBy } from 'lodash'
import { Bet } from './bet'
import { getProfitMetrics } from './calculate'
import { Contract } from './contract'
import { instanceDateString } from './instance-timezone'
import { startOfDayMs } from './streak-snapshot'
import type { LeagueChangeData } from './notification'
import { HOUR_MS } from './util/time'
import { dateTimeFormat } from './util/intl'

const LEAGUES_START = new Date('2023-05-01T00:00:00-07:00') // Pacific Daylight Time (PDT) as time zone offset

// Markets that never count toward league mana earned.
const EXCLUDED_LEAGUE_CONTRACT_SLUGS = new Set([
  'will-there-be-another-wellrecognize-393de260ec26',
  'will-there-be-another-wellrecognize-511a499bd82e',
  'will-there-be-another-wellrecognize',
])

export const isLeagueScorableContract = (contract: Contract) =>
  contract.token === 'MANA' &&
  contract.visibility === 'public' &&
  contract.isRanked !== false &&
  !EXCLUDED_LEAGUE_CONTRACT_SLUGS.has(contract.slug)

/**
 * Adds each user's season profit on one contract into profitByUserId.
 *
 * Only users already present in profitByUserId (the season's league members)
 * are scored; everyone else's bets are ignored. This is the per-contract step
 * of what update-league used to do per user over the whole season's bets in
 * one pass, split out so bets can be loaded a few hundred contracts at a time
 * instead of all at once (3M+ rows a season once API market-makers arrived).
 *
 * Returns the users whose profit came out NaN; they are skipped, as before.
 */
export const addLeagueProfitForContract = (
  contract: Contract,
  betsByUserId: Record<string, Bet[]>,
  profitByUserId: Record<string, number>
) => {
  const nanUserIds: string[] = []
  for (const [userId, userBets] of Object.entries(betsByUserId)) {
    if (!(userId in profitByUserId)) continue

    // Adjust bets to exclude portions that filled against user's own limit orders
    const nonSelfTradeBets = excludeSelfTrades(userBets, userId)

    // Filter bets: if it's user's own market, only count bets placed 1+ hour after creation
    const relevantBets = filterBetsForLeagueScoring(nonSelfTradeBets, contract, userId)
    if (relevantBets.length === 0) continue

    const { profit } = getProfitMetrics(contract, relevantBets)
    if (isNaN(profit)) {
      nanUserIds.push(userId)
      continue
    }
    profitByUserId[userId] += profit
  }
  return nanUserIds
}

/**
 * Filters bets to only include those that count for league scoring.
 * For a user's own markets, only bets placed 1+ hour after market creation are counted.
 * For other users' markets, all bets count.
 */
export const filterBetsForLeagueScoring = (bets: Bet[], contract: Contract, userId: string) => {
  return contract.creatorId === userId
    ? bets.filter((bet) => bet.createdTime >= contract.createdTime + HOUR_MS)
    : bets
}

/**
 * Adjusts bets to exclude portions that filled against the user's own limit orders.
 * When a bet fills against your own limit order, that portion creates artificial
 * league profit/loss swings and should not count toward league scoring.
 */
export const excludeSelfTrades = (bets: Bet[], userId: string): Bet[] => {
  // Build a map of bet IDs to user IDs for quick lookup
  const betIdToUserId = keyBy(bets, 'id')

  const adjustedBets: Bet[] = []

  for (const bet of bets) {
    // Only process bets that have fills
    if (!bet.fills || bet.fills.length === 0) {
      adjustedBets.push(bet)
      continue
    }

    // Find fills that matched against the user's own bets
    const selfTradeFills = bet.fills.filter(
      (fill) => fill.matchedBetId !== null && betIdToUserId[fill.matchedBetId]?.userId === userId
    )

    // If there are no self-trade fills, keep the bet as-is
    if (selfTradeFills.length === 0) {
      adjustedBets.push(bet)
      continue
    }

    // Calculate the amount and shares from self-trades
    const selfTradeAmount = selfTradeFills.reduce((sum, fill) => sum + fill.amount, 0)
    const selfTradeShares = selfTradeFills.reduce((sum, fill) => sum + fill.shares, 0)

    // Adjust the bet by excluding self-trade portions
    const adjustedAmount = bet.amount - selfTradeAmount
    const adjustedShares = bet.shares - selfTradeShares

    // Only include the bet if there's remaining non-self-trade portion
    // Use a small epsilon to handle floating point precision
    if (Math.abs(adjustedAmount) > 0.001 && Math.abs(adjustedShares) > 0.001) {
      adjustedBets.push({
        ...bet,
        amount: adjustedAmount,
        shares: adjustedShares,
        // Keep fills for transparency, but note they include self-trades
        // The adjusted amount/shares is what matters for profit calculation
      })
    }
    // If the entire bet was against own limit orders, we exclude it entirely
  }

  return adjustedBets
}

export type League = {
  season: number
  division: number
  cohort: string
  rank: number
  createdTime: string
  manaEarned: number
  manaEarnedBreakdown: Record<number, number>
  userId: string
  rankSnapshot: number
}

const yearMonth = (at: Date) => {
  const [year, month] = instanceDateString(at).split('-').map(Number)
  return year * 12 + month
}

/** The season whose month (in the instance timezone) contains `at`. */
export const seasonAt = (at: number) => yearMonth(new Date(at)) - yearMonth(LEAGUES_START) + 1

/**
 * A season's number as the Club counts it: its first season is 1. Stored
 * seasons count months from LEAGUES_START, as the scoring needs.
 */
export const clubSeasonNumber = (season: number, firstSeason: number) => season - firstSeason + 1

/**
 * Season 1's year and month (1–12): LEAGUES_START's in the instance timezone.
 * That is May 2023, or April where clocks ran behind Pacific time, as in Honolulu.
 */
const firstSeasonMonth = () => instanceDateString(LEAGUES_START).split('-').map(Number)

/**
 * The name of the month `season` runs in, the same on the server and in every
 * browser. Counted from season 1's month as seasonCalendarDay counts, so the
 * name always matches the dates the season runs between.
 */
export const getSeasonMonth = (season: number) => {
  const [year, month] = firstSeasonMonth()
  const midMonth = Date.UTC(year, month + season - 2, 15)
  return dateTimeFormat('en-US', { month: 'long', timeZone: 'UTC' }).format(midMonth)
}

/**
 * Midnight in the instance on a calendar day of the month `season` runs in:
 * the same on the server and in every browser, whatever its timezone. A
 * season starts on its month's first (season 1 on LEAGUES_START's), and
 * closes at a random time on the next month's first day, before the second.
 * The stored end times (get-season-info) are the actual boundaries.
 */
export const seasonCalendarDay = (season: number, day = 1) => {
  const [year, month] = firstSeasonMonth()
  const target = Date.UTC(year, month + season - 2, day)
  const noon = target + 12 * HOUR_MS
  // At UTC noon, far eastern timezones may already be on the following day.
  const localDateAtNoon = Date.parse(instanceDateString(new Date(noon)))
  return startOfDayMs(new Date(noon + target - localDateAtNoon))
}

export type LeagueChangeNotificationData = LeagueChangeData & {
  userId: string
}

export const DIVISION_NAMES = {
  0: 'Silicon',
  1: 'Bronze',
  2: 'Silver',
  3: 'Gold',
  4: 'Platinum',
  5: 'Diamond',
  6: 'Masters',
} as { [key: number | string]: string }
const DIVISION_NAME_TO_NUMBER = Object.fromEntries(
  Object.entries(DIVISION_NAMES).map(([k, v]) => [v, +k])
) as { [key: string]: number }

export const getDivisionNumber = (division: string) => {
  const num = DIVISION_NAME_TO_NUMBER[division]
  if (num === undefined) throw new Error(`Invalid division: ${division}`)
  return num
}

export const MASTERS_DEMOTION_PERCENT = 0.6
const LAST_SEASON_WITH_MASTERS_DEMOTION_HARDCODED = 27

export const getDemotionAndPromotionCount = (
  division: number,
  usersInMastersForMasterCalculation: number
) => {
  if (division === 0) {
    return { demotion: 0, promotion: 0, doublePromotion: 0 }
  }
  if (division === 1) {
    return { demotion: 0, promotion: 10, doublePromotion: 2 }
  }
  if (division === 2) {
    return { demotion: 5, promotion: 7, doublePromotion: 1 }
  }
  if (division === 3) {
    return { demotion: 6, promotion: 6, doublePromotion: 0 }
  }
  if (division === 4) {
    return { demotion: 10, promotion: 5, doublePromotion: 0 }
  }
  if (division === 5) {
    return { demotion: 10, promotion: 2, doublePromotion: 0 }
  }
  if (division === 6) {
    // Masters demotion count is computed dynamically as a percentage of cohort size.
    return {
      demotion: Math.round(usersInMastersForMasterCalculation * MASTERS_DEMOTION_PERCENT),
      promotion: 0,
      doublePromotion: 0,
    }
  }
  throw new Error(`Invalid division: ${division}`)
}

export const getDemotionAndPromotionCountBySeason = (
  season: number,
  division: number,
  // Users number is ignored except for masters calculation.
  usersInMastersForMasterCalculation: number
) => {
  if (season > 14 && season <= LAST_SEASON_WITH_MASTERS_DEMOTION_HARDCODED) {
    if (division === 6) return { demotion: 19, promotion: 0, doublePromotion: 0 }
  }
  if (season === 14) {
    if (division === 6) {
      return { demotion: 18, promotion: 0, doublePromotion: 0 }
    }
  }
  if (season === 13) {
    if (division === 5) {
      return { demotion: 10, promotion: 2, doublePromotion: 0 }
    }
    if (division === 6) {
      return { demotion: 29, promotion: 0, doublePromotion: 0 }
    }
  }
  if (season > 8 && season < 13) {
    if (division === 5) return { demotion: 12, promotion: 3, doublePromotion: 0 }
    if (division === 6) return { demotion: 19, promotion: 0, doublePromotion: 0 }
  }
  if (season === 8) {
    if (division === 6) return { demotion: 34, promotion: 0, doublePromotion: 0 }
  }
  if (season === 6 || season === 7) {
    if (division === 3) {
      return { demotion: 5, promotion: 6, doublePromotion: 0 }
    }
    if (division === 6) return { demotion: 25, promotion: 0, doublePromotion: 0 }
  }
  if (season === 5) {
    if (division === 3) return { demotion: 5, promotion: 6, doublePromotion: 0 }
    if (division === 4) return { demotion: 5, promotion: 5, doublePromotion: 0 }
    if (division === 5) return { demotion: 8, promotion: 3, doublePromotion: 0 }
    if (division === 6) return { demotion: 25, promotion: 0, doublePromotion: 0 }
  }
  if (season === 4) {
    if (division === 3) return { demotion: 5, promotion: 6, doublePromotion: 0 }
    if (division === 4) return { demotion: 5, promotion: 5, doublePromotion: 0 }
    if (division === 5) return { demotion: 7, promotion: 4, doublePromotion: 0 }
    if (division === 6) return { demotion: 17, promotion: 0, doublePromotion: 0 }
  }
  if (season < 4) {
    if (division === 3) return { demotion: 5, promotion: 6, doublePromotion: 0 }
    if (division === 4) return { demotion: 5, promotion: 5, doublePromotion: 0 }
    if (division === 5) return { demotion: 6, promotion: 5, doublePromotion: 0 }
    if (division === 6) return { demotion: 19, promotion: 0, doublePromotion: 0 }
  }
  return getDemotionAndPromotionCount(division, usersInMastersForMasterCalculation)
}

export const BRONZE_PROMOTION_MIN_MANA = 100

export const getDivisionChange = (
  division: number,
  rank: number,
  manaEarned: number,
  cohortSize: number
) => {
  const { demotion, promotion, doublePromotion } = getDemotionAndPromotionCount(
    division,
    cohortSize
  )

  // Require 100 mana earned to advance from Bronze.
  if (division === 1 && manaEarned < BRONZE_PROMOTION_MIN_MANA) {
    return 0
  }

  if (rank <= doublePromotion) {
    return 2
  }
  if (rank <= promotion) {
    return 1
  }
  if (rank > cohortSize - demotion) {
    return -1
  }
  return 0
}

/**
 * When a cohort is smaller than promotionCount + demotionCount, the zones
 * overlap. Cap demotion so it never encroaches into the promotion zone.
 * This matches getDivisionChange() priority: promotion wins over demotion.
 */
export const capPromotionDemotion = (
  promotionCount: number,
  doublePromotionCount: number,
  demotionCount: number,
  cohortSize: number
) => {
  const cappedDemotion = Math.max(0, Math.min(demotionCount, cohortSize - promotionCount))
  const cappedPromotion = Math.min(promotionCount, cohortSize)
  const cappedDoublePromotion = Math.min(doublePromotionCount, cohortSize)
  return {
    promotion: cappedPromotion,
    doublePromotion: cappedDoublePromotion,
    demotion: cappedDemotion,
  }
}

const getMaxDivisionBySeason = (season: number) => {
  if (season === 1) return 4
  if (season === 2) return 5
  return 6
}

// Written out rather than derived from the D1 schema: the schema's txns
// table types its data with Txn, which refers to these.
/** A row of the leagues table. */
export type league_row = {
  id: string
  user_id: string
  season: number
  division: number
  cohort: string
  mana_earned: number
  mana_earned_breakdown: Record<string, number>
  rank_snapshot: number | null
  created_time: number
}
/** A row of the user_league_info view: a league row with the User's rank in their cohort. */
export type league_user_info = Omit<league_row, 'id'> & { rank: number }

export const MAX_COHORT_SIZE = 100

export const getCohortSize = (division: number) => {
  if (division === getDivisionNumber('Bronze')) return 100
  if (division === getDivisionNumber('Silver')) return 50
  if (division === getDivisionNumber('Gold')) return 50
  if (division === getDivisionNumber('Masters')) return 100
  return 25
}

// Indexed by division number. Silicon (0) pays only the top 6;
// payout further requires mana_earned >= 100 (see payout-leagues.ts).
export const prizesByDivisionAndRank = [
  [800, 400, 360, 320, 280, 240],
  [100, 50, 40, 30, 20, 10, 5],
  [200, 100, 90, 80, 70, 60, 50, 40],
  [400, 200, 180, 160, 140, 120, 100, 80, 60],
  [800, 400, 360, 320, 280, 240, 200, 160, 120, 80],
  [1600, 800, 720, 640, 560, 480, 400, 320, 240, 160],
  [6400, 3200, 1600, 1440, 1200, 1120, 960, 800, 640, 480],
]

export const SILICON_PRIZE_MIN_MANA_EARNED = 100

export const getLeaguePrize = (division: number, rank: number) => {
  const divisionPrizes = prizesByDivisionAndRank[division]
  if (!divisionPrizes) return 0
  return divisionPrizes[rank - 1] || 0
}

export const getLeaguePath = (
  season: number,
  division: number,
  cohort: string,
  userId?: string
) => {
  const divisionName = DIVISION_NAMES[division].toLowerCase()
  return `/club/leagues/${season}/${divisionName}/${cohort}/${userId ?? ''}`
}

export const parseLeaguePath = (
  slugs: string[],
  rowsBySeason: { [season: number]: league_user_info[] },
  seasons: number[],
  userId?: string
) => {
  const [seasonSlug, divisionSlug, cohortSlug, userIdSlug] = slugs
  let season = +seasonSlug
  if (!seasons.includes(season)) {
    season = seasons[seasons.length - 1]
  }

  const seasonRows = rowsBySeason[season] ?? []
  const userIdToFind = userIdSlug || userId
  const userRow = seasonRows.find((row) => row.user_id === userIdToFind)

  let division: number
  if (Object.keys(DIVISION_NAMES).includes(divisionSlug)) {
    division = +divisionSlug
  } else {
    const divisionMatchingName = Object.keys(DIVISION_NAMES).find(
      (key) => DIVISION_NAMES[key]?.toLowerCase() === divisionSlug?.toLowerCase()
    )
    if (divisionMatchingName) division = +divisionMatchingName
    else if (userRow) division = userRow.division
    else division = getMaxDivisionBySeason(season)
  }

  const divisionRows = seasonRows.filter((row) => row.division === division)
  const cohorts = divisionRows.map((row) => row.cohort)

  const cohort =
    cohorts.find((c) => c?.toLowerCase() === cohortSlug?.toLowerCase()) ??
    (userRow && userRow.division === division ? userRow.cohort : cohorts[0])

  const highlightedUserId = userRow && cohort === userRow.cohort ? userRow.user_id : undefined

  return {
    season,
    division,
    cohort,
    highlightedUserId,
  }
}
