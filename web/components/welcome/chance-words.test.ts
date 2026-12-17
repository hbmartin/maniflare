import { expect, test } from 'vitest'

import { timesOutOfTen } from './chance-words'

test('says a chance as times out of 10', () => {
  expect(timesOutOfTen(0.7)).toBe('about 7 times out of 10')
  expect(timesOutOfTen(0.64)).toBe('about 6 times out of 10')
  expect(timesOutOfTen(0.25)).toBe('about 3 times out of 10')
  expect(timesOutOfTen(0.12)).toBe('about once in 10 times')
})

test('has words for the ends', () => {
  expect(timesOutOfTen(0.03)).toBe('less than once in 10 times')
  expect(timesOutOfTen(0)).toBe('less than once in 10 times')
  expect(timesOutOfTen(0.97)).toBe('nearly every time')
  expect(timesOutOfTen(1)).toBe('nearly every time')
})
