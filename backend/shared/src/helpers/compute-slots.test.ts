import { afterEach, describe, expect, it, vi } from 'vitest'

import { createComputeSlots } from './compute-slots'

const staleMs = 600_000

afterEach(() => {
  vi.restoreAllMocks()
})

describe('createComputeSlots', () => {
  it('hands out at most max slots, one per owner, until released', () => {
    const slots = createComputeSlots({ max: 2, staleMs })
    const signal = () => new AbortController().signal
    const a = slots.tryAcquire(signal(), 'a')
    expect(a).toBeDefined()
    expect(slots.tryAcquire(signal(), 'a')).toBeUndefined()
    expect(slots.tryAcquire(signal())).toBeDefined()
    expect(slots.tryAcquire(signal(), 'b')).toBeUndefined()

    a?.()
    expect(slots.tryAcquire(signal(), 'b')).toBeDefined()
    a?.()
    expect(slots.tryAcquire(signal(), 'c')).toBeUndefined()
  })

  it("frees only the disconnected request's slot", () => {
    const slots = createComputeSlots({ max: 1, staleMs })
    const first = new AbortController()
    const second = new AbortController()
    const release = slots.tryAcquire(first.signal, 'a')
    expect(slots.tryAcquire(second.signal, 'a')).toBeUndefined()

    first.abort()
    expect(slots.tryAcquire(second.signal, 'a')).toBeDefined()
    release?.()
    expect(slots.tryAcquire(new AbortController().signal)).toBeUndefined()
    expect(() => slots.tryAcquire(first.signal)).toThrow()
  })

  it('frees a slot nobody released once it is stale', () => {
    let now = 1_000_000
    vi.spyOn(Date, 'now').mockImplementation(() => now)
    const slots = createComputeSlots({ max: 2, staleMs })
    const signal = () => new AbortController().signal
    // Neither is released, and neither signal aborts.
    const leakedA = slots.tryAcquire(signal(), 'a')
    const leakedB = slots.tryAcquire(signal(), 'b')
    expect(leakedA).toBeDefined()
    expect(leakedB).toBeDefined()

    now += staleMs - 1
    expect(slots.tryAcquire(signal(), 'a')).toBeUndefined()
    expect(slots.tryAcquire(signal(), 'c')).toBeUndefined()

    now += 1
    const a = slots.tryAcquire(signal(), 'a')
    expect(a).toBeDefined()
    expect(slots.tryAcquire(signal(), 'c')).toBeDefined()
    expect(slots.tryAcquire(signal(), 'd')).toBeUndefined()

    // A late release from the stale holder leaves the slot's new holder alone.
    leakedA?.()
    expect(slots.tryAcquire(signal(), 'd')).toBeUndefined()
    a?.()
    expect(slots.tryAcquire(signal(), 'd')).toBeDefined()
  })
})
