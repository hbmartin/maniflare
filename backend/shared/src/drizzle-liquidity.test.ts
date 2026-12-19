import {
  describe,
  it,
  expect,
  beforeEach,
  afterEach,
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
import { getCpmmProbability } from 'common/calculate-cpmm'
import { drizzleLiquidity } from 'scheduler/jobs/drizzle-liquidity'
import {
  DrizzlePriceCheck,
  DrizzlePriceSnapshot,
  getDrizzlePriceSnapshot,
} from 'shared/drizzle-price-snapshot'
import { getAnswer, updateAnswers } from 'shared/supabase/answers'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { updateData } from 'shared/supabase/utils'
import { getContract, log } from 'shared/utils'
import { broadcastUpdatedAnswers, broadcastUpdatedContract } from 'shared/websockets/helpers'

const mocked = <T extends (...args: never[]) => unknown>(fn: T) =>
  fn as unknown as MockedFunction<T>

// A check that found the price at `prob` all through the window.
const at = (prob: number): DrizzlePriceCheck => ({
  probNow: prob,
  timeWeightedProb: prob,
  unbroken: true,
  referenceProbs: [prob],
})
const snapshot = (over: Partial<DrizzlePriceSnapshot>): DrizzlePriceSnapshot => ({
  answers: {},
  answerAddedInWindow: false,
  ...over,
})

const binary = (id: string, prob: number, subsidyPool: number) => ({
  id,
  slug: id,
  mechanism: 'cpmm-1',
  pool: { YES: 1000 * (1 - prob), NO: 1000 * prob },
  p: 0.5,
  subsidyPool,
  uniqueBettorCount: 10,
})
const answer = (id: string, contractId: string, prob: number, subsidyPool = 0) =>
  ({
    id,
    contractId,
    text: id,
    poolYes: 1000 * (1 - prob),
    poolNo: 1000 * prob,
    p: 0.5,
    prob,
    subsidyPool,
  }) as unknown as Answer
const multi = (
  id: string,
  sumsToOne: boolean,
  answers: Answer[],
  subsidyPool: number,
  mechanism = 'cpmm-multi-2'
) => ({
  id,
  slug: id,
  mechanism,
  shouldAnswersSumToOne: sumsToOne,
  answers,
  subsidyPool,
  uniqueBettorCount: 10,
})
type Market = (ReturnType<typeof binary> | ReturnType<typeof multi>) & { revision?: number }

// The markets as the drizzle's transactions read them, the answers with
// their own pending liquidity, and the price check of each market.
let markets: { [id: string]: Market }
let pendingAnswers: Answer[]
let snapshots: { [contractId: string]: DrizzlePriceSnapshot | Error }

// Whether each market's rows carry LP shares (none, unless a case says so).
let unitsRows: { [contractId: string]: boolean } = {}
const tx = {
  oneOrNone: vi.fn(async (sql: string, params: unknown[]) => {
    if (sql.includes('select mechanism'))
      return {
        mechanism: markets[params[0] as string]?.mechanism,
        revision: markets[params[0] as string]?.revision ?? 0,
      }
    throw new Error(`unexpected: ${sql}`)
  }),
  one: vi.fn(async (sql: string, params: unknown[]) => {
    if (sql.includes('as units')) return { units: unitsRows[params[0] as string] ? 1 : 0 }
    throw new Error(`unexpected: ${sql}`)
  }),
  manyOrNone: vi.fn(async (_sql: string, _params: unknown[]) => []),
  // Staged writes.
  none: vi.fn(async (_sql: string, _params: unknown) => undefined),
  assert: vi.fn(),
}
// The market revisions the runs wrote.
const revisionWrites = () =>
  mocked(tx.none)
    .mock.calls.map(([sql]) => sql)
    .filter((sql) => sql.includes('set revision'))
const pg = {
  manyOrNone: vi.fn(async () =>
    Object.values(markets)
      .filter((m) => m.subsidyPool > 1e-7)
      .map((m) => ({ id: m.id }))
  ),
  map: vi.fn(async () => pendingAnswers),
  tx: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(Math, 'random').mockReturnValue(0.5)
  markets = {}
  unitsRows = {}
  pendingAnswers = []
  snapshots = {}
  mocked(createSupabaseDirectClient).mockReturnValue(pg as never)
  mocked(getContract).mockImplementation(
    (async (_pg: unknown, id: string) =>
      markets[id] && { ...markets[id], visibility: 'public' }) as never
  )
  mocked(getAnswer).mockImplementation((async (_tx: unknown, id: string) =>
    pendingAnswers.find((a) => a.id === id)) as never)
  mocked(getDrizzlePriceSnapshot).mockImplementation((async (_pg: unknown, id: string) => {
    const found = snapshots[id]
    if (found instanceof Error) throw found
    return found
  }) as never)
})
afterEach(() => {
  vi.restoreAllMocks()
})

