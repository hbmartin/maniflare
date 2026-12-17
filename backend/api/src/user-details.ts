import { NOW_MS } from 'shared/db/sql'
import { seesUnlistedOf } from 'shared/helpers/auth'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { APIError, type APIHandler } from './helpers/endpoint'
import { rankScores } from 'common/club-leaderboard'
import { log } from 'shared/utils'
import { getMembersMoney, getMoneyRanking, getRankedMembersMoney } from 'shared/member-money'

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
  const [money, [creator]] = await Promise.all([
    getRankedMembersMoney(pg),
    pg.many<{ rank: number }>(
      `select count(*) + 1 as rank from users
     where data ->> '$.creatorTraders.allTime' > (
       select data ->> '$.creatorTraders.allTime' from users where id = $1
     )`,
      [userId]
    ),
  ])
  const members = Object.values(money)
  const rankBy = (by: 'bettingProfit' | 'totalGain') =>
    rankScores(members.map((m) => ({ userId: m.userId, score: m[by] }))).find(
      (m) => m.userId === userId
    )?.rank ?? null
  return {
    profitRank: rankBy('bettingProfit'),
    totalGainRank: rankBy('totalGain'),
    rankedCount: members.length,
    creatorRank: creator.rank,
  }
}

// A profile's header: live Betting profit and its rank, the listed markets
// created, and the resolved Yes/No markets bet on (what Calibration needs).
// The counts are read in one batch. The rank reads every ranked Member's
// money; if that fails, the profile still shows, without a rank.
export const getProfileStats: APIHandler<'get-profile-stats'> = async ({ userId }) => {
  const pg = createSupabaseDirectClient()
  const [ranking, [[created], [calibration]]] = await Promise.all([
    getMoneyRanking(pg, 'bettingProfit').catch((error: unknown) => {
      log.error('Could not rank Members for a profile', { userId, error })
      return undefined
    }),
    pg.multi(
      `select count(*) as count from contracts
       where creator_id = $1 and deleted = 0 and visibility = 'public';
       select count(distinct cb.contract_id) as count from contract_bets cb
       join contracts c on c.id = cb.contract_id
       where cb.user_id = $1
         and c.outcome_type = 'BINARY'
         and c.resolution in ('YES', 'NO')
         and cb.amount > 0
         and coalesce(cb.is_redemption, 0) = 0;`,
      [userId]
    ),
  ])
  const ranked = ranking?.find((m) => m.userId === userId)
  // A bot, or a deactivated or banned Member, isn't ranked: read theirs alone.
  const money = ranked ?? (await getMembersMoney(pg, [userId]))[userId]
  if (!money) throw new APIError(404, 'Member not found')
  return {
    bettingProfit: money.bettingProfit,
    profitRank: ranked?.rank ?? null,
    rankedCount: ranking?.length ?? 0,
    marketsCreated: (created as { count: number }).count,
    calibrationMarkets: (calibration as { count: number }).count,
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
