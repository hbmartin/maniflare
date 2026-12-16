import { NOW_MS } from 'shared/db/sql'
import { seesUnlistedOf } from 'shared/helpers/auth'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import type { APIHandler } from './helpers/endpoint'
import { getMoneyRanking, rankAt, type MemberMoney, type MoneyRanking } from 'shared/member-money'

// Counts and rankings shown on profiles and leaderboards, and who follows
// whom.

export const getUserCount: APIHandler<'get-user-count'> = async () =>
  createSupabaseDirectClient().one<{ count: number }>(
    `select count(*) as count from users where deactivated_time is null`
  )

// A Member's ranks by live Betting profit and Total gain, as the leaderboard
// ranks them, and as a creator.
export const getUserRanks: APIHandler<'get-user-ranks'> = async ({ userId }) => {
  const pg = createSupabaseDirectClient()
  const [byProfit, [creator]] = await Promise.all([
    getMoneyRanking(pg, 'bettingProfit'),
    pg.many<{ rank: number }>(
      `select count(*) + 1 as rank from users
     where data ->> '$.creatorTraders.allTime' > (
       select data ->> '$.creatorTraders.allTime' from users where id = $1
     )`,
      [userId]
    ),
  ])
  const byGain = [...byProfit].sort(
    (a, b) => b.totalGain - a.totalGain || a.userId.localeCompare(b.userId)
  )
  const rankBy = (ranking: MemberMoney[], by: MoneyRanking) => {
    const index = ranking.findIndex((m) => m.userId === userId)
    return index === -1 ? null : rankAt(ranking, index, by)
  }
  return {
    profitRank: rankBy(byProfit, 'bettingProfit'),
    totalGainRank: rankBy(byGain, 'totalGain'),
    rankedCount: byProfit.length,
    creatorRank: creator.rank,
  }
}

export const getUnresolvedMarketsCount: APIHandler<'get-unresolved-markets-count'> = async ({
  userId,
}) =>
  createSupabaseDirectClient().one<{ count: number }>(
    `select count(*) as count from contracts
     where creator_id = $1
       and resolution_time is null
       and deleted = 0
       and close_time < ${NOW_MS}
       and outcome_type != 'BOUNTIED_QUESTION'`,
    [userId]
  )

export const getLikedMarkets: APIHandler<'get-liked-markets'> = async ({ userId }, auth) => {
  const [markets, [{ count }]] = await createSupabaseDirectClient().multi(
    `select c.id, c.question, c.slug, c.outcome_type as "outcomeType"
     from user_reactions r
     join contracts c on c.id = r.content_id
     where r.user_id = $1 and r.content_type = 'contract'
       and ($2 or c.visibility = 'public')
     order by r.created_time desc limit 1000;
     select count(*) as count from user_reactions r
     join contracts c on c.id = r.content_id
     where r.user_id = $1 and r.content_type = 'contract'
       and ($2 or c.visibility = 'public');`,
    [userId, seesUnlistedOf(auth, userId)]
  )
  return { markets, count }
}

export const getUserFollows: APIHandler<'get-user-follows'> = async ({ userId }) => {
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

export const getIsFollowing: APIHandler<'get-is-following'> = async ({ userId, followId }) => {
  const row = await createSupabaseDirectClient().oneOrNone(
    `select 1 from user_follows where user_id = $1 and follow_id = $2`,
    [userId, followId]
  )
  return { following: !!row }
}