const logged = (text: string) =>
  mocked(log).mock.calls.some((call) => call.join(' ').includes(text))
const loggedErrors = () => (log.error as unknown as Mock).mock.calls
const callOrder = (fn: (...args: never[]) => unknown) =>
  (fn as unknown as Mock).mock.invocationCallOrder

// What the drizzle wrote to the markets.
type ContractWrite = {
  subsidyPool?: number
  pool?: { YES: number; NO: number }
  p?: number
}
const contractWrites = () =>
  mocked(updateData)
    .mock.calls.filter(([, table]) => table === 'contracts')
    .map(([, , , values]) => {
      const { id, ...update } = values as { id: string } & ContractWrite
      return { id, update }
    })
// What the drizzle of answers' own pending wrote: one answer a write.
const answerWrites = () => mocked(updateAnswers).mock.calls.map(([, , [update]]) => update)

describe("the drizzle of a market's pending liquidity", () => {
  it('goes in where the price is where it has been', async () => {
    markets.b = binary('b', 0.4, 100)
    snapshots.b = snapshot({ market: at(0.4) })
    await drizzleLiquidity()

    // Half of 30% of the 100 pending, at 40%.
    expect(contractWrites()).toHaveLength(1)
    const [{ id, update }] = contractWrites()
    expect(id).toBe('b')
    expect(update.subsidyPool).toBeCloseTo(85, 9)
    expect(update.pool).toEqual({ YES: 615, NO: 415 })
    expect(getCpmmProbability(update.pool ?? { YES: 0, NO: 0 }, update.p ?? NaN)).toBeCloseTo(
      0.4,
      12
    )
    expect(logged('markets and answers pending')).toBe(false)
    expect(logged('left the subsidy')).toBe(false)
  })

  it('stays pending while the price is far from its average', async () => {
    // At 40%, with an average of 20% over the window.
    markets.b = binary('b', 0.4, 100)
    snapshots.b = snapshot({ market: { ...at(0.4), referenceProbs: [0.2] } })
    await drizzleLiquidity()

    expect(contractWrites()).toEqual([])
    expect(logged('have not settled')).toBe(true)
    expect(logged('left 1 markets and answers pending')).toBe(true)
    // Waiting is not a failure.
    expect(log.error).not.toHaveBeenCalled()
  })

  it('waits when the pool its transaction reads is not at the price the check read', async () => {
    // The check found 40%; the transaction reads 41%.
    markets.b = binary('b', 0.41, 100)
    snapshots.b = snapshot({ market: at(0.4) })
    await drizzleLiquidity()
    expect(contractWrites()).toEqual([])
    expect(logged('changed while it was being checked')).toBe(true)
    expect(log.error).not.toHaveBeenCalled()
  })

  it('reads the prices, then the market, on its transaction, before writing anything', async () => {
    markets.b = binary('b', 0.4, 100)
    snapshots.b = snapshot({ market: at(0.4) })
    await drizzleLiquidity()

    expect(getDrizzlePriceSnapshot).toHaveBeenCalledTimes(1)
    expect(getContract).toHaveBeenCalledTimes(1)
    // On the transaction: in the write coordinator nothing changes a price
    // between the check and the write.
    expect(mocked(getDrizzlePriceSnapshot).mock.calls[0][0]).toBe(tx)
    expect(mocked(getContract).mock.calls[0][0]).toBe(tx)
    expect(mocked(updateData).mock.calls[0][0]).toBe(tx)
    const [check] = callOrder(getDrizzlePriceSnapshot)
    const [read] = callOrder(getContract)
    const [write] = callOrder(updateData)
    expect(check).toBeLessThan(read)
    expect(read).toBeLessThan(write)
    // No row locks.
    const sqls = [
      ...tx.oneOrNone.mock.calls,
      ...tx.manyOrNone.mock.calls,
      ...tx.none.mock.calls,
    ].map(([sql]) => sql)
    expect(sqls.filter((sql) => /for update/.test(sql))).toEqual([])
  })

  it('stays pending, and says so loudly, when the check cannot be made', async () => {
    markets.b = binary('b', 0.4, 100)
    snapshots.b = new Error('the database is away')
    markets.c = binary('c', 0.7, 100)
    snapshots.c = snapshot({ market: at(0.7) })
    await drizzleLiquidity()

    // The other market is not held up.
    expect(contractWrites().map((w) => w.id)).toEqual(['c'])
    expect(log.error).toHaveBeenCalledTimes(1)
    expect(loggedErrors()[0][0]).toContain('b')
  })

  it('stays pending without a check of the market', async () => {
    markets.b = binary('b', 0.4, 100)
    // The market was not there when the check looked.
    await drizzleLiquidity()
    expect(contractWrites()).toEqual([])
    expect(logged('no price check')).toBe(true)

    // The check has no price for it.
    snapshots.b = snapshot({})
    await drizzleLiquidity()
    expect(contractWrites()).toEqual([])
    expect(logged('has not seen')).toBe(true)
  })

  it("adds up what a multiple choice market's pools stand to lose", async () => {
    const answers = [answer('a1', 'm', 0.6), answer('a2', 'm', 0.4)]
    markets.m = multi('m', true, answers, 100)
    // The second answer has averaged 15% over the window.
    snapshots.m = snapshot({
      answers: { a1: at(0.6), a2: { ...at(0.4), referenceProbs: [0.15] } },
    })
    await drizzleLiquidity()
    expect(updateAnswers).not.toHaveBeenCalled()
    expect(contractWrites()).toEqual([])
    expect(logged('have not settled')).toBe(true)

    snapshots.m = snapshot({ answers: { a1: at(0.6), a2: at(0.4) } })
    await drizzleLiquidity()
    expect(updateAnswers).toHaveBeenCalledTimes(1)
    const updates = mocked(updateAnswers).mock.calls[0][2]
    expect(updates.map((u) => u.id).sort()).toEqual(['a1', 'a2'])
    for (const u of updates) {
      const before = answers.find((a) => a.id === u.id)
      expect(u.prob).toBeCloseTo(before?.prob ?? NaN, 9)
      expect(u.poolYes).toBeGreaterThan(before?.poolYes ?? NaN)
    }
    expect(contractWrites()[0].update.subsidyPool).toBeCloseTo(85, 9)
  })

  it('is not held up by an answer that takes none of the liquidity', async () => {
    // An answer whose pool has run out of YES shares keeps its share pending.
    const empty = {
      ...answer('a2', 'm', 0.5),
      poolYes: 0,
      poolNo: 100,
      prob: 1,
    } as Answer
    const answers = [answer('a1', 'm', 0.5), empty]
    markets.m = multi('m', false, answers, 100)
    snapshots.m = snapshot({ answers: { a1: at(0.5), a2: at(1) } })
    await drizzleLiquidity()
    expect(updateAnswers).toHaveBeenCalledTimes(1)
    const updates = mocked(updateAnswers).mock.calls[0][2]
    expect(updates.find((u) => u.id === 'a1')?.poolYes).toBeCloseTo(507.5, 9)
    // Its pool isn't written: a pool with no YES shares can't be.
    expect(updates.map((u) => u.id)).toEqual(['a1'])
    expect(log.error).not.toHaveBeenCalled()
  })

  it('waits when the check took too long to be trusted by the time of the write', async () => {
    markets.b = binary('b', 0.4, 100)
    snapshots.b = snapshot({ market: at(0.4) })
    // Three seconds pass between reading the prices and the write.
    let clock = 1_000_000
    vi.spyOn(performance, 'now').mockImplementation(() => clock)
    mocked(getDrizzlePriceSnapshot).mockImplementation((async () => {
      clock += 3000
      return snapshots.b
    }) as never)
    await drizzleLiquidity()
    expect(contractWrites()).toEqual([])
    expect(logged('a check that took too long')).toBe(true)

    // A second is fine.
    vi.clearAllMocks()
    mocked(getDrizzlePriceSnapshot).mockImplementation((async () => {
      clock += 1000
      return snapshots.b
    }) as never)
    await drizzleLiquidity()
    expect(contractWrites()).toHaveLength(1)
  })

  it('waits the same way on a multiple choice market and for one answer', async () => {
    const answers = [answer('a1', 'm', 0.6), answer('a2', 'm', 0.4)]
    markets.m = multi('m', true, answers, 100)
    pendingAnswers = [answer('i1', 'n', 0.3, 40)]
    markets.n = multi('n', false, pendingAnswers, 0)
    snapshots.m = snapshot({ answers: { a1: at(0.6), a2: at(0.4) } })
    snapshots.n = snapshot({ answers: { i1: at(0.3) } })
    let clock = 1_000_000
    vi.spyOn(performance, 'now').mockImplementation(() => clock)
    mocked(getDrizzlePriceSnapshot).mockImplementation((async (_pg: unknown, id: string) => {
      clock += 3000
      return snapshots[id]
    }) as never)
    await drizzleLiquidity()
    expect(updateAnswers).not.toHaveBeenCalled()
    expect(logged('left the subsidy of m pending: a check that took too long')).toBe(true)
    expect(logged('left the subsidy of answer i1 pending: a check that took too long')).toBe(true)
  })

  it('measures against the part that goes into pools, where an answer keeps its share pending', async () => {
    // Independent answers split the 15 going in. The one at 99.5% is outside
    // the band bets are held to and keeps its 7.5 pending, so 7.5 goes in,
    // into the answer at 50%.
    const answers = [answer('a1', 'm', 0.5), answer('a2', 'm', 0.995)]
    markets.m = multi('m', false, answers, 100)
    // 50% against an average of 43.8% is 0.25 apart in log-odds: 0.78% of
    // the 7.5 (and under 0.5% of the 15).
    snapshots.m = snapshot({
      answers: { a1: { ...at(0.5), referenceProbs: [0.4378] }, a2: at(0.995) },
    })
    await drizzleLiquidity()
    expect(updateAnswers).not.toHaveBeenCalled()
    expect(logged('have not settled')).toBe(true)

    // 0.15 apart: 0.28% of the 7.5.
    snapshots.m = snapshot({
      answers: { a1: { ...at(0.5), referenceProbs: [0.4626] }, a2: at(0.995) },
    })
    await drizzleLiquidity()
    expect(updateAnswers).toHaveBeenCalledTimes(1)
    const updates = mocked(updateAnswers).mock.calls[0][2]
    // 7.5 into the answer at 50%; the other keeps its pool, and its share is
    // pending.
    expect(updates.map((u) => u.id)).toEqual(['a1'])
    expect(updates[0].poolYes).toBeCloseTo(507.5, 9)
  })

  it('checks a market of the first multiple choice kind the same way', async () => {
    const answers = [answer('a1', 'v1', 0.6), answer('a2', 'v1', 0.4)]
    markets.v1 = multi('v1', true, answers, 100, 'cpmm-multi-1')
    snapshots.v1 = snapshot({
      answers: { a1: { ...at(0.6), referenceProbs: [0.9] }, a2: at(0.4) },
    })
    await drizzleLiquidity()
    expect(updateAnswers).not.toHaveBeenCalled()

    snapshots.v1 = snapshot({ answers: { a1: at(0.6), a2: at(0.4) } })
    await drizzleLiquidity()
    expect(updateAnswers).toHaveBeenCalledTimes(1)
  })

  it('needs a check of every answer, and none added in the window', async () => {
    const answers = [answer('a1', 'm', 0.6), answer('a2', 'm', 0.4)]
    markets.m = multi('m', true, answers, 100)
    snapshots.m = snapshot({ answers: { a1: at(0.6) } })
    await drizzleLiquidity()
    expect(updateAnswers).not.toHaveBeenCalled()
    expect(logged('has not seen')).toBe(true)

    snapshots.m = snapshot({
      answers: { a1: at(0.6), a2: at(0.4) },
      answerAddedInWindow: true,
    })
    await drizzleLiquidity()
    expect(updateAnswers).not.toHaveBeenCalled()
    expect(logged('answer added')).toBe(true)
  })
})

