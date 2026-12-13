import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest'

vi.mock('shared/supabase/init', async (importOriginal) => ({
  ...(await importOriginal<typeof import('shared/supabase/init')>()),
  createSupabaseDirectClient: vi.fn(),
}))
vi.mock('shared/websockets/helpers', async (importOriginal) => ({
  ...(await importOriginal<typeof import('shared/websockets/helpers')>()),
  broadcastUpdatedAnswers: vi.fn(),
  broadcastUpdatedContract: vi.fn(),
}))

import { HOUSE_LIQUIDITY_PROVIDER_ID } from 'common/antes'
import type { ContractFlags } from 'shared/test/contract-flags'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { sqliteAvailable, testDatabase, TestDatabase } from 'shared/test/d1'
import {
  readAnswers,
  readLiquidity,
  readMarket,
  seedLiquidity,
  seedMarket,
} from 'shared/test/market-fixtures'
import { broadcastUpdatedAnswers } from 'shared/websockets/helpers'
import { addHouseSubsidy, addHouseSubsidyToAnswer } from './add-house-subsidy'

// The house's subsidy, run as its commands on the D1 schema: what it writes
// to the Market, its answers and its provisions.

const describeSqlite = sqliteAvailable ? describe : describe.skip

// Whether whole-market liquidity is recorded with its answers, and whether
// adds are recorded as their provider's own pending liquidity. Set for each
// case, so the cases hold whichever way the constants are committed.
const flags = vi.hoisted(() => ({} as ContractFlags))
vi.mock('common/contract', async (importOriginal) =>
  (await import('shared/test/contract-flags')).settableFlags(
    await importOriginal(),
    flags
  )
)
const committedEarmark = flags.INDEPENDENT_LIQUIDITY_EARMARK_ENABLED
const committedUnits = flags.LP_UNITS_ENABLED
const setEarmark = (on: boolean) => {
  flags.INDEPENDENT_LIQUIDITY_EARMARK_ENABLED = on
}
const setUnits = (on: boolean) => {
  flags.LP_UNITS_ENABLED = on
}
afterAll(() => {
  setEarmark(committedEarmark)
  setUnits(committedUnits)
})

let t: TestDatabase
beforeEach(() => {
  vi.clearAllMocks()
  setEarmark(true)
  setUnits(false)
  if (!sqliteAvailable) return
  t = testDatabase()
  vi.mocked(createSupabaseDirectClient).mockReturnValue(t.db)
})

const binary = {
  mechanism: 'cpmm-1',
  outcomeType: 'BINARY',
  pool: { YES: 100, NO: 100 },
  p: 0.5,
  subsidyPool: 0,
  totalLiquidity: 100,
}
const multi = (mechanism: string, shouldAnswersSumToOne: boolean) => ({
  mechanism,
  outcomeType: 'MULTIPLE_CHOICE',
  shouldAnswersSumToOne,
  subsidyPool: 0,
  totalLiquidity: 100,
  answers: [],
})
const linked = multi('cpmm-multi-2', true)
const independent = multi('cpmm-multi-2', false)
const open = (id: string) => ({ id, totalLiquidity: 50 })
const resolved = (id: string) => ({
  id,
  totalLiquidity: 50,
  resolution: 'YES',
  resolutionTime: 1,
})

const run = async (
  contract: Record<string, unknown>,
  answers: { id: string }[] = [],
  amount = 60
) => {
  seedMarket(t, { id: 'M', ...contract }, answers)
  await addHouseSubsidy('M', amount)
}
const provisions = () => readLiquidity(t, 'M')
const market = () => readMarket(t, 'M') as Record<string, any>

