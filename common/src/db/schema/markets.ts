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

import type { Contract } from 'common/contract'
import type { MarketDraft } from 'common/drafts'
import type { LiquidityProvision } from 'common/liquidity-provision'
import { fromData, fromDataOr, nowMs, randomHexId } from './helpers'

// Market rows. The whole Contract lives in `data`; the generated columns
// replace the Postgres contract_populate_cols trigger, and the plain columns
// are written directly (scores, counters).
export const contracts = sqliteTable(
  'contracts',
  {
    id: text('id').primaryKey(),
    data: text('data', { mode: 'json' }).$type<Contract>().notNull(),

    slug: text('slug').generatedAlwaysAs(fromData('slug'), {
      mode: 'virtual',
    }),
    question: text('question').generatedAlwaysAs(fromData('question'), {
      mode: 'virtual',
    }),
    creatorId: text('creator_id').generatedAlwaysAs(fromData('creatorId'), {
      mode: 'virtual',
    }),
    visibility: text('visibility')
      .$type<'public' | 'unlisted'>()
      .generatedAlwaysAs(fromData('visibility'), { mode: 'virtual' }),
    mechanism: text('mechanism').generatedAlwaysAs(fromData('mechanism'), {
      mode: 'virtual',
    }),
    outcomeType: text('outcome_type').generatedAlwaysAs(fromData('outcomeType'), {
      mode: 'virtual',
    }),
    uniqueBettorCount: integer('unique_bettor_count')
      .notNull()
      .generatedAlwaysAs(fromDataOr('uniqueBettorCount', 0), {
        mode: 'virtual',
      }),
    createdTime: integer('created_time').generatedAlwaysAs(fromData('createdTime'), {
      mode: 'virtual',
    }),
    closeTime: integer('close_time').generatedAlwaysAs(fromData('closeTime'), {
      mode: 'virtual',
    }),
    resolutionTime: integer('resolution_time').generatedAlwaysAs(fromData('resolutionTime'), {
      mode: 'virtual',
    }),
    resolutionProbability: real('resolution_probability').generatedAlwaysAs(
      fromData('resolutionProbability'),
      { mode: 'virtual' }
    ),
    resolution: text('resolution').generatedAlwaysAs(fromData('resolution'), {
      mode: 'virtual',
    }),
    deleted: integer('deleted', { mode: 'boolean' }).generatedAlwaysAs(fromDataOr('deleted', 0), {
      mode: 'virtual',
    }),
    // json_extract returns the array as JSON text.
    groupSlugs: text('group_slugs', { mode: 'json' })
      .$type<string[]>()
      .generatedAlwaysAs(fromData('groupSlugs'), { mode: 'virtual' }),
    lastUpdatedTime: integer('last_updated_time').generatedAlwaysAs(fromData('lastUpdatedTime'), {
      mode: 'virtual',
    }),
    lastBetTime: integer('last_bet_time').generatedAlwaysAs(fromData('lastBetTime'), {
      mode: 'virtual',
    }),
    lastCommentTime: integer('last_comment_time').generatedAlwaysAs(fromData('lastCommentTime'), {
      mode: 'virtual',
    }),

    importanceScore: real('importance_score').notNull().default(0),
    freshnessScore: real('freshness_score').notNull().default(0),
    dailyScore: real('daily_score').notNull().default(0),
    homePageScoreAdjustment: real('home_page_score_adjustment'),
    homePageScoreAdjustmentExpiresAt: integer('home_page_score_adjustment_expires_at'),
    viewCount: integer('view_count').notNull().default(0),
    // The market's revision: advanced by each write in the write coordinator
    // that a page hears of, and carried by its broadcasts, so a page can tell
    // which of them a read of the market already holds.
    revision: integer('revision').notNull().default(0),
  },
  (t) => [
    index('contracts_slug').on(t.slug),
    index('contracts_creator_id').on(t.creatorId, t.createdTime),
    index('contracts_created_time').on(t.createdTime),
    index('contracts_close_time').on(t.closeTime),
    index('contracts_resolution_time').on(t.resolutionTime),
    index('contracts_last_bet_time').on(t.lastBetTime),
    index('contracts_last_comment_time').on(t.lastCommentTime),
    index('contracts_last_updated_time').on(t.lastUpdatedTime),
    index('contracts_importance_score').on(t.importanceScore),
    index('contracts_freshness_score').on(t.freshnessScore),
    index('contracts_outcome_type').on(t.outcomeType),
    index('contracts_visibility').on(t.visibility),
    // Open, listed Markets by creation, as isValidContractSql asks for them
    // (a deleted Market is always resolved).
    index('contracts_feed_created')
      .on(t.createdTime)
      .where(sql`resolution_time is null and visibility = 'public'`),
  ]
)

