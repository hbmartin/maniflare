import { APIHandler } from 'api/helpers/endpoint'
import { Notification, UnseenNotification } from 'common/notification'
import { createSupabaseDirectClient } from 'shared/supabase/init'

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
      owner.username as owner_username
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

export const getUnseenNotifications: APIHandler<'get-unseen-notifications'> = async (_, auth) => {
  const pg = createSupabaseDirectClient()
  return await pg.map(
    `
      select notification_id as id,
        data ->> 'createdTime' as created_time,
        data ->> 'reason' as reason,
        data ->> 'sourceContractId' as source_contract_id,
        data ->> 'sourceTitle' as source_title
      from user_notifications
      where user_id = $1 and coalesce(data ->> 'isSeen', 0) = 0
    `,
    [auth.uid],
    (row): UnseenNotification => ({
      id: row.id,
      userId: auth.uid,
      createdTime: row.created_time,
      reason: row.reason,
      sourceContractId: row.source_contract_id ?? undefined,
      sourceTitle: row.source_title ?? undefined,
    })
  )
}

function updateReactionPath(notification: Notification, owner: string | null) {
  const { sourceType, sourceSlug } = notification
  if (owner && (sourceType === 'comment_like' || sourceType === 'contract_like'))
    return sourceSlug?.replace(/^\/[^/]+(?=\/)/, `/${owner}`)
  return sourceSlug
}
