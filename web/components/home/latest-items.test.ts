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
      resolvedContracts: [],
      answerTexts: {},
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

test('a result is the time its market resolved, in its label’s words', () => {
  const resolved = (id: string, resolution: string, resolutionTime: number) =>
    ({ id, createdTime: 1, resolution, resolutionTime }) as Contract
  const items = latestItems(
    {
      bets: [],
      comments: [],
      newContracts: [],
      relatedContracts: [],
      resolvedContracts: [
        resolved('yes', 'YES', 30),
        resolved('cancelled', 'CANCEL', 20),
        resolved('multi', 'answer-1', 40),
      ],
      answerTexts: { 'answer-1': 'Blue' },
      hasMore: false,
    },
    3
  )
  assert.deepEqual(
    items.map((item) => [item.id, item.kind === 'result' && item.outcome]),
    [
      ['result-multi-40', 'Blue'],
      ['result-yes-30', 'Yes'],
      ['result-cancelled-20', 'N/A'],
    ]
  )
})

test('a market resolved again is a new result, with its own key', () => {
  const at = (resolutionTime: number) =>
    latestItems(
      {
        bets: [],
        comments: [],
        newContracts: [],
        relatedContracts: [],
        resolvedContracts: [
          { id: 'm', createdTime: 1, resolution: 'YES', resolutionTime } as Contract,
        ],
        answerTexts: {},
        hasMore: false,
      },
      3
    )[0].id
  assert.notEqual(at(10), at(20))
})
