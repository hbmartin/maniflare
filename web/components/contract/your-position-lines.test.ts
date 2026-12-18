import assert from 'node:assert/strict'
import { test } from 'vitest'

import type { Answer } from 'common/answer'
import type { Contract } from 'common/contract'
import type { ContractMetric } from 'common/contract-metric'
import { DAY_MS } from 'common/util/time'

import {
  getPositionLines,
  loanOn,
  positionSentence,
  profitWithPercent,
  settledSentence,
  showsLoan,
} from './your-position-lines'

const metric = (fields: Partial<ContractMetric>) =>
  ({
    answerId: null,
    totalShares: {},
    invested: 0,
    profit: 0,
    loan: 0,
    ...fields,
  }) as ContractMetric

// A yes/no market at 60%: its pool gives getProbability 0.6.
const binary = {
  id: 'm',
  outcomeType: 'BINARY',
  mechanism: 'cpmm-1',
  pool: { YES: 40, NO: 60 },
  p: 0.5,
  token: 'MANA',
  visibility: 'public',
  isRanked: true,
  uniqueBettorCount: 20,
  createdTime: Date.now() - 3 * DAY_MS,
} as unknown as Contract

const red = { id: 'red', text: 'Red', prob: 0.25 } as Answer
const blue = { id: 'blue', text: 'Blue', prob: 0.75 } as Answer
const multi = {
  ...binary,
  outcomeType: 'MULTIPLE_CHOICE',
  mechanism: 'cpmm-multi-1',
  answers: [red, blue],
} as unknown as Contract

test('a yes/no Position: its shares, value at the Chance now, spent and profit', () => {
  const [line, ...rest] = getPositionLines(binary, [
    metric({ totalShares: { YES: 36 }, invested: 20, profit: 1.6 }),
  ])
  assert.equal(rest.length, 0)
  assert.equal(line.outcome, 'YES')
  assert.equal(line.shares, 36)
  assert.ok(Math.abs(line.value - 21.6) < 1e-9)
  assert.equal(line.spent, 20)
  assert.equal(positionSentence(line), 'You hold 36 YES shares. They pay Ṁ36 if this resolves YES.')
})

test('a No Position is valued at the chance of No', () => {
  const [line] = getPositionLines(binary, [metric({ totalShares: { NO: 10 } })])
  assert.equal(line.outcome, 'NO')
  assert.ok(Math.abs(line.value - 4) < 1e-9)
})

test('no Position, or one too small to show, gives no line', () => {
  assert.deepEqual(getPositionLines(binary, undefined), [])
  assert.deepEqual(getPositionLines(binary, [metric({ totalShares: { YES: 0.01 } })]), [])
})

test('multiple choice: one line per answer held, in answer order', () => {
  const lines = getPositionLines(multi, [
    metric({ answerId: null, totalShares: { YES: 99 } }),
    metric({ answerId: 'blue', totalShares: { NO: 8 }, invested: 3 }),
    metric({ answerId: 'red', totalShares: { YES: 1 }, invested: 0.25 }),
  ])
  assert.deepEqual(
    lines.map((l) => [l.key, l.outcome]),
    [
      ['red', 'YES'],
      ['blue', 'NO'],
    ]
  )
  assert.equal(positionSentence(lines[0]), 'You hold 1 YES share on Red. It pays Ṁ1 if Red wins.')
  assert.equal(
    positionSentence(lines[1]),
    'You hold 8 NO shares on Blue. They pay Ṁ8 if Blue doesn’t win.'
  )
})

test('an independent answer that resolved shows as settled, with what it paid', () => {
  const independent = {
    ...multi,
    shouldAnswersSumToOne: false,
    answers: [
      { ...red, resolution: 'YES', resolutionTime: 1 },
      { ...blue, resolution: 'NO', resolutionTime: 1 },
      { id: 'green', text: 'Green', prob: 0.4 } as Answer,
      { id: 'cut', text: 'Cut', prob: 0.4, resolution: 'CANCEL', resolutionTime: 1 } as Answer,
    ],
  } as unknown as Contract
  const lines = getPositionLines(independent, [
    metric({ answerId: 'red', totalShares: { YES: 120 }, invested: 80 }),
    metric({ answerId: 'blue', totalShares: { YES: 30 }, invested: 20 }),
    metric({ answerId: 'green', totalShares: { YES: 10 }, invested: 4 }),
    metric({
      answerId: 'cut',
      totalShares: { YES: 10 },
      invested: 5,
      profit: 0,
      totalAmountInvested: 20,
      totalAmountSold: 8,
    }),
  ])
  assert.deepEqual(
    lines.map((l) => [l.key, l.settled?.paid]),
    [
      ['red', 120],
      ['blue', 0],
      ['green', undefined],
      ['cut', 12],
    ]
  )
  assert.equal(settledSentence(lines[0]), 'Red resolved YES · paid you Ṁ120')
  assert.equal(settledSentence(lines[1]), 'Blue resolved NO · paid nothing')
  assert.equal(settledSentence(lines[3]), 'Cut was cancelled · You got Ṁ12 back')
  // What it paid less what was spent, but a Cancellation's profit is the
  // metric's: none, as if no one had bet.
  assert.equal(lines[0].profit, 40)
  assert.equal(lines[3].profit, 0)
  // The open answer is a Position like any other.
  assert.equal(lines[2].value, 4)
})

