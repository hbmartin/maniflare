import { convertPortfolioHistory } from 'common/db/convert'
import { sortBy, uniqBy } from 'lodash'

import { getCutoff } from 'common/period'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { type APIHandler } from './helpers/endpoint'

export const getUserPortfolioHistory: APIHandler<'get-user-portfolio-history'> = async (props) => {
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
  // A period's figures are measured from where it started: the last
  // snapshot at or before its cutoff (snapshots are written only on change),
  // which a random sample would leave out.
  const startQuery = isAllTime
    ? ''
    : `select *
    from user_portfolio_history
    where
      user_id = $1
      and ts <= $2
    order by ts desc
    limit 1;`
  const data = await pg.multi(
    `select *
    from user_portfolio_history
    where
      user_id = $1
      and ts > $2
    order by random()
    limit 1000;
    ${allTimeQuery}${startQuery}`,
    [userId, cutoff]
  )
  const latestPoints = data[0].map(convertPortfolioHistory)
  // All time: every earlier point. Otherwise the one that stood at the cutoff,
  // placed there, so the period's chart starts where the period does.
  const earlierPoints = (data[1] ?? [])
    .map(convertPortfolioHistory)
    .map((p) => (isAllTime ? p : { ...p, timestamp: cutoff }))
  const allPoints = uniqBy([...latestPoints, ...earlierPoints], 'timestamp')

  return sortBy(allPoints, 'timestamp')
}
