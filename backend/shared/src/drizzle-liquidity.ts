import { convertLiquidity } from 'common/db/convert'
import { CPMMContract, CPMMMultiContract, isMultiCpmm, usesLpUnits } from 'common/contract'
import {
  DRIZZLE_PENDING_THRESHOLD,
  getLiquidityDeployPlan,
  getLiquidityPoolsAndBuckets,
  hasOwnPending,
  isWritableDeployPlan,
  LIQUIDITY_MAGNITUDE_LIMIT,
  LIQUIDITY_MAGNITUDE_WRITE_LIMIT,
} from 'common/liquidity-units'
import { exactSum } from 'common/util/math'
import { APIError } from 'common/api/utils'
import {
  addCpmmLiquidity,
  addCpmmLiquidityFixedP,
  addCpmmMultiLiquidityAnswersSumToOne,
  addCpmmMultiLiquidityAnswersSumToOneV2,
  canDeployCpmmMulti2Liquidity,
  addCpmmMultiLiquidityToAnswersIndependently,
  addCpmmMultiLiquidityToAnswersIndependentlyV2,
  getCpmmProbability,
  isDeepenableProb,
} from 'common/calculate-cpmm'
import { Answer } from 'common/answer'
import { formatMoneyWithDecimals } from 'common/util/format'
import { DRIZZLE_CHECK_LIFETIME_MS } from 'common/liquidity-drizzle'
import { sumBy } from 'lodash'

import { command } from 'shared/coordinator/commands'
import {
  DrizzledPool,
  DrizzlePriceSnapshot,
  getAnswerDrizzleWaitReason,
  getDrizzleLossWaitReason,
  getDrizzlePriceSnapshot,
  getDrizzleWaitReason,
} from 'shared/drizzle-price-snapshot'
import {
  insertLiquidityAdjustments,
  marketKeepsLpUnits,
  setRowDeployed,
  takeOffPending,
} from 'shared/helpers/liquidity-shares'
import { getAnswer, updateAnswers } from 'shared/supabase/answers'
import { createSupabaseDirectClient, SupabaseTransaction } from 'shared/supabase/init'
import { updateData } from 'shared/supabase/utils'
import { getContract, log } from 'shared/utils'
import { broadcastUpdatedAnswers, broadcastUpdatedContract } from 'shared/websockets/helpers'
import { marketRevisionQuery, nextMarketRevision } from 'shared/market-revision'

// The drizzle: pending liquidity, a market's own or an answer's, put into
// the pools a part at a time while prices have settled. Each run on a market
// or an answer is a command in the write coordinator; the scheduler's job
// (scheduler/src/jobs/drizzle-liquidity.ts) finds them.
//
// (GPnn labels cite machine-checked proofs: https://github.com/evand/manifold-math/tree/main/cpmm-multi-2/proofs)

type DrizzleMarketResult = {
  // The market's pending liquidity was left where it is, because its prices
  // haven't settled.
  waits: boolean
  // It keeps LP shares, so its answers were drizzled with it.
  keepsUnits: boolean
}

// One run of the drizzle on a market's own pending liquidity. A command: in
// the write coordinator nothing can change the market's prices between the
// check of them and the write, which goes in one batch.
export const drizzleMarket = command(
  'drizzle-market',
  async ({ contractId }: { contractId: string }) => drizzleMarketMain(contractId)
)

// What a run announces once it has committed, with the market revision it
// wrote.
type Announcement = (revision: number) => void

