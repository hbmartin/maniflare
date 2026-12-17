import assert from 'node:assert/strict'
import { test } from 'vitest'

import { MARY, MARY_STEPS, maryFigures } from './mary-example'

const figures = Object.fromEntries(MARY_STEPS.map((step) => [step.key, maryFigures(step)]))

test('joining and betting leave every figure where it started', () => {
  assert.deepEqual(figures.join, {
    balance: MARY.start,
    netWorth: MARY.start,
    bettingProfit: 0,
    totalGain: 0,
  })
  // Bought at the chance she paid, the shares are worth what they cost.
  assert.equal(figures.bet.balance, MARY.start - MARY.bet)
  assert.equal(figures.bet.netWorth, MARY.start)
  assert.equal(figures.bet.bettingProfit, 0)
})

test('a rising chance is betting profit, and a Transfer only total gain', () => {
  const gain = MARY.shares * MARY.laterChance - MARY.bet
  assert.equal(figures.rise.bettingProfit, gain)
  assert.equal(figures.rise.totalGain, gain)
  assert.equal(figures.transfer.bettingProfit, gain)
  assert.equal(figures.transfer.totalGain, gain + MARY.transfer)
  assert.equal(figures.transfer.netWorth, figures.rise.netWorth + MARY.transfer)
})

test('resolving Yes pays each share into her balance', () => {
  const won = MARY.shares - MARY.bet
  assert.deepEqual(figures.resolve, {
    balance: MARY.start - MARY.bet + MARY.transfer + MARY.shares,
    netWorth: MARY.start - MARY.bet + MARY.transfer + MARY.shares,
    bettingProfit: won,
    totalGain: won + MARY.transfer,
  })
})

test('the example uses round figures, so no rounding hides a mistake', () => {
  for (const step of MARY_STEPS)
    for (const value of Object.values(maryFigures(step))) assert.ok(Number.isInteger(value))
})
