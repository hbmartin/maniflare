// A withdrawal, the drizzle and the reconciliation of an add each lower a
// pending balance from the value they read of it: by what leaves it, never
// below 0, and to 0 where all of it goes (takeOffPending, pendingLeft). The
// write checks, in its batch, that the balance is still the one read, to
// within 1e-12 of it, and the batch is rolled back whole if not. They run
// here as they do in the write coordinator, on the D1 schema in strict
// transactions; only the price check's query, the announcements and the
// notifications are stood in for.
import { describe, it, expect, beforeEach, vi } from 'vitest'

// Hoisted with the mocks below, which run before the rest of this file.
const quietLog = vi.hoisted(
  () => () =>
    Object.assign(vi.fn(), {
      warn: vi.fn(),
      error: vi.fn(),
      info: vi.fn(),
      debug: vi.fn(),
    })
)
vi.mock('shared/utils', async (importOriginal) => ({
  ...(await importOriginal<typeof import('shared/utils')>()),
  log: quietLog(),
}))
vi.mock('shared/supabase/init', async (importOriginal) => ({
  ...(await importOriginal<typeof import('shared/supabase/init')>()),
  createSupabaseDirectClient: vi.fn(),
}))
vi.mock('shared/websockets/helpers', async (importOriginal) => ({
  ...(await importOriginal<typeof import('shared/websockets/helpers')>()),
  broadcastNewSubsidy: vi.fn(),
  broadcastUpdatedAnswers: vi.fn(),
  broadcastUpdatedContract: vi.fn(),
}))
vi.mock('shared/notifications/create-liquidity-returned-notifications', () => ({
  createLiquidityReturnedNotifications: vi.fn(),
}))
// The price check's query is replaced; what the drizzle does with its answer
// is the real code.
vi.mock('shared/drizzle-price-snapshot', async (importOriginal) => ({
  ...(await importOriginal<typeof import('shared/drizzle-price-snapshot')>()),
  getDrizzlePriceSnapshot: vi.fn(),
}))

import { groupBy, mapValues, sumBy } from 'lodash'

import { Answer } from 'common/answer'
import { Contract } from 'common/contract'
import { LiquidityProvision } from 'common/liquidity-provision'
import {
  getCommittedLiquidityWithdrawalSwitches,
  toLiquidityWithdrawalPreview,
} from 'common/liquidity-withdrawal'
import { drizzleLiquidity } from 'scheduler/jobs/drizzle-liquidity'
import { getDrizzlePriceSnapshot } from 'shared/drizzle-price-snapshot'
import {
  getNewAnswerLiquidityIssue,
  reconcileOwnPending,
  takeOffPending,
  takeOffRowPending,
} from 'shared/helpers/liquidity-shares'
import {
  readLiquidityWithdrawalPlan,
  removeContractLiquidityInTx,
} from 'shared/remove-contract-liquidity'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { sqliteAvailable, testDatabase, TestDatabase } from 'shared/test/d1'
import {
  readAnswers,
  readTxns,
  seedAnswers,
  seedLiquidity,
  seedMarket,
  seedPosition,
  seedUser,
} from 'shared/test/market-fixtures'
import { getContract, log } from 'shared/utils'

const describeSqlite = sqliteAvailable ? describe : describe.skip

let t: TestDatabase

beforeEach(() => {
  vi.clearAllMocks()
  if (!sqliteAvailable) return
  t = testDatabase()
  vi.mocked(createSupabaseDirectClient).mockReturnValue(t.db)
  for (const id of ['alice', 'bob', 'house']) seedUser(t, id, 0)
})

const insertMarket = (
  contract: Record<string, unknown> & { id: string },
  liquidities: LiquidityProvision[]
) => {
  const { answers } = contract as { answers?: Answer[] }
  seedMarket(t, contract, answers ?? [])
  seedLiquidity(t, liquidities)
}