const drizzleMarketMain = async (contractId: string): Promise<DrizzleMarketResult> => {
  const pg = createSupabaseDirectClient()
  // What the run decided, and what it announces once it has committed: an
  // open page refetches the providers' rows on hearing of the pools, and
  // before the commit it would read them as they were.
  let waitReason: string | undefined
  let waitingSlug: string | undefined
  let keepsUnits = false
  const announce: Announcement[] = []
  // The market revision the run writes, if it announces anything.
  let revision = 0
  const run = async (pgTrans: SupabaseTransaction) => {
    // Liquidity goes in at the prices of the moment, so only while prices
    // going back to where they have been would cost it little
    // (common/src/liquidity-drizzle.ts). Where they have been is read first;
    // the pools read after it are checked against it.
    const checkedAt = performance.now()
    const snapshot = await getDrizzlePriceSnapshot(pgTrans, contractId)
    const fetched = await getContract(pgTrans, contractId)
    if (!fetched) throw new APIError(404, 'Market not found')
    const contract = fetched as CPMMContract | CPMMMultiContract
    revision = nextMarketRevision(contract)

    const { subsidyPool, slug, uniqueBettorCount } = contract

    // Returns whether the liquidity waits, keeping why.
    const waits = (reason: string | undefined) => {
      waitReason = reason
      waitingSlug = slug
      return reason !== undefined
    }

    // A market that keeps LP shares: every bucket, a quarter of each add
    // at a time, issued shares at what the pools are worth now.
    if (usesLpUnits(contract) && (await marketKeepsLpUnits(pgTrans, contractId))) {
      keepsUnits = true
      waits(await drizzleUnitsMarket(pgTrans, contract, snapshot, checkedAt, announce))
      return
    }

    if ((subsidyPool ?? 0) < 1e-7) return
    // Past the magnitude limit a double's rounding of a pool side can move
    // mana: what went in could differ from what came off pending. A market
    // past it keeps its pending, paid out at resolution (it can't be
    // withdrawn from either). The pools and answers' pending the run would
    // leave are checked against it too, below.
    const sides = isMultiCpmm(contract)
      ? contract.answers.flatMap((a) => [a.poolYes, a.poolNo])
      : [contract.pool.YES, contract.pool.NO]
    if (
      !(subsidyPool <= LIQUIDITY_MAGNITUDE_LIMIT) ||
      !sides.every((x) => Math.abs(x) <= LIQUIDITY_MAGNITUDE_LIMIT)
    ) {
      waits('the market is too large to add liquidity to exactly')
      return
    }
    if (waits(getDrizzleWaitReason(snapshot, contract))) return

    const r = Math.random()
    const v = (uniqueBettorCount ?? 0) < 50 ? 0.3 : 0.6
    const amount = subsidyPool <= 1 ? subsidyPool : r * v * subsidyPool

    if (isMultiCpmm(contract)) {
      // On an independent market, answers resolve one at a time, and a resolved
      // one has paid out its pool and its subsidy and never pays out again, so
      // any share of the subsidy sent there is lost to the providers. The whole
      // amount goes to the unresolved answers, as resolution splits the
      // contract's subsidy among them (resolveMarketHelper), and as the
      // per-answer add refuses a resolved answer.
      const answers = contract.answers.filter((a) => !a.resolution)
      if (!answers.length) {
        return
      }

      // cpmm-multi-2 markets take the lossless float-p subsidy: inject the mana into BOTH reserves
      // of each answer and let that answer's p absorb it, so each probability is preserved with no
      // discarded shares (the same move the binary CPMM makes in addCpmmLiquidity). Sum-to-one
      // keeps Σ prob = 1 as a consequence (GP6a); independent answers are each their own binary
      // market. This only DEEPENS an already-converted v2 market — drizzle NEVER converts a v1
      // market (conversion is gated to an explicit user addLiquidity, so the scheduler can't flip
      // fill semantics under resting orders; see migration policy). So any in-flight v1 subsidy
      // keeps draining through the frozen v1 fixed-p path below, unchanged.
      const isV2 = contract.mechanism === 'cpmm-multi-2'

      let answerUpdates: (Partial<Answer> & { id: string })[]
      // Each answer's pool as it is and as it would be with the subsidy in.
      let drizzledPools: DrizzledPool[]
      // Shares of the subsidy that independent answers outside 1%-99% hold as
      // their own pending subsidy.
      let pendingByAnswer: [string, number][] = []
      if (isV2) {
        const poolsByAnswer = Object.fromEntries(
          answers.map((a) => [a.id, { pool: { YES: a.poolYes, NO: a.poolNo }, p: a.p }])
        )
        // With no answer inside 1%-99%, the subsidy waits.
        if (!canDeployCpmmMulti2Liquidity(poolsByAnswer)) return
        const independent = contract.shouldAnswersSumToOne
          ? undefined
          : addCpmmMultiLiquidityToAnswersIndependentlyV2(poolsByAnswer, amount)
        const newByAnswer =
          independent ?? addCpmmMultiLiquidityAnswersSumToOneV2(poolsByAnswer, amount)
        pendingByAnswer = Object.entries(independent ?? {})
          .map(([answerId, { pendingSubsidy }]): [string, number] => [answerId, pendingSubsidy])
          .filter(([, pending]) => pending > 0)
        answerUpdates = Object.entries(newByAnswer)
          .slice(0, 50_000)
          .map(([answerId, { pool, p }]) => ({
            id: answerId,
            poolYes: pool.YES,
            poolNo: pool.NO,
            p,
            prob: getCpmmProbability(pool, p),
          }))
        drizzledPools = Object.entries(newByAnswer).map(([answerId, { pool, p }]) => ({
          answerId,
          before: poolsByAnswer[answerId],
          after: { pool, p },
        }))
      } else {
        // cpmm-multi-1 (frozen v1): lossy fixed-p add, p pinned at 0.5.
        const poolsByAnswer = Object.fromEntries(
          answers.map((a) => [a.id, { YES: a.poolYes, NO: a.poolNo }])
        )
        const newPools = contract.shouldAnswersSumToOne
          ? addCpmmMultiLiquidityAnswersSumToOne(poolsByAnswer, amount)
          : addCpmmMultiLiquidityToAnswersIndependently(poolsByAnswer, amount)

        answerUpdates = Object.entries(newPools)
          .slice(0, 50_000)
          .map(([answerId, newPool]) => ({
            id: answerId,
            poolYes: newPool.YES,
            poolNo: newPool.NO,
            prob: getCpmmProbability(newPool, 0.5),
          }))
        drizzledPools = Object.entries(newPools).map(([answerId, newPool]) => ({
          answerId,
          before: { pool: poolsByAnswer[answerId], p: 0.5 },
          after: { pool: newPool, p: 0.5 },
        }))
      }

      // The part that goes into pools now, against where their prices have
      // been.
      const added = amount - sumBy(pendingByAnswer, ([, pending]) => pending)
      // An answer that takes none of it keeps its pool: not written, so an
      // answer in a state no pool can be written in doesn't stop the rest.
      // Only the pools written are held to the limit: an answer left as it
      // is, with a side at the limit, holds nothing up.
      const changedPools = drizzledPools.filter(({ before, after }) => !isSamePool(before, after))
      if (waits(tooLargeAfter(changedPools))) return
      // An answer outside 1%-99% takes its share as its own pending, which
      // the limit holds too: past it, that answer's own drizzle would never
      // take it.
      const pendingOf = Object.fromEntries(answers.map((a) => [a.id, a.subsidyPool ?? 0]))
      if (
        pendingByAnswer.some(
          ([answerId, pending]) =>
            !(Math.abs((pendingOf[answerId] ?? 0) + pending) <= LIQUIDITY_MAGNITUDE_WRITE_LIMIT)
        )
      ) {
        waits("an answer's pending liquidity would be too large to keep exactly")
        return
      }
      if (waits(getDrizzleLossWaitReason(snapshot, drizzledPools, added))) return
      if (waits(tookTooLong(checkedAt))) return

      const changed = changedPools.map(({ answerId }) => answerId)
      answerUpdates = answerUpdates.filter(({ id }) => changed.includes(id))
      if (answerUpdates.length > 0) {
        await updateAnswers(pgTrans, contractId, answerUpdates, {
          broadcast: false,
        })
        const updates = answerUpdates
        announce.push((revision) => broadcastUpdatedAnswers(contractId, updates, revision))
      }
      // The broadcast above doesn't carry subsidyPool, so send each new pending
      // balance too, or open pages count it as active liquidity.
      const pendingUpdates = pendingByAnswer.map(([answerId, pending]) => ({
        id: answerId,
        subsidyPool: (pendingOf[answerId] ?? 0) + pending,
      }))
      for (const { id, subsidyPool } of pendingUpdates)
        await pgTrans.none(`update answers set subsidy_pool = $1 where id = $2`, [subsidyPool, id])
      announce.push((revision) => broadcastUpdatedAnswers(contractId, pendingUpdates, revision))

      await updateContractAndAnnounce(
        pgTrans,
        contract,
        { subsidyPool: subsidyPool - amount },
        announce
      )
    } else {
      const { pool, p } = contract
      const { newPool, newP } = addCpmmLiquidity(pool, p, amount)

      if (!isFinite(newP)) {
        throw new APIError(500, 'Liquidity injection rejected due to overflow error.')
      }

      const drizzledPool = {
        before: { pool: { YES: pool.YES, NO: pool.NO }, p },
        after: { pool: { YES: newPool.YES, NO: newPool.NO }, p: newP },
      }
      if (waits(tooLargeAfter([drizzledPool]))) return
      if (waits(getDrizzleLossWaitReason(snapshot, [drizzledPool], amount))) return
      if (waits(tookTooLong(checkedAt))) return

      await updateContractAndAnnounce(
        pgTrans,
        contract,
        { pool: newPool, p: newP, subsidyPool: subsidyPool - amount },
        announce
      )
    }

    log(
      'added subsidy',
      formatMoneyWithDecimals(amount),
      'of',
      formatMoneyWithDecimals(subsidyPool),
      'pool to',
      slug
    )
  }
  await pg.tx(async (pgTrans) => {
    await run(pgTrans)
    // What it announces, it wrote: with the market's next revision.
    if (announce.length > 0) await pgTrans.none(marketRevisionQuery(contractId, revision))
  })
  for (const send of announce) send(revision)
  if (waitReason) log('left the subsidy of', waitingSlug, 'pending:', waitReason)
  return { waits: waitReason !== undefined, keepsUnits }
}

