import { convertPortfolioHistory } from 'common/db/convert'
import { SupabaseDirectClient } from './init'

export async function getPortfolioHistory(
  userId: string,
  start: number,
  limit: number,
  pg: SupabaseDirectClient
) {
  return pg.map(
    `select *
    from user_portfolio_history
    where user_id = $1
    and ts > $2
    order by ts
    limit $3
    `,
    [userId, start, limit],
    convertPortfolioHistory
  )
}