const value = (sql: string) =>
  Number(t.query<{ v: number }>(sql)[0].v ?? 0) as number
// Pending balances as they are stored (as doubles: SQLite reads JSON's
// 1e16 as an integer, past what better-sqlite3 gives as a number).
const marketPending = () =>
  value(`select cast(data ->> '$.subsidyPool' as real) as v from contracts`)
const answerPending = (id: string) =>
  value(`select subsidy_pool as v from answers where id = '${id}'`)
const rowPending = (id: string) =>
  value(
    `select cast(data ->> '$.pending' as real) as v from contract_liquidity
    where liquidity_id = '${id}'`
  )
const setMarketPending = (pending: number) =>
  t.sqlite.exec(
    `update contracts set data = json_set(data, '$.subsidyPool', ${pending})`
  )
const setRowPending = (id: string, pending: number) =>
  t.sqlite.exec(
    `update contract_liquidity set data = json_set(data, '$.pending', ${pending})
    where liquidity_id = '${id}'`
  )

// What each provider was credited.
const credits = () =>
  mapValues(groupBy(readTxns(t, 'REMOVE_SUBSIDY'), 'toId'), (txns) =>
    sumBy(txns, 'amount')
  )

const withdrawal = (amount: number) =>
  t.db.tx((tx) =>
    removeContractLiquidityInTx(tx, {
      contractId: 'm',
      userId: 'alice',
      request: { amount },
    })
  )
const withdraw = async (amount: number) => {
  const result = await withdrawal(amount)
  if (!result.ok) throw new Error(`refused: ${result.code}: ${result.message}`)
  return result
}

// The market's pending liquidity is what its rows own, to within 1e-12.
const consistent = () => {
  const owned = value(
    `select sum(data ->> '$.pending') as v from contract_liquidity
    where json_type(data, '$.pending') is not null`
  )
  expect(Math.abs(marketPending() - owned)).toBeLessThanOrEqual(1e-12)
}

const binary = (subsidyPool: number) => ({
  id: 'm',
  slug: 'm',
  creatorId: 'alice',
  mechanism: 'cpmm-1',
  outcomeType: 'BINARY',
  token: 'MANA',
  visibility: 'public',
  isResolved: false,
  pool: { YES: 100, NO: 100 },
  p: 0.5,
  subsidyPool,
  totalLiquidity: subsidyPool + 100,
})
const linked = (answers: Partial<Answer>[]) => ({
  ...binary(0),
  mechanism: 'cpmm-multi-2',
  outcomeType: 'MULTIPLE_CHOICE',
  shouldAnswersSumToOne: true,
  pool: undefined,
  p: undefined,
  answers,
})
const par = (id: string, userId: string, amount: number) =>
  ({
    id,
    userId,
    amount,
    contractId: 'm',
    createdTime: 1,
  } as LiquidityProvision)
// An add that is its provider's own pending liquidity, on a market that
// keeps LP shares.
const own = (id: string, userId: string, pending: number, answerId?: string) =>
  ({
    ...par(id, userId, pending),
    createdTime: 2,
    shares: 0,
    pending,
    ...(answerId ? { answerId } : {}),
  } as LiquidityProvision)
const settled = (p: number) => ({
  probNow: p,
  timeWeightedProb: p,
  unbroken: true,
  referenceProbs: [p],
})

