import { Answer } from 'common/answer'
import { getCpmmProbability } from 'common/calculate-cpmm'
import { CPMMContract, CPMMMultiContract } from 'common/contract'
import {
  DRIZZLE_CLOCK_ERROR_MS,
  DRIZZLE_PRICE_WINDOW_MS,
  getDeepeningLoss,
  getReferenceProbs,
  isSamePrice,
  isSettledDeepening,
  PoolDeepening,
  PricedPool,
} from 'common/liquidity-drizzle'
import { NOW_MS } from 'shared/db/sql'
import { SupabaseDirectClient } from 'shared/supabase/init'

// A price as the drizzle's check found it: what it was, its time-weighted
// average over the window, whether its moves in the window read as one path
// that ends at it, and the range of prices that liquidity going into its
// pool is checked against (common/src/liquidity-drizzle.ts).
export type DrizzlePriceCheck = {
  probNow: number
  timeWeightedProb: number
  unbroken: boolean
  referenceProbs: number[]
}

export type DrizzlePriceSnapshot = {
  // The market's own price, where it has one pool (cpmm-1).
  market?: DrizzlePriceCheck
  // Each unresolved answer's price, on a multiple choice market: all of them,
  // or the one asked for.
  answers: { [answerId: string]: DrizzlePriceCheck }
  // On a market whose answers sum to one: an answer was made inside the
  // window, or within DRIZZLE_CLOCK_ERROR_MS before it (its time is stamped
  // before it commits). Adding one re-prices the others, and no bet records
  // that, so their averages can't be trusted until the window has passed. A
  // market's own first answers count too: they can't be told for certain
  // from one added in the same millisecond, so a new market waits out its
  // first window.
  answerAddedInWindow: boolean
}

type SnapshotRow = {
  now_ms: number
  mechanism: string
  pool: { YES: number; NO: number } | null
  p: number | null
  sums_to_one: boolean | null
  answer_added_in_window: boolean
  answers: {
    id: string
    poolYes: number
    poolNo: number
    p: number | null
    resolved: boolean
  }[]
  moves: {
    answerId: string | null
    weightedSeconds: number
    coveredSeconds: number
    lastMoveMs: number
    lastProbAfter: number
    widestBreak: number
    hasTie: boolean
    minProb: number
    maxProb: number
    totalMovement: number
    openedInWindow: boolean
  }[]
}

