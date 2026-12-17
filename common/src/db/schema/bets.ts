import { sql } from 'drizzle-orm'
import { index, integer, real, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core'

import type { Bet } from 'common/bet'
import type { ContractMetric } from 'common/contract-metric'
import { fromData, nowMs, randomHexId } from './helpers'

// Bets and limit orders. The whole Bet lives in `data`; the generated columns
// replace the Postgres contract_bet_populate_cols trigger. contract_id,
// created_time and expires_at are written directly, as in Postgres.
// updated_time is bumped on every update by a trigger in a custom migration.
export const contractBets = sqliteTable(
  'contract_bets',
  {
    betId: text('bet_id').primaryKey().default(randomHexId(9)),
    contractId: text('contract_id').notNull(),
    createdTime: integer('created_time').notNull().default(nowMs()),
    updatedTime: integer('updated_time').notNull().default(nowMs()),
    expiresAt: integer('expires_at'),
    data: text('data', { mode: 'json' }).$type<Bet>().notNull(),

    userId: text('user_id').notNull().generatedAlwaysAs(fromData('userId'), { mode: 'virtual' }),
    answerId: text('answer_id').generatedAlwaysAs(fromData('answerId'), {
      mode: 'virtual',
    }),
    amount: real('amount').generatedAlwaysAs(fromData('amount'), {
      mode: 'virtual',
    }),
    shares: real('shares').generatedAlwaysAs(fromData('shares'), {
      mode: 'virtual',
    }),
    outcome: text('outcome').generatedAlwaysAs(fromData('outcome'), {
      mode: 'virtual',
    }),
    probBefore: real('prob_before').generatedAlwaysAs(fromData('probBefore'), {
      mode: 'virtual',
    }),
    probAfter: real('prob_after').generatedAlwaysAs(fromData('probAfter'), {
      mode: 'virtual',
    }),
    loanAmount: real('loan_amount').generatedAlwaysAs(fromData('loanAmount'), {
      mode: 'virtual',
    }),
    isRedemption: integer('is_redemption', {
      mode: 'boolean',
    }).generatedAlwaysAs(fromData('isRedemption'), { mode: 'virtual' }),
    isApi: integer('is_api', { mode: 'boolean' }).generatedAlwaysAs(fromData('isApi'), {
      mode: 'virtual',
    }),
    isFilled: integer('is_filled', { mode: 'boolean' }).generatedAlwaysAs(fromData('isFilled'), {
      mode: 'virtual',
    }),
    isCancelled: integer('is_cancelled', {
      mode: 'boolean',
    }).generatedAlwaysAs(fromData('isCancelled'), { mode: 'virtual' }),
  },
  (t) => [
    index('contract_bets_created_time').on(t.contractId, t.createdTime),
    index('contract_bets_contract_user_id').on(t.contractId, t.userId, t.createdTime),
    index('contract_bets_contract_limit_orders').on(
      t.contractId,
      t.isFilled,
      t.isCancelled,
      t.isRedemption,
      t.createdTime
    ),
    index('contract_bets_historical_probs').on(t.contractId, t.answerId, t.createdTime),
    index('contract_bets_created_time_only').on(t.createdTime),
    index('contract_bets_user_id_created_time').on(t.userId, t.createdTime),
    index('contract_bets_user_outstanding_limit_orders').on(t.userId, t.isFilled, t.isCancelled),
    // SQLite uses a partial index only when the query repeats its WHERE terms
    // verbatim (`is_filled = false`, not `= 0`).
    index('contract_bets_contract_open_limit_orders')
      .on(t.contractId, t.createdTime)
      .where(sql`is_filled = false and is_cancelled = false`),
    index('contract_bets_expiring_limit_orders')
      .on(t.expiresAt)
      .where(sql`is_filled = false and is_cancelled = false and expires_at is not null`),
    index('contract_bets_comment_replies')
      .on(t.contractId, t.createdTime)
      .where(sql`data ->> 'replyToCommentId' is not null`),
  ]
)

// Per-user, per-market (and per-answer) positions. The plain columns are
// written directly alongside `data` by bulkUpdateContractMetrics.
export const userContractMetrics = sqliteTable(
  'user_contract_metrics',
  {
    id: integer('id').primaryKey(),
    userId: text('user_id').notNull(),
    contractId: text('contract_id').notNull(),
    answerId: text('answer_id'),
    // coalesce(answer_id, '') for the unique index below; drizzle-kit can't
    // emit an index on that expression, so it is a generated column.
    answerKey: text('answer_key').generatedAlwaysAs(sql`coalesce(answer_id, '')`, {
      mode: 'virtual',
    }),
    data: text('data', { mode: 'json' }).$type<ContractMetric>().notNull(),
    hasShares: integer('has_shares', { mode: 'boolean' }),
    hasYesShares: integer('has_yes_shares', { mode: 'boolean' }),
    hasNoShares: integer('has_no_shares', { mode: 'boolean' }),
    totalSharesYes: real('total_shares_yes'),
    totalSharesNo: real('total_shares_no'),
    profit: real('profit'),
    profitAdjustment: real('profit_adjustment'),
    loan: real('loan').notNull().default(0),
    marginLoan: real('margin_loan').notNull().default(0),
  },
  (t) => [
    // Matches the upsert target
    // on conflict (user_id, contract_id, answer_key)
    uniqueIndex('unique_user_contract_answer').on(t.userId, t.contractId, t.answerKey),
    index('contract_metrics_answer_id').on(t.contractId, t.answerId),
    index('user_contract_metrics_contract_profit').on(t.contractId, t.profit),
    index('user_contract_metrics_recent_bets').on(t.userId, sql`(data ->> 'lastBetTime')`),
    // A market row's latest bettors (market-row-details.ts): the expression
    // is spelled as the query spells it, or SQLite won't match it.
    index('user_contract_metrics_latest_bettors').on(
      t.contractId,
      t.answerId,
      sql`(data ->> '$.lastBetTime')`
    ),
  ]
)