// Stages the market's fields, and keeps their announcement for after the
// commit, with `written`: fields written already.
const updateContractAndAnnounce = async (
  tx: SupabaseTransaction,
  contract: { id: string; visibility: CPMMContract['visibility'] },
  update: Partial<CPMMContract>,
  announce: Announcement[],
  written: Record<string, unknown> = {}
) => {
  await updateData(tx, 'contracts', 'id', { id: contract.id, ...update })
  announce.push((revision) =>
    broadcastUpdatedContract(
      contract.visibility,
      { id: contract.id, ...written, ...update },
      revision
    )
  )
}

// Keeps the announcement of fields of the market written already for after
// the commit.
const announceContract = (
  announce: Announcement[],
  contract: { id: string; visibility: CPMMContract['visibility'] },
  written: Record<string, unknown>
) =>
  announce.push((revision) =>
    broadcastUpdatedContract(contract.visibility, { id: contract.id, ...written }, revision)
  )

// One run of the drizzle on a market that keeps LP shares, in its
// transaction, in the write coordinator: every
// bucket of pending liquidity, the market's and each answer's, goes in
// together (getLiquidityDeployPlan in common/src/liquidity-units.ts). Of a
// bucket's joint part, the share the drizzle has always taken; of each add,
// a quarter of its amount, issued LP shares at what the pools and the joint
// pending are worth before any of the run goes in, so every row of the run
// gets one price. The run goes in only if the drizzle's check of the prices
// passes on every pool it changes, against the whole amount; otherwise
// nothing is written. Returns why the liquidity waits, if it does.
const drizzleUnitsMarket = async (
  tx: SupabaseTransaction,
  contract: CPMMContract | CPMMMultiContract,
  snapshot: DrizzlePriceSnapshot | undefined,
  // When the check of the prices began (performance.now()): just before
  // the snapshot was read.
  checkedAt: number,
  // The announcements of what it writes, for after the commit.
  announce: Announcement[]
): Promise<string | undefined> => {
  const { id: contractId, slug } = contract
  // A resolved market has paid its pending liquidity out (resolution
  // leaves the rows as they are, for an unresolve to restore).
  if (contract.isResolved || contract.resolutionTime) return undefined
  if (isMultiCpmm(contract) && contract.answers.some((a) => a.resolution || a.resolutionTime))
    return undefined
  const market = getLiquidityPoolsAndBuckets(contract)
  if (!market) return undefined
  const { pools, buckets } = market
  if (!(buckets.market > 0 || Object.values(buckets.answers).some((x) => x > 0))) return undefined
  const liquidities = await tx.map(
    `select * from contract_liquidity where contract_id = $1`,
    [contractId],
    convertLiquidity
  )
  // Joint pending liquidity over the threshold, or any of a row's own: a
  // row's last part takes what is left of it, however little.
  if (!(
    buckets.market > DRIZZLE_PENDING_THRESHOLD ||
    Object.values(buckets.answers).some((x) => x > DRIZZLE_PENDING_THRESHOLD) ||
    liquidities.some((l) => hasOwnPending(l) && (l.pending ?? 0) > 0)
  ))
    return undefined
  const early = getDrizzleWaitReason(snapshot, contract)
  if (early) return early

  const v = (contract.uniqueBettorCount ?? 0) < 50 ? 0.3 : 0.6
  const plan = getLiquidityDeployPlan({
    pools,
    buckets,
    liquidities,
    jointPace: { market: Math.random() * v, answer: Math.random() * 0.4 },
    now: Date.now(),
  })
  // Rows whose LP shares can't be priced (shares out, pools of no value)
  // keep their pending liquidity; the joint part still goes in.
  if (plan.rowsWait) log('left the added liquidity of', slug, 'pending:', plan.rowsWait)
  // A run with nothing to put in may still clear rows of dust, or bring
  // rows down to their part of a bucket that holds less than they say.
  if (!(plan.amount > 0) && plan.rows.length === 0) return undefined
  // Nothing is written that can't be stored as it is: a number past what a
  // double holds, a pool side at 0, a bucket below 0.
  if (!isWritableDeployPlan(plan)) return 'a plan with numbers that cannot be stored'

  if (plan.amount > 0) {
    const lossWait = getDrizzleLossWaitReason(
      snapshot,
      plan.pools.map(({ answerId, before, after }) => ({
        ...(answerId === undefined ? {} : { answerId }),
        before,
        after,
      })),
      plan.amount
    )
    if (lossWait) return lossWait
  }
  // The check of the prices still fresh enough to count, just before the
  // pools are written. Everything is written after it, the pools first.
  const late = tookTooLong(checkedAt)
  if (late) return late

  // The pools, as worked out from what was read, and what each bucket gave,
  // taken off its stored balance in SQL as the exact decimal the deposit
  // is (or the balance set to 0 where it all went), and never below 0
  // (takeOffPending): written back as a double, the balance would be
  // rounded on its own, and pending would come down by more or less than
  // the pools went up. On a multiple choice market, only the answers whose
  // pool the run changes are written, each with the same fields, as one
  // bulk update needs.
  const gaveFrom = (answerId?: string) => {
    const bucket = plan.buckets.find((b) => b.answerId === answerId)
    if (!bucket) return undefined
    const taken = exactSum([bucket.joint, bucket.own])
    return taken > 0 ? { taken, read: bucket.before, all: bucket.after === 0 } : undefined
  }
  const marketGave = gaveFrom(undefined)
  const marketPending = marketGave
    ? {
        subsidyPool: await takeOffPending(tx, contractId, undefined, marketGave),
      }
    : {}
  if (pools.kind === 'binary') {
    const after = plan.pools[0]?.after
    if (after)
      await updateContractAndAnnounce(
        tx,
        contract,
        { pool: after.pool, p: after.p },
        announce,
        marketPending
      )
    else if (marketGave) announceContract(announce, contract, marketPending)
  } else if (isMultiCpmm(contract)) {
    const poolAfter = Object.fromEntries(plan.pools.map((x) => [x.answerId as string, x.after]))
    const answerUpdates = contract.answers
      .filter((a) => poolAfter[a.id] !== undefined)
      .map((a) => {
        const { pool, p } = poolAfter[a.id]
        return {
          id: a.id,
          poolYes: pool.YES,
          poolNo: pool.NO,
          p,
          prob: getCpmmProbability(pool, p),
        }
      })
    if (answerUpdates.length > 0)
      await updateAnswers(tx, contractId, answerUpdates, { broadcast: false })
    const pendingUpdates: { id: string; subsidyPool: number }[] = []
    for (const a of contract.answers) {
      const gave = gaveFrom(a.id)
      if (!gave) continue
      const subsidyPool = await takeOffPending(tx, contractId, a.id, gave)
      pendingUpdates.push({ id: a.id, subsidyPool })
    }
    const announced = [
      ...answerUpdates.map((u) => ({
        ...u,
        ...(pendingUpdates.find((x) => x.id === u.id) ?? {}),
      })),
      ...pendingUpdates.filter((x) => !answerUpdates.some((u) => u.id === x.id)),
    ]
    if (announced.length > 0)
      announce.push((revision) => broadcastUpdatedAnswers(contractId, announced, revision))
    if (marketGave) announceContract(announce, contract, marketPending)
  }

  // The rows of amount 0 due first, then each row's part: its pending
  // lowered from what it was read as, its LP shares, and the part's record.
  // In the coordinator nothing else writes these rows, so one that has
  // changed means something wrote outside it: the batch, pools included,
  // aborts. What a row was read as is a double, the same to within 1e-12 of
  // what is stored, which a withdrawal's exact decrement can leave with more
  // digits than a double holds.
  await insertLiquidityAdjustments(tx, contract, plan)
  const read = Object.fromEntries(liquidities.map((l) => [l.id, l]))
  for (const row of plan.rows)
    await setRowDeployed(tx, contractId, row.id, read[row.id].pending ?? 0, {
      pending: row.pending,
      shares: row.shares,
      deploys: row.deploys,
    })

  log(
    'added subsidy',
    formatMoneyWithDecimals(plan.amount),
    'to',
    slug,
    'of which',
    plan.rows.length,
    'added rows issued LP shares'
  )
  return undefined
}

