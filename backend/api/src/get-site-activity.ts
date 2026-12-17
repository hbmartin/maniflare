import { convertBet, convertContract } from 'common/db/convert'
import type { Row } from 'common/db/types'
import { APIHandler } from 'api/helpers/endpoint'
import { CommentWithTotalReplies } from 'common/comment'
import { filterDefined } from 'common/util/array'
import { keyBy, mapValues, omit, uniq, uniqBy } from 'lodash'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { contractColumnsToSelect } from 'shared/utils'
import { isValidContractSql } from 'shared/supabase/contracts'
// todo: personalization based on followed users & topics
// TODO: maybe run comments by gemini to make sure they're interesting
export const getSiteActivity: APIHandler<'get-site-activity'> = async (props) => {
  const {
    limit,
    offset = 0,
    blockedGroupSlugs = [],
    blockedContractIds = [],
    types = ['bets', 'comments', 'markets', 'limit-orders'],
    minBetAmount,
    onlyFollowedTopics = false,
    onlyFollowedContracts = false,
    onlyFollowedUsers = false,
    userId,
    topicIds,
    withActivityCursor,
    activityAfter,
  } = props
  const pg = createSupabaseDirectClient()

  let blockedTopicIds = []
  if (blockedGroupSlugs.length > 0) {
    const blockedTopics = await pg.manyOrNone(`select id from groups where slug in ($1:list)`, [
      blockedGroupSlugs,
    ])
    blockedTopicIds = blockedTopics.map((t) => t.id)
  }

  const blockedUserIds = [
    'FDWTsTHFytZz96xmcKzf7S5asYL2', // yunabot (does a lot of manual trades)
    ...(props.blockedUserIds ?? []),
  ]

  const hasTopicFilter = !!topicIds?.length
  const emptyReturn = {
    hasMore: false,
    bets: [],
    comments: [],
    newContracts: [],
    relatedContracts: [],
    resolvedContracts: [],
    answerTexts: {},
    ...(withActivityCursor && { activityCursor: '0:0:0:0:0:0' }),
    ...(activityAfter && { activityUpdate: { keys: [], hasMore: false } }),
  }
  // Get followed topic IDs if user wants to filter by followed topics
  let followedTopicIds: string[] = []
  if (onlyFollowedTopics && userId) {
    const followedTopics = await pg.manyOrNone(
      `select group_id from group_members where member_id = $1`,
      [userId]
    )
    followedTopicIds = followedTopics.map((t) => t.group_id)
    if (followedTopicIds.length === 0) {
      return emptyReturn
    }
  }

  // Get followed contract IDs if user wants to filter by followed contracts
  let followedContractIds: string[] = []
  if (onlyFollowedContracts && userId) {
    const followedContracts = await pg.manyOrNone(
      `select contract_id from contract_follows where follow_id = $1`,
      [userId]
    )
    followedContractIds = followedContracts.map((c) => c.contract_id)
    if (followedContractIds.length === 0) {
      return emptyReturn
    }
  }

  // Get followed user IDs if user wants to filter by followed users
  let followedUserIds: string[] = []
  if (onlyFollowedUsers && userId) {
    const followedUsers = await pg.manyOrNone(
      `select follow_id from user_follows where user_id = $1`,
      [userId]
    )
    followedUserIds = followedUsers.map((u) => u.follow_id)
    if (followedUserIds.length === 0) {
      return emptyReturn
    }
  }

  // The filters on a row's market and author. The topic and follow filters
  // are `exists` tests, so a market in several topics appears once. Every
  // exclusion is here, before the limit: one applied to the rows a stream
  // read would leave it short, though older activity would have filled it.
  // `onMarket` is for a row on a market (a bet or a comment), which shows
  // only while that market is listed and not cancelled.
  const filters = (contractCol: string, userCol: string, onMarket = false) =>
    [
      `${userCol} not in ($1:list)`,
      `${contractCol} not in ($2:list)`,
      blockedTopicIds.length > 0 &&
        `not exists (select 1 from group_contracts gb
          where gb.contract_id = ${contractCol} and gb.group_id in ($5:list))`,
      onMarket &&
        `exists (select 1 from contracts fc
          where fc.id = ${contractCol} and fc.visibility = 'public'
            and (fc.resolution is null or fc.resolution != 'CANCEL'))`,
      hasTopicFilter &&
        `exists (select 1 from group_contracts gc
          where gc.contract_id = ${contractCol} and gc.group_id in ($6:list))`,
      followedTopicIds.length > 0 &&
        `exists (select 1 from group_contracts gct
          where gct.contract_id = ${contractCol} and gct.group_id in ($8:list))`,
      followedContractIds.length > 0 && `${contractCol} in ($9:list)`,
      followedUserIds.length > 0 && `${userCol} in ($10:list)`,
    ]
      .filter(Boolean)
      .join('\n AND ')

  const betsEnd = `
    AND coalesce(cb.is_api, 0) = 0
    AND coalesce(cb.is_redemption, 0) = 0
    AND ${filters('cb.contract_id', 'cb.user_id', true)}
    ORDER BY cb.created_time DESC, cb.rowid DESC
    LIMIT $3 OFFSET $4;
  `

  const betColumns = `cb.*, cb.rowid as activity_rowid, cb.created_time as activity_time,
    'bet-' || cb.bet_id as activity_key`
  // Build queries
  const recentBetsQuery = types.includes('bets')
    ? `SELECT ${betColumns} FROM contract_bets cb
       WHERE abs(cb.amount) >= $7
       ${betsEnd}`
    : 'select null where false;'

  const limitOrdersQuery = types.includes('limit-orders')
    ? `SELECT ${betColumns} FROM contract_bets cb
       WHERE (cb.data ->> '$.orderAmount') - cb.amount > $7 * 0.9
         AND cb.is_filled = false
         AND cb.is_cancelled = false
        ${betsEnd}`
    : 'select null where false;'

  const recentCommentsQuery = types.includes('comments')
    ? `SELECT
           cc.contract_id,
           cc.comment_id,
           cc.rowid as activity_rowid,
           cc.created_time as activity_time,
           'comment-' || cc.comment_id as activity_key,
           cc.data,
           cc2.data as reply_to_data
       FROM contract_comments cc
       LEFT JOIN contract_comments cc2
         ON cc2.comment_id = cc.data ->> '$.replyToCommentId'
       WHERE cc.visibility = 'public'
         AND coalesce(cc.data ->> '$.isApi', 0) = 0
         AND ${commentShown('cc')}
         AND (cc2.comment_id is null or ${commentShown('cc2')})
         AND ${filters('cc.contract_id', 'cc.user_id', true)}
       ORDER BY cc.created_time DESC, cc.rowid DESC
       LIMIT $3 OFFSET $4;`
    : 'select null where false;'

  const newContractsQuery = types.includes('markets')
    ? `SELECT c.*, c.rowid as activity_rowid, c.created_time as activity_time,
         'market-' || c.id as activity_key
       FROM contracts c
       WHERE ${isValidContractSql('c')}
         AND ${filters('c.id', 'c.creator_id')}
       ORDER BY c.created_time DESC, c.rowid DESC
       LIMIT $3 OFFSET $4;`
    : 'select null where false;'

  // Results: listed markets, newest resolution first. A deleted market is
  // resolved too, and isn't one.
  const resultsQuery = types.includes('results')
    ? `SELECT c.*, c.rowid as activity_rowid, c.resolution_time as activity_time,
         'result-' || c.id || '-' || c.resolution_time as activity_key
       FROM contracts c
       WHERE c.resolution_time is not null
         AND c.visibility = 'public'
         AND c.deleted = 0
         AND ${filters('c.id', 'c.creator_id')}
       ORDER BY c.resolution_time DESC, c.rowid DESC
       LIMIT $3 OFFSET $4;`
    : 'select null where false;'

  const multiQuery = `
    ${recentBetsQuery} --0
    ${limitOrdersQuery} --1
    ${recentCommentsQuery} --2
    ${newContractsQuery} --3
    ${resultsQuery} --4
  `

  const results = await pg.multi(multiQuery, [
    blockedUserIds,
    blockedContractIds,
    limit > 0 ? limit + 1 : 0,
    offset,
    blockedTopicIds,
    topicIds,
    minBetAmount ?? 500,
    followedTopicIds,
    followedContractIds,
    followedUserIds, // New parameter $10
  ])

  // Each stream is in descending timestamp/rowid order. New items form a
  // prefix, so its first row beyond the page also tells us if there are more.
  if (activityAfter) {
    return { ...emptyReturn, activityUpdate: activityUpdate(results, limit, activityAfter) }
  }
  const activityCursor = withActivityCursor ? createActivityCursor(results, limit) : undefined

  // Read one extra item per stream, before hiding comments or filtering out
  // closed markets. A short visible page can still have older activity.
  const hasMore = results.some((stream) => stream.length > limit)
  const recentBets = results[0].slice(0, limit)
  const limitOrders = results[1].slice(0, limit)
  // An aliased JSON column comes back as text.
  const recentCommentRecords = (
    results[2].slice(0, limit) as {
      contract_id: string
      comment_id: string
      data: CommentWithTotalReplies
      reply_to_data: string | null
    }[]
  ).map((rc) => ({
    ...rc,
    reply_to_data: rc.reply_to_data
      ? (JSON.parse(rc.reply_to_data) as CommentWithTotalReplies)
      : undefined,
  }))
  const newContracts = results[3].slice(0, limit)
  const resolvedContracts = filterDefined(
    results[4]
      .slice(0, limit)
      .map((row) => convertContract(withoutActivityFields(row as Row<'contracts'> & ActivityRow)))
  )
  // A multiple-choice market resolved to one answer names it by id.
  const chosenAnswerIds = uniq(
    filterDefined(
      resolvedContracts.map((c) =>
        c.resolution && !['YES', 'NO', 'MKT', 'CANCEL'].includes(c.resolution)
          ? c.resolution
          : undefined
      )
    )
  )

  const parentCommentIds = uniq(
    filterDefined(recentCommentRecords.map((rc) => rc.reply_to_data?.id))
  )

  // The query left out hidden, API and noisy comments, and their replies.
  const baseCommentData = recentCommentRecords.flatMap((rc) =>
    filterDefined([rc.reply_to_data, rc.data])
  )
  const initialUniqueComments = uniqBy(baseCommentData, 'id')

  const contractIds = uniq([
    ...recentBets.map((b) => b.contract_id),
    ...limitOrders.map((b) => b.contract_id),
    ...initialUniqueComments.map((c) => c.contractId),
    ...newContracts.map((c) => c.id), // Include newly created contracts
  ])

  // Parallel fetching of reply counts, related contracts and answer texts
  const [replyCountsResult, contractsResult, answerRows] = await Promise.all([
    parentCommentIds.length > 0
      ? pg.manyOrNone<{ parent_id: string; total_replies: number }>(
          `SELECT data->>'replyToCommentId' as parent_id, COUNT(*) as total_replies
           FROM contract_comments
           WHERE data ->> '$.replyToCommentId' in ($1:list)
           GROUP BY parent_id;`,
          [parentCommentIds]
        )
      : Promise.resolve([]), // Resolve empty array if no parent IDs
    contractIds.length > 0
      ? pg.map(
          // Closed and resolved markets too: their comments are still news.
          `select ${contractColumnsToSelect} from contracts where id in ($1:list)
          and (resolution is null or resolution != 'CANCEL')
          and visibility = 'public'`,
          [contractIds],
          convertContract
        )
      : Promise.resolve([]), // Resolve empty array if no contract IDs
    chosenAnswerIds.length > 0
      ? pg.manyOrNone<{ id: string; text: string | null }>(
          `select id, text from answers where id in ($1:list)`,
          [chosenAnswerIds]
        )
      : Promise.resolve([]),
  ])

  const replyCounts = mapValues(keyBy(replyCountsResult, 'parent_id'), (c) => c.total_replies)

  const commentsWithReplyCounts = initialUniqueComments.map((comment) => {
    if (!comment.replyToCommentId) {
      // It's a parent comment
      return { ...comment, totalReplies: replyCounts[comment.id] ?? 0 }
    }
    return comment
  })

  return {
    hasMore,
    ...(activityCursor && { activityCursor }),
    bets: recentBets
      .concat(limitOrders)
      .map((row) => convertBet(withoutActivityFields(row as Row<'contract_bets'> & ActivityRow)))
      .filter((b) => contractsResult.some((c) => c.id === b.contractId)),
    comments: commentsWithReplyCounts.filter((c) =>
      contractsResult.some((con) => con.id === c.contractId)
    ),
    newContracts: filterDefined(
      newContracts.map((row) =>
        convertContract(withoutActivityFields(row as Row<'contracts'> & ActivityRow))
      )
    ),
    relatedContracts: filterDefined(contractsResult),
    resolvedContracts,
    answerTexts: Object.fromEntries(answerRows.map((a) => [a.id, a.text ?? ''])),
  }
}

