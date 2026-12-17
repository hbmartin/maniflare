import assert from 'node:assert/strict'
import { test } from 'vitest'

import type { FirstCaller } from 'common/api/market-page'
import type { Answer } from 'common/answer'
import type { Contract } from 'common/contract'
import type { ContractMetric } from 'common/contract-metric'

import { firstCallerText, marketOutcome, showsResultsCard, yourResult } from './market-results'

const binary = (fields: Partial<Contract> = {}) =>
  ({
    outcomeType: 'BINARY',
    mechanism: 'cpmm-1',
    isResolved: true,
    resolution: 'YES',
    ...fields,
  }) as Contract

const blue = { id: 'blue', text: 'Blue' } as Answer
const other = { id: 'other', text: 'Something else', isOther: true } as Answer
const multi = (resolution: string) =>
  ({
    outcomeType: 'MULTIPLE_CHOICE',
    mechanism: 'cpmm-multi-1',
    isResolved: true,
    resolution,
    answers: [blue, other],
  }) as unknown as Contract

const metric = (fields: Partial<ContractMetric>) =>
  ({ answerId: null, totalAmountInvested: 20, profit: 0, payout: 0, ...fields }) as ContractMetric

test('the results card replaces the bet buttons once a yes/no or multiple-choice market resolves', () => {
  assert.equal(showsResultsCard(binary()), true)
  assert.equal(showsResultsCard(multi('blue')), true)
  assert.equal(showsResultsCard(binary({ isResolved: false })), false)
  assert.equal(showsResultsCard(binary({ outcomeType: 'PSEUDO_NUMERIC' } as never)), false)
})

test('the outcome, in words', () => {
  assert.deepEqual(marketOutcome(binary()), { text: 'YES', side: 'YES' })
  assert.deepEqual(marketOutcome(binary({ resolution: 'NO' })), { text: 'NO', side: 'NO' })
  assert.deepEqual(marketOutcome(binary({ resolution: 'CANCEL' })), {
    text: 'Cancelled',
    cancelled: true,
  })
  assert.deepEqual(marketOutcome(binary({ resolution: 'MKT', resolutionProbability: 0.37 })), {
    text: '37%',
  })
  assert.deepEqual(marketOutcome(multi('blue')), { text: 'Blue' })
  assert.deepEqual(marketOutcome(multi('other')), { text: 'Other' })
  assert.deepEqual(marketOutcome(multi('MKT')), { text: 'Several answers' })
})

test("the Member's result: won, lost or even, by the profit shown", () => {
  assert.deepEqual(yourResult(binary(), metric({ profit: 16, payout: 36 })), {
    kind: 'won',
    profit: '+Ṁ16',
    paid: 'Ṁ36',
  })
  assert.deepEqual(yourResult(binary(), metric({ profit: -20, payout: 0 })), {
    kind: 'lost',
    profit: '−Ṁ20',
    paid: 'Ṁ0',
  })
  // Less than a mana either way reads as even.
  assert.equal(yourResult(binary(), metric({ profit: 0.2, payout: 20.2 }))?.kind, 'even')
})

test('a cancelled market refunds what was put in, less what sales returned', () => {
  const cancelled = binary({ resolution: 'CANCEL' })
  const text = (fields: Partial<ContractMetric>) => {
    const result = yourResult(cancelled, metric(fields))
    return result?.kind === 'refunded' ? result.text : result?.kind
  }
  assert.equal(text({}), 'Ṁ20 refunded')
  // Ṁ100 in, Ṁ40 back from sales: the cancellation pays Ṁ60.
  assert.equal(text({ totalAmountInvested: 100, totalAmountSold: 40 }), 'Ṁ60 refunded')
  assert.equal(
    text({ totalAmountInvested: 20, totalAmountSold: 27 }),
    'Ṁ7 taken back: your sales returned more than you paid'
  )
  assert.equal(
    text({ totalAmountInvested: 20, totalAmountSold: 20 }),
    'Nothing to refund: your sales returned what you paid'
  )
})

test('no result for a Member who never bet', () => {
  assert.equal(yourResult(binary(), undefined), undefined)
  assert.equal(yourResult(binary(), metric({ totalAmountInvested: 0 })), undefined)
})

test('the first caller: their side, the answer, and the Chance then', () => {
  const caller = {
    id: 'u',
    username: 'carol',
    name: 'Carol',
    outcome: 'YES',
    prob: 0.35,
    time: 0,
  } as FirstCaller
  assert.equal(firstCallerText(binary(), caller), 'bet YES at 35%')
  assert.equal(
    firstCallerText(multi('blue'), { ...caller, answerId: 'blue', prob: 0.45 }),
    'bet YES on Blue at 45%'
  )
})
