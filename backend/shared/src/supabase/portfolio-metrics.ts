import { convertPortfolioHistory } from 'common/db/convert'
import { SupabaseDirectClient } from './init'

/**
 * A Member's portfolio as it stood at `time`: the last snapshot taken at or
 * before it (snapshots are written only when something changed), or, for a
 * Member with none that old, their first after it.
 */
export async function getPortfolioAt(userId: string, time: number, pg: SupabaseDirectClient) {
  const [before, after] = await pg.multi(
    `select * from user_portfolio_history
    where user_id = $1 and ts <= $2
    order by ts desc limit 1;
    select * from user_portfolio_history
    where user_id = $1 and ts > $2
    order by ts limit 1;`,
    [userId, time]
  )
  const row = before[0] ?? after[0]
  return row ? convertPortfolioHistory(row) : undefined
}