describeSqlite('a market that keeps no LP shares', () => {
  it('takes the credit off its pending liquidity, as read', async () => {
    insertMarket(binary(0.3), [par('a', 'alice', 1000)])
    await withdraw(0.1)
    expect(credits()).toEqual({ alice: 0.1 })
    expect(marketPending()).toBe(0.3 - 0.1)
  })

  // A double can't hold Ṁ1e9 less Ṁ1e-8: paid, the credit would come off
  // nothing, so mana would be made.
  it('refuses a credit too small to take off Ṁ1e9 pending, writing nothing', async () => {
    insertMarket(binary(1e9), [par('a', 'alice', 1e9)])
    await expect(withdrawal(1e-8)).rejects.toMatchObject({ code: 400 })
    expect(credits()).toEqual({})
    expect(marketPending()).toBe(1e9)
    // Enough to come off it goes through.
    await withdraw(1)
    expect(credits()).toEqual({ alice: 1 })
    expect(marketPending()).toBe(1e9 - 1)
  })

  it('empties it outright when all of it goes', async () => {
    insertMarket(binary(0.3), [par('a', 'alice', 1000)])
    await withdraw(0.3)
    expect(marketPending()).toBe(0)
  })

  it('refuses a market past the magnitude limit, writing nothing (the GPT reviewer: 1e307 and two providers)', async () => {
    // Paid, the second provider's credit came to Ṁ60 more than the debit.
    // And 5e14 of 1e15, to three providers, a cent more.
    for (const [pending, amount] of [
      [1e307, 6e306],
      [1e16, 1],
      [1e15, 5e14],
    ]) {
      t.sqlite.exec(`delete from contracts; delete from contract_liquidity`)
      insertMarket(binary(pending), [
        par('a', 'alice', pending),
        par('b', 'bob', 100),
      ])
      expect(await withdrawal(amount)).toMatchObject({
        ok: false,
        code: 'too-large',
        mostWithdrawable: 0,
      })
      expect(credits()).toEqual({})
      expect(marketPending()).toBe(pending)
    }
  })
})

describeSqlite('a market whose rows own all of its pending liquidity', () => {
  // Alice's 100 and Bob's 200, their own pending: Ṁ1 out takes a third off
  // Alice's row.
  const market = async () => {
    insertMarket(binary(300), [
      { ...par('h', 'bob', 1000), shares: 100 },
      own('a', 'alice', 100),
      own('b', 'bob', 200),
    ])
    await withdraw(1)
    consistent()
  }

  it('is withdrawn from again, and the rows stay what their bucket holds (the GPT reviewer)', async () => {
    await market()
    await withdraw(1)
    expect(credits().alice).toBeCloseTo(2 / 3, 12)
    expect(credits().bob).toBeCloseTo(4 / 3, 12)
    expect(marketPending()).toBeCloseTo(298, 12)
    consistent()
  })

  it('is deployed from by the drizzle', async () => {
    await market()
    t.sqlite.exec(
      `update contracts set data = json_set(data, '$.uniqueBettorCount', 10)`
    )
    const random = vi.spyOn(Math, 'random').mockReturnValue(0.5)
    vi.mocked(getDrizzlePriceSnapshot).mockResolvedValue({
      market: settled(0.5),
      answers: {},
      answerAddedInWindow: false,
    })
    await drizzleLiquidity()
    random.mockRestore()
    expect(log.error).not.toHaveBeenCalled()
    expect(
      value(
        `select json_array_length(data, '$.deploys') as v
        from contract_liquidity where liquidity_id = 'a'`
      )
    ).toBe(1)
    consistent()
  })

  it('is brought down to its bucket by the reconciliation of an add', async () => {
    await market()
    // An old scheduler drizzled half the bucket as if it were joint.
    setMarketPending(149.5)
    const changes = await t.db.tx((tx) => reconcileOwnPending(tx, 'm'))
    expect(changes.map((c) => c.id).sort()).toEqual(['a', 'b'])
    consistent()
  })
})

