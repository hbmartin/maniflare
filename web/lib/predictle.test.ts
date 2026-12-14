import assert from 'node:assert/strict'
import { test } from 'vitest'

import { movePuzzleCard } from './predictle'

test('one step skips locked answers and leaves them in place', () => {
  const cards = ['A', 'B', 'C', 'D', 'E']
  const unlocked = [0, 2, 4]
  assert.deepEqual(movePuzzleCard(cards, unlocked, 0, 2), ['C', 'B', 'A', 'D', 'E'])
  assert.deepEqual(movePuzzleCard(cards, unlocked, 4, 0), ['E', 'B', 'A', 'D', 'C'])
  assert.deepEqual(cards, ['A', 'B', 'C', 'D', 'E'])
})

test('a locked source, locked destination or boundary move does nothing', () => {
  const cards = ['A', 'B', 'C']
  for (const [source, target] of [[0, 0], [1, 0], [2, 1], [0, -1], [2, 3]])
    assert.equal(movePuzzleCard(cards, [0, 2], source, target), cards)
})
