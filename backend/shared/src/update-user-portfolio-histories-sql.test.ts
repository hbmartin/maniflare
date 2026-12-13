import { describe, it, expect, beforeEach, vi } from 'vitest'

import { createSupabaseDirectClient } from 'shared/supabase/init'
import {
  sqliteAvailable,
  testDatabase,
  type TestDatabase,
} from 'shared/test/d1'
import {
  getUnresolvedContractMetricsContractsAnswers,
  updateUserPortfolioHistoriesCore,
} from './update-user-portfolio-histories-core'

vi.mock('shared/supabase/init', async (importOriginal) => ({
  ...(await importOriginal<typeof import('shared/supabase/init')>()),
  createSupabaseDirectClient: vi.fn(),
}))

const describeSqlite = sqliteAvailable ? describe : describe.skip

// The job's own SQL on the D1 schema: which Users it picks, and the open
// positions it loads for them.
describeSqlite('portfolio history SQL', () => {
  let t: TestDatabase

  const contract = (id: string, data: Record<string, unknown>) =>
    t.insert('contracts', {
      id,
      data: { id, token: 'MANA', creatorId: 'creator', ...data },
    })
  const metric = (
    userId: string,
    contractId: string,
    answerId: string | null,
    hasShares = true
  ) =>
    t.insert('user_contract_metrics', {
      user_id: userId,
      contract_id: contractId,
      answer_id: answerId,
      has_shares: hasShares,
      data: {
        userId,
        contractId,
        answerId,
        loan: 1,
        totalShares: {},
        invested: 0,
        payout: 0,
        profit: 0,
      },
    })

  beforeEach(() => {
    t = testDatabase()
    vi.mocked(createSupabaseDirectClient).mockReturnValue(t.db)
  })

  it('loads open positions, each market and answer once', async () => {
    contract('binary', {
      mechanism: 'cpmm-1',
      outcomeType: 'BINARY',
      prob: 0.5,
      isRanked: false,
    })
    // The denormalize-answers job keeps a multi market's answers in its data.
    contract('multi', {
      mechanism: 'cpmm-multi-1',
      outcomeType: 'MULTIPLE_CHOICE',
      answers: [
        { id: 'open', contractId: 'multi', prob: 0.5 },
        { id: 'closed', contractId: 'multi', prob: 0.5, resolutionTime: 1 },
      ],
    })
    contract('resolved', { mechanism: 'cpmm-1', resolutionTime: 1 })
    t.insert('answers', [
      { id: 'open', contract_id: 'multi', index: 0 },
      { id: 'closed', contract_id: 'multi', index: 1, resolution_time: 1 },
    ])
    metric('u1', 'binary', null)
    metric('u2', 'binary', null)
    metric('u1', 'multi', 'open')
    metric('u2', 'multi', 'open')
    // The summary row of a multi market, a resolved answer and a resolved
    // market are left out.
    metric('u1', 'multi', null)
    metric('u1', 'multi', 'closed')
    metric('u1', 'resolved', null)

    const { metrics, contracts, answers } =
      await getUnresolvedContractMetricsContractsAnswers(t.db, ['u1', 'u2'])

    expect(
      metrics.map((m) => [m.userId, m.contractId, m.answerId, m.isRanked])
    ).toEqual(
      expect.arrayContaining([
        ['u1', 'binary', null, false],
        ['u2', 'binary', null, false],
        ['u1', 'multi', 'open', true],
        ['u2', 'multi', 'open', true],
      ])
    )
    expect(metrics).toHaveLength(4)
    expect(contracts.map((c) => c.id).sort()).toEqual(['binary', 'multi'])
    expect(answers.map((a) => a.id)).toEqual(['open'])
  })

  it('picks Users active in the last six weeks', async () => {
    const now = Date.now()
    const daysAgo = (days: number) => now - days * 24 * 60 * 60 * 1000
    t.insert('users', [
      { id: 'viewer', username: 'v', data: {} },
      {
        id: 'bettor',
        username: 'b',
        data: { lastBetTime: daysAgo(3) },
      },
      {
        id: 'lapsed',
        username: 'l',
        data: { lastBetTime: daysAgo(60) },
      },
    ])
    t.insert('user_contract_interactions', [
      {
        user_id: 'viewer',
        contract_id: 'c',
        name: 'page view',
        created_time: daysAgo(1),
      },
      {
        user_id: 'lapsed',
        contract_id: 'c',
        name: 'page view',
        created_time: daysAgo(50),
      },
    ])
    vi.spyOn(Math, 'random').mockReturnValue(0.5)

    await updateUserPortfolioHistoriesCore()

    const picked = t.calls
      .flat()
      .filter((sql) => sql.includes('from user_contract_metrics ucm'))
    expect(picked.join('\n')).toContain("'viewer'")
    expect(picked.join('\n')).toContain("'bettor'")
    expect(picked.join('\n')).not.toContain("'lapsed'")
  })
})