describeSqlite('a market that keeps LP shares', () => {
  it('takes 0.1 off a provider’s own 0.3 pending, in the market and in their row', async () => {
    insertMarket(binary(0.3), [
      { ...par('h', 'bob', 100), shares: 100 },
      own('a', 'alice', 0.3),
    ])
    const result = await withdraw(0.1)
    expect(result.plan.snapshot.mode).toBe('units')
    expect(credits()).toEqual({ alice: 0.1 })
    expect(marketPending()).toBe(0.3 - 0.1)
    expect(rowPending('a')).toBe(marketPending())
  })

  it('takes 0.1 off an answer’s own 0.3 pending, in the answer and in the row', async () => {
    const answers = ['x', 'y'].map((id) => ({
      id,
      poolYes: 100,
      poolNo: 100,
      p: 0.5,
      prob: 0.5,
      subsidyPool: id === 'x' ? 0.3 : 0,
      totalLiquidity: 100,
    }))
    insertMarket(linked(answers), [
      { ...par('h', 'bob', 200), shares: 200 },
      own('a', 'alice', 0.3, 'x'),
    ])
    const result = await withdraw(0.1)
    expect(result.plan.snapshot.mode).toBe('units')
    expect(credits()).toEqual({ alice: 0.1 })
    expect(answerPending('x')).toBe(0.3 - 0.1)
    expect(answerPending('y')).toBe(0)
    expect(rowPending('a')).toBe(answerPending('x'))
    expect(marketPending()).toBe(0)
  })

  it('refuses Ṁ1 of a provider’s own Ṁ1e16 pending, past the magnitude limit, writing nothing', async () => {
    insertMarket(binary(1e16), [
      { ...par('h', 'bob', 100), shares: 100 },
      own('a', 'alice', 1e16),
    ])
    expect(await withdrawal(1)).toMatchObject({ ok: false, code: 'too-large' })
    expect(credits()).toEqual({})
    expect(marketPending()).toBe(1e16)
    expect(rowPending('a')).toBe(1e16)
  })

  // As above, out of a row's own Ṁ1e9.
  it('refuses a credit too small to take off a row’s own Ṁ1e9, writing nothing', async () => {
    insertMarket(binary(1e9), [
      { ...par('h', 'bob', 100), shares: 100 },
      own('a', 'alice', 1e9),
    ])
    await expect(withdrawal(5e-8)).rejects.toMatchObject({ code: 400 })
    expect(credits()).toEqual({})
    expect(marketPending()).toBe(1e9)
    expect(rowPending('a')).toBe(1e9)
  })

  it('takes the credit off a provider’s own Ṁ999,999,999.3 pending, in the market and in their row alike', async () => {
    insertMarket(binary(999999999.3), [
      { ...par('h', 'bob', 100), shares: 100 },
      own('a', 'alice', 999999999.3),
    ])
    await withdraw(0.1)
    expect(credits()).toEqual({ alice: 0.1 })
    expect(marketPending()).toBe(999999999.3 - 0.1)
    expect(rowPending('a')).toBe(marketPending())
  })
})

describeSqlite("a new answer's LP shares, against the bets", () => {
  // A linked market whose Other a bet took from 15% to 20% a minute ago,
  // and the new answer's split then took to 10%, writing a row of amount 0
  // at 10% for a position it converted.
  const answers = [
    { id: 'x', poolYes: 300, poolNo: 700, p: 0.5 },
    { id: 'o', poolYes: 900, poolNo: 100, p: 0.5 },
    { id: 'n', poolYes: 500, poolNo: 500, p: 0.5 },
  ].map((a) => ({
    ...a,
    prob: a.poolNo / (a.poolYes + a.poolNo),
    subsidyPool: 0,
    totalLiquidity: 100,
    createdTime: 1,
  }))
  const market = () =>
    insertMarket(linked(answers), [{ ...par('h', 'bob', 1000), shares: 1000 }])
  const bet = (id: string, before: number, after: number, ago: number) =>
    t.insert('contract_bets', {
      bet_id: id,
      contract_id: 'm',
      created_time: Date.now() - ago,
      data: {
        id,
        userId: 'bob',
        contractId: 'm',
        answerId: 'o',
        probBefore: before,
        probAfter: after,
      },
    })
  const issue = async () =>
    (await t.db.tx(async (tx) =>
      getNewAnswerLiquidityIssue(
        tx,
        (await getContract(tx, 'm')) as Contract,
        'alice',
        100,
        'n'
      )
    ))!.shares

  it('is priced the same whether or not the split wrote rows for the positions it converted (finding 10)', async () => {
    market()
    bet('b1', 0.15, 0.2, 60_000)
    const withoutRows = await issue()
    bet('c1', 0.1, 0.1, 1_000)
    expect(await issue()).toBe(withoutRows)
  })

  it('is priced at the pools as they are where an earlier answer moved the prices since the last bet (finding 3)', async () => {
    market()
    const noBets = await issue()
    // Other's last bet left it at 20%; it is at 10% now, moved by a split.
    bet('b1', 0.15, 0.2, 60_000)
    expect(await issue()).toBe(noBets)
  })
})

