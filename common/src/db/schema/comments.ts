import { sql } from 'drizzle-orm'
import {
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
} from 'drizzle-orm/sqlite-core'

import type { ContractComment } from 'common/comment'
import { fromData, nowMs, randomHexId } from './helpers'

// Market comments. The whole comment lives in `data`; the generated columns
// replace the Postgres comment_populate_cols trigger. likes and dislikes are
// counters written directly.
export const contractComments = sqliteTable(
  'contract_comments',
  {
    contractId: text('contract_id').notNull(),
    commentId: text('comment_id').notNull(),
    data: text('data', { mode: 'json' }).$type<ContractComment>().notNull(),
    userId: text('user_id')
      .notNull()
      .generatedAlwaysAs(fromData('userId'), { mode: 'virtual' }),
    createdTime: integer('created_time')
      .notNull()
      .generatedAlwaysAs(fromData('createdTime'), { mode: 'virtual' }),
    visibility: text('visibility')
      .$type<'public' | 'unlisted'>()
      .generatedAlwaysAs(fromData('visibility'), { mode: 'virtual' }),
    likes: integer('likes').notNull().default(0),
    dislikes: integer('dislikes').default(0),
  },
  (t) => [
    primaryKey({ columns: [t.contractId, t.commentId] }),
    index('contract_comments_id').on(t.commentId),
    index('contract_comments_contract_id_created_time_idx').on(
      t.contractId,
      t.createdTime
    ),
    index('contract_comments_created_time_idx').on(t.createdTime),
    index('contract_comments_listed_created_time_idx')
      .on(t.createdTime)
      .where(sql`visibility = 'public'`),
    index('contracts_comments_user_id').on(t.userId, t.createdTime),
    index('contract_replies').on(
      sql`(data ->> 'replyToCommentId')`,
      t.contractId,
      t.createdTime
    ),
  ]
)

export const contractCommentEdits = sqliteTable(
  'contract_comment_edits',
  {
    id: integer('id').primaryKey(),
    contractId: text('contract_id').notNull(),
    commentId: text('comment_id').notNull(),
    editorId: text('editor_id').notNull(),
    data: text('data', { mode: 'json' }).$type<ContractComment>().notNull(),
    createdTime: integer('created_time').notNull().default(nowMs()),
  },
  (t) => [index('comment_edits_comment_id_idx').on(t.commentId)]
)

// Likes and dislikes on comments and markets.
export const userReactions = sqliteTable(
  'user_reactions',
  {
    userId: text('user_id').notNull(),
    reactionId: text('reaction_id').notNull().default(randomHexId(9)),
    contentId: text('content_id').notNull(),
    contentType: text('content_type').notNull(),
    contentOwnerId: text('content_owner_id').notNull(),
    reactionType: text('reaction_type').notNull().default('like'),
    createdTime: integer('created_time').notNull().default(nowMs()),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.reactionId] }),
    index('user_reactions_content_id_raw').on(t.contentId),
  ]
)
