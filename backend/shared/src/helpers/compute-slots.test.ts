import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createComputeSlots } from './compute-slots'

let now = 1_000_000
beforeEach(() => {
  now = 1_000_000
  vi.spyOn(Date, 'now').mockImplementation(() => now)
})
afterEach(() => {
  vi.restoreAllMocks()
})

describe('createComputeSlots', () => {
  it('hands out at most max slots, one per owner, until released', () => {
    const slots = createComputeSlots({ max: 2, staleMs: 60_000 })
    const a = slots.tryAcquire('a')
    expect(a).toBeDefined()
    expect(slots.tryAcquire('a')).toBeUndefined()
    const anonymous = slots.tryAcquire()
    expect(anonymous).toBeDefined()
    expect(slots.tryAcquire('b')).toBeUndefined()

    a?.()
    expect(slots.tryAcquire('b')).toBeDefined()
    // Releasing twice frees only its own slot.
    a?.()
    expect(slots.tryAcquire('c')).toBeUndefined()
  })

  // A request cancelled mid-compute never runs the finally that releases.
  it('frees a slot held for staleMs', () => {
    const slots = createComputeSlots({ max: 1, staleMs: 60_000 })
    expect(slots.tryAcquire('a')).toBeDefined()
    now += 59_999
    expect(slots.tryAcquire('a')).toBeUndefined()
    expect(slots.tryAcquire('b')).toBeUndefined()
    now += 1
    const b = slots.tryAcquire('b')
    expect(b).toBeDefined()
    expect(slots.tryAcquire('a')).toBeUndefined()
    b?.()
    expect(slots.tryAcquire('a')).toBeDefined()
  })
})
