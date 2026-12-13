import { describe, it, expect, beforeEach, vi } from 'vitest'

import { noFees } from 'common/fees'
import { DAY_MS, HOUR_MS } from 'common/util/time'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import {
  sqliteAvailable,
  testDatabase,
  type TestDatabase,
} from 'shared/test/d1'
import { updateContractMetricsCore } from './update-contract-metrics-core'

vi.mock('shared/supabase/init', async (importOriginal) => ({
  ...(await importOriginal<typeof import('shared/supabase/init')>()),
  createSupabaseDirectClient: vi.fn(),
}))
vi.mock('shared/utils', async (importOriginal) => ({
  ...(await importOriginal<typeof import('shared/utils')>()),
  log: Object.assign(vi.fn(), { error: vi.fn() }),
}))

const describeSqlite = sqliteAvailable ? describe : describe.skip

// The job's own SQL on the D1 schema: which markets it picks, their pool
// probability, the probability a day, week and month ago from bet history,
// and the day's volume and traders. update-contract-metrics-core.test.ts
// covers the arithmetic over many runs with the queries mocked.
describeSqlite('contract metrics SQL', () => {
  let t: TestDatabase
  const NOW = Date.now()

  const contract = (id: string, data: Record<string, unknown>) =>
    t.insert('contracts', {
      id,
      data: {
        id,
        slug: id,
        question: id,
        token: 'MANA',
        visibility: 'public',
        creatorId: 'creator',
        createdTime: NOW - 60 * DAY_MS,
        lastBetTime: NOW - HOUR_MS,
        probChanges: { day: 0, week: 0, month: 0 },
        collectedFees: noFees,
        totalLiquidity: 100,
        ...data,
      },
    })
  let n = 0
  const bet = (
    contractId: string,
    ago: number,
    probBefore: number,
    probAfter: number,
    extra: Record<string, unknown> = {}
  ) => {
    const id = `bet${n++}`
    const createdTime = NOW - ago
    t.insert('contract_bets', {
      bet_id: id,
      contract_id: contractId,
      created_time: createdTime,
      data: {
        id,
        contractId,
        userId: extra.userId ?? 'u1',
        createdTime,
        amount: 10,
        shares: 20,
        outcome: 'YES',
        probBefore,
        probAfter,
        isRedemption: false,
        ...extra,
      },
    })
  }
  const stored = (id: string) =>
    JSON.parse(
      t.query<{ data: string }>(
        `select data from contracts where id = '${id}'`
      )[0].data
    )

  beforeEach(() => {
    t = testDatabase()
    vi.mocked(createSupabaseDirectClient).mockReturnValue(t.db)
  })

  it("measures a binary market's changes from its bets, skipping redemptions", async () => {
    // A pool of 30 YES and 70 NO at p = 0.5: 70%.
    contract('bin', {
      mechanism: 'cpmm-1',
      outcomeType: 'BINARY',
      pool: { YES: 30, NO: 70 },
      p: 0.5,
      prob: 0.7,
    })
    bet('bin', 40 * DAY_MS, 0.3, 0.4)
    bet('bin', 3 * DAY_MS, 0.5, 0.6)
    bet('bin', 2 * HOUR_MS, 0.9, 0.9, { isRedemption: true, userId: 'u2' })
    bet('bin', HOUR_MS, 0.6, 0.7, { userId: 'u3', amount: -15 })
    // An old market nobody traded lately isn't picked.
    contract('quiet', {
      mechanism: 'cpmm-1',
      outcomeType: 'BINARY',
      pool: { YES: 50, NO: 50 },
      p: 0.5,
      lastBetTime: NOW - 40 * DAY_MS,
    })

    await t.run(() => updateContractMetricsCore(true))

    const bin = stored('bin')
    expect(bin.prob).toBeCloseTo(0.7)
    expect(bin.probChanges.day).toBeCloseTo(0.1)
    expect(bin.probChanges.week).toBeCloseTo(0.2)
    // From the first bet after the month mark, 3 days ago, not the one before.
    expect(bin.probChanges.month).toBeCloseTo(0.2)
    // The redemption is not a trade.
    expect(bin.volume24Hours).toBe(15)
    expect(bin.uniqueBettorCountDay).toBe(1)
    expect(stored('quiet').volume24Hours).toBeUndefined()
  })

  it("measures each answer's changes", async () => {
    const answers = [
      { id: 'a1', index: 0, prob: 0.4 },
      { id: 'a2', index: 1, prob: 0.8 },
    ]
    // The answers live in their table, and denormalized on the market.
    contract('multi', {
      mechanism: 'cpmm-multi-1',
      outcomeType: 'MULTIPLE_CHOICE',
      shouldAnswersSumToOne: false,
      answers: answers.map((a) => ({
        ...a,
        contractId: 'multi',
        text: a.id,
        poolYes: 10,
        poolNo: 10,
        p: 0.5,
      })),
    })
    for (const a of answers)
      t.insert('answers', {
        id: a.id,
        contract_id: 'multi',
        text: a.id,
        index: a.index,
        prob: a.prob,
        pool_yes: 10,
        pool_no: 10,
      })
    bet('multi', 3 * DAY_MS, 0.2, 0.4, { answerId: 'a1' })
    bet('multi', 2 * HOUR_MS, 0.5, 0.8, { answerId: 'a2' })

    await t.run(() => updateContractMetricsCore(false))

    const changes = t.query<{
      id: string
      prob_change_day: number
      prob_change_week: number
    }>(`select id, prob_change_day, prob_change_week from answers order by id`)
    expect(changes[0].id).toBe('a1')
    expect(changes[0].prob_change_day).toBeCloseTo(0)
    expect(changes[0].prob_change_week).toBeCloseTo(0.2)
    expect(changes[1].prob_change_day).toBeCloseTo(0.3)
    expect(changes[1].prob_change_week).toBeCloseTo(0.3)
  })
})