describe("the drizzle of an answer's own pending liquidity", () => {
  it('goes into each answer whose own price is where it has been', async () => {
    pendingAnswers = [
      answer('a1', 'm', 0.3, 40),
      answer('a2', 'm', 0.8, 40),
      answer('a3', 'm', 0.5, 40),
    ]
    markets.m = multi('m', false, pendingAnswers, 0)
    snapshots.m = snapshot({
      answers: {
        a1: at(0.3),
        // At 80%, with an average of 40%.
        a2: { ...at(0.8), referenceProbs: [0.4] },
        // At 50%, with an average of 75%.
        a3: { ...at(0.5), referenceProbs: [0.75] },
      },
    })
    await drizzleLiquidity()

    expect(answerWrites()).toHaveLength(1)
    const [update] = answerWrites()
    expect(update.id).toBe('a1')
    // Half of 40% of the 40 pending.
    expect(update.subsidyPool).toBeCloseTo(32, 9)
    expect(update.prob).toBeCloseTo(0.3, 9)
    expect(logged('left 2 markets and answers pending')).toBe(true)
    expect(logged('left the subsidy of answer a2 pending')).toBe(true)
    // Written with the market's next revision, and sent with it.
    expect(revisionWrites()).toEqual(["update contracts set revision = 1 where id = 'm'"])
    expect(mocked(broadcastUpdatedAnswers).mock.calls).toEqual([
      ['m', [expect.objectContaining({ id: 'a1' })], 1],
    ])
  })

  it("reads the answer, then its prices, in the answer's transaction, before writing it", async () => {
    pendingAnswers = [answer('a1', 'm', 0.3, 40), answer('a2', 'm', 0.6, 40)]
    markets.m = multi('m', false, pendingAnswers, 0)
    snapshots.m = snapshot({ answers: { a1: at(0.3), a2: at(0.6) } })
    await drizzleLiquidity()

    // A check for each answer, of that answer alone, on its transaction.
    expect(getDrizzlePriceSnapshot).toHaveBeenCalledTimes(2)
    for (const [client] of mocked(getDrizzlePriceSnapshot).mock.calls) expect(client).toBe(tx)
    expect(
      mocked(getDrizzlePriceSnapshot)
        .mock.calls.map(([, contractId, answerId]) => [contractId, answerId])
        .sort()
    ).toEqual([
      ['m', 'a1'],
      ['m', 'a2'],
    ])
    const reads = callOrder(getAnswer)
    const checks = callOrder(getDrizzlePriceSnapshot)
    const writes = callOrder(updateAnswers)
    expect(writes).toHaveLength(2)
    for (const [client] of mocked(updateAnswers).mock.calls) expect(client).toBe(tx)
    // Each answer: read, then check, then write.
    expect(Math.min(...reads)).toBeLessThan(Math.min(...checks))
    expect(Math.min(...checks)).toBeLessThan(Math.min(...writes))
    expect(Math.max(...reads)).toBeLessThan(Math.max(...checks))
    expect(Math.max(...checks)).toBeLessThan(Math.max(...writes))
  })

  it('reads no prices for an answer that cannot take its liquidity anyway', async () => {
    // A cpmm-multi-2 answer at 99.5%, outside the band bets are held to.
    pendingAnswers = [answer('a1', 'm', 0.995, 40)]
    markets.m = multi('m', false, pendingAnswers, 0)
    snapshots.m = snapshot({ answers: { a1: at(0.995) } })
    await drizzleLiquidity()
    expect(updateAnswers).not.toHaveBeenCalled()
    expect(getDrizzlePriceSnapshot).not.toHaveBeenCalled()
  })

  it('checks an answer of the first multiple choice kind the same way', async () => {
    pendingAnswers = [answer('a1', 'v1', 0.3, 40), answer('a2', 'v1', 0.7, 40)]
    markets.v1 = multi('v1', false, pendingAnswers, 0, 'cpmm-multi-1')
    snapshots.v1 = snapshot({
      answers: { a1: at(0.3), a2: { ...at(0.7), referenceProbs: [0.3] } },
    })
    await drizzleLiquidity()
    expect(answerWrites().map((u) => u.id)).toEqual(['a1'])
  })

  it('stays pending, and says so loudly once a market, when the check cannot be made', async () => {
    pendingAnswers = [
      answer('a1', 'm', 0.3, 40),
      answer('a2', 'm', 0.8, 40),
      answer('b1', 'n', 0.5, 40),
    ]
    markets.m = multi('m', false, pendingAnswers.slice(0, 2), 0)
    markets.n = multi('n', false, pendingAnswers.slice(2), 0)
    snapshots.m = new Error('the database is away')
    snapshots.n = snapshot({ answers: { b1: at(0.5) } })
    await drizzleLiquidity()

    // The other market's answer is not held up.
    expect(answerWrites().map((u) => u.id)).toEqual(['b1'])
    // Once for the market, not once per answer.
    expect(log.error).toHaveBeenCalledTimes(1)
    expect(loggedErrors()[0][0]).toContain('m')
  })

  it('carries on past an answer that cannot be drizzled', async () => {
    pendingAnswers = [answer('a1', 'm', 0.3, 40), answer('b1', 'n', 0.5, 40)]
    markets.m = multi('m', false, pendingAnswers.slice(0, 1), 0)
    markets.n = multi('n', false, pendingAnswers.slice(1), 0)
    snapshots.m = snapshot({ answers: { a1: at(0.3) } })
    snapshots.n = snapshot({ answers: { b1: at(0.5) } })
    mocked(getAnswer).mockImplementation((async (_tx: unknown, id: string) => {
      if (id === 'a1') throw new Error('the row is gone')
      return pendingAnswers.find((a) => a.id === id)
    }) as never)
    await drizzleLiquidity()

    expect(answerWrites().map((u) => u.id)).toEqual(['b1'])
    expect(log.error).toHaveBeenCalledTimes(1)
    expect(loggedErrors()[0][0]).toContain('a1')
  })

  it('stays pending without a check of the answer, or after one was added to its linked market', async () => {
    pendingAnswers = [answer('a1', 'm', 0.3, 40)]
    markets.m = multi('m', true, pendingAnswers, 0)
    // The market was not there when the check looked.
    await drizzleLiquidity()
    expect(updateAnswers).not.toHaveBeenCalled()
    expect(logged('no price check')).toBe(true)

    snapshots.m = snapshot({ answers: {} })
    await drizzleLiquidity()
    expect(updateAnswers).not.toHaveBeenCalled()
    expect(logged('has not seen')).toBe(true)

    snapshots.m = snapshot({
      answers: { a1: at(0.3) },
      answerAddedInWindow: true,
    })
    await drizzleLiquidity()
    expect(updateAnswers).not.toHaveBeenCalled()
    expect(logged('answer added')).toBe(true)
  })
})

