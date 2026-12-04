import { DAY_MS } from 'common/util/time'
import { awardBounty } from 'shared/bounty'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import {
  sqliteAvailable,
  testDatabase,
  type TestDatabase,
} from 'shared/test/d1'
import { autoAwardBounty } from '../../scheduler/src/jobs/auto-award-bounty'

jest.mock('shared/supabase/init', () => ({
  ...jest.requireActual('shared/supabase/init'),
  createSupabaseDirectClient: jest.fn(),
}))
jest.mock('shared/bounty', () => ({ awardBounty: jest.fn() }))
jest.mock('shared/utils', () => ({
  ...jest.requireActual('shared/utils'),
  log: Object.assign(jest.fn(), { error: jest.fn(), warn: jest.fn() }),
}))

const describeSqlite = sqliteAvailable ? describe : describe.skip

// The hourly payout of auto-bounties to liked comments.
describeSqlite('auto-award-bounty', () => {
  let t: TestDatabase

  beforeEach(() => {
    t = testDatabase()
    jest.mocked(createSupabaseDirectClient).mockReturnValue(t.db)
    jest.mocked(awardBounty).mockReset()
  })

  it('pays the other awards when one fails, then reports the failure', async () => {
    t.insert('contracts', {
      id: 'q',
      data: {
        id: 'q',
        outcomeType: 'BOUNTIED_QUESTION',
        bountyLeft: 1000,
        isAutoBounty: true,
        creatorId: 'asker',
        createdTime: Date.now() - DAY_MS,
      },
    })
    for (const [id, userId] of [
      ['c1', 'banned'],
      ['c2', 'helper'],
    ])
      t.insert('contract_comments', {
        contract_id: 'q',
        comment_id: id,
        likes: 1,
        data: { id, userId, createdTime: Date.now() },
      })
    jest
      .mocked(awardBounty)
      .mockRejectedValueOnce(new Error('User is banned'))
      .mockResolvedValue({} as never)

    await expect(t.run(() => autoAwardBounty())).rejects.toThrow(
      '1 bounty awards failed'
    )
    expect(
      jest.mocked(awardBounty).mock.calls.map(([a]) => a.toUserId)
    ).toEqual(['banned', 'helper'])
  })
})
