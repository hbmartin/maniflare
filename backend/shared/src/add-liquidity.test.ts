import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest'

vi.mock('api/helpers/rate-limit', () => ({
  onlyUsersWhoCanPerformAction: (_: string, fn: unknown) => fn,
}))
vi.mock('api/on-update-liquidity-provision', () => ({
  onCreateLiquidityProvision: vi.fn(),
}))
vi.mock('shared/supabase/init', async (importOriginal) => ({
  ...(await importOriginal<typeof import('shared/supabase/init')>()),
  createSupabaseDirectClient: vi.fn(),
}))
vi.mock('shared/websockets/helpers', async (importOriginal) => ({
  ...(await importOriginal<typeof import('shared/websockets/helpers')>()),
  broadcastUpdatedAnswers: vi.fn(),
  broadcastUpdatedContract: vi.fn(),
}))

import { addContractLiquidity } from 'api/add-liquidity'
import type { ContractFlags } from 'shared/test/contract-flags'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { sqliteAvailable, testDatabase, TestDatabase } from 'shared/test/d1'
import {
  balanceOf,
  readAnswers,
  readLiquidity,
  readMarket,
  seedLiquidity,
  seedMarket,
  seedUser,
} from 'shared/test/market-fixtures'
import { broadcastUpdatedAnswers } from 'shared/websockets/helpers'

// Adding liquidity to a Market, on the D1 schema: the adder pays for it, and
// it goes to the Market's own pending subsidy, an answer's, or an
// independent Market's open answers in equal shares.

const describeSqlite = sqliteAvailable ? describe : describe.skip