describe("the drizzle of a market's pending liquidity, past the magnitude limit and after its commit", () => {
  it('leaves a market past the magnitude limit pending, writing nothing (2d4149c4c)', async () => {
    markets.b = { ...binary('b', 0.4, 100), subsidyPool: 2e15 }
    snapshots.b = snapshot({ market: at(0.4) })
    await drizzleLiquidity()
    expect(contractWrites()).toEqual([])
    expect(logged('too large')).toBe(true)
    // An answer past it waits too.
    markets.b = binary('b', 0.4, 0)
    pendingAnswers = [{ ...answer('a', 'b', 0.4, 2e15) }]
    snapshots.b = snapshot({ answers: { a: at(0.4) } })
    vi.clearAllMocks()
    await drizzleLiquidity()
    expect(updateAnswers).not.toHaveBeenCalled()
    expect(logged('too large')).toBe(true)
  })

  it('announces the market only once its transaction has committed (finding 10)', async () => {
    markets.b = { ...binary('b', 0.4, 100), revision: 7 }
    snapshots.b = snapshot({ market: at(0.4) })
    const committed = vi.fn()
    pg.tx.mockImplementationOnce(async (fn: (t: typeof tx) => unknown) => {
      const result = await fn(tx)
      committed()
      return result
    })
    await drizzleLiquidity()
    // Staged in the transaction, and announced after it.
    expect(mocked(updateData).mock.calls[0][0]).toBe(tx)
    expect(broadcastUpdatedContract).toHaveBeenCalledTimes(1)
    expect(callOrder(committed)[0]).toBeLessThan(callOrder(broadcastUpdatedContract)[0])
    expect(mocked(broadcastUpdatedContract).mock.calls[0][1]).toMatchObject({
      id: 'b',
      subsidyPool: expect.closeTo(85, 9),
    })
    // With the market's next revision, written in the same transaction.
    expect(revisionWrites()).toEqual(["update contracts set revision = 8 where id = 'b'"])
    expect(mocked(broadcastUpdatedContract).mock.calls[0][2]).toBe(8)
  })
})