describeSqlite("the house's liquidity on a market that keeps LP shares", () => {
  it("is the house's own pending liquidity with the switch on, with no shares until it is deployed", async () => {
    setUnits(true)
    for (const [i, contract] of [binary, linked].entries()) {
      t = testDatabase()
      vi.mocked(createSupabaseDirectClient).mockReturnValue(t.db)
      await run(contract, i === 1 ? [open('A')] : [])
      expect(provisions()).toEqual([
        expect.objectContaining({
          userId: HOUSE_LIQUIDITY_PROVIDER_ID,
          amount: 60,
          shares: 0,
          pending: 60,
        }),
      ])
      // Into the market's own bucket, as before.
      expect(market()).toMatchObject({ subsidyPool: 60, totalLiquidity: 160 })
    }
    // To one answer of a linked market: that answer's bucket.
    await addHouseSubsidyToAnswer('M', 'A', 20)
    expect(provisions().at(-1)).toEqual(
      expect.objectContaining({
        answerId: 'A',
        amount: 20,
        shares: 0,
        pending: 20,
      })
    )
    expect(readAnswers(t, 'M')[0]).toMatchObject({
      subsidyPool: 20,
      totalLiquidity: 70,
    })
  })

  it("writes main's row, with no new field, with the switch off or on a market that keeps none", async () => {
    const cases: [Record<string, unknown>, boolean][] = [
      // The switch off: binary and linked.
      [binary, false],
      [linked, false],
      // The switch on, a market that keeps no LP shares: a cpmm-multi-1
      // market whose answers sum to one, and an independent one.
      [multi('cpmm-multi-1', true), true],
      [independent, true],
    ]
    for (const [contract, units] of cases) {
      setUnits(units)
      t = testDatabase()
      vi.mocked(createSupabaseDirectClient).mockReturnValue(t.db)
      await run(contract, 'answers' in contract ? [open('A')] : [])
      expect(provisions()).toHaveLength(1)
      expect(provisions()[0].shares).toBeUndefined()
      expect(provisions()[0].pending).toBeUndefined()
    }
  })

  it("checks only the answer it subsidises on a market whose answers don't sum to one", async () => {
    // The first reviewer's: one answer of an independent market resolved
    // left every other answer without its subsidy.
    seedMarket(t, { id: 'M', ...independent }, [open('A'), resolved('B')])
    await addHouseSubsidyToAnswer('M', 'A', 20)
    expect(provisions()).toHaveLength(1)
    expect(readAnswers(t, 'M').map((a) => a.subsidyPool)).toEqual([20, 0])
    // The answer that has resolved takes none.
    await addHouseSubsidyToAnswer('M', 'B', 20)
    expect(provisions()).toHaveLength(1)
    expect(readAnswers(t, 'M').map((a) => a.subsidyPool)).toEqual([20, 0])
  })

  it("gives an independent market's open answers the whole-market subsidy unless the market itself resolved", async () => {
    // Its other answers resolving leaves the open ones theirs (the first
    // reviewer's); resolving the whole market leaves every answer's own
    // resolution unset, which only the market's shows (the second's).
    await run(multi('cpmm-multi-1', false), [open('A'), resolved('B')])
    expect(readAnswers(t, 'M').map((a) => a.subsidyPool)).toEqual([60, 0])

    t = testDatabase()
    vi.mocked(createSupabaseDirectClient).mockReturnValue(t.db)
    await run(
      { ...multi('cpmm-multi-1', false), resolution: 'MKT', resolutionTime: 1 },
      [open('A')]
    )
    expect(readAnswers(t, 'M')[0].subsidyPool).toBe(0)
    expect(provisions()).toHaveLength(0)
  })

  it('adds nothing to a market that has resolved', async () => {
    // Shares priced at a resolved market's pools, its pending liquidity
    // paid out, would claim what an unresolve restores (both reviewers').
    for (const [contract, answers] of [
      [binary, []],
      [linked, [open('A')]],
    ] as const) {
      t = testDatabase()
      vi.mocked(createSupabaseDirectClient).mockReturnValue(t.db)
      await run({ ...contract, resolution: 'YES', resolutionTime: 1 }, [
        ...answers,
      ])
      expect(provisions()).toHaveLength(0)
      expect(market()).toMatchObject({ subsidyPool: 0, totalLiquidity: 100 })
    }
  })

  it('records its row by the market as it is, with the pending a row of its provider owns brought down to its bucket first', async () => {
    // A linked market whose row carries LP shares keeps them; the house's
    // add is its own pending liquidity.
    setUnits(false)
    seedMarket(t, { id: 'M', ...linked }, [open('a'), open('b')])
    seedLiquidity(t, [
      {
        id: 'u',
        contractId: 'M',
        userId: 'user',
        amount: 100,
        createdTime: 0,
        shares: 100,
        units: 1,
      } as never,
    ])
    await addHouseSubsidy('M', 60)
    expect(provisions().at(-1)).toEqual(
      expect.objectContaining({ amount: 60, shares: 0, pending: 60 })
    )
  })
})

describeSqlite("the house's liquidity for a boost", () => {
  it("goes to an independent market's open answers in equal shares", async () => {
    await run(multi('cpmm-multi-1', false), [
      open('A'),
      resolved('B'),
      open('C'),
    ])
    expect(readAnswers(t, 'M').map((a) => a.subsidyPool)).toEqual([30, 0, 30])
    expect(readAnswers(t, 'M').map((a) => a.totalLiquidity)).toEqual([
      80, 50, 80,
    ])
    expect(provisions()).toEqual([
      expect.objectContaining({
        userId: HOUSE_LIQUIDITY_PROVIDER_ID,
        amount: 60,
        answerIds: ['A', 'C'],
      }),
    ])
    expect(provisions()[0].answerId).toBeUndefined()
    // The market's own pending subsidy stays as it was.
    expect(market()).toMatchObject({ subsidyPool: 0, totalLiquidity: 160 })
    expect(broadcastUpdatedAnswers).toHaveBeenCalledTimes(1)
  })

  it('adds nothing once every answer has resolved', async () => {
    await run(multi('cpmm-multi-1', false), [resolved('A'), resolved('B')])
    expect(provisions()).toHaveLength(0)
    expect(market()).toMatchObject({ totalLiquidity: 100 })
    expect(broadcastUpdatedAnswers).not.toHaveBeenCalled()
  })

  it("stays with a binary market's own pending subsidy", async () => {
    await run(binary)
    expect(provisions()[0].answerIds).toBeUndefined()
    expect(market()).toMatchObject({ subsidyPool: 60, totalLiquidity: 160 })
  })

  // The first step of the rollout: nothing an instance of the code before
  // this cannot read.
  it("goes to an independent market's pool and names no answers while recording is off", async () => {
    setEarmark(false)
    await run(multi('cpmm-multi-1', false), [open('A'), open('B')])
    expect(readAnswers(t, 'M').map((a) => a.subsidyPool)).toEqual([0, 0])
    expect(provisions()).toEqual([
      expect.objectContaining({
        userId: HOUSE_LIQUIDITY_PROVIDER_ID,
        amount: 60,
      }),
    ])
    expect(provisions()[0].answerId).toBeUndefined()
    expect(provisions()[0].answerIds).toBeUndefined()
    expect(market()).toMatchObject({ subsidyPool: 60, totalLiquidity: 160 })
    expect(broadcastUpdatedAnswers).not.toHaveBeenCalled()
  })
})