describeSqlite('the preview of a withdrawal', () => {
  it('works it out as the withdrawal does, with the bound on the providers own positions (finding 10)', async () => {
    // A pool of 1,000 a side, 100 of Alice's own pending, and a position of
    // 2e10 shares: the settlement bound, which only the server reads,
    // refuses it, and the preview says so with the same most.
    insertMarket({ ...binary(100), pool: { YES: 1000, NO: 1000 } }, [
      { ...par('h', 'alice', 1000), shares: 1000 },
      own('a', 'alice', 100),
    ])
    seedPosition(t, 'm', 'alice', 2e10)
    const preview = () =>
      t.db.tx((tx) =>
        readLiquidityWithdrawalPlan(tx, {
          contractId: 'm',
          userId: 'alice',
          request: { amount: 50 },
          switches: getCommittedLiquidityWithdrawalSwitches(),
        })
      )
    const read = await preview()
    if (!read.ok) throw new Error(read.message)
    expect(toLiquidityWithdrawalPreview(read.plan)).toMatchObject({
      ok: false,
      code: 'settlement',
      mostWithdrawable: 0,
    })
    expect(await withdrawal(50)).toMatchObject({
      ok: false,
      code: 'settlement',
      mostWithdrawable: 0,
    })
    // Without the position, both agree on a withdrawal and its parts.
    t.sqlite.exec(`delete from user_contract_metrics`)
    const again = await preview()
    if (!again.ok) throw new Error(again.message)
    expect(toLiquidityWithdrawalPreview(again.plan)).toMatchObject({
      ok: true,
      amountPlanned: 50,
      providers: [{ userId: 'alice', credit: 50, ownPending: 50 }],
      after: { subsidyPool: 50 },
    })
  })
})

describeSqlite("a run of the drizzle (the GPT reviewer's binary case)", () => {
  it('takes off pending what goes into the pools, so the run is off by no more than the pools round', async () => {
    // Sides of 600,000,000.0000002 and Ṁ850,001,390.46958 joint pending: a
    // part of 12.000000655651093 goes in.
    const side = 600000000.0000002
    const pending = 850001390.46958
    insertMarket({ ...binary(pending), pool: { YES: side, NO: side } }, [
      { ...par('h', 'bob', 1e9), shares: 1e9 },
    ])
    const random = vi
      .spyOn(Math, 'random')
      .mockReturnValue(12.000000655651093 / (pending * 0.3))
    vi.mocked(getDrizzlePriceSnapshot).mockResolvedValue({
      market: settled(0.5),
      answers: {},
      answerAddedInWindow: false,
    })
    await drizzleLiquidity()
    random.mockRestore()
    expect(log.error).not.toHaveBeenCalled()
    const debit = pending - marketPending()
    const yes = value(`select data ->> '$.pool.YES' as v from contracts`) - side
    const no = value(`select data ->> '$.pool.NO' as v from contracts`) - side
    expect(debit).toBeCloseTo(12.000000655651093, 6)
    // Every outcome is paid what came off pending, to within the rounding
    // of the balances and sides there (2^-22 at most below the limit).
    expect(Math.abs(yes - debit)).toBeLessThanOrEqual(2 ** -21)
    expect(Math.abs(no - debit)).toBeLessThanOrEqual(2 ** -21)
  })
})

