import { expect, test } from 'vitest'

import { calledIt } from './called-it'

test('called it: everything back at least twice over', () => {
  // Ṁ100 in, paid Ṁ200: profit Ṁ100.
  expect(calledIt({ invested: 100, profit: 100 })).toBe(true)
  // Ṁ100 in, paid Ṁ150.
  expect(calledIt({ invested: 100, profit: 50 })).toBe(false)
  // Ṁ100 in, sold for Ṁ110, then the rest paid nothing: a 1.1× return.
  expect(calledIt({ invested: 100, profit: 110 + 0 - 100 })).toBe(false)
  // Ṁ100 in, sold for Ṁ120, then the rest paid Ṁ90.
  expect(calledIt({ invested: 100, profit: 120 + 90 - 100 })).toBe(true)
  expect(calledIt({ invested: 0, profit: 0 })).toBe(false)
})
