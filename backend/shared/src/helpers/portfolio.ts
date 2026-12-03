import { convertPortfolioHistory } from 'common/db/convert'
import type { Row } from 'common/db/types'
import { SupabaseDirectClient } from 'shared/supabase/init'

export const getCurrentPortfolio = async (
  pg: SupabaseDirectClient,
  userId: string
) => {
  const portfolio = await pg.oneOrNone<Row<'user_portfolio_history_latest'>>(
    `select * from user_portfolio_history_latest where user_id = $1`,
    [userId]
  )
  if (!portfolio) return null
  return convertPortfolioHistory(portfolio)
}
