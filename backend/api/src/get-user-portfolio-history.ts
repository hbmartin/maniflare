import { convertPortfolioHistory } from 'common/db/convert'
import { sortBy } from 'lodash'

import { getCutoff } from 'common/period'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { type APIHandler } from './helpers/endpoint'

export const getUserPortfolioHistory: APIHandler<
  'get-user-portfolio-history'
> = async (props) => {
  const pg = createSupabaseDirectClient()
  const { userId, period } = props
  const isAllTime = period === 'allTime'
  const cutoff = isAllTime ? getCutoff('monthly') : getCutoff(period)

  // All time: a sample of the last month, and every point before it.
  const allTimeQuery = isAllTime
    ? `select *
    from user_portfolio_history
    where
      user_id = $1
      and ts <= $2;`
    : ''
  const data = await pg.multi(
    `select *
    from user_portfolio_history
    where
      user_id = $1
      and ts > $2
    order by random()
    limit 1000;
    ${allTimeQuery}`,
    [userId, cutoff]
  )
  const latestPoints = data[0].map(convertPortfolioHistory)
  const laterPoints = isAllTime ? data[1].map(convertPortfolioHistory) : []
  const allPoints = [...latestPoints, ...laterPoints]

  return sortBy(allPoints, 'timestamp')
}
