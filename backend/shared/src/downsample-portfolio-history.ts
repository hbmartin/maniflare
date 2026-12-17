import { DAY_MS, HOUR_MS, MONTH_MS, WEEK_MS } from 'common/util/time'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { log } from 'shared/utils'

// Portfolio history older than a month keeps at most four points a day: each
// UTC day with more is replaced by the average of each six-hour block, and
// the original points move to the archive. Each User is revisited weekly.

const BUCKET_MS = 6 * HOUR_MS
// Profit is no longer written, but rows from before still carry it: keep it
// through the archive until the migration that drops the column.
const COLUMNS = ['balance', 'investment_value', 'total_deposits', 'loan_total', 'profit']

export async function downsamplePortfolioHistory() {
  const db = createSupabaseDirectClient()
  log('Starting portfolio history downsampling')
  const now = Date.now()
  const before = now - MONTH_MS
  const userIds = await db.map(
    `select distinct id from users
       left join portfolios_processed p on p.user_id = users.id
       where data ->> 'lastBetTime' is not null
       and created_time < $1
       and (p.user_id is null or p.last_processed < $2)`,
    [before, now - WEEK_MS],
    (u) => u.id as string
  )
  log(`Downsampling portfolio history for ${userIds.length} users `)

  for (const userId of userIds) {
    const [days, [{ max_id: maxId }]] = await db.multi(
      `
      select day from (
        select ts - ts % ${DAY_MS} as day, count(*) as daily_count
        from user_portfolio_history
        where user_id = $1 and ts < $2
        group by day
      ) where daily_count > 4;
      select max(id) as max_id from user_portfolio_history where user_id = $1;
      `,
      [userId, before]
    )

    await db.tx(async (tx) => {
      if (days.length > 0) {
        log(`Found ${days.length} user-days to process for ${userId}.`)
        // The points as they were read: the averages written below are
        // inserted after them, so they get higher ids and are kept.
        const points = `from user_portfolio_history
          where user_id = $1 and id <= $2
            and ts - ts % ${DAY_MS} in ($3:list)`
        const params = [userId, maxId, days.map((d) => d.day as number)]
        const columns = COLUMNS.join(', ')
        await tx.none(
          `insert into user_portfolio_history_archive (user_id, ts, ${columns})
           select user_id, ts, ${columns} ${points}`,
          params
        )
        await tx.none(
          `insert into user_portfolio_history (user_id, ts, ${columns})
           select user_id, ts - ts % ${BUCKET_MS} as bucket,
             ${COLUMNS.map((c) => `avg(${c})`).join(', ')}
           ${points}
           group by user_id, bucket`,
          params
        )
        await tx.none(`delete ${points}`, params)
      }
      await tx.none(
        `insert into portfolios_processed (user_id, last_processed)
         values ($1, $2)
         on conflict (user_id) do update set last_processed = excluded.last_processed`,
        [userId, Date.now()]
      )
    })
  }
  log('Finished portfolio history downsampling')
}
