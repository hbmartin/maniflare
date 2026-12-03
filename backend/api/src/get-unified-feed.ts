import { JSONContent } from '@tiptap/core'
import { keyBy, mapValues, uniq, uniqBy } from 'lodash'

import { APIHandler } from 'api/helpers/endpoint'
import { CommentWithTotalReplies } from 'common/comment'
import { convertBet } from 'common/supabase/bets'
import { convertContract } from 'common/supabase/contracts'
import { PrivateUser } from 'common/user'
import { filterDefined } from 'common/util/array'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { contractColumnsToSelect, log } from 'shared/utils'
import { fetchFeed } from './get-feed'

export const getUnifiedFeed: APIHandler<'get-unified-feed'> = async (props) => {
  const {
    userId,
    feedLimit,
    feedOffset,
    activityLimit,
    activityOffset,
    ignoreContractIds,
    blockedUserIds: propsBlockedUserIds,
    blockedGroupSlugs = [],
    blockedContractIds: propsBlockedContractIds = [],
    minBetAmount = 100,
  } = props

  const pg = createSupabaseDirectClient()
  const startTime = Date.now()

  // Get private user data for blocking
  const privateUser = userId
    ? (await pg.oneOrNone(
        `select data from private_users where id = $1`,
        [userId],
        (r) => r?.data as PrivateUser | undefined
      )) ?? undefined
    : undefined

  const blockedUserIds = propsBlockedUserIds ?? []
  const blockedContractIds = [
    ...propsBlockedContractIds,
    ...(ignoreContractIds ?? []),
  ]

  const [feedResult, activityResult] = await Promise.all([
    fetchFeed(
      pg,
      feedLimit,
      feedOffset,
      ignoreContractIds,
      userId,
      privateUser
    ),
    fetchSiteActivity(
      pg,
      activityLimit,
      activityOffset,
      blockedUserIds,
      blockedGroupSlugs,
      blockedContractIds,
      minBetAmount
    ),
  ])

  log('unified feed queries completed in (s):', (Date.now() - startTime) / 1000)

  return {
    ...feedResult,
    activityBets: activityResult.bets,
    activityComments: activityResult.comments,
    activityNewContracts: activityResult.newContracts,
    activityRelatedContracts: activityResult.relatedContracts,
  }
}

