import {
  describe,
  it,
  expect,
  beforeEach,
  afterEach,
  afterAll,
  vi,
  type Mock,
  type MockedFunction,
} from 'vitest'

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
vi.mock('shared/utils', () => ({
  log: quietLog(),
  getContract: vi.fn(),
}))
vi.mock('shared/supabase/init', () => ({
  createSupabaseDirectClient: vi.fn(),
}))
vi.mock('shared/supabase/answers', () => ({
  getAnswer: vi.fn(),
  updateAnswers: vi.fn(),
}))
vi.mock('shared/supabase/utils', async (importOriginal) => ({
  ...(await importOriginal<typeof import('shared/supabase/utils')>()),
  updateData: vi.fn(),
}))
vi.mock('shared/supabase/liquidity', () => ({ insertLiquidity: vi.fn() }))
vi.mock('shared/websockets/helpers', () => ({
  broadcastUpdatedAnswers: vi.fn(),
  broadcastUpdatedContract: vi.fn(),
}))
// The price check's query is replaced; what the drizzle does with its answer
// is the real code.
vi.mock('shared/drizzle-price-snapshot', async (importOriginal) => ({
  ...(await importOriginal<typeof import('shared/drizzle-price-snapshot')>()),
  getDrizzlePriceSnapshot: vi.fn(),
}))

import { Answer } from 'common/answer'
import {
  cpmmMulti2SumToOneCreationPools,
  getCpmmPoolValue,
  getCpmmProbability,
  getLiquiditySharesByUser,
} from 'common/calculate-cpmm'
import type { ContractFlags } from 'shared/test/contract-flags'
import { LiquidityProvision } from 'common/liquidity-provision'
import { drizzleLiquidity } from 'scheduler/jobs/drizzle-liquidity'
import {
  DrizzlePriceCheck,
  DrizzlePriceSnapshot,
  getDrizzlePriceSnapshot,
} from 'shared/drizzle-price-snapshot'
import { getAnswer, updateAnswers } from 'shared/supabase/answers'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { insertLiquidity } from 'shared/supabase/liquidity'
import { updateData } from 'shared/supabase/utils'
import { getContract, log } from 'shared/utils'

const mocked = <T extends (...args: never[]) => unknown>(fn: T) =>
  fn as unknown as MockedFunction<T>

const flags = vi.hoisted(() => ({} as ContractFlags))
vi.mock('common/contract', async (importOriginal) =>
  (await import('shared/test/contract-flags')).settableFlags(
    await importOriginal(),
    flags
  )
)
const committedUnits = flags.LP_UNITS_ENABLED
afterAll(() => {
  flags.LP_UNITS_ENABLED = committedUnits
})

// A check that found the price at `prob` all through the window.
const at = (prob: number): DrizzlePriceCheck => ({
  probNow: prob,
  timeWeightedProb: prob,
  unbroken: true,
  referenceProbs: [prob],
})

type Market = {
  id: string
  slug: string
  mechanism: string
  outcomeType: string
  shouldAnswersSumToOne?: boolean
  pool?: { YES: number; NO: number }
  p?: number
  answers?: Answer[]
  subsidyPool: number
  uniqueBettorCount: number
}

let market: Market
let rows: LiquidityProvision[]
let snapshot: DrizzlePriceSnapshot | undefined
// The answers listed for the drizzle's second phase.
let pendingAnswers: Answer[]

// What a staged check would find, were the batch committed now: a stored
// balance not within 1e-12 of the one read aborts the batch.
const changedSince = (stored: number, read: number) =>
  Math.abs(stored - read) > 1e-12 * Math.max(1, Math.abs(read))

