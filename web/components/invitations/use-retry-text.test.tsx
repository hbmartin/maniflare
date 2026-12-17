// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { useRetryText } from './use-retry-text'

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(Date.parse('2026-12-17T12:00:00Z'))
})
afterEach(() => vi.useRealTimers())

test('counts down to a cooldown’s end, then reads now', () => {
  let text: string | undefined
  function Retry(props: { at?: number }) {
    text = useRetryText(props.at)
    return null
  }
  const root = createRoot(document.createElement('div'))
  act(() => root.render(<Retry />))
  expect(text).toBeUndefined()

  act(() => root.render(<Retry at={Date.now() + 5 * 60_000} />))
  expect(text).toBe('in 5m')
  act(() => vi.advanceTimersByTime(2 * 60_000))
  expect(text).toBe('in 3m')
  act(() => vi.advanceTimersByTime(3 * 60_000))
  expect(text).toBe('now')
  act(() => root.unmount())
})
