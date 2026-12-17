import type { MarketFace, MarketPageDetails } from 'common/api/market-page'
import { DEFAULT_AVATAR_URL } from 'common/user'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { APIError, type APIHandler } from './helpers/endpoint'

type FaceRow = {
  user_id: string
  username: string
  name: string | null
  avatar_url: string | null
}

type CallerRow = FaceRow & {
  outcome: 'YES' | 'NO'
  answer_id: string | null
  prob_before: number
  created_time: number
}

const FACE_COLUMNS = `u.username, u.data ->> '$.name' as name, u.data ->> '$.avatarUrl' as avatar_url`

/**
 * What the market page shows beyond the Market, in one D1 batch: whether any
 * Bet came through the API (the Bets tab offers to hide them only then) and,
 * once the Market resolved, its first caller and biggest winner.
 */
export const getMarketPageDetails: APIHandler<'market/:id/page-details'> = async ({ id }) => {
  const pg = createSupabaseDirectClient()
  const [marketRows, apiRows, callerRows, winnerRows] = await pg.multi(
    [
      `select id from contracts where id = $1`,
      `select exists (
        select 1 from contract_bets where contract_id = $1 and is_api = 1
      ) as has_api_bets`,
      // Each Member's first Bet: a purchase, not a sale or the redemptions a
      // multiple-choice Bet makes on the other answers. The earliest of those
      // on the winning side is the first caller.
      `select x.user_id, x.outcome, x.answer_id, x.prob_before, x.created_time, ${FACE_COLUMNS}
      from (
        select user_id, outcome, answer_id, prob_before, created_time,
          row_number() over (partition by user_id order by created_time, bet_id) as rank
        from contract_bets
        where contract_id = $1 and amount > 0 and coalesce(is_redemption, 0) = 0
      ) x
      join contracts c on c.id = $1
      join users u on u.id = x.user_id
      where x.rank = 1 and c.resolution_time is not null and (
        (x.answer_id is null and c.resolution in ('YES', 'NO') and x.outcome = c.resolution)
        or (x.answer_id = c.resolution and x.outcome = 'YES')
      )
      order by x.created_time, x.user_id
      limit 1`,
      `select m.user_id, m.profit, ${FACE_COLUMNS}
      from user_contract_metrics m
      join contracts c on c.id = m.contract_id
      join users u on u.id = m.user_id
      where m.contract_id = $1 and m.answer_id is null
        and c.resolution_time is not null and m.profit > 0
      order by m.profit desc, m.user_id
      limit 1`,
    ].join(';\n'),
    [id]
  )
  if (!marketRows.length) throw new APIError(404, 'Market not found')

  const caller = callerRows[0] as CallerRow | undefined
  const winner = winnerRows[0] as (FaceRow & { profit: number }) | undefined
  return {
    hasApiBets: !!(apiRows[0] as { has_api_bets: number } | undefined)?.has_api_bets,
    ...(caller && {
      firstCaller: {
        ...face(caller),
        outcome: caller.outcome,
        ...(caller.answer_id && { answerId: caller.answer_id }),
        prob: caller.prob_before,
        time: caller.created_time,
      },
    }),
    ...(winner && { biggestWinner: { ...face(winner), profit: winner.profit } }),
  } satisfies MarketPageDetails
}

function face(row: FaceRow): MarketFace {
  const avatarUrl = row.avatar_url && row.avatar_url !== DEFAULT_AVATAR_URL ? row.avatar_url : null
  return {
    id: row.user_id,
    username: row.username,
    name: row.name || row.username,
    ...(avatarUrl && { avatarUrl }),
  }
}
