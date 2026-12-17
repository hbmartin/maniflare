import type { MarketFace, MarketPageDetails } from 'common/api/market-page'
import { DEFAULT_AVATAR_URL } from 'common/user'
import { WAITING_HOLDERS_SQL } from 'shared/supabase/contracts'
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
  prob: number
  bought_time: number
}

const FACE_COLUMNS = `u.username, u.data ->> '$.name' as name, u.data ->> '$.avatarUrl' as avatar_url`

/**
 * What the market page shows beyond the Market, in one D1 batch: whether any
 * Bet came through the API (the Bets tab offers to hide them only then), how
 * many Members hold shares in an outcome still to settle (the closed banner's
 * count) and, once the Market resolved, its first caller and biggest winner.
 */
export const getMarketPageDetails: APIHandler<'market/:id/page-details'> = async ({ id }) => {
  const pg = createSupabaseDirectClient()
  const [marketRows, apiRows, waitingRows, callerRows, winnerRows] = await pg.multi(
    [
      `select id from contracts where id = $1`,
      `select exists (
        select 1 from contract_bets where contract_id = $1 and is_api = 1
      ) as has_api_bets`,
      WAITING_HOLDERS_SQL,
      // Each Member's first Bet: a purchase, not a sale or the redemptions a
      // multiple-choice Bet makes on the other answers, ordered by when its
      // shares were first bought. A Limit order counts from its first fill,
      // at its limit Chance; a Bet stored before fills were recorded, from
      // when it was placed. The earliest of those on the winning side is the
      // first caller. On a versus Market (two answers that sum to one, no
      // answers added) NO on one answer backs the other, as the page offers.
      `with bought as (
        select b.user_id, b.outcome, b.answer_id, b.prob_before, b.created_time, b.bet_id,
          b.data ->> '$.limitProb' as limit_prob,
          coalesce(
            (select min(f.value ->> '$.timestamp') from json_each(b.data, '$.fills') f
              where f.value ->> '$.amount' > 0),
            b.created_time
          ) as bought_time
        from contract_bets b
        where b.contract_id = $1 and b.amount > 0 and coalesce(b.is_redemption, 0) = 0
      ),
      firsts as (
        select *, row_number() over (
          partition by user_id order by bought_time, created_time, bet_id
        ) as rank
        from bought
      )
      select x.user_id, x.outcome, x.answer_id, x.bought_time,
        case when x.limit_prob is not null and x.bought_time > x.created_time
          then x.limit_prob else x.prob_before end as prob,
        ${FACE_COLUMNS}
      from firsts x
      join contracts c on c.id = $1
      join users u on u.id = x.user_id
      where x.rank = 1 and c.resolution_time is not null and (
        (x.answer_id is null and c.resolution in ('YES', 'NO') and x.outcome = c.resolution)
        or (x.answer_id = c.resolution and x.outcome = 'YES')
        or (
          x.outcome = 'NO' and x.answer_id <> c.resolution
          and c.data ->> '$.addAnswersMode' = 'DISABLED'
          and c.data ->> '$.shouldAnswersSumToOne' = 1
          and c.outcome_type = 'MULTIPLE_CHOICE'
          and (select count(*) from answers a where a.contract_id = c.id) = 2
          and exists (select 1 from answers a where a.contract_id = c.id and a.id = c.resolution)
          and exists (select 1 from answers a where a.contract_id = c.id and a.id = x.answer_id)
        )
      )
      order by x.bought_time, x.user_id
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
    waitingHolders: Number((waitingRows[0] as { count: number } | undefined)?.count ?? 0),
    ...(caller && {
      firstCaller: {
        ...face(caller),
        outcome: caller.outcome,
        ...(caller.answer_id && { answerId: caller.answer_id }),
        prob: caller.prob,
        time: caller.bought_time,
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
