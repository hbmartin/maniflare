import { afterEach, beforeEach, expect, test, vi } from 'vitest'

const MINUTE = 60_000

let pageClock: () => number
beforeEach(async () => {
  vi.resetModules()
  vi.useFakeTimers()
  ;({ pageClock } = await import('./page-clock'))
})
afterEach(() => vi.useRealTimers())

// Moves Date.now() alone, as a correction or a sleep does.
const jump = (ms: number) => vi.setSystemTime(Date.now() + ms)

test('counts the time that passes', () => {
  const start = pageClock()
  vi.advanceTimersByTime(MINUTE)
  expect(pageClock() - start).toBe(MINUTE)
})

test('takes no notice of the computer’s clock set back', () => {
  const start = pageClock()
  jump(-5 * MINUTE)
  expect(pageClock() - start).toBe(0)
  vi.advanceTimersByTime(MINUTE)
  expect(pageClock() - start).toBe(MINUTE)
})

test('counts a sleep, in full even after the clock was set back', () => {
  const start = pageClock()
  jump(60 * MINUTE)
  expect(pageClock() - start).toBe(60 * MINUTE)
  jump(-5 * MINUTE)
  expect(pageClock() - start).toBe(60 * MINUTE)
  jump(3 * MINUTE)
  expect(pageClock() - start).toBe(63 * MINUTE)
})

test('small differences between the browser’s clocks don’t add up', () => {
  const start = pageClock()
  for (let i = 0; i < 1000; i++) {
    jump(i % 2 ? -1 : 1)
    pageClock()
  }
  expect(pageClock() - start).toBe(0)
})
