import assert from 'node:assert/strict'
import { test } from 'vitest'

import { initialScenario, simulateBet } from './bet-simulator'

test('the untouched and reset examples start from the displayed values', () => {
  const preview = simulateBet(initialScenario, 'YES')
  assert.ok('next' in preview)
  assert.equal(preview.before, 0.5)
  assert.equal(Math.round(preview.after * 100), 55)
  assert.equal(preview.profit, preview.shares - 10)
  const applied = simulateBet(preview.next, 'NO')
  assert.ok('next' in applied)
  assert.equal(applied.before, preview.after)
  assert.ok(applied.after < applied.before)
  assert.deepEqual(simulateBet(initialScenario, 'YES'), preview)
})

test('invalid scenarios give a correction instead of an invalid result', () => {
  for (const fields of [
    ...Object.keys(initialScenario).map((name) => ({ [name]: '' })),
    { yes: '0' },
    { no: '0' },
    { weight: '1' },
    { weight: '0' },
    { liquidity: '-5' },
    { amount: '0' },
    { amount: '-10' },
    { amount: 'Infinity' },
    { weight: 'not a number' },
    { yes: '1e300', no: '1e-300', weight: '0.00001' },
  ]) {
    const result = simulateBet({ ...initialScenario, ...fields }, 'YES')
    assert.ok('message' in result, JSON.stringify(fields))
    assert.ok(result.message)
    assert.ok(!('after' in result))
  }
})

test('extra liquidity can be applied on its own or before a bet', () => {
  const fields = { ...initialScenario, liquidity: '100' }
  const funding = simulateBet({ ...fields, amount: '0' }, 'YES')
  assert.ok('next' in funding)
  assert.equal(funding.after, funding.before)
  assert.equal(funding.next.yes, '200')
  assert.equal(funding.next.liquidity, '0')
  const trade = simulateBet(fields, 'YES')
  assert.deepEqual(trade, simulateBet(funding.next, 'YES'))
})