export const answers = sqliteTable(
  'answers',
  {
    id: text('id').primaryKey().default(randomHexId(9)),
    contractId: text('contract_id'),
    userId: text('user_id'),
    // `index` is an SQLite keyword: raw SQL must quote it ("index").
    index: integer('index'),
    text: text('text'),
    shortText: text('short_text'),
    color: text('color'),
    imageUrl: text('image_url'),
    createdTime: integer('created_time').default(nowMs()),
    isOther: integer('is_other', { mode: 'boolean' }).notNull().default(false),
    poolYes: real('pool_yes'),
    poolNo: real('pool_no'),
    p: real('p').notNull().default(0.5),
    prob: real('prob'),
    probChangeDay: real('prob_change_day').default(0),
    probChangeWeek: real('prob_change_week').default(0),
    probChangeMonth: real('prob_change_month').default(0),
    totalLiquidity: real('total_liquidity').default(0),
    subsidyPool: real('subsidy_pool').default(0),
    volume: real('volume').default(0),
    midpoint: real('midpoint'),
    resolution: text('resolution'),
    resolutionProbability: real('resolution_probability'),
    resolutionTime: integer('resolution_time'),
    resolverId: text('resolver_id'),
    // Advances each time the answer is resolved or unresolved, so a page can
    // tell which of two reads of the answer is newer, even when both were
    // recorded in the same millisecond or one shows it open.
    resolutionRevision: integer('resolution_revision').notNull().default(0),
  },
  (t) => [index('answer_contract_id').on(t.contractId)]
)

// Markets whose answers changed since denormalize-answers last copied them
// onto the market for lists. Triggers on answers keep it
// (migrations/0033_answers_copy_queue_failures.sql), so every write counts,
// whoever makes it and whether or not it advances the market revision.
// `writes` counts them: the job takes a market off only if none came after
// its read. `failures` counts the job's runs in a row that couldn't write
// its copy: the job takes the markets that fail least first.
export const answersCopyQueue = sqliteTable('answers_copy_queue', {
  contractId: text('contract_id').primaryKey(),
  writes: integer('writes').notNull().default(1),
  failures: integer('failures').notNull().default(0),
})

export const contractEdits = sqliteTable(
  'contract_edits',
  {
    id: integer('id').primaryKey(),
    contractId: text('contract_id').notNull(),
    editorId: text('editor_id').notNull(),
    data: text('data', { mode: 'json' }).$type<Contract>().notNull(),
    updatedKeys: text('updated_keys', { mode: 'json' }).$type<string[]>(),
    idempotencyKey: text('idempotency_key'),
    createdTime: integer('created_time').notNull().default(nowMs()),
  },
  (t) => [
    index('contract_edits_contract_id_idx').on(t.contractId),
    // New in the port: lets a resolution's edit insert abort its D1 batch
    // when the same resolution was already recorded.
    uniqueIndex('contract_edits_idempotency_key')
      .on(t.contractId, t.idempotencyKey)
      .where(sql`idempotency_key is not null`),
  ]
)

export const contractFollows = sqliteTable(
  'contract_follows',
  {
    contractId: text('contract_id').notNull(),
    followId: text('follow_id').notNull(),
    createdTime: integer('created_time').notNull().default(nowMs()),
  },
  (t) => [
    primaryKey({ columns: [t.contractId, t.followId] }),
    index('contract_follows_idx').on(t.followId),
  ]
)

export const contractLiquidity = sqliteTable(
  'contract_liquidity',
  {
    contractId: text('contract_id').notNull(),
    liquidityId: text('liquidity_id').notNull(),
    data: text('data', { mode: 'json' }).$type<LiquidityProvision>().notNull(),
    userId: text('user_id').notNull().generatedAlwaysAs(fromData('userId'), { mode: 'virtual' }),
    createdTime: integer('created_time').generatedAlwaysAs(fromData('createdTime'), {
      mode: 'virtual',
    }),
  },
  (t) => [
    primaryKey({ columns: [t.contractId, t.liquidityId] }),
    index('contract_liquidity_user_id').on(t.userId, t.createdTime),
  ]
)

export const marketLinks = sqliteTable(
  'market_links',
  {
    childContractId: text('child_contract_id').primaryKey(),
    parentContractId: text('parent_contract_id').notNull(),
    relation: text('relation').$type<'line' | 'prop' | 'related'>().notNull().default('related'),
    createdBy: text('created_by').notNull(),
    createdTime: integer('created_time').notNull().default(nowMs()),
  },
  (t) => [
    index('market_links_parent').on(t.parentContractId),
    check('market_links_relation_check', sql`relation in ('line', 'prop', 'related')`),
    check('market_links_not_self_check', sql`child_contract_id <> parent_contract_id`),
  ]
)

