import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest'

import {
  cpmmMulti2SumToOneCreationPools,
  getCpmmMultiSumToOneShareIssueValue,
  getCpmmProbability,
  MultiPools,
} from 'common/calculate-cpmm'
import type { ContractFlags } from 'shared/test/contract-flags'
import { DRIZZLE_PRICE_WINDOW_MS } from 'common/liquidity-drizzle'
import { LiquidityProvision } from 'common/liquidity-provision'
import { getNewAnswerLiquidityIssue } from './liquidity-shares'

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

const OPENED = 1_000_000
// A linked market's pools once a third answer has split in: the two it
// opened with, and the new one, stamped now.
const pools: MultiPools = Object.fromEntries(
  cpmmMulti2SumToOneCreationPools([0.5, 0.3, 0.2], 3000).map((x, i) => [
    'a' + i,
    { pool: { YES: x.poolYes, NO: x.poolNo }, p: x.p },
  ])
)
const market = (extra: object = {}) => ({
  id: 'M',
  mechanism: 'cpmm-multi-2',
  outcomeType: 'MULTIPLE_CHOICE',
  shouldAnswersSumToOne: true,
  // 100 pending of Bob's own, and 50 that belongs to every provider.
  subsidyPool: 150,
  answers: Object.entries(pools).map(([id, { pool, p }], i) => ({
    id,
    poolYes: pool.YES,
    poolNo: pool.NO,
    p,
    prob: getCpmmProbability(pool, p),
    subsidyPool: 0,
    createdTime: i < 2 ? OPENED : Date.now(),
  })),
  ...extra,
})
const par = (userId: string, amount: number): LiquidityProvision => ({
  id: userId,
  userId,
  amount,
  contractId: 'M',
  createdTime: 1,
})

// The window's price-moving bets (none unless a case says so), oldest first.
type BetRow = {
  answer_id: string
  bet_id: string
  created_time: number
  prob_before: number | null
  prob_after: number | null
}
let bets: BetRow[] = []
// The market as the new answer leaves it.
let contract: ReturnType<typeof market>
const fakeTx = (rows: LiquidityProvision[]) => ({
  map: vi.fn(
    async (sql: string, _params: unknown[], cb: (r: any) => unknown) => {
      if (/from contract_liquidity/.test(sql))
        return rows.map((l) =>
          cb({ liquidity_id: l.id, contract_id: l.contractId, data: l })
        )
      throw new Error(`unexpected: ${sql}`)
    }
  ),
  manyOrNone: vi.fn(async (sql: string, _params: unknown[]) => {
    if (/from contract_bets/.test(sql)) return bets
    throw new Error(`unexpected: ${sql}`)
  }),
})

beforeEach(() => {
  vi.clearAllMocks()
  flags.LP_UNITS_ENABLED = false
  bets = []
  contract = market()
})