describe("the drizzle of a market's pending liquidity, at the magnitude limit", () => {
  it('leaves a run that would take a pool past the limit pending, writing nothing', async () => {
    // Sides of 9.9e8 and 2e8 pending: the run's 3e7 would take them past
    // 1e9. The pending stays, to be withdrawn or paid out at resolution.
    markets.b = { ...binary('b', 0.5, 2e8), pool: { YES: 9.9e8, NO: 9.9e8 } }
    snapshots.b = snapshot({ market: at(0.5) })
    await drizzleLiquidity()
    expect(contractWrites()).toEqual([])
    expect(logged('too large')).toBe(true)
    // An answer's pool, the same.
    markets.b = binary('b', 0.5, 0)
    pendingAnswers = [{ ...answer('a', 'b', 0.5, 1e8), poolYes: 9.95e8, poolNo: 9.95e8 }]
    snapshots.b = snapshot({ answers: { a: at(0.5) } })
    vi.clearAllMocks()
    await drizzleLiquidity()
    expect(updateAnswers).not.toHaveBeenCalled()
    expect(logged('too large')).toBe(true)
  })
})

describe("the drizzle of an independent market's pending liquidity, at the magnitude limit", () => {
  it("leaves the run pending where an answer's own pending would pass the limit (the GPT reviewer: 999,999,999)", async () => {
    // Ṁ100 pending on the market, one answer in band and one at 99.5% with
    // Ṁ999,999,999 of its own: the run would put its share there as
    // pending, past the limit, which that answer's own drizzle would then
    // refuse for ever.
    markets.m = multi('m', false, [answer('a', 'm', 0.5), answer('b', 'm', 0.995, 999999999)], 100)
    snapshots.m = snapshot({ answers: { a: at(0.5), b: at(0.995) } })
    await drizzleLiquidity()
    expect(updateAnswers).not.toHaveBeenCalled()
    expect(contractWrites()).toEqual([])
    expect(logged('too large')).toBe(true)
    // Within it, the run goes as before.
    markets.m = multi('m', false, [answer('a', 'm', 0.5), answer('b', 'm', 0.995, 1000)], 100)
    vi.clearAllMocks()
    await drizzleLiquidity()
    expect(contractWrites()).toHaveLength(1)
  })

  it('drizzles past an answer it leaves as it is, with both sides at the limit (the GPT reviewer: it held the run)', async () => {
    // Ṁ100 pending on the market, one answer at 50%, and one at 99.5%
    // with both sides at Ṁ1e9 and none pending of its own: as before the
    // limit was kept with a margin, 7.5 goes into the first answer, the
    // second's 7.5 goes on its pending, and its pool isn't written.
    markets.m = multi(
      'm',
      false,
      [answer('a', 'm', 0.5), { ...answer('b', 'm', 0.995), poolYes: 1e9, poolNo: 1e9, p: 0.995 }],
      100
    )
    snapshots.m = snapshot({ answers: { a: at(0.5), b: at(0.995) } })
    await drizzleLiquidity()
    expect(logged('too large')).toBe(false)
    expect(updateAnswers).toHaveBeenCalledTimes(1)
    const updates = mocked(updateAnswers).mock.calls[0][2]
    expect(updates.map((u) => u.id)).toEqual(['a'])
    expect(updates[0].poolYes).toBeCloseTo(507.5, 9)
    // Its share on its pending, as read and added to.
    expect(tx.none).toHaveBeenCalledWith('update answers set subsidy_pool = $1 where id = $2', [
      7.5,
      'b',
    ])
    expect(contractWrites()).toEqual([{ id: 'm', update: { subsidyPool: 85 } }])
  })
})

describe("the drizzle of an independent market's pending liquidity, a hair under the limit", () => {
  it("leaves the run pending where an answer's pending would round to the limit and be stored past it (the GPT reviewer)", async () => {
    // 999,999,999.9999999 and the 0.00000017 share make exactly 1e9 as
    // doubles, and 1,000,000,000.00000007 as numerics: past the limit as
    // stored. Writes are kept a hair under it.
    expect(999999999.9999999 + 0.00000017).toBe(1e9)
    markets.m = multi(
      'm',
      false,
      [answer('a', 'm', 0.5), answer('b', 'm', 0.995, 999999999.9999999)],
      0.00000034
    )
    snapshots.m = snapshot({ answers: { a: at(0.5), b: at(0.995) } })
    await drizzleLiquidity()
    expect(updateAnswers).not.toHaveBeenCalled()
    expect(contractWrites()).toEqual([])
    expect(logged('too large')).toBe(true)
  })
})
