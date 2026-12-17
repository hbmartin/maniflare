import { index, integer, real, sqliteTable, text } from 'drizzle-orm/sqlite-core'

import type { AnyTxnCategory, SourceType, Txn } from 'common/txn'
import { nowMs, randomHexId } from './helpers'

// Mana movements. Unlike the other JSON-blob tables, the columns are the
// record here; `data` holds only the description and the extra data.
export const txns = sqliteTable(
  'txns',
  {
    id: text('id').primaryKey().default(randomHexId(6)),
    createdTime: integer('created_time').notNull().default(nowMs()),
    fromId: text('from_id').notNull(),
    fromType: text('from_type').$type<SourceType>().notNull(),
    toId: text('to_id').notNull(),
    toType: text('to_type').$type<SourceType>().notNull(),
    amount: real('amount').notNull(),
    category: text('category').$type<AnyTxnCategory>().notNull(),
    data: text('data', { mode: 'json' })
      .$type<{ data?: Txn['data']; description?: string }>()
      .notNull(),
  },
  (t) => [
    index('txns_category_to_id_from_id').on(t.category, t.toId, t.fromId),
    index('txns_from_created_time').on(t.fromId, t.createdTime),
    index('txns_to_created_time').on(t.toId, t.createdTime),
    // Admin → Transactions, unfiltered: newest first, without sorting them all.
    index('txns_created_time').on(t.createdTime),
  ]
)
