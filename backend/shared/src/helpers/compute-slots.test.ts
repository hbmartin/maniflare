import { describe, expect, it } from 'vitest'

import { createComputeSlots } from './compute-slots'

describe('createComputeSlots', () => {
  it('hands out at most max slots, one per owner, until released', () => {
    const slots = createComputeSlots({ max: 2 })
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
    const slots = createComputeSlots({ max: 1 })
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
})
