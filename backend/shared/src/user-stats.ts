import { SupabaseDirectClient } from 'shared/supabase/init'

/**
 * A User's trade count, kept by the `user_stats` triggers on contract_bets
 * (migrations/0001_views_triggers.sql), and their competition rank among
 * everyone with a trade (none for 0). One statement, so a trade landing in
 * between can't rank someone below themselves.
 */
export async function getUserTrades(pg: SupabaseDirectClient, userId: string) {
  const row = await pg.one<{ count: number; rank: number | null }>(
    `with mine(trades) as (
       select coalesce((select trades from user_stats where user_id = $1), 0)
     )
     select
       mine.trades as count,
       case when mine.trades > 0 then (
         select count(*) + 1 from user_stats where trades > mine.trades
       ) end as rank
     from mine`,
    [userId]
  )
  return { count: Math.max(0, row.count), rank: row.rank }
}
