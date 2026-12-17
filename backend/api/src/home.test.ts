import { beforeEach, describe, expect, it, vi } from 'vitest'

import { NEEDS_YOU_LIMIT, type NeedsYou } from 'common/home'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { testDatabase, type TestDatabase } from 'shared/test/d1'
import { seedMarket } from 'shared/test/market-fixtures'
import { getHomeNeedsYou } from './home'

vi.mock('shared/supabase/init', async (importOriginal) => ({
  ...(await importOriginal<typeof import('shared/supabase/init')>()),
  createSupabaseDirectClient: vi.fn(),
}))

const DAY = 86_400_000

describe('Needs you', () => {
  let t: TestDatabase

  beforeEach(() => {
    t = testDatabase()
    vi.mocked(createSupabaseDirectClient).mockReturnValue(t.db)
  })

  const holding = (contractId: string, answerId: string | null) =>
    t.insert('user_contract_metrics', {
      user_id: 'me',
      contract_id: contractId,
      answer_id: answerId,
      has_shares: true,
      has_yes_shares: true,
      total_shares_yes: 10,
      data: {
        userId: 'me',
        contractId,
        answerId,
        hasShares: true,
        hasYesShares: true,
        totalShares: { YES: 10 },
        totalSpent: { YES: 5 },
        invested: 5,
        payout: 5,
        totalAmountInvested: 5,
      },
    })

  it('skips multiple choice markets whose held answers have all settled, before its limit', async () => {
    const market = (id: string, settledA: boolean, closeTime: number) =>
      seedMarket(
        t,
        {
          id,
          closeTime,
          mechanism: 'cpmm-multi-1',
          outcomeType: 'MULTIPLE_CHOICE',
          shouldAnswersSumToOne: false,
        },
        [
          { id: `${id}-a`, ...(settledA && { resolution: 'YES', resolutionTime: 1 }) },
          { id: `${id}-b` },
        ]
      )
    // More settled markets than the list holds, closing before the open one.
    const ids = Array.from({ length: NEEDS_YOU_LIMIT }, (_, i) => `settled${i}`)
    ids.forEach((id, i) => market(id, true, Date.now() + DAY + i))
    market('open', false, Date.now() + 2 * DAY)
    for (const id of [...ids, 'open']) {
      // The summary still says shares are held.
      holding(id, null)
      holding(id, `${id}-a`)
    }

    const needsYou = await t.run(
      () =>
        getHomeNeedsYou(
          {},
          { uid: 'me' } as never,
          new Request('https://example.test')
        ) as Promise<NeedsYou>
    )
    expect(needsYou.closingSoon.map((m) => m.id)).toEqual(['open'])
    expect(needsYou.closingSoon[0].position).toMatchObject({ answer: 'open-a' })
  })
})
