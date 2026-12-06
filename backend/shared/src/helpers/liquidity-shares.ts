import { groupBy, max, min, orderBy } from 'lodash'

import { convertLiquidity } from 'common/db/convert'
import { answerP } from 'common/answer'
import { APIError } from 'common/api/utils'
import {
  getCpmmMultiSumToOneShareIssueValue,
  getCpmmProbability,
  getLiquidityIssue,
} from 'common/calculate-cpmm'
import {
  Contract,
  isMultiCpmm,
  LP_UNITS_ENABLED,
  marketUsesLpUnits,
  usesLpUnits,
} from 'common/contract'
import { getNewLiquidityProvision } from 'common/add-liquidity'
import { DRIZZLE_PRICE_WINDOW_MS } from 'common/liquidity-drizzle'
import {
  getJointPending,
  getLiquidityPoolsAndBuckets,
  getPendingBucketSplit,
  getPendingReconciliation,
  getPendingWriteSlack,
} from 'common/liquidity-units'
import { SupabaseTransaction } from 'shared/supabase/init'
import { insertLiquidity } from 'shared/supabase/liquidity'

export type LiquidityIssue = {
  shares: number
  // Rows of amount 0 due before the answer's own (getLiquidityIssue).
  adjustments: { userId: string; shares: number }[]
}

// The LP shares a new answer's liquidity is issued, on a multiple choice
// market whose answers sum to one and that keeps LP shares
// (marketUsesLpUnits). Every other add waits as its provider's own pending
// liquidity and is issued shares as the drizzle deploys it, once the prices
// have settled (common/src/liquidity-units.ts); an answer's cost goes
// straight into the pools, so it is priced here instead: at the most the
// pools are worth at their prices now or at any price their bets started or
// ended at over the drizzle's window, for each answer whose price is still
// the last one its bets left (getCpmmMultiSumToOneShareIssueValue), with the
// pending liquidity that belongs to every provider, less the answer's own
// riskless `cost` in every outcome. Only bets that moved a price count: the
// rows of amount 0 a split writes for the positions it converts move none.
// With no such bets in the window, or where an earlier answer's split has
// moved an answer since its last one, that answer is priced where it is now
// (an earlier answer's own stamp says nothing of the prices). An answer no
// split has moved since its last bet keeps the prices of its bets in the
// window, before a split or after: the most the pools were worth over it.
// Also the rows of amount 0
// due first: the grant to the first provider where nobody holds shares, and
// an offset bringing the answer's creator back to 0 shares if old rows left
// them below it.
//
// Undefined, for main's row at par, on any other market. Pass the market
// as the split leaves it: priced before the split, the split's own repricing
// of the old pools would go to the answer's creator. Throws on a resolved market, and where the pools can't be
// priced.
export const getNewAnswerLiquidityIssue = async (
  tx: SupabaseTransaction,
  // The Market as the new answer leaves it: its answers' pools after the
  // split, the new answer among them.
  contract: Contract,
  userId: string,
  cost: number,
  // The answer being created, whose own split this prices.
  newAnswerId?: string
): Promise<LiquidityIssue | undefined> => {
  const contractId = contract.id
  if (!usesLpUnits(contract) || !isMultiCpmm(contract)) return undefined
  if (contract.isResolved || contract.resolutionTime)
    throw new APIError(403, 'This market has already resolved')
  if (contract.answers.some((a) => a.resolution || a.resolutionTime))
    throw new APIError(403, 'This market has a resolved answer')
  const liquidities = await tx.map(
    `select * from contract_liquidity where contract_id = $1`,
    [contractId],
    convertLiquidity
  )
  if (!marketUsesLpUnits(contract, liquidities)) return undefined
  const market = getLiquidityPoolsAndBuckets(contract)
  if (!market || market.pools.kind !== 'linked') return undefined

  const since = Date.now() - DRIZZLE_PRICE_WINDOW_MS
  // Each answer's prices nearest its centre from below and above, of every
  // one its price-moving bets started or ended at, and the last price they
  // left. Redemptions included: a trade's legs on the other answers are
  // written as redemptions, and move their prices (as
  // update-contract-metrics-core counts them). Rows that move no price (a
  // split's conversion of a position, at the price after it) are left out,
  // or the newest of them would pass for the last price, and make the
  // prices before the split count.
  const bets = await tx.manyOrNone<{
    answer_id: string
    bet_id: string
    created_time: number
    prob_before: number | null
    prob_after: number | null
  }>(
    `select answer_id, bet_id, created_time, prob_before, prob_after
    from contract_bets
    where contract_id = $1 and answer_id in ($3:list)
      and created_time > $2
      and prob_before is not prob_after`,
    [contractId, since, contract.answers.map((a) => a.id)]
  )
  const centres = Object.fromEntries(
    contract.answers.map((a) => [a.id, answerP(a)])
  )
  const rows = Object.entries(groupBy(bets, 'answer_id')).map(
    ([answerId, answerBets]) => {
      const centre = centres[answerId]
      const prices = answerBets
        .flatMap((b) => [b.prob_before, b.prob_after])
        .filter((q): q is number => q != null)
      const below = max(prices.filter((q) => q <= centre))
      const above = min(prices.filter((q) => q >= centre))
      const [latest] = orderBy(
        answerBets,
        ['created_time', 'bet_id'],
        ['desc', 'desc']
      )
      return {
        answerId,
        visited: [below, above].filter((q): q is number => q != null),
        last: latest.prob_after == null ? NaN : latest.prob_after,
      }
    }
  )
  // An answer's prices from its bets count only while its price is still
  // the last one they left: a split (this one, or an earlier answer's)
  // re-solves every pool, and one it moved is priced where it is now. With
  // no bets in the window, every answer is priced where it is now.
  const answersById = Object.fromEntries(contract.answers.map((a) => [a.id, a]))
  const visitedByAnswer: { [answerId: string]: number[] } = Object.fromEntries(
    rows.flatMap(({ answerId, visited, last }) => {
      const answer = answersById[answerId]
      if (!answer || answerId === newAnswerId) return []
      const now = getCpmmProbability(
        { YES: answer.poolYes, NO: answer.poolNo },
        answerP(answer)
      )
      return Math.abs(now - last) <= 1e-9 ? [[answerId, visited]] : []
    })
  )
  // Pending liquidity of its provider's own is no part of what the shares
  // own (getJointPending).
  const jointPending = getJointPending(
    getPendingBucketSplit(market.buckets, liquidities)
  )
  const poolValue =
    getCpmmMultiSumToOneShareIssueValue(
      market.pools.answers,
      jointPending,
      visitedByAnswer
    ) - cost
  if (!(Number.isFinite(poolValue) && poolValue > 0))
    throw new APIError(
      500,
      `Market ${contractId}'s pools have no value to price liquidity at`
    )

  const issue = getLiquidityIssue(liquidities, userId, cost, poolValue)
  if (!Number.isFinite(issue.shares))
    throw new APIError(
      500,
      `Liquidity of ${cost} can't be issued shares in market ${contractId}`
    )
  return issue
}

