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

test('a weighted resolution names its answers and how the payout split', () => {
  const red = { id: 'red', text: 'Red' } as Answer
  const weighted = {
    ...multi('CHOOSE_MULTIPLE'),
    answers: [blue, red, other],
    resolutions: { blue: 25, red: 60, other: 15 },
  } as unknown as Contract
  assert.deepEqual(marketOutcome(weighted), {
    text: 'Several answers',
    answers: 'Red 60% · Blue 25% · Other 15%',
  })
})

test('a lopsided weighted resolution never reads as all or nothing', () => {
  const red = { id: 'red', text: 'Red' } as Answer
  const lopsided = {
    ...multi('CHOOSE_MULTIPLE'),
    answers: [blue, red],
    resolutions: { blue: 99.5, red: 0.5 },
  } as unknown as Contract
  assert.equal(marketOutcome(lopsided).answers, 'Blue >99% · Red <1%')
})

test('an independent market lists the answers that resolved YES, and partly', () => {
  const independent = {
    ...multi('MKT'),
    shouldAnswersSumToOne: false,
    answers: [
      { ...blue, resolution: 'YES' },
      { id: 'red', text: 'Red', resolution: 'MKT', resolutionProbability: 0.3 },
      { id: 'green', text: 'Green', resolution: 'YES' },
      { id: 'grey', text: 'Grey', resolution: 'NO' },
    ],
  } as unknown as Contract
  assert.equal(marketOutcome(independent).answers, 'Blue, Green YES · Red 30%')
  const allNo = {
    ...independent,
    answers: [{ ...blue, resolution: 'NO' }],
  } as unknown as Contract
  assert.equal(marketOutcome(allNo).answers, 'No answer resolved YES')
})

test('a partial resolution reads as recorded, to a tenth of a percent', () => {
  const independent = {
    ...multi('MKT'),
    shouldAnswersSumToOne: false,
    answers: [
      { id: 'red', text: 'Red', resolution: 'MKT', resolutionProbability: 0.125 },
      { id: 'grey', text: 'Grey', resolution: 'MKT', resolutionProbability: 0 },
    ],
  } as unknown as Contract
  assert.equal(marketOutcome(independent).answers, 'Red 12.5% · Grey 0%')

  // Recorded more finely through the API: never read as an end it didn't reach.
  const fine = {
    ...independent,
    answers: [
      { id: 'red', text: 'Red', resolution: 'MKT', resolutionProbability: 0.0004 },
      { id: 'grey', text: 'Grey', resolution: 'MKT', resolutionProbability: 0.9996 },
    ],
  } as unknown as Contract
  assert.equal(marketOutcome(fine).answers, 'Red 0.04% · Grey 99.96%')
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

test('a cancelled market gives back what was put in, less what sales returned', () => {
  const cancelled = binary({ resolution: 'CANCEL' })
  const text = (fields: Partial<ContractMetric>) => {
    const result = yourResult(cancelled, metric(fields))
    return result?.kind === 'refunded' ? result.text : result?.kind
  }
  assert.equal(text({}), 'You got Ṁ20 back')
  // Ṁ100 in, Ṁ40 back from sales: the cancellation pays Ṁ60.
  assert.equal(text({ totalAmountInvested: 100, totalAmountSold: 40 }), 'You got Ṁ60 back')
  assert.equal(
    text({ totalAmountInvested: 20, totalAmountSold: 27 }),
    'Ṁ7 taken back: your sales returned more than you paid'
  )
  assert.equal(
    text({ totalAmountInvested: 20, totalAmountSold: 20 }),
    'Nothing to give back: your sales returned what you paid'
  )
  // Less than a mana either way still settles, and says how much exactly.
  assert.equal(text({ totalAmountInvested: 20, totalAmountSold: 19.75 }), 'You got Ṁ0.25 back')
  assert.equal(text({ totalAmountInvested: 20, totalAmountSold: 19.4 }), 'You got Ṁ0.60 back')
  assert.equal(
    text({ totalAmountInvested: 20, totalAmountSold: 20.4 }),
    'Ṁ0.40 taken back: your sales returned more than you paid'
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

test('on a versus market the first caller backs an answer, whichever it was stored on', () => {
  const red = { id: 'red', text: 'Red' } as Answer
  const versus = {
    ...multi('red'),
    answers: [blue, red],
    addAnswersMode: 'DISABLED',
    shouldAnswersSumToOne: true,
  } as unknown as Contract
  const caller = {
    id: 'u',
    username: 'carol',
    name: 'Carol',
    outcome: 'NO',
    answerId: 'blue',
    prob: 0.6,
    time: 0,
  } as FirstCaller
  // NO on Blue at Blue's 60% backs Red at 40%.
  assert.equal(firstCallerText(versus, caller), 'bet on Red at 40%')
  assert.equal(
    firstCallerText(versus, { ...caller, outcome: 'YES', answerId: 'red', prob: 0.4 }),
    'bet on Red at 40%'
  )
})