describeSqlite(
  'a run of the drizzle that leaves a little in its buckets',
  () => {
    it('takes off each bucket only what goes in (the GPT reviewer: three emptied, Ṁ0.09375 off, 0.09374999720604 in)', async () => {
      // Two answers at Ṁ100 a side. The market's bucket and each answer's
      // hold Ṁ0.03125, for the last part of an add of 2^21 (524,287.984375
      // left of it) and an add of 0.015625: the rows say 2^24 times what the
      // bucket holds. The larger row's part is all of the bucket but 2^-30;
      // the smaller's, 2^-30, is dust, and stays.
      const answer = (id: string) => ({
        id,
        poolYes: 100,
        poolNo: 100,
        p: 0.5,
        prob: 0.5,
        subsidyPool: 0.03125,
      })
      const left = 2 ** 19 - 2 ** -6
      const inBucket = (answerId: string | undefined) =>
        answerId === undefined ? {} : { answerId }
      insertMarket(
        { ...linked([answer('a'), answer('b')]), subsidyPool: 0.03125 },
        [
          { ...par('h', 'bob', 200), shares: 200 },
          ...[undefined, 'a', 'b'].flatMap((answerId, i) => [
            {
              ...own('big' + i, 'alice', left),
              amount: 2 ** 21,
              ...inBucket(answerId),
            },
            own('small' + i, 'alice', 0.015625, answerId),
          ]),
        ]
      )
      vi.mocked(getDrizzlePriceSnapshot).mockResolvedValue({
        answers: { a: settled(0.5), b: settled(0.5) },
        answerAddedInWindow: false,
      })
      await drizzleLiquidity()
      expect(log.error).not.toHaveBeenCalled()
      // Each bucket keeps its 2^-30.
      expect(marketPending()).toBeCloseTo(2 ** -30, 15)
      expect(answerPending('a')).toBeCloseTo(2 ** -30, 15)
      expect(answerPending('b')).toBeCloseTo(2 ** -30, 15)
      const pools = Object.fromEntries(
        readAnswers(t, 'm').map((a) => [a.id, { YES: a.poolYes, NO: a.poolNo }])
      )
      const debit =
        0.09375 - marketPending() - answerPending('a') - answerPending('b')
      expect(debit).toBeCloseTo(0.09375 - 3 * 2 ** -30, 15)
      // Either answer winning pays what came off pending, to within the
      // bound on these pools (Ṁ1e-9).
      const a = pools.a.YES - 100 + pools.b.NO - 100
      const b = pools.b.YES - 100 + pools.a.NO - 100
      expect(Math.abs(a - debit)).toBeLessThanOrEqual(1e-9)
      expect(Math.abs(b - debit)).toBeLessThanOrEqual(1e-9)
    })
  }
)