// Whether whole-market liquidity is recorded with its answers, and whether
// adds are recorded as their provider's own pending liquidity. Set for each
// case, so the cases hold whichever way the constants are committed.
const flags = vi.hoisted(() => ({}) as ContractFlags)
vi.mock('common/contract', async (importOriginal) =>
  (await import('shared/test/contract-flags')).settableFlags(await importOriginal(), flags)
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
const fresh = () => {
  t = testDatabase()
  vi.mocked(createSupabaseDirectClient).mockReturnValue(t.db)
  seedUser(t, 'whale', 1000)
}
beforeEach(() => {
  vi.clearAllMocks()
  setEarmark(true)
  setUnits(false)
  if (sqliteAvailable) fresh()
})

const open = (id: string) => ({ id, totalLiquidity: 50 })
const resolved = (id: string, resolution = 'NO') => ({
  id,
  totalLiquidity: 50,
  resolution,
  resolutionTime: 1,
})
const multi = (mechanism: string, shouldAnswersSumToOne: boolean) => ({
  mechanism,
  outcomeType: 'MULTIPLE_CHOICE',
  shouldAnswersSumToOne,
  token: 'MANA',
  subsidyPool: 0,
  totalLiquidity: 200,
  answers: [],
})
const binary = {
  mechanism: 'cpmm-1',
  outcomeType: 'BINARY',
  token: 'MANA',
  pool: { YES: 100, NO: 100 },
  p: 0.5,
  subsidyPool: 0,
  totalLiquidity: 100,
}
const linked = multi('cpmm-multi-2', true)

const run = async (
  contract: Record<string, unknown>,
  answers: { id: string }[],
  answerId?: string
) => {
  seedMarket(t, { id: 'M', ...contract }, answers)
  const { result, continue: then } = await addContractLiquidity('M', 90, 'whale', answerId)
  await then()
  return result
}
const market = () => readMarket(t, 'M') as Record<string, any>
const subsidyPools = () => readAnswers(t, 'M').map((a) => a.subsidyPool)

describeSqlite('adding liquidity to a whole independent multiple choice market', () => {
  it('splits it among the open answers as their own pending subsidy', async () => {
    const liquidity = await run(multi('cpmm-multi-1', false), [
      open('A'),
      resolved('B'),
      open('C'),
      open('D'),
    ])
    expect(subsidyPools()).toEqual([30, 0, 30, 30])
    expect(readAnswers(t, 'M').map((a) => a.totalLiquidity)).toEqual([80, 50, 80, 80])
    // The market's own pending subsidy is left alone.
    expect(market()).toMatchObject({ subsidyPool: 0, totalLiquidity: 290 })
    expect(liquidity).toMatchObject({
      amount: 90,
      answerIds: ['A', 'C', 'D'],
    })
    expect(liquidity.answerId).toBeUndefined()
    expect(balanceOf(t, 'whale')).toBe(910)
    // With the market revision it wrote.
    expect(revisionOf('M')).toBe(1)
    expect(broadcastUpdatedAnswers).toHaveBeenCalledWith(
      'M',
      expect.arrayContaining([expect.objectContaining({ id: 'A' })]),
      1
    )
  })

  it('is refused once every answer has resolved, writing nothing', async () => {
    await expect(
      run(multi('cpmm-multi-1', false), [resolved('A', 'YES'), resolved('B')])
    ).rejects.toThrow('This market has already resolved')
    expect(readLiquidity(t, 'M')).toHaveLength(0)
    expect(balanceOf(t, 'whale')).toBe(1000)
  })

  it("leaves a linked market's subsidy with the market", async () => {
    const liquidity = await run(multi('cpmm-multi-1', true), [open('A'), open('B')])
    expect(subsidyPools()).toEqual([0, 0])
    expect(market()).toMatchObject({ subsidyPool: 90 })
    expect(liquidity.answerIds).toBeUndefined()
  })

  // The first step of the rollout: nothing an instance of the code before
  // this cannot read.
  it("goes to the market's pool and names no answers while recording is off", async () => {
    setEarmark(false)
    const liquidity = await run(multi('cpmm-multi-1', false), [open('A'), resolved('B'), open('C')])
    expect(subsidyPools()).toEqual([0, 0, 0])
    expect(readAnswers(t, 'M').map((a) => a.totalLiquidity)).toEqual([50, 50, 50])
    expect(market()).toMatchObject({ subsidyPool: 90, totalLiquidity: 290 })
    expect(liquidity).toMatchObject({ amount: 90 })
    expect(liquidity.answerId).toBeUndefined()
    expect(liquidity.answerIds).toBeUndefined()
    expect(broadcastUpdatedAnswers).not.toHaveBeenCalled()
  })
})

describeSqlite('adding liquidity to a market that keeps LP shares', () => {
  it("is the adder's own pending liquidity with the switch on, priced by nobody until the drizzle deploys it", async () => {
    setUnits(true)
    for (const contract of [binary, linked]) {
      fresh()
      const liquidity = await run(contract, [open('A'), open('B')])
      expect(liquidity).toMatchObject({ amount: 90, shares: 0, pending: 90 })
      expect(liquidity.deploys).toBeUndefined()
      // Into the market's own bucket, as before.
      expect(market()).toMatchObject({ subsidyPool: 90 })
      expect(readLiquidity(t, 'M')).toHaveLength(1)
    }
    // To one answer of a linked market: that answer's bucket, the row
    // naming it.
    fresh()
    const one = await run(linked, [open('A'), open('B')], 'B')
    expect(one).toMatchObject({
      amount: 90,
      answerId: 'B',
      shares: 0,
      pending: 90,
    })
    expect(subsidyPools()).toEqual([0, 90])
    expect(market()).toMatchObject({ subsidyPool: 0 })
  })

  it("writes main's row, with no new field, with the switch off or on a market that keeps none", async () => {
    const cases: [Record<string, unknown>, boolean][] = [
      [binary, false],
      [linked, false],
      [multi('cpmm-multi-1', true), true],
      [multi('cpmm-multi-2', false), true],
    ]
    for (const [contract, units] of cases) {
      setUnits(units)
      fresh()
      const liquidity = await run(contract, [open('A')])
      expect(liquidity.shares).toBeUndefined()
      expect(liquidity.pending).toBeUndefined()
    }
  })
})

describeSqlite('an add on a market whose rows say more pending than its bucket holds', () => {
  it('brings the earlier rows down to the bucket before the deposit is counted (the GPT reviewer)', async () => {
    // An old scheduler put Bob's 100 in as if it were joint: the bucket is
    // empty and his row still says 100. With the switch off, the market
    // still keeps LP shares: a row carries them.
    seedLiquidity(t, [
      {
        id: 'b1',
        userId: 'bob',
        contractId: 'M',
        createdTime: 1,
        amount: 100,
        shares: 0,
        pending: 100,
      } as never,
    ])
    const liquidity = await run(binary, [])
    // Bob's row lowered from the 100 it was read as, to what is left: 0.
    expect(readLiquidity(t, 'M')[0]).toMatchObject({ id: 'b1', pending: 0 })
    // The new deposit is the whale's own, whole.
    expect(liquidity).toMatchObject({ amount: 90, shares: 0, pending: 90 })
    expect(market()).toMatchObject({ subsidyPool: 90 })
  })
})

// The market revision D1 holds for a market: what its broadcasts carry.
const revisionOf = (id: string) =>
  t.query<{ revision: number }>(`select revision from contracts where id = '${id}'`)[0].revision
