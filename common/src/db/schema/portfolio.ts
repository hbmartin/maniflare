import { index, integer, real, sqliteTable, text } from 'drizzle-orm/sqlite-core'

import { nowMs } from './helpers'

// Inserts are mirrored into user_portfolio_history_latest by a trigger in a
// custom migration (Postgres update_user_portfolio_history_latest).
export const userPortfolioHistory = sqliteTable(
  'user_portfolio_history',
  {
    id: integer('id').primaryKey(),
    userId: text('user_id').notNull(),
    ts: integer('ts'),
    balance: real('balance'),
    investmentValue: real('investment_value'),
    totalDeposits: real('total_deposits'),
    loanTotal: real('loan_total'),
    // No longer written or read: Betting profit and Total gain are worked
    // out live (shared/member-money). The three profit columns go in a later
    // migration, once a Worker that ignores them serves production (see
    // "Rolling back after a D1 migration" in dev-docs/self-hosting.md).
    profit: real('profit'),
  },
  (t) => [index('user_portfolio_history_user_ts').on(t.userId, t.ts)]
)

export const userPortfolioHistoryLatest = sqliteTable('user_portfolio_history_latest', {
  userId: text('user_id').primaryKey(),
  ts: integer('ts').notNull(),
  balance: real('balance').notNull(),
  investmentValue: real('investment_value').notNull(),
  totalDeposits: real('total_deposits').notNull(),
  loanTotal: real('loan_total'),
  profit: real('profit'),
  lastCalculated: integer('last_calculated').notNull(),
})

// Rows moved out of user_portfolio_history by downsample-portfolio-history.
export const userPortfolioHistoryArchive = sqliteTable('user_portfolio_history_archive', {
  id: integer('id').primaryKey(),
  userId: text('user_id').notNull(),
  ts: integer('ts'),
  balance: real('balance'),
  investmentValue: real('investment_value'),
  totalDeposits: real('total_deposits'),
  loanTotal: real('loan_total'),
  profit: real('profit'),
})

export const portfoliosProcessed = sqliteTable('portfolios_processed', {
  userId: text('user_id').primaryKey(),
  lastProcessed: integer('last_processed').notNull().default(nowMs()),
})

export const creatorPortfolioHistory = sqliteTable(
  'creator_portfolio_history',
  {
    id: integer('id').primaryKey(),
    userId: text('user_id').notNull(),
    ts: integer('ts').notNull().default(nowMs()),
    feesEarned: real('fees_earned').notNull(),
    uniqueBettors: integer('unique_bettors').notNull(),
    views: integer('views').notNull(),
    volume: real('volume').notNull(),
  },
  (t) => [index('creator_portfolio_history_user_ts').on(t.userId, t.ts)]
)