// What is left of a pending balance once `taken` comes off the balance
// `read`: a rounding below 0 is kept as 0, so no balance is ever written below
// 0, and where all of it goes (`all`), a rounding above is 0 too
// (getPendingWriteSlack). Anything else is kept exactly. Undefined where it
// would leave more than a rounding below 0: the balance isn't what was read.
const pendingLeft = ({ taken, read, all }: PendingTaken) => {
  const slack = getPendingWriteSlack(read, taken)
  const left = read - taken
  if (left < -slack) return undefined
  return all && left <= slack ? 0 : Math.max(0, left)
}

type PendingTaken = { taken: number; read: number; all: boolean }

// Refuses taking `taken` off a balance a double can't take it off: at Ṁ1e9
// pending, Ṁ1e-8 less is Ṁ1e9 again. The amount would be paid out, to a
// provider or into the pools, with nothing taken off for it, so repeated
// small takes would make mana. The balance must come down by at least half
// of what is taken; the rest is the rounding any double sum makes.
const assertTakesOff = ({ taken, read, all }: PendingTaken, left: number) => {
  if (all || !(taken > 0)) return
  if (read - left < taken / 2)
    throw new APIError(
      400,
      'That amount is too small to take off this much pending liquidity exactly. Try a larger amount.'
    )
}

// The SQL for a stored balance that isn't within 1e-12 of the one read.
const notAsRead = (column: string) =>
  `abs(coalesce(${column}, 0) - $(read)) > 1e-12 * max(1, abs($(read)))`

// Takes `taken` off the market's own pending liquidity, or an answer's, as
// read (pendingLeft), and returns the balance as written. Stages the write,
// with a check that the balance is still the one read. Throws where taking it
// off would leave more than a rounding below 0.
export const takeOffPending = async (
  tx: SupabaseTransaction,
  contractId: string,
  answerId: string | undefined,
  taken: PendingTaken
) => {
  const left = pendingLeft(taken)
  if (left === undefined)
    throw new APIError(
      500,
      `The pending liquidity of ${
        answerId === undefined ? `market ${contractId}` : `answer ${answerId}`
      } is not what was read`
    )
  assertTakesOff(taken, left)
  const values = { contractId, answerId, left, read: taken.read }
  if (answerId === undefined) {
    tx.assert(
      `select 1 from contracts where id = $(contractId)
        and ${notAsRead(`data ->> '$.subsidyPool'`)}`,
      values
    )
    await tx.none(
      `update contracts set data = json_set(data, '$.subsidyPool', $(left))
      where id = $(contractId)`,
      values
    )
  } else {
    tx.assert(
      `select 1 from answers
      where id = $(answerId) and contract_id = $(contractId)
        and ${notAsRead('subsidy_pool')}`,
      values
    )
    await tx.none(
      `update answers set subsidy_pool = $(left)
      where id = $(answerId) and contract_id = $(contractId)`,
      values
    )
  }
  return left
}

