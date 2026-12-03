import { HIDE_FROM_LEADERBOARD_USER_IDS } from 'common/envs/constants'
import { NOW_MS } from 'shared/db/sql'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import type { APIHandler } from './helpers/endpoint'

// Counts and rankings shown on profiles and leaderboards, and who follows
// whom.

export const getUserCount: APIHandler<'get-user-count'> = async () =>
  createSupabaseDirectClient().one<{ count: number }>(
    `select count(*) as count from users where deactivated_time is null`
  )

// A User's profit, as the leaderboards compute it.
const PROFIT = `coalesce(profit, balance + investment_value - total_deposits)`

export const getUserRanks: APIHandler<'get-user-ranks'> = async ({
  userId,
}) => {
  const [[profit], [creator]] = await createSupabaseDirectClient().multi(
    `select case when mine.v is null then null else (
         select count(*) + 1 from user_portfolio_history_latest
         where user_id not in ($2:list) and ${PROFIT} > mine.v
       ) end as rank
     from (select (select ${PROFIT} from user_portfolio_history_latest
       where user_id = $1) as v) mine;
     select count(*) + 1 as rank from users
     where data ->> '$.creatorTraders.allTime' > (
       select data ->> '$.creatorTraders.allTime' from users where id = $1
     );`,
    [userId, HIDE_FROM_LEADERBOARD_USER_IDS]
  )
  return { profitRank: profit.rank, creatorRank: creator.rank }
}

export const getUnresolvedMarketsCount: APIHandler<
  'get-unresolved-markets-count'
> = async ({ userId }) =>
  createSupabaseDirectClient().one<{ count: number }>(
    `select count(*) as count from contracts
     where creator_id = $1
       and resolution_time is null
       and deleted = 0
       and close_time < ${NOW_MS}
       and outcome_type != 'BOUNTIED_QUESTION'`,
    [userId]
  )

export const getLikedMarkets: APIHandler<'get-liked-markets'> = async ({
  userId,
}) => {
  const [markets, [{ count }]] = await createSupabaseDirectClient().multi(
    `select c.id, c.question, c.slug, c.outcome_type as "outcomeType"
     from (
       select content_id, created_time from user_reactions
       where user_id = $1 and content_type = 'contract'
       order by created_time desc limit 1000
     ) r
     join contracts c on c.id = r.content_id
     order by r.created_time desc;
     select count(*) as count from user_reactions
     where user_id = $1 and content_type = 'contract';`,
    [userId]
  )
  return { markets, count }
}

export const getUserFollows: APIHandler<'get-user-follows'> = async ({
  userId,
}) => {
  const [following, followers] = await createSupabaseDirectClient().multi(
    `select follow_id from user_follows where user_id = $1
     order by created_time desc;
     select user_id from user_follows where follow_id = $1
     order by created_time desc;`,
    [userId]
  )
  return {
    following: following.map((r) => r.follow_id as string),
    followers: followers.map((r) => r.user_id as string),
  }
}

export const getIsFollowing: APIHandler<'get-is-following'> = async ({
  userId,
  followId,
}) => {
  const row = await createSupabaseDirectClient().oneOrNone(
    `select 1 from user_follows where user_id = $1 and follow_id = $2`,
    [userId, followId]
  )
  return { following: !!row }
}
