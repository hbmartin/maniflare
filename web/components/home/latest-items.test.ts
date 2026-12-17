import assert from 'node:assert/strict'
import { test } from 'vitest'

import type { Bet } from 'common/bet'
import type { CommentWithTotalReplies } from 'common/comment'
import type { Contract } from 'common/contract'
import { latestItems } from './latest-items'

const market = (id: string, createdTime: number) => ({ id, createdTime }) as Contract

test('the Club’s latest are its newest bets, comments and markets together', () => {
  const items = latestItems(
    {
      bets: [
        { id: 'b1', contractId: 'm1', createdTime: 50 },
        { id: 'b2', contractId: 'gone', createdTime: 90 },
      ] as Bet[],
      comments: [{ id: 'c1', contractId: 'm1', createdTime: 70 }] as CommentWithTotalReplies[],
      newContracts: [market('m2', 60)],
      relatedContracts: [market('m1', 10)],
      hasMore: false,
    },
    3
  )
  // The bet on a market that didn't come with it is left out.
  assert.deepEqual(
    items.map((item) => [item.id, item.contract.id]),
    [
      ['comment-c1', 'm1'],
      ['market-m2', 'm2'],
      ['bet-b1', 'm1'],
    ]
  )
})