// An independent market with one answer, resolved as `answer` says.
const settledLine = (answer: Partial<Answer>, fields: Partial<ContractMetric>) => {
  const independent = {
    ...multi,
    shouldAnswersSumToOne: false,
    answers: [{ ...red, resolutionTime: 1, ...answer }],
  } as unknown as Contract
  const [line] = getPositionLines(independent, [metric({ answerId: 'red', ...fields })])
  return line
}

test('a Cancellation takes back what sales returned over what was paid', () => {
  const line = settledLine(
    { resolution: 'CANCEL' },
    { totalShares: { YES: 2 }, invested: 1, totalAmountInvested: 20, totalAmountSold: 25 }
  )
  assert.equal(line.settled?.paid, -5)
  assert.equal(
    settledSentence(line),
    'Red was cancelled · Ṁ5 taken back: your sales returned more than you paid'
  )
  assert.equal(line.profit, 0)
  assert.equal(
    settledSentence(
      settledLine(
        { resolution: 'CANCEL' },
        { totalShares: { YES: 2 }, totalAmountInvested: 20, totalAmountSold: 20 }
      )
    ),
    'Red was cancelled · Nothing to give back: your sales returned what you paid'
  )
})

test('less than a mana settled reads to the cent, not as nothing', () => {
  // Ṁ1 in, Ṁ0.75 back from sales: the Cancellation gives back Ṁ0.25.
  const refund = settledLine(
    { resolution: 'CANCEL' },
    { totalShares: { YES: 1 }, totalAmountInvested: 1, totalAmountSold: 0.75 }
  )
  assert.equal(settledSentence(refund), 'Red was cancelled · You got Ṁ0.25 back')
  const payout = settledLine({ resolution: 'YES' }, { totalShares: { YES: 0.3 }, invested: 0.2 })
  assert.equal(settledSentence(payout), 'Red resolved YES · paid you Ṁ0.30')
  const partly = settledLine(
    { resolution: 'MKT', resolutionProbability: 0.6 },
    { totalShares: { YES: 1 }, invested: 0.5 }
  )
  assert.equal(settledSentence(partly), 'Red resolved at 60% · paid you Ṁ0.60')
  // A partial resolution reads as recorded, to a tenth of a percent.
  const tenth = settledLine(
    { resolution: 'MKT', resolutionProbability: 0.125 },
    { totalShares: { YES: 8 }, invested: 0.5 }
  )
  assert.equal(settledSentence(tenth), 'Red resolved at 12.5% · paid you Ṁ1')
  const none = settledLine(
    { resolution: 'MKT', resolutionProbability: 0 },
    { totalShares: { YES: 1 }, invested: 0.5 }
  )
  assert.equal(settledSentence(none), 'Red resolved at 0% · paid nothing')
  // Recorded more finely through the API: not 0%, which it didn't reach.
  const fine = settledLine(
    { resolution: 'MKT', resolutionProbability: 0.0004 },
    { totalShares: { YES: 1 }, invested: 0.5 }
  )
  assert.match(settledSentence(fine), /^Red resolved at 0\.04% · /)
  // Shares on the side that lost still pay nothing.
  const lost = settledLine({ resolution: 'NO' }, { totalShares: { YES: 0.3 }, invested: 0.2 })
  assert.equal(settledSentence(lost), 'Red resolved NO · paid nothing')
})

test('profit carries its percent of what was spent, worked from the figures shown', () => {
  assert.equal(profitWithPercent(6, 20), '+Ṁ6 (+30%)')
  assert.equal(profitWithPercent(-5, 20), '−Ṁ5 (−25%)')
  // Nothing spent: no percent.
  assert.equal(profitWithPercent(3, 0), '+Ṁ3')
})

test('loans are counted where they are kept: the summary, or each answer', () => {
  const metrics = [
    metric({ answerId: null, loan: 5, marginLoan: 1 }),
    metric({ answerId: 'red', loan: 2 }),
    metric({ answerId: 'blue', loan: 3, marginLoan: 4 }),
  ]
  assert.equal(loanOn(binary, metrics), 6)
  assert.equal(loanOn(multi, metrics), 9)
})

test('Loan shows on an eligible market, or wherever a loan is already out', () => {
  const member = { bonusEligibility: 'verified' }
  assert.equal(showsLoan(binary, member, 0), true)
  assert.equal(showsLoan(binary, { bonusEligibility: 'ineligible' }, 0), false)
  assert.equal(showsLoan(binary, undefined, 0), false)
  // Too few traders, too new, unlisted or unranked: not eligible.
  assert.equal(showsLoan({ ...binary, uniqueBettorCount: 3 } as Contract, member, 0), false)
  assert.equal(showsLoan({ ...binary, createdTime: Date.now() } as Contract, member, 0), false)
  assert.equal(showsLoan({ ...binary, visibility: 'unlisted' } as Contract, member, 0), false)
  assert.equal(showsLoan({ ...binary, isRanked: false } as Contract, member, 0), false)
  assert.equal(showsLoan({ ...binary, isResolved: true } as Contract, member, 0), false)
  // A loan already out shows whatever the market.
  assert.equal(showsLoan({ ...binary, uniqueBettorCount: 3 } as Contract, member, 2), true)
})