// Every price of a market the drizzle could deepen (or of the one answer
// asked for), with its time-weighted average over the last
// DRIZZLE_PRICE_WINDOW_MS, or since its pool was made if that is later: a
// pool had no price before it was made.
//
// One statement, so the pools and the bets are read as of the same moment,
// and the window ends at that moment on the database's clock. The price
// history is the bets that moved a price (prob_before <> prob_after), each
// giving the price that stood before it. That includes a trade's legs on a
// market's other answers, which are recorded as redemptions; rows whose two
// prices are equal (redemption pairs, resting orders) carry an old price and
// are left out. Bets are taken in the order of their times, and the query
// also reports whether they join up in that order (PriceMoves). A bet's time
// counts from the window's opening at the earliest and from now at the
// latest; bets from DRIZZLE_CLOCK_ERROR_MS before the opening are read too,
// as their prices can have taken hold inside the window.
//
// A drizzle reads this and the pools it adds to in the write coordinator,
// where bets and new answers run too: then nothing can have changed a price
// in between, and the pools it reads are the ones this found
// (getDrizzleLossWaitReason checks that they are).
export const getDrizzlePriceSnapshot = async (
  pg: SupabaseDirectClient,
  contractId: string,
  answerId?: string
): Promise<DrizzlePriceSnapshot | undefined> => {
  const raw = await pg.oneOrNone<
    Omit<SnapshotRow, 'pool' | 'answers' | 'moves'> & {
      pool: string | null
      answers: string
      moves: string
    }
  >(
    `with clock as (
      select ${NOW_MS} as now_ms, ${NOW_MS} - $2 as window_start
    ),
    market as (
      select c.id, c.mechanism, c.data, c.created_time
      from contracts c
      where c.id = $1
    ),
    moves as (
      select b.answer_id, b.created_time as stamped, b.bet_id,
        b.prob_before, b.prob_after,
        max(clock.window_start,
          coalesce(a.created_time, m.created_time, clock.window_start))
          as opening
      from contract_bets b
      cross join clock
      cross join market m
      left join answers a on a.id = b.answer_id
      where b.contract_id = $1
        and ($4 is null or b.answer_id = $4)
        and b.created_time > clock.window_start - $3
        and b.prob_before is not null
        and b.prob_after is not null
        and b.prob_before <> b.prob_after
    ),
    timed as (
      select mv.*,
        min(max(mv.stamped, mv.opening), clock.now_ms) as at
      from moves mv, clock
    ),
    segments as (
      select t.answer_id, t.at, t.prob_before, t.prob_after,
        (t.at - coalesce(lag(t.at) over in_order, t.opening)) / 1000.0
          as seconds,
        abs(t.prob_before - lag(t.prob_after) over in_order)
          / nullif(max(t.prob_before, lag(t.prob_after) over in_order), 0)
          as path_break,
        t.stamped = lag(t.stamped) over in_order as tied,
        lead(t.bet_id) over in_order is null as is_last,
        t.opening > clock.window_start as opened_in_window
      from timed t, clock
      window in_order as (
        partition by t.answer_id order by t.stamped, t.bet_id
      )
    ),
    by_answer as (
      select answer_id,
        sum(prob_before * seconds) as weighted_seconds,
        sum(seconds) as covered_seconds,
        max(at) as last_move,
        max(prob_after) filter (where is_last) as last_prob_after,
        coalesce(max(path_break), 0) as widest_break,
        coalesce(max(tied), 0) as has_tie,
        min(min(prob_before), min(prob_after)) as min_prob,
        max(max(prob_before), max(prob_after)) as max_prob,
        sum(abs(prob_after - prob_before)) as total_movement,
        max(opened_in_window) as opened_in_window
      from segments
      group by answer_id
    )
    select
      clock.now_ms as now_ms,
      m.mechanism as mechanism,
      m.data -> '$.pool' as pool,
      m.data ->> '$.p' as p,
      m.data ->> '$.shouldAnswersSumToOne' as sums_to_one,
      exists (
        select 1 from answers a
        where a.contract_id = m.id
          and a.created_time > clock.window_start - $3
      ) as answer_added_in_window,
      (
        select json_group_array(json_object(
          'id', a.id,
          'poolYes', a.pool_yes,
          'poolNo', a.pool_no,
          'p', a.p,
          'resolved', a.resolution is not null
        ))
        from answers a
        where a.contract_id = m.id
          and ($4 is null or a.id = $4)
      ) as answers,
      (
        select json_group_array(json_object(
          'answerId', s.answer_id,
          'weightedSeconds', s.weighted_seconds,
          'coveredSeconds', s.covered_seconds,
          'lastMoveMs', s.last_move,
          'lastProbAfter', s.last_prob_after,
          'widestBreak', s.widest_break,
          'hasTie', s.has_tie,
          'minProb', s.min_prob,
          'maxProb', s.max_prob,
          'totalMovement', s.total_movement,
          'openedInWindow', s.opened_in_window
        ))
        from by_answer s
      ) as moves
    from market m, clock`,
    [
      contractId,
      DRIZZLE_PRICE_WINDOW_MS,
      DRIZZLE_CLOCK_ERROR_MS,
      answerId ?? null,
    ]
  )
  const parse = <T>(json: unknown): T =>
    (typeof json === 'string' ? JSON.parse(json) : json) as T
  const row: SnapshotRow | undefined = raw
    ? {
        ...raw,
        pool: parse(raw.pool),
        answers: parse(raw.answers),
        moves: parse(raw.moves),
      }
    : undefined
  if (!row) return undefined

  const now = Number(row.now_ms)
  const movesByAnswer = new Map(row.moves.map((m) => [m.answerId, m]))
  const check = (
    probNow: number,
    answerId: string | null
  ): DrizzlePriceCheck => {
    const moved = movesByAnswer.get(answerId)
    return getReferenceProbs({
      probNow,
      moves: moved && {
        weightedSeconds: Number(moved.weightedSeconds),
        coveredSeconds: Number(moved.coveredSeconds),
        lastMoveTime: Number(moved.lastMoveMs),
        lastProbAfter: Number(moved.lastProbAfter),
        widestBreak: Number(moved.widestBreak),
        hasTie: Boolean(moved.hasTie),
        minProb: Number(moved.minProb),
        maxProb: Number(moved.maxProb),
        totalMovement: Number(moved.totalMovement),
        openedInWindow: Boolean(moved.openedInWindow),
      },
      now,
    })
  }

  const snapshot: DrizzlePriceSnapshot = {
    answers: {},
    answerAddedInWindow:
      Boolean(row.sums_to_one) && Boolean(row.answer_added_in_window),
  }
  if (row.mechanism === 'cpmm-1' && row.pool) {
    snapshot.market = check(
      getCpmmProbability(row.pool, Number(row.p ?? 0.5)),
      null
    )
  }
  for (const a of row.answers) {
    if (a.resolved) continue
    const pool = { YES: Number(a.poolYes), NO: Number(a.poolNo) }
    snapshot.answers[a.id] = check(
      getCpmmProbability(pool, Number(a.p ?? 0.5)),
      a.id
    )
  }
  return snapshot
}