describe("a new answer's liquidity", () => {
  const rows = [
    par('house', 3000),
    { ...par('bob', 100), shares: 0, pending: 100 },
  ]

  it("is issued LP shares at the pools as they are where no bets are in the window, whatever the answer's own stamp (the GPT reviewer)", async () => {
    flags.LP_UNITS_ENABLED = true
    contract = market()
    const tx = fakeTx(rows)
    // a2 is the answer being created: its split is what the prices now
    // show, so it doesn't make the pools be priced at their centres.
    const issue = await getNewAnswerLiquidityIssue(
      tx as never,
      contract as never,
      'u',
      25,
      'a2'
    )
    const now = getCpmmMultiSumToOneShareIssueValue(pools, 50, {}) - 25
    expect(issue).toEqual({ adjustments: [], shares: (25 * 3000) / now })
    // Priced at the centres it would be issued fewer.
    const centres = Object.fromEntries(
      Object.entries(pools).map(([id, { p }]) => [id, [p]])
    )
    const atCentres =
      getCpmmMultiSumToOneShareIssueValue(pools, 50, centres) - 25
    expect(issue!.shares).toBeGreaterThan((25 * 3000) / atCentres)
  })

  it("uses an answer's bets only while its price is the last one they left, and the price now for one the split moved", async () => {
    flags.LP_UNITS_ENABLED = true
    contract = market()
    const prob = (id: string) => getCpmmProbability(pools[id].pool, pools[id].p)
    const bet = (
      answerId: string,
      n: number,
      before: number,
      after: number
    ): BetRow => ({
      answer_id: answerId,
      bet_id: `${answerId}-${n}`,
      created_time: Date.now() - 60_000 + n,
      prob_before: before,
      prob_after: after,
    })
    bets = [
      // a0 still at the price its last bet left: its bets count.
      bet('a0', 1, 0.4, 0.6),
      bet('a0', 2, 0.6, prob('a0')),
      // a1 moved since (by the split): priced where it is now.
      bet('a1', 1, 0.1, 0.31),
      bet('a1', 2, 0.31, prob('a1') + 0.05),
    ]
    // a0's prices nearest its centre from below and above.
    const centre = pools.a0.p
    const prices = [0.4, 0.6, prob('a0')]
    const below = Math.max(...prices.filter((q) => q <= centre))
    const above = Math.min(...prices.filter((q) => q >= centre))
    const issue = await getNewAnswerLiquidityIssue(
      fakeTx(rows) as never,
      contract as never,
      'u',
      25,
      'a2'
    )
    const value =
      getCpmmMultiSumToOneShareIssueValue(pools, 50, {
        a0: [below, above].filter((q) => Number.isFinite(q)),
      }) - 25
    expect(issue!.shares).toBeCloseTo((25 * 3000) / value, 9)
    // a0's bets moved what the shares are priced at.
    const unpriced = getCpmmMultiSumToOneShareIssueValue(pools, 50, {}) - 25
    expect(Math.abs(value - unpriced)).toBeGreaterThan(1e-6)
  })

  it('is issued LP shares at the pools as they are where another answer was added in the window and nobody has bet in it, with only the joint pending, less its own cost (finding 3)', async () => {
    flags.LP_UNITS_ENABLED = true
    contract = market()
    const tx = fakeTx(rows)
    // a2 was added in the window by someone else (the answer priced here
    // is another), and nobody has bet in the window: its stamp says nothing
    // of the prices, so every pool is priced where it is now. (An answer
    // with a bet in the window that no split has moved since keeps that
    // bet's prices, the highest value of the window.)
    const issue = await getNewAnswerLiquidityIssue(
      tx as never,
      contract as never,
      'u',
      25,
      'a-new'
    )
    const value = getCpmmMultiSumToOneShareIssueValue(pools, 50, {}) - 25
    expect(issue).toEqual({ adjustments: [], shares: (25 * 3000) / value })
    // Priced at the centres it would be issued fewer.
    const centres = Object.fromEntries(
      Object.entries(pools).map(([id, { p }]) => [id, [p]])
    )
    const atCentres =
      getCpmmMultiSumToOneShareIssueValue(pools, 50, centres) - 25
    expect(issue!.shares).toBeGreaterThan((25 * 3000) / atCentres)
    // Bob's own pending is no part of what the shares own: counted in, the
    // answer would be issued fewer.
    const withOwn = getCpmmMultiSumToOneShareIssueValue(pools, 150, {}) - 25
    expect(issue!.shares).toBeGreaterThan((25 * 3000) / withOwn)
  })

  it("reads only the bets that moved a price (finding 10: a split's conversion rows move none)", async () => {
    flags.LP_UNITS_ENABLED = true
    contract = market()
    const tx = fakeTx(rows)
    await getNewAnswerLiquidityIssue(
      tx as never,
      contract as never,
      'u',
      25,
      'a2'
    )
    const [sql] = tx.manyOrNone.mock.calls[0] as unknown as [string]
    expect(sql).toMatch(/prob_before is not prob_after/)
  })

  it('reads the prices of the bets of the last fifteen minutes', async () => {
    flags.LP_UNITS_ENABLED = true
    const opened = market()
    opened.answers.forEach((a) => (a.createdTime = OPENED))
    contract = opened
    const tx = fakeTx(rows)
    const before = Date.now()
    await getNewAnswerLiquidityIssue(tx as never, contract as never, 'u', 25)
    const [sql, params] = tx.manyOrNone.mock.calls[0] as unknown as [
      string,
      number[]
    ]
    expect(sql).toMatch(/from contract_bets/)
    expect(params[1]).toBeGreaterThanOrEqual(before - DRIZZLE_PRICE_WINDOW_MS)
    expect(params[1]).toBeLessThanOrEqual(Date.now() - DRIZZLE_PRICE_WINDOW_MS)
  })

  it("is main's row at par on a market that keeps no LP shares", async () => {
    // The switch off and no row with shares.
    contract = market()
    expect(
      await getNewAnswerLiquidityIssue(
        fakeTx([par('house', 3000)]) as never,
        contract as never,
        'u',
        25
      )
    ).toBeUndefined()
    // A cpmm-multi-1 market, and an independent one, with the switch on.
    flags.LP_UNITS_ENABLED = true
    for (const extra of [
      { mechanism: 'cpmm-multi-1' },
      { shouldAnswersSumToOne: false },
    ]) {
      contract = market(extra)
      const tx = fakeTx(rows)
      expect(
        await getNewAnswerLiquidityIssue(
          tx as never,
          contract as never,
          'u',
          25
        )
      ).toBeUndefined()
      expect(tx.map).not.toHaveBeenCalled()
      expect(tx.manyOrNone).not.toHaveBeenCalled()
    }
  })

  it('counts in LP shares once a row carries them, with the switch off', async () => {
    contract = market()
    const issue = await getNewAnswerLiquidityIssue(
      fakeTx(rows) as never,
      contract as never,
      'u',
      25
    )
    expect(issue!.shares).toBeGreaterThan(0)
  })

  it('refuses a resolved market', async () => {
    flags.LP_UNITS_ENABLED = true
    contract = market({ isResolved: true })
    await expect(
      getNewAnswerLiquidityIssue(
        fakeTx(rows) as never,
        contract as never,
        'u',
        25
      )
    ).rejects.toThrow('already resolved')
  })
})
