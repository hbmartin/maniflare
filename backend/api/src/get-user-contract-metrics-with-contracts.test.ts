import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { Answer } from 'common/answer'
import type { APIResponse } from 'common/api/schema'
import type { CPMMMultiContract } from 'common/contract'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { sqliteAvailable, testDatabase, type TestDatabase } from 'shared/test/d1'
import { seedMarket } from 'shared/test/market-fixtures'
import { getUserContractMetricsWithContracts } from './get-user-contract-metrics-with-contracts'
import type { AuthedUser } from './helpers/endpoint'

vi.mock('shared/supabase/init', async (importOriginal) => ({
  ...(await importOriginal<typeof import('shared/supabase/init')>()),
  createSupabaseDirectClient: vi.fn(),
}))

const describeSqlite = sqliteAvailable ? describe : describe.skip

describeSqlite("a Member's positions with their markets", () => {
  let t: TestDatabase

  beforeEach(() => {
    t = testDatabase()
    vi.mocked(createSupabaseDirectClient).mockReturnValue(t.db)
  })

  const position = (contractId: string, answerId: string) =>
    t.insert('user_contract_metrics', {
      user_id: 'me',
      contract_id: contractId,
      answer_id: answerId,
      has_shares: true,
      has_yes_shares: true,
      total_shares_yes: 50,
      profit: 0,
      data: {
        userId: 'me',
        contractId,
        answerId,
        lastBetTime: 1,
        hasShares: true,
        hasYesShares: true,
        hasNoShares: false,
        totalShares: { YES: 50 },
        totalSpent: { YES: 25 },
        invested: 25,
        payout: 25,
        profit: 0,
        totalAmountInvested: 25,
        totalAmountSold: 0,
        loan: 0,
        marginLoan: 0,
      },
    })

  // A fill moved one answer to 80% and the other was resolved YES, both after
  // the job last copied the market's answers for lists, which show them both
  // open at 50%.
  it("values positions at the answers' table, not the list copy", async () => {
    const answers: (Partial<Answer> & { id: string })[] = [
      { id: 'filled', prob: 0.8, p: 0.8, poolYes: 50, poolNo: 200 },
      { id: 'paid', prob: 1, resolution: 'YES', resolutionTime: 2 },
    ]
    seedMarket(
      t,
      {
        id: 'choice',
        mechanism: 'cpmm-multi-1',
        outcomeType: 'MULTIPLE_CHOICE',
        shouldAnswersSumToOne: false,
      },
      answers
    )
    await t.db.none(
      `update contracts set data = json_set(data, '$.answers', json($1), '$.answersCopyRevision', 0)`,
      [
        JSON.stringify(
          answers.map(({ id }, index) => ({ id, index, contractId: 'choice', prob: 0.5, p: 0.5 }))
        ),
      ]
    )
    position('choice', 'filled')
    position('choice', 'paid')

    const before = t.calls.length
    const { contracts, metricsByContract } = (await getUserContractMetricsWithContracts(
      { userId: 'me', limit: 10, perAnswer: true },
      { uid: 'me' } as AuthedUser,
      {} as never
    )) as APIResponse<'get-user-contract-metrics-with-contracts'>
    const [market] = contracts as CPMMMultiContract[]
    expect(market.answers.map((a) => [a.id, a.prob, a.resolution ?? null])).toEqual([
      ['filled', 0.8, null],
      ['paid', 1, 'YES'],
    ])
    const byAnswer = Object.fromEntries(
      metricsByContract.choice.map((m) => [m.answerId ?? 'summary', m.payout])
    )
    // 50 shares at 80%, and 50 paid out in full.
    expect(byAnswer).toEqual({ filled: 40, paid: 50, summary: 90 })
    // The ranking, then the markets, answers and positions in one batch.
    const [, read] = t.calls.slice(before)
    expect(read.map((sql) => sql.match(/from (\w+)/i)?.[1])).toEqual([
      'contracts',
      'answers',
      'user_contract_metrics',
    ])
  })
})