export const marketDrafts = sqliteTable(
  'market_drafts',
  {
    id: integer('id').primaryKey(),
    userId: text('user_id').notNull(),
    data: text('data', { mode: 'json' }).$type<MarketDraft['data']>().notNull(),
    createdAt: integer('created_at').default(nowMs()),
    updatedAt: integer('updated_at').default(nowMs()),
  },
  (t) => [index('market_drafts_user_id_idx').on(t.userId)]
)

export const chartAnnotations = sqliteTable(
  'chart_annotations',
  {
    id: integer('id').primaryKey(),
    contractId: text('contract_id').notNull(),
    answerId: text('answer_id'),
    commentId: text('comment_id'),
    eventTime: integer('event_time').notNull(),
    text: text('text'),
    externalUrl: text('external_url'),
    thumbnailUrl: text('thumbnail_url'),
    probChange: real('prob_change'),
    creatorId: text('creator_id').notNull(),
    creatorName: text('creator_name').notNull(),
    creatorUsername: text('creator_username').notNull(),
    creatorAvatarUrl: text('creator_avatar_url').notNull(),
    userId: text('user_id'),
    upVotes: integer('up_votes').notNull().default(0),
    downVotes: integer('down_votes').notNull().default(0),
    createdTime: integer('created_time').notNull().default(nowMs()),
  },
  (t) => [
    index('contract_annotations_event_time').on(t.contractId, t.eventTime),
    check('chart_annotations_prob_change_check', sql`prob_change >= -1 and prob_change <= 1`),
  ]
)

// Poll votes.
export const votes = sqliteTable(
  'votes',
  {
    id: text('id').notNull(),
    contractId: text('contract_id').notNull(),
    userId: text('user_id').notNull(),
    // Ranked-choice polls: 1 = first choice. Null for other polls.
    rank: integer('rank'),
    createdTime: integer('created_time').notNull().default(nowMs()),
  },
  (t) => [primaryKey({ columns: [t.id, t.contractId, t.userId] })]
)

// Reviews of a market's creator (vendor), one per reviewer per market.
export const reviews = sqliteTable(
  'reviews',
  {
    reviewerId: text('reviewer_id').notNull(),
    marketId: text('market_id').notNull(),
    vendorId: text('vendor_id').notNull(),
    rating: real('rating').notNull(),
    content: text('content', { mode: 'json' }).$type<string>(),
    createdTime: integer('created_time').notNull().default(nowMs()),
  },
  (t) => [primaryKey({ columns: [t.reviewerId, t.marketId] })]
)

export const userContractViews = sqliteTable(
  'user_contract_views',
  {
    id: integer('id').primaryKey(),
    userId: text('user_id'),
    contractId: text('contract_id').notNull(),
    pageViews: integer('page_views').notNull().default(0),
    cardViews: integer('card_views').notNull().default(0),
    promotedViews: integer('promoted_views').notNull().default(0),
    lastPageViewTs: integer('last_page_view_ts'),
    lastCardViewTs: integer('last_card_view_ts'),
    lastPromotedViewTs: integer('last_promoted_view_ts'),
  },
  (t) => [
    uniqueIndex('user_contract_views_user_id').on(t.userId, t.contractId),
    index('user_contract_views_contract_id').on(t.contractId, t.userId),
    check(
      'user_contract_views_counts_check',
      sql`page_views >= 0 and card_views >= 0 and promoted_views >= 0 and promoted_views + card_views + page_views > 0`
    ),
    check(
      'user_contract_views_ts_check',
      sql`last_page_view_ts is not null or last_card_view_ts is not null or last_promoted_view_ts is not null`
    ),
  ]
)

// Share events; the daily sharing quest counts them.
export const userContractInteractions = sqliteTable(
  'user_contract_interactions',
  {
    id: integer('id').primaryKey(),
    userId: text('user_id').notNull(),
    contractId: text('contract_id').notNull(),
    name: text('name').notNull(),
    betGroupId: text('bet_group_id'),
    betId: text('bet_id'),
    commentId: text('comment_id'),
    createdTime: integer('created_time').notNull().default(nowMs()),
  },
  (t) => [
    index('user_contract_interactions_name_contract_id_user_id').on(t.name, t.contractId, t.userId),
    index('user_contract_interactions_user_id_created_time').on(t.userId, t.createdTime),
  ]
)
