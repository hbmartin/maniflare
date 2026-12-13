import { groupBy, sortBy, uniq } from 'lodash'
import { getCpmmProbability } from 'common/calculate-cpmm'
import {
  BetProbRow,
  buildMarketProbsHistory,
  MarketProbs,
  MarketProbsHistory,
  PROBS_HISTORY_MAX_FRAMES,
  PROBS_HISTORY_MAX_WINDOW_MS,
  probsHistoryFrameTimes,
} from 'common/market-probs-history'
import { MINUTE_MS } from 'common/util/time'
import { createComputeSlots } from 'shared/helpers/compute-slots'
import { createTtlCache } from 'shared/helpers/ttl-cache'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { APIError, APIHandler } from './helpers/endpoint'

// The election map's rewind asks every viewer for the same few keys within a
// step, and on election night one key reads tens of thousands of bets, so
// each isolate keeps a key's result for a minute.
const historyCache = createTtlCache<MarketProbsHistory>({
  ttlMs: MINUTE_MS,
  maxEntries: 100,
})
// Each miss scans its bets, so an isolate runs only a few at once. The map
// needed five keys (446 markets). Requests that miss the same key together
// each compute it (see ttl-cache) and each take a slot, so a burst of
// identical cold requests can also get the 503; a retry a moment later finds
// the key cached. Bounding the scans matters more than those retries, and
// nothing in the app calls this endpoint now. A slot nobody released is freed
// after ten minutes, twice the Worker's CPU limit.
const computeSlots = createComputeSlots({ max: 8, staleMs: 10 * MINUTE_MS })

export const getMarketProbsHistory: APIHandler<'market-probs-history'> = async (
  props,
  _auth,
  request
) => {
  const { start, step } = props
  const { signal } = request
  const ids = sortBy(uniq(props.ids))
  const now = Date.now()
  if (start > now) throw new APIError(400, 'start is in the future')
  if (now - start > PROBS_HISTORY_MAX_WINDOW_MS)
    throw new APIError(400, 'start is more than 72 hours ago')
  if (Math.floor((now - start) / step) + 1 > PROBS_HISTORY_MAX_FRAMES)
    throw new APIError(400, `More than ${PROBS_HISTORY_MAX_FRAMES} frames`)

  return await historyCache.get(
    JSON.stringify([start, step, ids]),
    async () => {
      const release = computeSlots.tryAcquire(signal)
      if (!release)
        throw new APIError(503, 'Market history is busy, try again shortly', {
          busy: true,
        })
      try {
        return await computeHistory(ids, start, step, now)
      } finally {
        release()
      }
    },
    signal
  )
}

async function computeHistory(
  ids: string[],
  start: number,
  step: number,
  now: number
): Promise<MarketProbsHistory> {
  const pg = createSupabaseDirectClient()
  // Bets through now, not just through the last frame: a series opens at its
  // first bet's probBefore, and sits at its current probability only if it
  // had no bet since `start` at all. Each series' bets are folded per frame
  // in SQL (frame k holds bets after frame k-1, up to and including its
  // time), so a busy market returns one row per frame, not one per bet.
  const [contracts, answers, buckets] = (await pg.multi(
    `select id, mechanism, data ->> '$.p' as p, data ->> '$.pool' as pool
     from contracts
     where id in ($1:list);
     select contract_id, id, pool_yes, pool_no, p from answers
     where contract_id in ($1:list);
     select contract_id as "contractId", answer_id as "answerId", frame,
       first_prob_before as "probBefore", last_prob_after as "probAfter"
     from (
       select contract_id, answer_id, frame,
         first_value(prob_before) over (
           partition by contract_id, answer_id, frame order by created_time, seq
         ) as first_prob_before,
         first_value(prob_after) over (
           partition by contract_id, answer_id, frame
           order by created_time desc, seq desc
         ) as last_prob_after,
         row_number() over (
           partition by contract_id, answer_id, frame order by created_time, seq
         ) as n
       from (
         select contract_id, answer_id, prob_before, prob_after, created_time,
           rowid as seq,
           -- ceil((created_time - start) / step); created_time > start
           cast((created_time - $2) * 1.0 / $3 as integer)
             + ((created_time - $2) * 1.0 / $3
               > cast((created_time - $2) * 1.0 / $3 as integer)) as frame
         from contract_bets
         where contract_id in ($1:list)
           and created_time > $2
           and prob_before is not null
           and prob_after is not null
       )
     )
     where n = 1;`,
    [ids, start, step]
  )) as [
    {
      id: string
      mechanism: string
      p: number
      pool: string
    }[],
    {
      contract_id: string
      id: string
      pool_yes: number
      pool_no: number
      p: number
    }[],
    (Omit<BetProbRow, 'createdTime'> & { frame: number })[],
  ]

  // Current probabilities from the pools, the fallback for a series with no
  // bet since `start`. Not answers.prob: resolving sets it to the result, so
  // an answer resolved without a bet since `start` would show its result in
  // every earlier frame.
  const answersByContract = groupBy(answers, (a) => a.contract_id)
  const current: { [contractId: string]: MarketProbs } = Object.fromEntries(
    contracts.map((c) => [
      c.id,
      c.mechanism === 'cpmm-1'
        ? { prob: getCpmmProbability(JSON.parse(c.pool), c.p) }
        : {
            answerProbs: Object.fromEntries(
              (answersByContract[c.id] ?? []).map((a) => [
                a.id,
                getCpmmProbability({ YES: a.pool_yes, NO: a.pool_no }, a.p),
              ])
            ),
          },
    ])
  )

  // A frame's bucket acts as one bet placed at the frame's time.
  const bets: BetProbRow[] = buckets.map(({ frame, ...bucket }) => ({
    ...bucket,
    createdTime: start + frame * step,
  }))
  const times = probsHistoryFrameTimes(start, step, now)
  return { times, markets: buildMarketProbsHistory(times, current, bets) }
}