// Why the drizzle can't go by the check for a market's own pending liquidity
// on this run, if it can't: undefined means the check covers every pool the
// liquidity would go into. `contract` is the market as read inside the
// drizzle's transaction; its liquidity goes into every unresolved answer's
// pool.
export const getDrizzleWaitReason = (
  snapshot: DrizzlePriceSnapshot | undefined,
  contract: CPMMContract | CPMMMultiContract
) => {
  if (!snapshot) return 'no price check'
  if (contract.mechanism === 'cpmm-1')
    return snapshot.market ? undefined : 'a price the check has not seen'
  for (const answer of contract.answers) {
    if (answer.resolution) continue
    const reason = getAnswerDrizzleWaitReason(snapshot, answer)
    if (reason) return reason
  }
  return undefined
}

// The same for one answer's own pending liquidity, which goes into that
// answer's pool alone.
export const getAnswerDrizzleWaitReason = (
  snapshot: DrizzlePriceSnapshot | undefined,
  answer: Pick<Answer, 'id'>
) => {
  if (!snapshot) return 'no price check'
  if (snapshot.answerAddedInWindow) return 'an answer added in the window'
  if (!snapshot.answers[answer.id]) return 'a price the check has not seen'
  return undefined
}

// A pool the drizzle would put liquidity into (an answer's, or a binary
// market's own): as read inside the drizzle's transaction, and as it would be
// with the liquidity in.
export type DrizzledPool = {
  answerId?: string
  before: PricedPool
  after: PricedPool
}

const isSamePool = (a: PricedPool, b: PricedPool) =>
  a.pool.YES === b.pool.YES && a.pool.NO === b.pool.NO && a.p === b.p

// Why `amount` of liquidity shouldn't go into `pools` on this run, if it
// shouldn't: undefined means that prices going back to where the check found
// them over the window would cost it no more than the share allowed
// (common/src/liquidity-drizzle.ts). A pool that takes none of the liquidity
// isn't checked. A pool whose price isn't the one the check read has been
// traded since, which the drizzle's lock should rule out: it waits.
export const getDrizzleLossWaitReason = (
  snapshot: DrizzlePriceSnapshot | undefined,
  pools: DrizzledPool[],
  amount: number
) => {
  if (!snapshot) return 'no price check'
  if (!(amount > 0)) return 'nothing to add'
  const deepenings: PoolDeepening[] = []
  for (const { answerId, before, after } of pools) {
    if (isSamePool(before, after)) continue
    const check =
      answerId === undefined ? snapshot.market : snapshot.answers[answerId]
    if (!check) return 'a price the check has not seen'
    if (!isSamePrice(getCpmmProbability(before.pool, before.p), check.probNow))
      return 'a price that changed while it was being checked'
    deepenings.push({ before, after, referenceProbs: check.referenceProbs })
  }
  const loss = getDeepeningLoss(deepenings)
  if (isSettledDeepening(loss, amount)) return undefined
  if (!Number.isFinite(loss)) return 'prices the check cannot work with'
  const percent = ((100 * loss) / amount).toFixed(2)
  return `prices that have not settled (at their recent prices the liquidity would be down ${percent}%)`
}
