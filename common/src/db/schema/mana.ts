import { sql } from 'drizzle-orm'
import {
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core'

import { nowMs, randomHexId } from './helpers'

// The id is the claim slug, a bearer secret, hence the longer default.
export const manalinks = sqliteTable(
  'manalinks',
  {
    id: text('id').primaryKey().default(randomHexId(12)),
    creatorId: text('creator_id').notNull(),
    amount: real('amount').notNull(),
    maxUses: real('max_uses'),
    message: text('message'),
    expiresTime: integer('expires_time'),
    createdTime: integer('created_time').default(nowMs()),
  },
  (t) => [index('manalinks_creator_id').on(t.creatorId)]
)

export const manalinkClaims = sqliteTable(
  'manalink_claims',
  {
    manalinkId: text('manalink_id').notNull(),
    txnId: text('txn_id').notNull(),
  },
  (t) => [primaryKey({ columns: [t.manalinkId, t.txnId] })]
)

export const userContractLoans = sqliteTable(
  'user_contract_loans',
  {
    id: integer('id').primaryKey(),
    userId: text('user_id').notNull(),
    contractId: text('contract_id').notNull(),
    answerId: text('answer_id'),
    // coalesce(answer_id, '') for the unique index below; drizzle-kit can't
    // emit an index on that expression, so it is a generated column.
    answerKey: text('answer_key').generatedAlwaysAs(
      sql`coalesce(answer_id, '')`,
      {
        mode: 'virtual',
      }
    ),
    loanDayIntegral: real('loan_day_integral').notNull().default(0),
    lastLoanUpdateTime: integer('last_loan_update_time').notNull(),
  },
  (t) => [
    // Matches the upsert target
    // on conflict (user_id, contract_id, answer_key)
    uniqueIndex('unique_user_contract_answer_loan').on(
      t.userId,
      t.contractId,
      t.answerKey
    ),
    index('user_contract_loans_contract').on(t.contractId),
  ]
)
