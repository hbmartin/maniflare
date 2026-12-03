import { NOW_MS } from 'shared/db/sql'
import { createSupabaseDirectClient } from 'shared/supabase/init'

// The achievement tables (mv_ach_*, common/src/db/schema/gamification.ts)
// were Postgres materialized views (Manifold's backend/supabase/
// achievement_materialized_views.sql). D1 has none, so this empties and
// refills all of them in one atomic batch: readers see the old ranks or the
// new ones, never a half-built table. get-user-achievements reads them.
//
// Each table has one row per user. A user with nothing to count gets 0, so
// everyone is ranked, as in the views. Only mana exists in this fork, so the
// views' `token = 'MANA'` filters are gone.

type Ranked = {
  // A value column: the rank orders by it.
  value: string
  rank: string
  percentile: string
  order?: 'asc' | 'desc'
}

type AchievementTable = {
  table: string
  // The value columns, as `values` names them.
  columns: string[]
  // One row per user: user_id and each value column, never null.
  values: string
  ranks: Ranked[]
}

const ACHIEVEMENT_TABLES: AchievementTable[] = [
  {
    table: 'mv_ach_volume',
    columns: ['total_volume_mana'],
    values: `
      select u.id as user_id, coalesce(v.total_volume_mana, 0) as total_volume_mana
      from users u
      left join (
        select
          ucm.user_id,
          sum(
            coalesce(ucm.data ->> '$.totalAmountSold', 0)
            + coalesce(ucm.data ->> '$.totalAmountInvested', 0)
          ) as total_volume_mana
        from user_contract_metrics ucm
        join contracts c on c.id = ucm.contract_id
        where ucm.answer_id is null
        group by ucm.user_id
      ) v on v.user_id = u.id`,
    ranks: [
      {
        value: 'total_volume_mana',
        rank: 'volume_rank',
        percentile: 'volume_percentile',
      },
    ],
  },
  {
    table: 'mv_ach_comments',
    columns: ['number_of_comments'],
    values: `
      select u.id as user_id, coalesce(cc.number_of_comments, 0) as number_of_comments
      from users u
      left join (
        select user_id, count(*) as number_of_comments
        from contract_comments
        group by user_id
      ) cc on cc.user_id = u.id`,
    ranks: [
      {
        value: 'number_of_comments',
        rank: 'comments_rank',
        percentile: 'comments_percentile',
      },
    ],
  },
  {
    table: 'mv_ach_leagues',
    columns: [
      'seasons_gold_or_higher',
      'seasons_platinum_or_higher',
      'seasons_diamond_or_higher',
      'seasons_masters',
      'largest_league_season_earnings',
    ],
    values: `
      select
        u.id as user_id,
        coalesce(la.seasons_gold_or_higher, 0) as seasons_gold_or_higher,
        coalesce(la.seasons_platinum_or_higher, 0) as seasons_platinum_or_higher,
        coalesce(la.seasons_diamond_or_higher, 0) as seasons_diamond_or_higher,
        coalesce(la.seasons_masters, 0) as seasons_masters,
        coalesce(la.largest_league_season_earnings, 0) as largest_league_season_earnings
      from users u
      left join (
        select
          user_id,
          count(*) filter (where division >= 3) as seasons_gold_or_higher,
          count(*) filter (where division >= 4) as seasons_platinum_or_higher,
          count(*) filter (where division >= 5) as seasons_diamond_or_higher,
          count(*) filter (where division = 6) as seasons_masters,
          max(mana_earned) as largest_league_season_earnings
        from leagues
        group by user_id
      ) la on la.user_id = u.id`,
    ranks: [
      {
        value: 'seasons_gold_or_higher',
        rank: 'seasons_gold_or_higher_rank',
        percentile: 'seasons_gold_or_higher_percentile',
      },
      {
        value: 'seasons_platinum_or_higher',
        rank: 'seasons_platinum_or_higher_rank',
        percentile: 'seasons_platinum_or_higher_percentile',
      },
      {
        value: 'seasons_diamond_or_higher',
        rank: 'seasons_diamond_or_higher_rank',
        percentile: 'seasons_diamond_or_higher_percentile',
      },
      {
        value: 'seasons_masters',
        rank: 'seasons_masters_rank',
        percentile: 'seasons_masters_percentile',
      },
      {
        value: 'largest_league_season_earnings',
        rank: 'largest_league_season_earnings_rank',
        percentile: 'largest_league_season_earnings_percentile',
      },
    ],
  },
  {
    table: 'mv_ach_pnl',
    columns: [
      'profitable_markets_count',
      'unprofitable_markets_count',
      'largest_profitable_trade_value',
      'largest_unprofitable_trade_value',
    ],
    values: `
      select
        u.id as user_id,
        coalesce(pnl.profitable_markets_count, 0) as profitable_markets_count,
        coalesce(pnl.unprofitable_markets_count, 0) as unprofitable_markets_count,
        coalesce(pnl.largest_profitable_trade_value, 0) as largest_profitable_trade_value,
        coalesce(pnl.largest_unprofitable_trade_value, 0) as largest_unprofitable_trade_value
      from users u
      left join (
        select
          ucm.user_id,
          count(*) filter (where coalesce(ucm.profit, 0) > 0) as profitable_markets_count,
          count(*) filter (where coalesce(ucm.profit, 0) < 0) as unprofitable_markets_count,
          max(ucm.profit) filter (where coalesce(ucm.profit, 0) > 0) as largest_profitable_trade_value,
          min(ucm.profit) filter (where coalesce(ucm.profit, 0) < 0) as largest_unprofitable_trade_value
        from user_contract_metrics ucm
        join contracts c on c.id = ucm.contract_id
        where ucm.answer_id is null
        group by ucm.user_id
      ) pnl on pnl.user_id = u.id`,
    ranks: [
      {
        value: 'profitable_markets_count',
        rank: 'profitable_markets_rank',
        percentile: 'profitable_markets_percentile',
      },
      {
        value: 'unprofitable_markets_count',
        rank: 'unprofitable_markets_rank',
        percentile: 'unprofitable_markets_percentile',
      },
      {
        value: 'largest_profitable_trade_value',
        rank: 'largest_profitable_trade_rank',
        percentile: 'largest_profitable_trade_percentile',
      },
      // The biggest loss is the most negative, so it ranks first.
      {
        value: 'largest_unprofitable_trade_value',
        rank: 'largest_unprofitable_trade_rank',
        percentile: 'largest_unprofitable_trade_percentile',
        order: 'asc',
      },
    ],
  },
  {
    table: 'mv_ach_txns_achievements',
    columns: [
      'mod_tickets_resolved',
      'charity_donated_mana',
      'longest_betting_streak',
    ],
    // Mod tickets (ADMIN_REWARD txns for resolved reports) and charity
    // donations (CHARITY txns, by token) are features this fork cut, so both
    // are 0. Streak bonuses are no longer paid, but the ones in txns count.
    values: `
      select
        u.id as user_id,
        0 as mod_tickets_resolved,
        0 as charity_donated_mana,
        coalesce(s.longest_betting_streak, 0) as longest_betting_streak
      from users u
      left join (
        select
          to_id as user_id,
          max(cast(data ->> '$.data.currentBettingStreak' as integer)) as longest_betting_streak
        from txns
        where category = 'BETTING_STREAK_BONUS'
        group by to_id
      ) s on s.user_id = u.id`,
    ranks: [
      {
        value: 'mod_tickets_resolved',
        rank: 'mod_tickets_rank',
        percentile: 'mod_tickets_percentile',
      },
      {
        value: 'charity_donated_mana',
        rank: 'charity_donated_rank',
        percentile: 'charity_donated_percentile',
      },
      {
        value: 'longest_betting_streak',
        rank: 'longest_betting_streak_rank',
        percentile: 'longest_betting_streak_percentile',
      },
    ],
  },
  {
    table: 'mv_ach_creator_contracts',
    columns: ['total_markets_created', 'total_liquidity_created_markets'],
    // Markets created counts public markets that aren't deleted; liquidity
    // sums every market the user created.
    values: `
      select
        u.id as user_id,
        coalesce(ca.total_markets_created, 0) as total_markets_created,
        coalesce(ca.total_liquidity_created_markets, 0) as total_liquidity_created_markets
      from users u
      left join (
        select
          creator_id as user_id,
          count(*) filter (
            where visibility = 'public' and coalesce(deleted, 0) = 0
          ) as total_markets_created,
          coalesce(sum(data ->> '$.totalLiquidity'), 0) as total_liquidity_created_markets
        from contracts
        group by creator_id
      ) ca on ca.user_id = u.id`,
    ranks: [
      {
        value: 'total_markets_created',
        rank: 'markets_created_rank',
        percentile: 'markets_created_percentile',
      },
      {
        value: 'total_liquidity_created_markets',
        rank: 'liquidity_rank',
        percentile: 'liquidity_percentile',
      },
    ],
  },
  {
    table: 'mv_ach_creator_traders',
    columns: ['creator_traders'],
    values: `
      select
        id as user_id,
        coalesce(cast(data ->> '$.creatorTraders.allTime' as integer), 0) as creator_traders
      from users`,
    ranks: [
      {
        value: 'creator_traders',
        rank: 'creator_traders_rank',
        percentile: 'creator_traders_percentile',
      },
    ],
  },
  {
    table: 'mv_ach_account_age',
    columns: ['account_age_years'],
    // In years at refresh time. The insert runs in one step, so every row
    // sees the same now.
    values: `
      select
        id as user_id,
        (${NOW_MS} - created_time) / (365.25 * 24 * 60 * 60 * 1000.0) as account_age_years
      from users`,
    ranks: [
      {
        value: 'account_age_years',
        rank: 'account_age_rank',
        percentile: 'account_age_percentile',
      },
    ],
  },
]

// The views' percentile: the share of users ranked at or below this one,
// ((count - rank + 1) / count) * 100.
function rankColumns({ value, rank, percentile, order = 'desc' }: Ranked) {
  const rankOver = `rank() over (order by ${value} ${order})`
  return [
    `${rankOver} as ${rank}`,
    `100.0 * (count(*) over () - ${rankOver} + 1) / count(*) over () as ${percentile}`,
  ]
}

function rebuildStatements({
  table,
  columns,
  values,
  ranks,
}: AchievementTable) {
  const rankNames = ranks.flatMap(({ rank, percentile }) => [rank, percentile])
  const selected = [
    'user_id',
    ...columns,
    ...ranks.flatMap((r) => rankColumns(r)),
  ]
  return [
    `delete from ${table}`,
    `insert into ${table} (${['user_id', ...columns, ...rankNames].join(', ')})
    select ${selected.join(',\n      ')}
    from (${values}
    ) v`,
  ]
}

/** Rebuilds every mv_ach_* table from the live tables, in one atomic batch. */
export async function refreshAchievementTables(
  db = createSupabaseDirectClient()
) {
  await db.runStatements(ACHIEVEMENT_TABLES.flatMap(rebuildStatements))
}
