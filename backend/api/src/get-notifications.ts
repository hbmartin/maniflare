import type { APIHandler } from 'api/helpers/endpoint'
import { localDaySql, offsetSegments, supportedTimeZone } from 'api/helpers/local-day'
import {
  DAY_ONLY_GROUP_REASONS,
  UNSEEN_NOTIFICATION_BADGE_LIMIT,
  type Notification,
  type UnseenNotification,
} from 'common/notification'
import { createSupabaseDirectClient, type SupabaseDirectClient } from 'shared/supabase/init'

// A followed market names its creator. Older notices only stored the market.
const creatorId = (data: string, marketCreator: string) =>
  `coalesce(nullif(${data} ->> 'sourceUserId', ''), ${marketCreator})`
// Qualified: inside the subquery, a bare `data` is contracts.data.
const legacyMarketCreator = `(select c.creator_id from contracts c
  where c.id = user_notifications.data ->> 'sourceContractId')`
const unseenCreatorId = creatorId('user_notifications.data', legacyMarketCreator)

export const getNotifications: APIHandler<'get-notifications'> = async (props, auth) => {
  const { limit, after } = props
  const pg = createSupabaseDirectClient()
  // Always return ALL pinned notifications (markedAsRead = false) plus recent regular notifications
  // This ensures pinned notifications are never lost due to pagination limits
  // `data ->> 'markedAsRead'` as the index on (user_id, markedAsRead,
  // createdTime) spells it: a JSON false reads as 0, true as 1, absent as
  // null.
  const query = `
    with recent as (
      select data, data ->> 'createdTime' as created_time
      from user_notifications
      where user_id = $1
      and data ->> 'markedAsRead' = 0

      union all

      select * from (
        select data, data ->> 'createdTime' as created_time
        from user_notifications
        where user_id = $1
        and (data ->> 'markedAsRead') is not 0
        and ($3 is null or data ->> 'createdTime' > $3)
        order by created_time desc
        limit $2
      )
    )
    -- New notifications record the actor directly. Only infer actors from
    -- legacy rows when the source type identifies who acted.
    select recent.data, actor.username as actor_username,
      owner.username as owner_username,
      case when recent.data ->> 'reason' = 'contract_from_followed_user'
        then ${creatorId('recent.data', 'market.creator_id')} end as followed_creator_id,
      (select a.text from answers a where a.id = recent.data -> 'data' ->> 'answerId'
        and a.contract_id = market.id
        and recent.data -> 'data' ->> 'outcome' = 'CANCEL') as cancelled_answer_text
    from recent
    left join contracts market on market.id = recent.data ->> 'sourceContractId'
    left join users owner on owner.id = market.creator_id
    left join users actor on actor.id = coalesce(
      recent.data ->> 'sourceUserId',
      case
        when recent.data ->> 'sourceType' in ('follow', 'mana_payment')
          or recent.data ->> 'reason' in ('invitee_joined', 'liquidity_returned')
          then recent.data ->> 'sourceId'
        when recent.data ->> 'reason' = 'invitation_nominated'
          then recent.data ->> 'data' ->> 'nominatorId'
        when recent.data ->> 'sourceType' in ('quest_reward', 'airdrop')
          or recent.data ->> 'reason' = 'loan_income'
          then $1
        when recent.data ->> 'sourceType' = 'answer' then (
          select user_id from answers where id = recent.data ->> 'sourceId'
        )
        when recent.data ->> 'sourceType' = 'comment' then (
          select user_id from contract_comments
          where contract_id = market.id and comment_id = recent.data ->> 'sourceId'
        )
        when recent.data ->> 'sourceType' in ('comment_like', 'contract_like') then (
          select min(user_id) from user_reactions
          where reaction_id = recent.data ->> 'sourceId' and content_owner_id = $1
            and content_id = case recent.data ->> 'sourceType'
              when 'contract_like' then market.id
              else substr(recent.data ->> 'sourceSlug',
                instr(recent.data ->> 'sourceSlug', '#') + 1)
            end
          having count(*) = 1
        )
        when recent.data ->> 'sourceType' = 'bonus' then (
          select user_id from contract_bets where bet_id = recent.data ->> 'sourceId'
        )
        when recent.data ->> 'sourceType' = 'contract' then
          case recent.data ->> 'sourceUpdateType'
            when 'created' then market.creator_id
            when 'closed' then market.creator_id
          end
      end
    )
    order by recent.created_time desc
  `
  return await pg.map(query, [auth.uid, limit, after ?? null], (row) => {
    const notification: Notification = row.data
    const sourceUserUsername = row.actor_username || notification.sourceUserUsername || ''
    return {
      ...notification,
      ...(row.followed_creator_id && { sourceUserId: row.followed_creator_id }),
      ...(row.cancelled_answer_text &&
        notification.data &&
        !('answerText' in notification.data) && {
          data: { ...notification.data, answerText: row.cancelled_answer_text },
        }),
      sourceUserUsername,
      sourceUserName: sourceUserUsername || (notification.sourceUserName ? 'Unknown user' : ''),
      sourceContractCreatorUsername:
        notification.sourceContractSlug && row.owner_username
          ? row.owner_username
          : notification.sourceContractCreatorUsername,
      sourceSlug: updateReactionPath(notification, row.owner_username),
    }
  })
}