// Site activity (simplified version focusing on performance)
async function fetchSiteActivity(
  pg: ReturnType<typeof createSupabaseDirectClient>,
  limit: number,
  offset: number,
  blockedUserIds: string[],
  blockedGroupSlugs: string[],
  blockedContractIds: string[],
  minBetAmount: number
) {
  const normalizedMinBetAmount = Number.isFinite(minBetAmount)
    ? Math.max(0, minBetAmount)
    : 100

  let blockedTopicIds: string[] = []
  if (blockedGroupSlugs.length > 0) {
    const blockedTopics = await pg.manyOrNone(
      `select id from groups where slug = ANY($1)`,
      [blockedGroupSlugs]
    )
    blockedTopicIds = blockedTopics.map((t) => t.id)
  }

  // Single combined query for bets, comments, and new contracts.
  const multiQuery = `
    -- Recent bets
    SELECT distinct on (cb.created_time) cb.*
    FROM contract_bets cb
    WHERE abs(cb.amount) >= $1
      AND cb.user_id != ALL($2)
      AND cb.contract_id != ALL($3)
      AND not cb.is_api
      AND NOT cb.is_redemption
    ORDER BY cb.created_time DESC
    LIMIT $4 OFFSET $5;

    -- Recent comments
    SELECT distinct on (cc.created_time)
      cc.contract_id,
      cc.comment_id,
      cc.data,
      cc2.data as reply_to_data
    FROM contract_comments cc
    LEFT JOIN contract_comments cc2 ON cc2.comment_id = cc.data->>'replyToCommentId'
    WHERE cc.user_id != ALL($2)
      AND cc.contract_id != ALL($3)
      AND cc.visibility = 'public'
    ORDER BY cc.created_time DESC
    LIMIT $4 OFFSET $5;

    -- New contracts
    SELECT distinct on (c.created_time) c.*
    FROM contracts c
    WHERE c.creator_id != ALL($2)
      AND c.id != ALL($3)
      AND is_valid_contract(c)
      AND c.deleted = false
      ${
        blockedTopicIds.length > 0
          ? `AND NOT EXISTS (
        SELECT 1 FROM group_contracts gc2
        WHERE gc2.contract_id = c.id AND gc2.group_id = ANY($6)
      )`
          : ''
      }
    ORDER BY c.created_time DESC
    LIMIT $4 OFFSET $5;
  `

  const results = await pg.multi(multiQuery, [
    normalizedMinBetAmount,
    blockedUserIds,
    blockedContractIds,
    limit,
    offset,
    blockedTopicIds,
  ])

  const recentBets = results[0] || []
  const recentCommentRecords = (results[1] || []) as {
    contract_id: string
    comment_id: string
    data: CommentWithTotalReplies
    reply_to_data?: CommentWithTotalReplies
  }[]
  const newContracts = results[2] || []

  // Filter and process comments
  const baseCommentData = recentCommentRecords
    // Neither a hidden nor a deleted comment, nor a reply to one.
    .filter(
      (rc) =>
        !rc.reply_to_data?.hidden &&
        !rc.data.hidden &&
        !rc.reply_to_data?.deleted &&
        !rc.data.deleted
    )
    .filter(
      (rc) =>
        !hasContentWithText(rc.data.content, [
          '"label":"mods"',
          'please resolve',
          'resolve please',
        ]) && !rc.data.isApi
    )
    .flatMap((rc) => filterDefined([rc.reply_to_data, rc.data]))
  const initialUniqueComments = uniqBy(baseCommentData, 'id')

  // Get parent comment IDs for reply counts
  const parentCommentIds = uniq(
    filterDefined(recentCommentRecords.map((rc) => rc.reply_to_data?.id))
  )

  const contractIds = uniq([
    ...recentBets.map((b) => b.contract_id),
    ...initialUniqueComments.map((c) => c.contractId),
    ...newContracts.map((c) => c.id),
  ])

  // Parallel fetch for reply counts and contracts
  const [replyCountsResult, contractsResult] = await Promise.all([
    parentCommentIds.length > 0
      ? pg.manyOrNone<{ parent_id: string; total_replies: number }>(
          `SELECT data->>'replyToCommentId' as parent_id, COUNT(*) as total_replies
           FROM contract_comments
           WHERE data->>'replyToCommentId' = ANY($1)
           GROUP BY parent_id`,
          [parentCommentIds]
        )
      : Promise.resolve([]),
    contractIds.length > 0
      ? pg.map(
          `select ${contractColumnsToSelect} from contracts where id in ($1:list)
           and (resolution is null or resolution != 'CANCEL')
           and visibility = 'public'
           and deleted = false
           and (close_time is null or close_time > now() - interval '1 hour')`,
          [contractIds],
          convertContract
        )
      : Promise.resolve([]),
  ])

  const replyCounts = mapValues(
    keyBy(replyCountsResult, 'parent_id'),
    (c) => c.total_replies
  )

  const commentsWithReplyCounts = initialUniqueComments.map((comment) => {
    if (!comment.replyToCommentId) {
      return { ...comment, totalReplies: replyCounts[comment.id] ?? 0 }
    }
    return comment
  })

  return {
    bets: recentBets
      .map(convertBet)
      .filter((b) => contractsResult.some((c) => c.id === b.contractId)),
    comments: commentsWithReplyCounts.filter((c) =>
      contractsResult.some((con) => con.id === c.contractId)
    ),
    newContracts: filterDefined(newContracts.map(convertContract)),
    relatedContracts: filterDefined(contractsResult),
  }
}

function hasContentWithText(
  content: JSONContent | undefined,
  texts: string[]
): boolean {
  const contentStr = JSON.stringify(content ?? {})
  return texts.some((text) =>
    contentStr.toLowerCase().includes(text.toLowerCase())
  )
}
