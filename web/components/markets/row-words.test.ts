import assert from 'node:assert/strict'
import { test } from 'vitest'

import { positionWords, resultWords } from './row-words'

test('a yes/no Position reads as its value, side and profit', () => {
  assert.equal(
    positionWords({ value: 36.4, profit: 6.2, outcome: 'YES' }),
    'YES position · worth Ṁ36 · up Ṁ6'
  )
  assert.equal(
    positionWords({ value: 12, profit: -3.5, outcome: 'NO' }),
    'NO position · worth Ṁ12 · down Ṁ4'
  )
  assert.equal(positionWords({ value: 10, profit: 0 }), 'Position · worth Ṁ10 · even')
})

test('a multiple-choice Position names its one answer, or counts several', () => {
  assert.equal(
    positionWords({ value: 20, profit: 5, outcome: 'YES', answer: 'Otters' }),
    'YES position on Otters · worth Ṁ20 · up Ṁ5'
  )
  assert.equal(
    positionWords({ value: 1040, profit: -7, answerCount: 2 }),
    'Position on 2 answers · worth Ṁ1,040 · down Ṁ7'
  )
})

test('a resolved Market gives the result, or says a Cancellation undid the bets', () => {
  assert.equal(resultWords({ value: 150, profit: 50 }, false), 'Your result +Ṁ50')
  assert.equal(resultWords({ value: 0, profit: -10 }, false), 'Your result −Ṁ10')
  assert.equal(resultWords({ value: 100, profit: 0 }, true), 'Your bets were cancelled')
})
