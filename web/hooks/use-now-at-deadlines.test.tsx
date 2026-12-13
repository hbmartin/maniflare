// @vitest-environment happy-dom

import { afterEach, beforeEach, vi, test } from 'vitest'
import assert from 'node:assert/strict'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { useNowAtDeadlines } from 'web/hooks/use-now-at-deadlines'

const START = 1_000_000
const DAY = 24 * 60 * 60 * 1000

let roots: Root[] = []
beforeEach(() => {
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'Date'],
    now: START,
  })
})
afterEach(() => {
  act(() => roots.forEach((root) => root.unmount()))
  roots = []
  vi.useRealTimers()
})

function Probe(props: { deadlines: readonly number[]; renders: number[] }) {
  props.renders.push(useNowAtDeadlines(props.deadlines))
  return null
}

function mount(deadlines: readonly number[]) {
  const renders: number[] = []
  const root = createRoot(document.createElement('div'))
  roots.push(root)
  act(() => root.render(<Probe deadlines={deadlines} renders={renders} />))
  return renders
}

const tick = (ms: number) => act(() => vi.advanceTimersByTime(ms))

test('renders again as each deadline passes, and not before', () => {
  const renders = mount([START + 500, START + 2000])
  assert.deepEqual(renders, [START])
  tick(499)
  assert.deepEqual(renders, [START])
  tick(1)
  assert.deepEqual(renders, [START, START + 500])
  tick(1500)
  assert.deepEqual(renders, [START, START + 500, START + 2000])
  tick(DAY)
  assert.equal(renders.length, 3, 'nothing left to wait for')
})

test('waits for nothing when every deadline has passed', () => {
  const renders = mount([START - 1000, START])
  tick(DAY)
  assert.deepEqual(renders, [START])
})

test('waits out a deadline past the longest timer setTimeout takes', () => {
  // A real setTimeout fires at once for a longer delay; the mock doesn't.
  const delays: number[] = []
  const mocked = globalThis.setTimeout
  globalThis.setTimeout = ((handler: () => void, ms?: number) => {
    delays.push(ms ?? 0)
    return mocked(handler, ms)
  }) as typeof setTimeout
  try {
    const deadline = START + 30 * DAY
    const renders = mount([deadline])
    tick(29 * DAY)
    assert.ok(renders.at(-1)! < deadline, 'not passed after 29 days')
    tick(DAY)
    assert.equal(renders.at(-1), deadline)
    assert.ok(delays.length > 1)
    assert.ok(delays.every((ms) => ms <= 2 ** 31 - 1))
  } finally {
    globalThis.setTimeout = mocked
  }
})
