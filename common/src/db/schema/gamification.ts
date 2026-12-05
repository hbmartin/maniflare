import { sql } from 'drizzle-orm'
import {
  check,
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core'

import { nowMs, randomUuid } from './helpers'

export const leagues = sqliteTable(
  'leagues',
  {
    id: text('id').primaryKey().default(randomUuid()),
    userId: text('user_id').notNull(),
    season: integer('season').notNull(),
    division: integer('division').notNull(),
    cohort: text('cohort').notNull(),
    manaEarned: real('mana_earned').notNull().default(0),
    manaEarnedBreakdown: text('mana_earned_breakdown', { mode: 'json' })
      .$type<Record<string, number>>()
      .notNull()
      .default(sql`'{}'`),
    rankSnapshot: integer('rank_snapshot'),
    createdTime: integer('created_time').notNull().default(nowMs()),
  },
  (t) => [uniqueIndex('unique_user_id_season').on(t.userId, t.season)]
)

export const leaguesSeasonEndTimes = sqliteTable(
  'leagues_season_end_times',
  {
    season: integer('season').primaryKey(),
    endTime: integer('end_time').notNull(),
    standingsPublishedAt: integer('standings_published_at'),
    standingsCalculatedAt: integer('standings_calculated_at'),
    status: text('status')
      .$type<'active' | 'processing' | 'complete'>()
      .notNull()
      .default('active'),
  },
  () => [
    check(
      'leagues_season_end_times_status_check',
      sql`status in ('active', 'processing', 'complete')`
    ),
  ]
)

// Quest progress (e.g. currentBettingStreak, sharesToday) per user.
export const userQuestMetrics = sqliteTable(
  'user_quest_metrics',
  {
    userId: text('user_id').notNull(),
    scoreId: text('score_id').notNull(),
    scoreValue: real('score_value').notNull(),
    idempotencyKey: text('idempotency_key'),
  },
  (t) => [primaryKey({ columns: [t.userId, t.scoreId] })]
)

// date_pt is the puzzle's calendar day in the instance timezone.
export const predictleDaily = sqliteTable('predictle_daily', {
  datePt: text('date_pt').primaryKey(),
  data: text('data', { mode: 'json' }).$type<Record<string, any>>().notNull(),
  createdTime: integer('created_time').default(nowMs()),
})

export const predictleResults = sqliteTable(
  'predictle_results',
  {
    id: integer('id').primaryKey(),
    userId: text('user_id').notNull(),
    puzzleNumber: integer('puzzle_number').notNull(),
    attempts: integer('attempts').notNull(),
    won: integer('won', { mode: 'boolean' }).notNull(),
    // The whole game, so another device can show it.
    gameState: text('game_state', { mode: 'json' }).$type<{
      orderedMarketIds: string[]
      attempts: { marketId: string; feedback: ('correct' | 'incorrect')[] }[]
    }>(),
    createdTime: integer('created_time').default(nowMs()),
  },
  (t) => [
    uniqueIndex('predictle_results_user_id_puzzle_number_key').on(
      t.userId,
      t.puzzleNumber
    ),
    index('idx_predictle_results_puzzle_number').on(t.puzzleNumber),
  ]
)

// Live trade count per user, kept by triggers on contract_bets
// (migrations/0001_views_triggers.sql).
export const userStats = sqliteTable('user_stats', {
  userId: text('user_id').primaryKey(),
  trades: integer('trades').notNull().default(0),
  updatedTime: integer('updated_time').notNull().default(nowMs()),
})

// The achievement tables below were Postgres materialized views. They are
// rebuilt wholesale by the refresh-achievements job in one D1 batch.

export const mvAchVolume = sqliteTable('mv_ach_volume', {
  userId: text('user_id').primaryKey(),
  totalVolumeMana: real('total_volume_mana').notNull(),
  volumeRank: integer('volume_rank').notNull(),
  volumePercentile: real('volume_percentile').notNull(),
})

export const mvAchComments = sqliteTable('mv_ach_comments', {
  userId: text('user_id').primaryKey(),
  numberOfComments: integer('number_of_comments').notNull(),
  commentsRank: integer('comments_rank').notNull(),
  commentsPercentile: real('comments_percentile').notNull(),
})

export const mvAchLeagues = sqliteTable('mv_ach_leagues', {
  userId: text('user_id').primaryKey(),
  seasonsGoldOrHigher: integer('seasons_gold_or_higher').notNull(),
  seasonsPlatinumOrHigher: integer('seasons_platinum_or_higher').notNull(),
  seasonsDiamondOrHigher: integer('seasons_diamond_or_higher').notNull(),
  seasonsMasters: integer('seasons_masters').notNull(),
  largestLeagueSeasonEarnings: real('largest_league_season_earnings').notNull(),
  seasonsGoldOrHigherRank: integer('seasons_gold_or_higher_rank').notNull(),
  seasonsGoldOrHigherPercentile: real(
    'seasons_gold_or_higher_percentile'
  ).notNull(),
  seasonsPlatinumOrHigherRank: integer(
    'seasons_platinum_or_higher_rank'
  ).notNull(),
  seasonsPlatinumOrHigherPercentile: real(
    'seasons_platinum_or_higher_percentile'
  ).notNull(),
  seasonsDiamondOrHigherRank: integer(
    'seasons_diamond_or_higher_rank'
  ).notNull(),
  seasonsDiamondOrHigherPercentile: real(
    'seasons_diamond_or_higher_percentile'
  ).notNull(),
  seasonsMastersRank: integer('seasons_masters_rank').notNull(),
  seasonsMastersPercentile: real('seasons_masters_percentile').notNull(),
  largestLeagueSeasonEarningsRank: integer(
    'largest_league_season_earnings_rank'
  ).notNull(),
  largestLeagueSeasonEarningsPercentile: real(
    'largest_league_season_earnings_percentile'
  ).notNull(),
})

export const mvAchPnl = sqliteTable('mv_ach_pnl', {
  userId: text('user_id').primaryKey(),
  profitableMarketsCount: integer('profitable_markets_count').notNull(),
  unprofitableMarketsCount: integer('unprofitable_markets_count').notNull(),
  largestProfitableTradeValue: real('largest_profitable_trade_value').notNull(),
  largestUnprofitableTradeValue: real(
    'largest_unprofitable_trade_value'
  ).notNull(),
  profitableMarketsRank: integer('profitable_markets_rank').notNull(),
  profitableMarketsPercentile: real('profitable_markets_percentile').notNull(),
  unprofitableMarketsRank: integer('unprofitable_markets_rank').notNull(),
  unprofitableMarketsPercentile: real(
    'unprofitable_markets_percentile'
  ).notNull(),
  largestProfitableTradeRank: integer(
    'largest_profitable_trade_rank'
  ).notNull(),
  largestProfitableTradePercentile: real(
    'largest_profitable_trade_percentile'
  ).notNull(),
  largestUnprofitableTradeRank: integer(
    'largest_unprofitable_trade_rank'
  ).notNull(),
  largestUnprofitableTradePercentile: real(
    'largest_unprofitable_trade_percentile'
  ).notNull(),
})

export const mvAchTxnsAchievements = sqliteTable('mv_ach_txns_achievements', {
  userId: text('user_id').primaryKey(),
  modTicketsResolved: integer('mod_tickets_resolved').notNull(),
  charityDonatedMana: real('charity_donated_mana').notNull(),
  longestBettingStreak: integer('longest_betting_streak').notNull(),
  modTicketsRank: integer('mod_tickets_rank').notNull(),
  modTicketsPercentile: real('mod_tickets_percentile').notNull(),
  charityDonatedRank: integer('charity_donated_rank').notNull(),
  charityDonatedPercentile: real('charity_donated_percentile').notNull(),
  longestBettingStreakRank: integer('longest_betting_streak_rank').notNull(),
  longestBettingStreakPercentile: real(
    'longest_betting_streak_percentile'
  ).notNull(),
})

export const mvAchCreatorContracts = sqliteTable('mv_ach_creator_contracts', {
  userId: text('user_id').primaryKey(),
  totalMarketsCreated: integer('total_markets_created').notNull(),
  totalLiquidityCreatedMarkets: real(
    'total_liquidity_created_markets'
  ).notNull(),
  marketsCreatedRank: integer('markets_created_rank').notNull(),
  marketsCreatedPercentile: real('markets_created_percentile').notNull(),
  liquidityRank: integer('liquidity_rank').notNull(),
  liquidityPercentile: real('liquidity_percentile').notNull(),
})

export const mvAchCreatorTraders = sqliteTable('mv_ach_creator_traders', {
  userId: text('user_id').primaryKey(),
  creatorTraders: integer('creator_traders').notNull(),
  creatorTradersRank: integer('creator_traders_rank').notNull(),
  creatorTradersPercentile: real('creator_traders_percentile').notNull(),
})

export const mvAchAccountAge = sqliteTable('mv_ach_account_age', {
  userId: text('user_id').primaryKey(),
  accountAgeYears: real('account_age_years').notNull(),
  accountAgeRank: integer('account_age_rank').notNull(),
  accountAgePercentile: real('account_age_percentile').notNull(),
})