// One run of the drizzle on an answer's own pending liquidity. A command, as
// for a market. Returns whether the liquidity was left where it is because
// the answer's price hasn't settled.
export const drizzleAnswer = command('drizzle-answer', async ({ answerId }: { answerId: string }) =>
  drizzleAnswerMain(answerId)
)

const drizzleAnswerMain = async (answerId: string) => {
  const pg = createSupabaseDirectClient()
  let waitReason: string | undefined
  let waitingText: string | undefined
  let written: Answer | undefined
  let revision = 0
  await pg.tx(async (tx) => {
    const answer = await getAnswer(tx, answerId)
    if (!answer) return
    // Resolved since it was listed: its subsidy was paid out at resolution
    // (resolveMarketHelper), and a pool it can't pay out again shouldn't take any.
    if (answer.resolution) return

    const { subsidyPool, poolYes, poolNo } = answer
    if ((subsidyPool ?? 0) < 1e-7) return
    // Past the magnitude limit, as for a market.
    if (![subsidyPool, poolYes, poolNo].every((x) => Math.abs(x) <= LIQUIDITY_MAGNITUDE_LIMIT)) {
      waitReason = 'the answer is too large to add liquidity to exactly'
      waitingText = answer.text
      return
    }

    const r = Math.random()
    const amount = subsidyPool <= 1 ? subsidyPool : r * 0.4 * subsidyPool

    const pool = { YES: poolYes, NO: poolNo }

    // A cpmm-multi-2 answer is its own binary CPMM, so it takes the lossless float-p add (inject
    // into both reserves, float p to hold its probability — no discarded shares, prob preserved).
    // cpmm-multi-1 stays on the frozen lossy fixed-p add (which pins p = 0.5 and clobbers prob to
    // N/(Y+N)). Drizzle only deepens — it never converts (that's the explicit user addLiquidity).
    // Read just the mechanism column: the win over getContract is skipping the whole data-blob
    // fetch+convert once per subsidized answer.
    const row = await tx.oneOrNone<{
      mechanism: string
      sums_to_one: number | null
      revision: number
    }>(
      `select mechanism, data ->> '$.shouldAnswersSumToOne' as sums_to_one, revision
      from contracts where id = $1`,
      [answer.contractId]
    )
    // A market that keeps LP shares drizzles its answers' buckets with its
    // own (drizzleUnitsMarket): its rows own parts of them.
    if (
      row &&
      usesLpUnits({
        mechanism: row.mechanism,
        shouldAnswersSumToOne: !!row.sums_to_one,
      }) &&
      (await marketKeepsLpUnits(tx, answer.contractId))
    )
      return
    const isV2 = row?.mechanism === 'cpmm-multi-2'
    if (isV2 && !isDeepenableProb(getCpmmProbability(pool, answer.p))) return

    const { newPool, newP } = isV2
      ? addCpmmLiquidity(pool, answer.p, amount)
      : { ...addCpmmLiquidityFixedP(pool, amount), newP: 0.5 }

    if (!isFinite(newPool.YES) || !isFinite(newPool.NO) || !isFinite(newP)) {
      throw new APIError(500, 'Liquidity injection rejected due to overflow error.')
    }
    // A pool the run would take past the limit: the answer keeps its pending.
    const tooLarge = tooLargeAfter([{ after: { pool: newPool } }])
    if (tooLarge) {
      waitReason = tooLarge
      waitingText = answer.text
      return
    }

    // Only while the price going back to where it has been would cost the
    // liquidity little. In the coordinator, this answer's price can't move
    // again before this commits, nor can an answer be added to its market.
    const checkedAt = performance.now()
    const snapshot = await getDrizzlePriceSnapshot(tx, answer.contractId, answerId)
    // Returns whether the liquidity waits, keeping why.
    const waits = (reason: string | undefined) => {
      waitReason = reason
      waitingText = answer.text
      return reason !== undefined
    }
    if (waits(getAnswerDrizzleWaitReason(snapshot, answer))) return
    const drizzledPool = {
      answerId,
      before: { pool, p: isV2 ? answer.p : 0.5 },
      after: { pool: newPool, p: newP },
    }
    if (waits(getDrizzleLossWaitReason(snapshot, [drizzledPool], amount))) return
    if (waits(tookTooLong(checkedAt))) return

    const changes = {
      poolYes: newPool.YES,
      poolNo: newPool.NO,
      ...(isV2 ? { p: newP } : {}),
      prob: getCpmmProbability(newPool, newP),
      subsidyPool: subsidyPool - amount,
    }
    await updateAnswers(tx, answer.contractId, [{ id: answerId, ...changes }], {
      broadcast: false,
    })
    revision = nextMarketRevision({ revision: row?.revision })
    await tx.none(marketRevisionQuery(answer.contractId, revision))
    written = { ...answer, ...changes }

    log(
      'added subsidy',
      newPool.YES - pool.YES,
      'YES and',
      newPool.NO - pool.NO,
      'NO:',
      formatMoneyWithDecimals(amount),
      'of',
      formatMoneyWithDecimals(subsidyPool),
      'pool to',
      answer.text
    )
  })
  // Announced once it has committed.
  if (written) broadcastUpdatedAnswers(written.contractId, [written], revision)
  if (waitReason) log('left the subsidy of answer', waitingText, 'pending:', waitReason)
  return waitReason !== undefined
}