describeSqlite(
  'a run of the drizzle on a bucket that holds less than its rows say',
  () => {
    it('writes the rows down to their part of it, so the dust it clears stays joint (the GPT reviewer: Bob was paid Ṁ1)', async () => {
      // 25 answers with sides of Ṁ9M. One, at 0.5%, outside the band, holds
      // Ṁ1 against Alice's 128 rows of 0.015625 and Bob's of 65,534, 2^16
      // times that. Alice's are backed by 2^-22 each, dust on these pools.
      const prob = (i: number) => (i === 0 ? 0.005 : 0.995 / 24)
      const answers = Array.from({ length: 25 }, (_, i) => ({
        id: 'a' + i,
        poolYes: 9e6,
        poolNo: 9e6,
        p: prob(i),
        prob: prob(i),
        subsidyPool: i === 0 ? 1 : 0,
      }))
      insertMarket(linked(answers), [
        { ...par('h', 'house', 9e6), shares: 9e6 },
        ...Array.from({ length: 128 }, (_, i) =>
          own('alice' + i, 'alice', 0.015625, 'a0')
        ),
        own('b1', 'bob', 65534, 'a0'),
      ])
      vi.mocked(getDrizzlePriceSnapshot).mockResolvedValue({
        answers: Object.fromEntries(
          answers.map((a) => [a.id, settled(a.prob)])
        ),
        answerAddedInWindow: false,
      })
      const poolsBefore = readAnswers(t, 'm').map((a) => [a.poolYes, a.poolNo])
      await drizzleLiquidity()
      expect(log.error).not.toHaveBeenCalled()
      // Bob's row says what the bucket holds for it; Alice's are cleared; the
      // bucket keeps its Ṁ1, of which 2^-15 is now joint.
      expect(rowPending('b1')).toBe(0.999969482421875)
      for (let i = 0; i < 128; i++) expect(rowPending('alice' + i)).toBe(0)
      expect(answerPending('a0')).toBe(1)
      expect(readAnswers(t, 'm').map((a) => [a.poolYes, a.poolNo])).toEqual(
        poolsBefore
      )
    })
  }
)

