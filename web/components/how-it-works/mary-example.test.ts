import assert from 'node:assert/strict'
import { test } from 'vitest'

import { simulateBet } from 'web/lib/bet-simulator'
import { MARY, MARY_STEPS, maryFigures } from './mary-example'

/** Equal but for floating point: the shares come out of the market's sums. */
const close = (actual: number, expected: number) =>
  assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} ≈ ${expected}`)

const figures = Object.fromEntries(MARY_STEPS.map((step) => [step.key, maryFigures(step)]))

test('her bet is priced as the Bet simulator prices it', () => {
  const simulated = simulateBet(
    {
      amount: String(MARY.bet),
      yes: String(MARY.pool.YES),
      no: String(MARY.pool.NO),
      weight: String(MARY.weight),
      liquidity: '0',
    },
    'YES'
  )
  assert.ok('shares' in simulated)
  assert.equal(MARY.shares, simulated.shares)
  assert.equal(MARY.chanceAfterBet, simulated.after)
  assert.equal(MARY.buyChance, simulated.before)
  // Her own bet moves the chance up, so she gets fewer shares than at a fixed 50%.
  assert.ok(MARY.chanceAfterBet > MARY.buyChance && MARY.chanceAfterBet < MARY.laterChance)
  assert.ok(MARY.shares < MARY.bet / MARY.buyChance)
})

test('joining leaves every figure where it started, and a bet moves only the chance', () => {
  assert.deepEqual(figures.join, {
    balance: MARY.start,
    netWorth: MARY.start,
    bettingProfit: 0,
    totalGain: 0,
  })
  assert.equal(figures.bet.balance, MARY.start - MARY.bet)
  // Her shares are worth what they are at the chance her bet left.
  const value = MARY.shares * MARY.chanceAfterBet
  close(figures.bet.netWorth, MARY.start - MARY.bet + value)
  close(figures.bet.bettingProfit, value - MARY.bet)
})

test('a rising chance is betting profit, and a Transfer only total gain', () => {
  const gain = MARY.shares * MARY.laterChance - MARY.bet
  close(figures.rise.bettingProfit, gain)
  close(figures.rise.totalGain, gain)
  close(figures.transfer.bettingProfit, gain)
  close(figures.transfer.totalGain, gain + MARY.transfer)
  close(figures.transfer.netWorth, figures.rise.netWorth + MARY.transfer)
})

test('resolving Yes pays each share into her balance', () => {
  const won = MARY.shares - MARY.bet
  const { balance, netWorth, bettingProfit, totalGain } = figures.resolve
  close(balance, MARY.start - MARY.bet + MARY.transfer + MARY.shares)
  close(netWorth, balance)
  close(bettingProfit, won)
  close(totalGain, won + MARY.transfer)
})