// The User's unseen notices since `seenAfter`, a range of the partial index
// user_notifications_unseen_created.
const unseenCreatedTime = "data ->> 'createdTime'"
const unseenSince = `
  from user_notifications
  where user_id = $(userId) and coalesce(data ->> 'isSeen', 0) = 0
    and ${unseenCreatedTime} > $(seenAfter)
`
// The newest unseen notices, for tabs still running the client that counted
// them itself.
const legacyUnseenLimit = 128

export const getUnseenNotifications: APIHandler<'get-unseen-notifications'> = async (
  props,
  auth
) => {
  const pg = createSupabaseDirectClient()
  const { mode, seenAfter, timeZone } = props
  if (mode !== 'count') return readNewestUnseen(pg, auth.uid, seenAfter)
  return { count: await countUnseenGroups(pg, auth.uid, seenAfter, timeZone) }
}

/**
 * The badge's count: unseen notices grouped as unseenNotificationGroupKey
 * does, by the browser's calendar day, up to one past the limit. The day is
 * worked out in SQL, so one query either stops at the group past the limit or
 * reads the unseen range once, however many notices share a group.
 */
async function countUnseenGroups(
  pg: SupabaseDirectClient,
  userId: string,
  seenAfter: number,
  timeZone: string
) {
  const scope = { userId, seenAfter }
  const zone = supportedTimeZone(timeZone)
  let bounds: { oldest: number; newest: number } | undefined
  let segments = [{ start: seenAfter, offset: 0 }]
  if (zone !== 'UTC') {
    // Two index seeks in one round trip establish the range whose offsets
    // the count needs. A refresh can pick up notices outside that range.
    const boundary = (order: 'asc' | 'desc') =>
      `(select ${unseenCreatedTime} ${unseenSince} order by ${unseenCreatedTime} ${order} limit 1)`
    const { oldest, newest } = await pg.one<{ oldest: number | null; newest: number | null }>(
      `select ${boundary('asc')} as oldest, ${boundary('desc')} as newest`,
      scope
    )
    if (oldest === null || newest === null) return 0
    bounds = { oldest, newest }
    segments = offsetSegments(zone, oldest, newest)
  }
  const day = localDaySql(unseenCreatedTime, segments)
  const range = bounds ? `and ${unseenCreatedTime} between $(oldest) and $(newest)` : ''
  // A day's mana bonuses are one group (isManaBonus), then each day-only
  // reason (new markets each creator), then each market.
  const bonus = `(data ->> 'sourceType' in ('bonus', 'quest_reward')
    or data ->> 'reason' = 'quest_payout')`
  const dayOnly = `(${bonus} or data ->> 'reason' in ($(dayOnly:list)))`
  const groups = await pg.manyOrNone(
    `select distinct ${day.sql} as day,
       case when ${bonus} then 2 when ${dayOnly} then 1 else 0 end as kind,
       case when ${dayOnly} then null else data ->> 'sourceContractId' end as contract_id,
       case when ${dayOnly} then null else data ->> 'sourceTitle' end as title,
       case when ${bonus} then null when ${dayOnly} then data ->> 'reason' end as reason,
       case when ${bonus} then null
         when data ->> 'reason' = 'contract_from_followed_user' then
           coalesce('id:' || ${unseenCreatorId}, 'username:' || nullif(data ->> 'sourceUserUsername', ''))
       end as creator
     ${unseenSince} ${range}
     limit $(limit)`,
    {
      ...scope,
      ...bounds,
      ...day.params,
      dayOnly: DAY_ONLY_GROUP_REASONS,
      limit: UNSEEN_NOTIFICATION_BADGE_LIMIT + 1,
    }
  )
  return groups.length
}

function readNewestUnseen(pg: SupabaseDirectClient, userId: string, seenAfter: number) {
  return pg.map(
    `select notification_id as id,
       data ->> 'createdTime' as created_time,
       data ->> 'reason' as reason,
       data ->> 'sourceType' as source_type,
       data ->> 'sourceContractId' as source_contract_id,
       data ->> 'sourceTitle' as source_title,
       case when data ->> 'reason' = 'contract_from_followed_user' then ${unseenCreatorId}
         else data ->> 'sourceUserId' end as source_user_id,
       data ->> 'sourceUserUsername' as source_user_username
     ${unseenSince}
     order by created_time desc, id desc limit $(limit)`,
    { userId, seenAfter, limit: legacyUnseenLimit },
    (row): UnseenNotification => ({
      id: row.id,
      userId,
      createdTime: row.created_time,
      reason: row.reason,
      sourceType: row.source_type,
      sourceContractId: row.source_contract_id ?? undefined,
      sourceTitle: row.source_title ?? undefined,
      sourceUserId: row.source_user_id ?? undefined,
      sourceUserUsername: row.source_user_username ?? '',
    })
  )
}

function updateReactionPath(notification: Notification, owner: string | null) {
  const { sourceType, sourceSlug } = notification
  if (owner && (sourceType === 'comment_like' || sourceType === 'contract_like'))
    return sourceSlug?.replace(/^\/[^/]+(?=\/)/, `/${owner}`)
  return sourceSlug
}
