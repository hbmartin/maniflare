import assert from 'node:assert/strict'
import { test } from 'node:test'
import { applyBalanceUpdate } from 'client-common/hooks/use-bets'

const balances = [
  { id: 'a', balance: 100 },
  { id: 'b', balance: 50 },
]

test('a profile edit keeps the balances list', () => {
  assert.equal(
    applyBalanceUpdate(balances, { id: 'a', bio: 'new bio' }),
    balances
  )
})

test('a balance that stays the same keeps the list', () => {
  assert.equal(
    applyBalanceUpdate(balances, { id: 'a', balance: 100 }),
    balances
  )
})

test("a User not loaded doesn't change the list", () => {
  assert.equal(applyBalanceUpdate(balances, { id: 'c', balance: 10 }), balances)
})

test('a changed balance gives a new list with only the balance changed', () => {
  const next = applyBalanceUpdate(balances, {
    id: 'a',
    balance: 80,
    bio: 'new bio',
  })
  assert.notEqual(next, balances)
  assert.deepEqual(next, [
    { id: 'a', balance: 80 },
    { id: 'b', balance: 50 },
  ])
})