// Why a run waits, where a pool it would leave is past the magnitude
// limit, kept to with a margin (LIQUIDITY_MAGNITUDE_WRITE_LIMIT: a double
// that rounds down to the limit can be stored above it). Its pending
// liquidity stays pending, so nothing of it is lost: it goes in on a later
// run, or is paid out at resolution, or, on a binary market or a linked
// one whose answers sum to one, can be withdrawn (an independent market's
// can't be).
const tooLargeAfter = (pools: { after: { pool: { YES: number; NO: number } } }[]) =>
  pools.every(({ after }) =>
    [after.pool.YES, after.pool.NO].every((x) => Math.abs(x) <= LIQUIDITY_MAGNITUDE_WRITE_LIMIT)
  )
    ? undefined
    : 'the pools would be too large to add liquidity to exactly'

// A check of the prices that is older than the check allows for, by the
// scheduler's own clock (common/src/liquidity-drizzle.ts).
const tookTooLong = (checkedAt: number) =>
  performance.now() - checkedAt > DRIZZLE_CHECK_LIFETIME_MS
    ? 'a check that took too long'
    : undefined

const isSamePool = (
  a: { pool: { YES: number; NO: number }; p: number },
  b: { pool: { YES: number; NO: number }; p: number }
) => a.pool.YES === b.pool.YES && a.pool.NO === b.pool.NO && a.p === b.p