const tx = {
  oneOrNone: vi.fn(async (sql: string, _params: unknown[]) => {
    if (sql.includes('select mechanism'))
      return {
        mechanism: market.mechanism,
        sums_to_one: market.shouldAnswersSumToOne ? 1 : null,
      }
    throw new Error(`unexpected: ${sql}`)
  }),
  one: vi.fn(async (sql: string, _params?: unknown[]) => {
    if (sql.includes('as units'))
      return { units: rows.some((l) => l.shares !== undefined) ? 1 : 0 }
    throw new Error(`unexpected: ${sql}`)
  }),
  map: vi.fn(async (sql: string) => {
    if (/from contract_liquidity/.test(sql)) return rows.map((l) => ({ ...l }))
    throw new Error(`unexpected: ${sql}`)
  }),
  manyOrNone: vi.fn(async (sql: string, _params: unknown[]) => {
    throw new Error(`unexpected: ${sql}`)
  }),
  // The staged checks, kept to look at.
  assert: vi.fn(),
  // The staged writes, applied as they come: a row, or the market's pending
  // or an answer's, set to what the drizzle worked out from what it read.
  none: vi.fn(async (sql: string, params: Record<string, unknown>) => {
    if (/update contract_liquidity/.test(sql)) {
      const { rowId, read, pending, shares, deploys } = params as {
        rowId: string
        read: number
        pending: number
        shares: number
        deploys: string
      }
      const row = rows.find((l) => l.id === rowId)
      if (!row || changedSince(row.pending ?? 0, read))
        throw new Error(`the check on row ${rowId} failed`)
      Object.assign(row, { pending, shares, deploys: JSON.parse(deploys) })
      return
    }
    const { answerId, left } = params as { answerId?: string; left: number }
    if (/update contracts/.test(sql)) {
      market.subsidyPool = left
      return
    }
    if (/update answers/.test(sql)) {
      market.answers!.find((x) => x.id === answerId)!.subsidyPool = left
      return
    }
    throw new Error(`unexpected: ${sql}`)
  }),
}
const pg = {
  manyOrNone: vi.fn(async () => [{ id: market.id }]),
  map: vi.fn(async () => pendingAnswers),
  tx: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
}

const par = (userId: string, amount: number, id = userId) =>
  ({
    id,
    userId,
    amount,
    contractId: 'M',
    createdTime: 1,
  } as LiquidityProvision)
const add = (userId: string, amount: number, id: string, answerId?: string) =>
  ({
    ...par(userId, amount, id),
    shares: 0,
    pending: amount,
    ...(answerId ? { answerId } : {}),
  } as LiquidityProvision)

const binaryMarket = (subsidyPool: number): Market => ({
  id: 'M',
  slug: 'm',
  mechanism: 'cpmm-1',
  outcomeType: 'BINARY',
  pool: { YES: 1000, NO: 1000 },
  p: 0.5,
  subsidyPool,
  uniqueBettorCount: 10,
})

beforeEach(() => {
  vi.clearAllMocks()
  // A run's joint part: half the drizzle's pace.
  vi.spyOn(Math, 'random').mockReturnValue(0.5)
  flags.LP_UNITS_ENABLED = false
  pendingAnswers = []
  snapshot = { market: at(0.5), answers: {}, answerAddedInWindow: false }
  mocked(createSupabaseDirectClient).mockReturnValue(pg as never)
  mocked(getContract).mockImplementation((async () =>
    structuredClone(market)) as never)
  mocked(getDrizzlePriceSnapshot).mockImplementation(
    (async () => snapshot) as never
  )
  // What the drizzle writes, applied to the market it reads next.
  mocked(updateData).mockImplementation((async (
    _tx: unknown,
    table: string,
    _idField: string,
    values: Partial<Market> & { subsidyPool?: unknown }
  ) => {
    if (table !== 'contracts') throw new Error(`unexpected: ${table}`)
    const { subsidyPool, id: _id, ...rest } = values
    Object.assign(market, rest)
    if (typeof subsidyPool === 'number') market.subsidyPool = subsidyPool
  }) as never)
  mocked(updateAnswers).mockImplementation((async (
    _tx: unknown,
    _id: string,
    updates: (Partial<Answer> & { id: string })[]
  ) => {
    for (const u of updates)
      Object.assign(market.answers!.find((a) => a.id === u.id)!, u)
  }) as never)
  mocked(insertLiquidity).mockImplementation((async (
    _tx: unknown,
    lp: Omit<LiquidityProvision, 'id'>
  ) => {
    const saved = { ...lp, id: `adj-${rows.length}` } as LiquidityProvision
    rows.push(saved)
    return { liquidity_id: saved.id, contract_id: 'M', data: saved }
  }) as never)
})
afterEach(() => {
  vi.restoreAllMocks()
})