// Takes `taken` off a row's own pending liquidity the same way
// (takeOffPending), from the value it was read as. Returns false, writing
// nothing, where that would leave more than a rounding below 0, and refuses
// an amount too small to take off it; the write it stages checks that the
// row still holds what was read.
export const takeOffRowPending = async (
  tx: SupabaseTransaction,
  contractId: string,
  rowId: string,
  taken: PendingTaken
) => {
  const left = pendingLeft(taken)
  if (left === undefined) return false
  assertTakesOff(taken, left)
  await setRowPending(tx, contractId, rowId, taken.read, left)
  return true
}

const setRowPending = async (
  tx: SupabaseTransaction,
  contractId: string,
  rowId: string,
  read: number,
  pending: number
) => {
  const values = { contractId, rowId, read, pending }
  tx.assert(
    `select 1 from contract_liquidity
    where contract_id = $(contractId) and liquidity_id = $(rowId)
      and ${notAsRead(`data ->> '$.pending'`)}`,
    values
  )
  await tx.none(
    `update contract_liquidity
    set data = json_set(data, '$.pending', $(pending))
    where contract_id = $(contractId) and liquidity_id = $(rowId)`,
    values
  )
}

// Stages a row's part of a drizzle run: its pending lowered from what it was
// read as, its LP shares and the part's record, with a check that its
// pending is still the one read.
export const setRowDeployed = async (
  tx: SupabaseTransaction,
  contractId: string,
  rowId: string,
  read: number,
  row: { pending: number; shares: number; deploys: unknown }
) => {
  const values = {
    contractId,
    rowId,
    read,
    pending: row.pending,
    shares: row.shares,
    deploys: JSON.stringify(row.deploys),
  }
  tx.assert(
    `select 1 from contract_liquidity
    where contract_id = $(contractId) and liquidity_id = $(rowId)
      and ${notAsRead(`data ->> '$.pending'`)}`,
    values
  )
  await tx.none(
    `update contract_liquidity
    set data = json_set(data, '$.pending', $(pending), '$.shares', $(shares),
      '$.deploys', json($(deploys)))
    where contract_id = $(contractId) and liquidity_id = $(rowId)`,
    values
  )
}

// Whether a market that can keep LP shares (usesLpUnits) does now: once the
// switch is on, or once any of its rows carries them. Read it before staging
// writes.
export const marketKeepsLpUnits = async (
  tx: SupabaseTransaction,
  contractId: string
) =>
  LP_UNITS_ENABLED ||
  (
    await tx.one<{ units: number }>(
      `select exists (
        select 1 from contract_liquidity
        where contract_id = $1 and json_type(data, '$.shares') is not null
      ) as units`,
      [contractId]
    )
  ).units === 1

// Brings the pending liquidity the market's rows say they own down to what
// each bucket holds, where they say more (getPendingReconciliation): a
// scheduler from before LP shares drizzled a bucket as if all of it were
// joint, and the rows still say what was there. Call it in the write
// coordinator, before an add is counted in, so the new deposit is its
// provider's own whole: an earlier claim then takes none of it. Reads, then
// stages the rows' new pending; returns the rows it lowered.
export const reconcileOwnPending = async (
  tx: SupabaseTransaction,
  contractId: string
) => {
  const changes = await readPendingReconciliation(tx, contractId)
  await writePendingReconciliation(tx, contractId, changes)
  return changes
}

/** The reads of reconcileOwnPending, for a caller with more to read. */
export const readPendingReconciliation = async (
  tx: SupabaseTransaction,
  contractId: string
) => {
  const owners = await tx.map(
    `select * from contract_liquidity
    where contract_id = $1 and json_type(data, '$.shares') is not null
      and coalesce(data ->> '$.pending', 0) > 0`,
    [contractId],
    convertLiquidity
  )
  if (owners.length === 0) return []
  const [[market], answers] = await tx.multi<{
    id?: string
    pending: number
  }>(
    `select coalesce(data ->> '$.subsidyPool', 0) as pending
    from contracts where id = $1;
    select id, coalesce(subsidy_pool, 0) as pending
    from answers where contract_id = $1`,
    [contractId]
  )
  return getPendingReconciliation(
    {
      market: market.pending,
      answers: Object.fromEntries(answers.map((a) => [a.id, a.pending])),
    },
    owners
  )
}

/** Stages the rows' new pending, as readPendingReconciliation found it. */
export const writePendingReconciliation = async (
  tx: SupabaseTransaction,
  contractId: string,
  changes: Awaited<ReturnType<typeof readPendingReconciliation>>
) => {
  for (const change of changes)
    await setRowPending(tx, contractId, change.id, change.before, change.after)
}

// The rows of amount 0 an issue is due first (getNewAnswerLiquidityIssue,
// and the drizzle's), staged before the rows they are due for.
export const insertLiquidityAdjustments = async (
  tx: SupabaseTransaction,
  contract: Parameters<typeof getNewLiquidityProvision>[2],
  issue: Pick<LiquidityIssue, 'adjustments'> | undefined
) => {
  for (const { userId, shares } of issue?.adjustments ?? [])
    await insertLiquidity(tx, {
      ...getNewLiquidityProvision(userId, 0, contract),
      shares,
    })
}
