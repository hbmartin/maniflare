import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { APIResponse } from 'common/api/schema'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { testDatabase, type TestDatabase } from 'shared/test/d1'
import { seedMarket } from 'shared/test/market-fixtures'
import { getSiteActivity } from './get-site-activity'

vi.mock('shared/supabase/init', async (importOriginal) => ({
  ...(await importOriginal<typeof import('shared/supabase/init')>()),
  createSupabaseDirectClient: vi.fn(),
}))

const HOUR = 3_600_000
const now = Date.now()

describe("the Club's activity", () => {
  let t: TestDatabase

  beforeEach(() => {
    t = testDatabase()
    vi.mocked(createSupabaseDirectClient).mockReturnValue(t.db)
    t.insert('groups', [
      { id: 'blocked-topic', slug: 'blocked', name: 'Blocked' },
      { id: 'other-topic', slug: 'other', name: 'Other' },
    ])
  })

  const market = (id: string, data: Record<string, unknown> = {}, topic?: string) => {
    seedMarket(t, {
      id,
      createdTime: now - 100 * HOUR,
      closeTime: now + 100 * HOUR,
      ...data,
    })
    if (topic) t.insert('group_contracts', { group_id: topic, contract_id: id })
  }
  const bet = (id: string, contractId: string, hoursAgo: number) =>
    t.insert('contract_bets', {
      bet_id: id,
      contract_id: contractId,
      created_time: now - hoursAgo * HOUR,
      data: { id, contractId, userId: 'bettor', amount: 10, outcome: 'YES' },
    })
  const comment = (
    id: string,
    contractId: string,
    hoursAgo: number,
    data: Record<string, unknown> = {}
  ) =>
    t.insert('contract_comments', {
      contract_id: contractId,
      comment_id: id,
      data: {
        id,
        contractId,
        userId: 'commenter',
        createdTime: now - hoursAgo * HOUR,
        visibility: 'public',
        content: { type: 'doc', content: [{ type: 'text', text: 'A thought' }] },
        ...data,
      },
    })

  const activity = (props: Record<string, unknown>) =>
    t.run(
      () =>
        getSiteActivity(
          { limit: 2, types: ['bets', 'comments', 'markets', 'results'], ...props } as never,
          { uid: 'viewer' } as never,
          new Request('https://example.test/api/get-site-activity')
        ) as Promise<APIResponse<'get-site-activity'>>
    )

  it('leaves out blocked topics before the limit, in every stream', async () => {
    market('open', {}, 'other-topic')
    market('blocked', {}, 'blocked-topic')
    market('resolved-open', { resolution: 'YES', resolutionTime: now - 2 * HOUR }, 'other-topic')
    market('resolved-blocked', { resolution: 'YES', resolutionTime: now - HOUR }, 'blocked-topic')
    market('resolved-blocked-2', { resolution: 'NO', resolutionTime: now - HOUR }, 'blocked-topic')
    // The newest bets and comments are on the blocked market.
    bet('b1', 'blocked', 1)
    bet('b2', 'blocked', 2)
    bet('b3', 'open', 3)
    comment('c1', 'blocked', 1)
    comment('c2', 'blocked', 2)
    comment('c3', 'open', 3)

    const result = await activity({ minBetAmount: 1, blockedGroupSlugs: ['blocked'] })
    expect(result.bets.map((b) => b.id)).toEqual(['b3'])
    expect(result.comments.map((c) => c.id)).toEqual(['c3'])
    expect(result.newContracts.map((c) => c.id)).toEqual(['open'])
    expect(result.resolvedContracts.map((c) => c.id)).toEqual(['resolved-open'])
  })

  it('leaves out unlisted and cancelled markets, and hidden or noisy comments, before the limit', async () => {
    market('listed')
    market('unlisted', { visibility: 'unlisted' })
    market('cancelled', { resolution: 'CANCEL', resolutionTime: now - 10 * HOUR })
    bet('on-unlisted', 'unlisted', 1)
    bet('on-cancelled', 'cancelled', 2)
    bet('on-listed', 'listed', 3)
    comment('hidden', 'listed', 1, { hidden: true })
    comment('noise', 'listed', 2, {
      content: { type: 'doc', content: [{ type: 'text', text: 'Please RESOLVE this' }] },
    })
    comment('from-api', 'listed', 3, { isApi: true })
    comment('reply-to-hidden', 'listed', 4, { replyToCommentId: 'hidden' })
    comment('kept', 'listed', 5)

    const result = await activity({ minBetAmount: 1, limit: 1 })
    expect(result.bets.map((b) => b.id)).toEqual(['on-listed'])
    expect(result.comments.map((c) => c.id)).toEqual(['kept'])
  })
})
