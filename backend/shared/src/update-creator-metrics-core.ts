import { DAY_MS } from 'common/util/time'
import {
  createSupabaseDirectClient,
  SupabaseDirectClient,
} from 'shared/supabase/init'
import { log } from 'shared/utils'

import { buildArray } from 'common/util/array'
import { bulkInsert, bulkUpdateData } from 'shared/supabase/utils'
import { chunk } from 'lodash'
export const CREATOR_UPDATE_FREQUENCY = 57
export async function updateCreatorMetricsCore() {
  const now = Date.now()
  const yesterday = now - DAY_MS
  const weekAgo = now - DAY_MS * 7
  const monthAgo = now - DAY_MS * 30
  const pg = createSupabaseDirectClient()
  log('Loading active creators...')
  const allActiveUserIds = await pg.map(
    `
      select c.creator_id,
        (select max(ts) from creator_portfolio_history h
          where h.user_id = c.creator_id) as latest_ts
      from (
        select distinct creator_id
        from contracts
        where outcome_type != 'POLL' and outcome_type != 'BOUNTY'
        and close_time > $1
      ) c
      order by latest_ts nulls first`,
    [weekAgo],
    (r) => r.creator_id as string
  )
  const updatesPerDay = (24 * 60) / CREATOR_UPDATE_FREQUENCY
  // The least recently updated share, so each creator comes up about once a
  // day, and at least one a run (a small instance has fewer creators than
  // runs a day).
  const activeUserIds = allActiveUserIds.slice(
    0,
    Math.ceil(allActiveUserIds.length / updatesPerDay)
  )
  log(`Loaded ${activeUserIds.length} active creators.`)

  log('Loading creator portfolio updates...')
  const creatorPortfolioUpdates = await pg.map(
    `
        select creator_id,
        coalesce(sum(contracts.view_count), 0) as views,
        coalesce(sum(contracts.data ->> '$.volume'), 0) as volume,
        coalesce(sum(contracts.data ->> '$.uniqueBettorCount'), 0) as unique_bettors,
        coalesce(sum(contracts.data ->> '$.collectedFees.creatorFee'), 0) as fees_earned
        from contracts
        where creator_id in ($1:list)
        and contracts.outcome_type != 'POLL' and contracts.outcome_type != 'BOUNTY'
        group by creator_id
    `,
    [activeUserIds],
    (r) => ({
      user_id: r.creator_id as string,
      views: r.views as number,
      volume: r.volume as number,
      unique_bettors: Number(r.unique_bettors),
      fees_earned: r.fees_earned as number,
    })
  )
  log(`Loaded ${creatorPortfolioUpdates.length} creator portfolio updates.`)
  // TODO: after a week of calculating creator traders we can just use creator_portfolio_history instead of user cached traders
  const creatorTraders = await getPeriodTradersByUserId(
    pg,
    activeUserIds,
    yesterday,
    weekAgo,
    monthAgo
  )
  const userUpdates = Object.entries(creatorTraders).map(([id, traders]) => ({
    id,
    creatorTraders: {
      ...traders,
      allTime:
        creatorPortfolioUpdates.find((c) => c.user_id === id)?.unique_bettors ??
        0,
    },
  }))
  const chunkSize = 50
  const userUpdateChunks = chunk(userUpdates, chunkSize)
  log('Writing updates and inserts...')
  await Promise.all(
    buildArray(
      creatorPortfolioUpdates.length > 0 &&
        bulkInsert(pg, 'creator_portfolio_history', creatorPortfolioUpdates)
          .catch((e) => log.error('Error inserting user portfolio history', e))
          .then(() =>
            log('Finished creating Supabase portfolio history entries...')
          ),
      Promise.all(
        userUpdateChunks.map(async (chunk) =>
          bulkUpdateData(pg, 'users', chunk)
        )
      )
        .catch((e) => log.error('Error bulk writing user updates', e))
        .then(() => log('Committed Firestore writes.'))
    )
  )

  log('Done.')
}

const getPeriodTradersByUserId = async (
  pg: SupabaseDirectClient,
  activeUserIds: string[],
  yesterday: number,
  weekAgo: number,
  monthAgo: number
) => {
  log('Loading creator trader counts...')
  const [yesterdayTraders, weeklyTraders, monthlyTraders] = await Promise.all(
    [yesterday, weekAgo, monthAgo].map((t) =>
      getCreatorTraders(pg, activeUserIds, t)
    )
  )
  log(`Loaded creator trader counts.`)
  return Object.fromEntries(
    activeUserIds.map((userId) => {
      const creatorTraders = {
        daily: yesterdayTraders[userId] ?? 0,
        weekly: weeklyTraders[userId] ?? 0,
        monthly: monthlyTraders[userId] ?? 0,
      }
      return [userId, creatorTraders]
    })
  )
}

const getCreatorTraders = async (
  pg: SupabaseDirectClient,
  userIds: string[],
  since: number
) => {
  // Drive from the creators' contracts so we only read trades on those
  // contracts, rather than materializing every recent trade on the site.
  return Object.fromEntries(
    await pg.map(
      `with creator_trades as (
         select c.creator_id, cb.contract_id, cb.user_id
         from contracts as c
         join contract_bets as cb on cb.contract_id = c.id
           and cb.created_time >= $2
         where c.creator_id in ($1:list)
           and c.outcome_type != 'POLL'
           and c.outcome_type != 'BOUNTY'
       )
       select creator_id, count(*) as total
       from (select distinct creator_id, contract_id, user_id from creator_trades)
       group by creator_id`,
      [userIds, since],
      (r) => [r.creator_id as string, r.total as number]
    )
  )
}