type ActivityRow = {
  activity_rowid: number
  activity_time: number
  activity_key: string
}

const withoutActivityFields = <T extends ActivityRow>(row: T) =>
  omit(row, ['activity_rowid', 'activity_time', 'activity_key'])

/** The newest timestamp shown, and each stream's last rowid at that timestamp. */
function createActivityCursor(streams: ActivityRow[][], limit: number) {
  const heads = streams.map((stream) => (limit > 0 ? stream[0] : undefined))
  const time = Math.max(0, ...heads.map((row) => row?.activity_time ?? 0))
  return [time, ...heads.map((row) => (row?.activity_time === time ? row.activity_rowid : 0))].join(
    ':'
  )
}

function activityUpdate(streams: ActivityRow[][], limit: number, cursor: string) {
  const [time, ...rowIds] = cursor.split(':').map(Number)
  const keys = new Set<string>()
  let hasMore = false
  streams.forEach((stream, index) => {
    for (const [position, row] of stream.entries()) {
      if (
        row.activity_time < time ||
        (row.activity_time === time && row.activity_rowid <= rowIds[index])
      )
        break
      if (position === limit) hasMore = true
      else keys.add(row.activity_key)
    }
  })
  return { keys: [...keys], hasMore }
}

// Phrases that make a comment noise in the Club's activity: asks to resolve,
// and pings to the mods.
const NOISE_PHRASES = [
  '@mods',
  'please resolve',
  'resolve please',
  'this can resolve',
  'plz',
  'pls',
  'resolves yes',
  'resolves no',
]

/**
 * SQL for a comment, or the one it replies to, that the activity can show:
 * not hidden and not noise (LIKE ignores ASCII case). The phrases are fixed, with no LIKE wildcards, so they're inlined.
 */
function commentShown(alias: string) {
  return [
    `coalesce(${alias}.data ->> '$.hidden', 0) = 0`,
    ...NOISE_PHRASES.map(
      (phrase) =>
        `coalesce(${alias}.data ->> '$.content', '') not like '%${phrase.replace(/'/g, "''")}%'`
    ),
  ].join(' AND ')
}