describeSqlite('a pending balance taken down by what was read of it', () => {
  it('is never written below 0 (the GPT reviewer: a drizzle from Ṁ1.04 and an add of Ṁ0.01 left it at -0.00000000000000002)', async () => {
    // Ṁ1.04 joint and Bob's add of Ṁ0.01. A run puts in 0.14 of the joint
    // part and Bob's 0.01, 0.15000000000000002 as a double.
    insertMarket({ ...binary(1.05), pool: { YES: 1000, NO: 1000 } }, [
      { ...par('h', 'alice', 1000), shares: 1000 },
      own('b1', 'bob', 0.01),
    ])
    vi.mocked(getDrizzlePriceSnapshot).mockResolvedValue({
      market: settled(0.5),
      answers: {},
      answerAddedInWindow: false,
    })
    const random = vi.spyOn(Math, 'random').mockReturnValue(0.4487179487179488)
    await drizzleLiquidity()
    expect(marketPending()).toBeCloseTo(0.9, 15)
    // Bob adds Ṁ0.01 more.
    setMarketPending(marketPending() + 0.01)
    seedLiquidity(t, [own('b2', 'bob', 0.01)])
    // All of it goes in: 0.9 of joint and Bob's 0.01, as a double a rounding
    // away from the balance stored. Taken off as it is, that left
    // -0.00000000000000002.
    await drizzleLiquidity()
    random.mockRestore()
    expect(log.error).not.toHaveBeenCalled()
    expect(marketPending()).toBe(0)
    expect(rowPending('b2')).toBe(0)
    // And a withdrawal of Ṁ1 still reads the market as it is: Alice and
    // Bob, who now holds shares too, are paid it between them.
    await withdraw(1)
    expect(credits().alice + credits().bob).toBeCloseTo(1, 9)
  })

  it('keeps a balance stored a rounding under what was read at 0, refuses one further under, and leaves it as it was', async () => {
    // Ṁ9,550,000.01 read, stored 9e-10 under it, all taken off.
    const read = 9550000.01
    insertMarket({ ...binary(read), pool: { YES: 9.55e6, NO: 9.55e6 } }, [
      { ...par('h', 'alice', 1e7), shares: 1e7 },
    ])
    seedAnswers(t, 'm', [{ id: 'a1', subsidyPool: read - 9e-10 }])
    setMarketPending(read - 9e-10)
    const taken = { taken: read, read, all: false }
    expect(
      await t.db.tx(async (tx) => [
        await takeOffPending(tx, 'm', undefined, taken),
        await takeOffPending(tx, 'm', 'a1', taken),
      ])
    ).toEqual([0, 0])
    expect(marketPending()).toBe(0)
    expect(answerPending('a1')).toBe(0)
    // A later withdrawal of Ṁ1 goes through.
    t.sqlite.exec(`delete from answers`)
    await withdraw(1)
    expect(credits().alice).toBeCloseTo(1, 9)
    // Further under than a rounding, the balance isn't what was read:
    // nothing is written.
    setMarketPending(5)
    await expect(
      t.db.tx((tx) =>
        takeOffPending(tx, 'm', undefined, {
          taken: 5.000001,
          read: 5,
          all: false,
        })
      )
    ).rejects.toThrow('is not what was read')
    expect(marketPending()).toBe(5)
  })

  it("takes a row's own pending down the same way", async () => {
    // A row stored a rounding under the 0.9 read, all of that taken.
    insertMarket(binary(0), [own('r1', 'alice', 5)])
    setRowPending('r1', 0.9 - 1e-13)
    const takeOff = (taken: { taken: number; read: number; all: boolean }) =>
      t.db.tx((tx) => takeOffRowPending(tx, 'm', 'r1', taken))
    expect(await takeOff({ taken: 0.9, read: 0.9, all: false })).toBe(true)
    expect(rowPending('r1')).toBe(0)
    // Further under than a rounding: nothing written.
    setRowPending('r1', 5)
    expect(await takeOff({ taken: 5.000001, read: 5, all: false })).toBe(false)
    // Not what was read: the batch's check fails, and nothing is written.
    await expect(
      takeOff({ taken: 1, read: 6, all: false })
    ).rejects.toMatchObject({ code: '23514' })
    expect(rowPending('r1')).toBe(5)
  })

  it('refuses a full debit of more than a rounding over what is stored (the GPT reviewer: Ṁ5.01 off Ṁ5 stored 0)', async () => {
    insertMarket(binary(5), [own('r1', 'alice', 5)])
    seedAnswers(t, 'm', [{ id: 'a1', subsidyPool: 5 }])
    const over = { taken: 5.01, read: 5, all: true }
    await expect(
      t.db.tx((tx) => takeOffPending(tx, 'm', undefined, over))
    ).rejects.toThrow('is not what was read')
    await expect(
      t.db.tx((tx) => takeOffPending(tx, 'm', 'a1', over))
    ).rejects.toThrow('is not what was read')
    expect(await t.db.tx((tx) => takeOffRowPending(tx, 'm', 'r1', over))).toBe(
      false
    )
    expect(marketPending()).toBe(5)
    expect(answerPending('a1')).toBe(5)
    expect(rowPending('r1')).toBe(5)
    // All of it, to within a rounding: 0.
    const all = { taken: 5, read: 5, all: true }
    expect(
      await t.db.tx(async (tx) => [
        await takeOffPending(tx, 'm', undefined, all),
        await takeOffPending(tx, 'm', 'a1', all),
        await takeOffRowPending(tx, 'm', 'r1', all),
      ])
    ).toEqual([0, 0, true])
    expect(marketPending()).toBe(0)
    expect(answerPending('a1')).toBe(0)
    expect(rowPending('r1')).toBe(0)
  })

  it('never sets a balance stored below 0 to 0 without taking off what covers it (the GPT reviewer: a -2e-10 residue cleared)', async () => {
    // A market without LP shares, its pending a residue of -2e-10 that an
    // older write left: read as none.
    insertMarket({ ...binary(0), pool: { YES: 1000, NO: 1000 } }, [
      par('a', 'alice', 1000),
    ])
    setMarketPending(-2e-10)
    // Cleared as if it were the 0 read: the batch's check refuses it.
    await expect(
      t.db.tx((tx) =>
        takeOffPending(tx, 'm', undefined, { taken: 0, read: 0, all: true })
      )
    ).rejects.toMatchObject({ code: '23514' })
    expect(marketPending()).toBe(-2e-10)
    // A withdrawal of Ṁ1 from the pools takes none of it, and leaves it.
    await withdraw(1)
    expect(credits()).toEqual({ alice: 1 })
    expect(marketPending()).toBe(-2e-10)
  })
})