const rowUpdates = () =>
  tx.none.mock.calls.filter(([sql]) =>
    /update contract_liquidity/.test(sql as string)
  )

describe('the drizzle on a market that keeps LP shares', () => {
  it("issues each quarter of an add LP shares at the pool's value before the run, and leaves everyone else's value alone", async () => {
    // A's 1,000 at par in a pool worth 1,000 at 50%; B adds 100.
    market = binaryMarket(100)
    rows = [par('a', 1000), add('b', 100, 'b1')]
    for (let run = 0; run < 4; run++) {
      const before = {
        value: getCpmmPoolValue(market.pool!, market.p!, 0),
        shares: getLiquiditySharesByUser(rows),
      }
      await drizzleLiquidity()
      const b = rows.find((l) => l.id === 'b1')!
      // A quarter, at the price a share had before it went in.
      const totalShares = before.shares.a + before.shares.b
      expect(b.deploys).toHaveLength(run + 1)
      expect(b.deploys![run].amount).toBe(25)
      expect(b.deploys![run].shares).toBeCloseTo(
        (25 * totalShares) / before.value,
        9
      )
      expect(b.pending).toBe(75 - 25 * run)
      expect(market.subsidyPool).toBe(75 - 25 * run)
      // The pool took the quarter, at the same price.
      expect(market.pool!.YES).toBeCloseTo(1000 + 25 * (run + 1), 9)
      expect(getCpmmProbability(market.pool!, market.p!)).toBeCloseTo(0.5, 12)
    }
    // B holds shares worth the 100 it put in; A's are worth its 1,000.
    const shares = getLiquiditySharesByUser(rows)
    const value = getCpmmPoolValue(market.pool!, market.p!, 0)
    const total = shares.a + shares.b
    expect((shares.b * value) / total).toBeCloseTo(100, 9)
    expect((shares.a * value) / total).toBeCloseTo(1000, 9)
    // Its amount, what a cancellation refunds, is unchanged.
    expect(rows.find((l) => l.id === 'b1')!.amount).toBe(100)
  })

  it('reads the prices, then the market, then its rows, before writing anything', async () => {
    market = binaryMarket(100)
    rows = [par('a', 1000), add('b', 100, 'b1')]
    await drizzleLiquidity()
    expect(mocked(getDrizzlePriceSnapshot).mock.calls[0][0]).toBe(tx)
    const prices = mocked(getDrizzlePriceSnapshot).mock.invocationCallOrder[0]
    const read = mocked(getContract).mock.invocationCallOrder[0]
    const rowsRead = tx.map.mock.invocationCallOrder[0]
    const writes = [
      ...tx.none.mock.invocationCallOrder,
      ...mocked(updateData).mock.invocationCallOrder,
      ...mocked(insertLiquidity).mock.invocationCallOrder,
    ]
    expect(writes.length).toBeGreaterThan(0)
    expect(prices).toBeLessThan(read)
    expect(read).toBeLessThan(rowsRead)
    expect(rowsRead).toBeLessThan(Math.min(...writes))
    // No row locks.
    expect(tx.manyOrNone).not.toHaveBeenCalled()
    // Each row's pending is lowered from what it was read as (a double, so
    // to within 1e-12 of what is stored), checked when the batch commits.
    const rowCheck = tx.assert.mock.calls.find(([sql]) =>
      /from contract_liquidity/.test(sql as string)
    ) as [string, { rowId: string; read: number }]
    expect(rowCheck[0]).toMatch(
      /abs\(coalesce\(data ->> '\$\.pending', 0\) - \$\(read\)\) > 1e-12 \* max\(1, abs\(\$\(read\)\)\)/
    )
    expect(rowCheck[1]).toMatchObject({ rowId: 'b1', read: 100 })
  })

  it('writes nothing while the prices have not settled', async () => {
    market = binaryMarket(100)
    rows = [par('a', 1000), add('b', 100, 'b1')]
    // The price has sat far from where it is for the window.
    snapshot = {
      market: { ...at(0.5), timeWeightedProb: 0.8, referenceProbs: [0.8] },
      answers: {},
      answerAddedInWindow: false,
    }
    await drizzleLiquidity()
    expect(updateData).not.toHaveBeenCalled()
    expect(rowUpdates()).toHaveLength(0)
    expect(insertLiquidity).not.toHaveBeenCalled()
    expect(rows.find((l) => l.id === 'b1')).toMatchObject({
      pending: 100,
      shares: 0,
    })
    expect(
      mocked(log).mock.calls.some((c) => c.join(' ').includes('pending:'))
    ).toBe(true)
    // Nor without a check of the market at all.
    snapshot = undefined
    await drizzleLiquidity()
    expect(updateData).not.toHaveBeenCalled()
    expect(rowUpdates()).toHaveLength(0)
  })

  it('writes nothing when its check of the prices took too long', async () => {
    market = binaryMarket(100)
    rows = [par('a', 1000), add('b', 100, 'b1')]
    // The check began at 0; the writes would come 2.5 seconds after.
    let clock = 0
    vi.spyOn(performance, 'now').mockImplementation(() => {
      const t = clock
      clock += 2500
      return t
    })
    await drizzleLiquidity()
    expect(updateData).not.toHaveBeenCalled()
    expect(rowUpdates()).toHaveLength(0)
    expect(insertLiquidity).not.toHaveBeenCalled()
    expect(
      mocked(log).mock.calls.some((c) =>
        c.join(' ').includes('a check that took too long')
      )
    ).toBe(true)
  })

  it('grants the first provider the pools before issuing, where nobody holds shares', async () => {
    // A took out all it put in and holds no shares; the pool is still
    // worth 1,000, which resolution would pay A.
    market = binaryMarket(100)
    rows = [
      par('a', 1000, 'a1'),
      { ...par('a', -1000, 'a2'), shares: -1000 },
      add('b', 100, 'b1'),
    ]
    await drizzleLiquidity()
    const inserted = mocked(insertLiquidity).mock.calls.map(([, lp]) => lp)
    expect(inserted).toEqual([
      expect.objectContaining({ userId: 'a', amount: 0, shares: 1000 }),
    ])
    expect(callOrder(insertLiquidity)[0]).toBeLessThan(
      tx.none.mock.invocationCallOrder[
        tx.none.mock.calls.findIndex(([sql]) =>
          /update contract_liquidity/.test(sql as string)
        )
      ]
    )
    // B's quarter is issued at the price the grant sets: 25 of 1,025.
    expect(rows.find((l) => l.id === 'b1')!.shares).toBeCloseTo(25, 9)
  })

  it('with the switch on and no row carrying shares, drizzles the joint pending at its pace and issues nothing', async () => {
    flags.LP_UNITS_ENABLED = true
    market = binaryMarket(100)
    rows = [par('a', 1000), par('b', 100)]
    await drizzleLiquidity()
    // No need to look for rows with shares.
    expect(tx.one).not.toHaveBeenCalled()
    // Half the pace of 0.3: 15 of the 100.
    expect(market.subsidyPool).toBeCloseTo(85, 9)
    expect(market.pool!.YES).toBeCloseTo(1015, 9)
    expect(rowUpdates()).toHaveLength(0)
    expect(insertLiquidity).not.toHaveBeenCalled()
  })

  describe('a linked market', () => {
    const linked = (subsidyPool: number, answerSubsidy: number): Market => {
      const pools = cpmmMulti2SumToOneCreationPools([0.5, 0.5], 2000)
      return {
        id: 'M',
        slug: 'm',
        mechanism: 'cpmm-multi-2',
        outcomeType: 'MULTIPLE_CHOICE',
        shouldAnswersSumToOne: true,
        subsidyPool,
        uniqueBettorCount: 10,
        answers: pools.map(
          (x, i) =>
            ({
              id: 'a' + i,
              contractId: 'M',
              text: 'a' + i,
              poolYes: x.poolYes,
              poolNo: x.poolNo,
              p: x.p,
              prob: 0.5,
              subsidyPool: i === 0 ? answerSubsidy : 0,
            } as Answer)
        ),
      }
    }
    beforeEach(() => {
      snapshot = {
        answers: { a0: at(0.5), a1: at(0.5) },
        answerAddedInWindow: false,
      }
    })

    it("deploys every bucket in one run, the answers' too, and the second phase leaves its answers alone", async () => {
      // 40 of the market's own pending is joint; Bob's 100 is to one answer.
      market = linked(40, 100)
      rows = [{ ...par('house', 2000) }, add('bob', 100, 'b1', 'a0')]
      pendingAnswers = [market.answers![0]]
      await drizzleLiquidity()
      // The joint 40 at half the pace, Bob's quarter into his answer.
      expect(market.subsidyPool).toBeCloseTo(40 - 40 * 0.5 * 0.3, 9)
      expect(market.answers![0].subsidyPool).toBe(75)
      const bob = rows.find((l) => l.id === 'b1')!
      expect(bob.pending).toBe(75)
      expect(bob.deploys).toHaveLength(1)
      expect(bob.shares).toBeGreaterThan(0)
      // The prices held, and every answer was written with the same fields
      // (its pending is taken off in SQL, apart).
      for (const a of market.answers!)
        expect(
          getCpmmProbability({ YES: a.poolYes, NO: a.poolNo }, a.p)
        ).toBeCloseTo(0.5, 12)
      const [, , updates] = mocked(updateAnswers).mock.calls[0]
      expect(updates.map((u) => Object.keys(u).sort())).toEqual([
        ['id', 'p', 'poolNo', 'poolYes', 'prob'],
        ['id', 'p', 'poolNo', 'poolYes', 'prob'],
      ])
      // Nothing of the second phase's.
      expect(getAnswer).not.toHaveBeenCalled()
      expect(updateAnswers).toHaveBeenCalledTimes(1)
    })

    it('holds every bucket while an answer added in the window has not settled', async () => {
      market = linked(40, 100)
      rows = [{ ...par('house', 2000) }, add('bob', 100, 'b1', 'a0')]
      snapshot = { ...snapshot!, answerAddedInWindow: true }
      await drizzleLiquidity()
      expect(updateAnswers).not.toHaveBeenCalled()
      expect(updateData).not.toHaveBeenCalled()
      expect(rowUpdates()).toHaveLength(0)
    })

    it("leaves an answer's own pending to the second phase on a market that keeps no LP shares", async () => {
      market = linked(0, 100)
      rows = [{ ...par('house', 2000) }, par('bob', 100, 'b1')]
      pendingAnswers = [market.answers![0]]
      mocked(getAnswer).mockImplementation(
        (async () => market.answers![0]) as never
      )
      await drizzleLiquidity()
      expect(getAnswer).toHaveBeenCalledTimes(1)
    })
  })
})

const callOrder = (fn: (...args: never[]) => unknown) =>
  (fn as unknown as Mock).mock.invocationCallOrder

describe('the drizzle on a market that keeps LP shares, at the threshold (finding 14)', () => {
  it('puts in a row of its provider’s own pending at or under the threshold, whole', async () => {
    market = binaryMarket(5e-8)
    rows = [par('a', 1000), add('b', 5e-8, 'b1')]
    await drizzleLiquidity()
    const b = rows.find((l) => l.id === 'b1')!
    expect(b.pending).toBe(0)
    expect(b.deploys).toHaveLength(1)
    expect(b.deploys![0].amount).toBe(5e-8)
  })
})
