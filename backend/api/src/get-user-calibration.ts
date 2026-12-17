import { APIHandler } from './helpers/endpoint'
import { getMembersMoney } from 'shared/member-money'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { APIError } from 'common/api/utils'
import { DAY_MS } from 'common/util/time'

// A Member's Performance page: their Calibration, its Brier score, and their
// Betting profit all time and over the last 12 months.
export const getUserCalibration: APIHandler<'get-user-calibration'> = async (props) => {
  const { userId } = props
  const pg = createSupabaseDirectClient()

  // One batch, one snapshot: the Member, their resolved Yes/No bets by the
  // Chance they bet toward, how many such markets, and the snapshot that
  // stood a year ago. Each bet is an independent prediction, the most
  // recent 5000, weighted by shares for the chart.
  const [[member], calibrationData, [markets], [yearAgo]] = await pg.multi(
    `select id from users where id = $1;
    with bets as (
      select cb.outcome, cb.shares, cb.prob_after, c.resolution
      from contract_bets cb
      join contracts c on cb.contract_id = c.id
      where cb.user_id = $1
        and c.outcome_type = 'BINARY'
        and c.resolution in ('YES', 'NO')
        and cb.amount > 0
        and coalesce(cb.is_redemption, 0) = 0
      order by cb.created_time desc
      limit 5000
    ),
    bucketed as (
      select
        case
          when prob_after < 0.02 then 0.01
          when prob_after < 0.04 then 0.03
          when prob_after < 0.075 then 0.05
          when prob_after < 0.15 then 0.10
          when prob_after < 0.25 then 0.20
          when prob_after < 0.35 then 0.30
          when prob_after < 0.45 then 0.40
          when prob_after < 0.55 then 0.50
          when prob_after < 0.65 then 0.60
          when prob_after < 0.75 then 0.70
          when prob_after < 0.85 then 0.80
          when prob_after < 0.925 then 0.90
          when prob_after < 0.96 then 0.95
          when prob_after < 0.98 then 0.97
          else 0.99
        end as prob_bucket,
        outcome,
        shares,
        resolution,
        (prob_after - (resolution = 'YES')) * (prob_after - (resolution = 'YES')) as squared_error
      from bets
    )
    select
      prob_bucket,
      outcome,
      sum(shares) as total_shares,
      sum(case when resolution = 'YES' then shares else 0 end) as yes_shares,
      count(*) as bet_count,
      sum(squared_error) as squared_error
    from bucketed
    group by prob_bucket, outcome
    order by prob_bucket, outcome;
    select count(distinct cb.contract_id) as count from contract_bets cb
    join contracts c on c.id = cb.contract_id
    where cb.user_id = $1
      and c.outcome_type = 'BINARY'
      and c.resolution in ('YES', 'NO')
      and cb.amount > 0
      and coalesce(cb.is_redemption, 0) = 0;
    select balance, investment_value, total_deposits from user_portfolio_history
    where user_id = $1 and ts <= $2 order by ts desc limit 1;`,
    [userId, Date.now() - 365 * DAY_MS]
  )
  if (!member) throw new APIError(404, 'Member not found')

  const yesPoints: { x: number; y: number }[] = []
  const noPoints: { x: number; y: number }[] = []
  let totalBets = 0
  let squaredError = 0
  for (const row of calibrationData as {
    prob_bucket: number
    outcome: string
    total_shares: number
    yes_shares: number
    bet_count: number
    squared_error: number
  }[]) {
    totalBets += row.bet_count
    squaredError += row.squared_error
    const point = {
      x: row.prob_bucket,
      // What share of these bets' markets resolved YES.
      y: row.total_shares > 0 ? row.yes_shares / row.total_shares : 0,
    }
    if (row.outcome === 'YES') yesPoints.push(point)
    else noPoints.push(point)
  }

  // Betting profit, live, as the leaderboard, profile and My bets show it;
  // over the last 12 months, measured from the snapshot that stood a year
  // ago (0 for a Member who joined since).
  const timestamp = Date.now()
  const live = (await getMembersMoney(pg, [userId]))[userId]
  const totalProfit = live?.bettingProfit ?? 0
  const then = yearAgo as
    | { balance: number; investment_value: number; total_deposits: number }
    | undefined
  const yearAgoProfit = then ? then.balance + then.investment_value - then.total_deposits : 0

  return {
    calibration: {
      yesPoints,
      noPoints,
      totalBets,
      markets: (markets as { count: number }).count,
      // The mean squared gap between the Chance bet toward and the outcome
      // (1 for YES, 0 for NO); null without a resolved bet.
      brierScore: totalBets ? squaredError / totalBets : null,
    },
    performanceStats: {
      totalProfit,
      profit365: totalProfit - yearAgoProfit,
      live: live
        ? {
            timestamp,
            balance: live.balance,
            investmentValue: live.investmentValue,
            totalDeposits: live.totalDeposits,
          }
        : null,
    },
  }
}
