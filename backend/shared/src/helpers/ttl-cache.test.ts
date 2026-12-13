import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

import { createTtlCache } from './ttl-cache'

const deferred = <T>() => {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

let now = 1_000_000
beforeEach(() => {
  now = 1_000_000
  vi.spyOn(Date, 'now').mockImplementation(() => now)
})
afterEach(() => {
  vi.restoreAllMocks()
})

describe('createTtlCache', () => {
  it('computes concurrent misses separately, in their own requests', async () => {
    const cache = createTtlCache<string>({
      ttlMs: 60_000,
      maxEntries: 10,
    })
    const compute = vi.fn(async () => 'result')

    const calls = [1, 2, 3].map(() => cache.get('user-a', compute))

    expect(await Promise.all(calls)).toEqual(['result', 'result', 'result'])
    expect(compute).toHaveBeenCalledTimes(3)
    expect(await cache.get('user-a', compute)).toBe('result')
    expect(compute).toHaveBeenCalledTimes(3)
  })

  it('computes different keys independently', async () => {
    const cache = createTtlCache<string>({
      ttlMs: 60_000,
      maxEntries: 10,
    })
    const compute = vi.fn(async () => 'x')

    await Promise.all([cache.get('a', compute), cache.get('b', compute)])

    expect(compute).toHaveBeenCalledTimes(2)
  })

  it('does not replace or extend a newer value with a slower computation', async () => {
    const cache = createTtlCache<string>({ ttlMs: 60_000, maxEntries: 2 })
    const older = deferred<string>()
    const slow = cache.get('a', () => older.promise)
    expect(await cache.get('a', async () => 'new')).toBe('new')
    now += 10_000
    older.resolve('old')
    expect(await slow).toBe('old')
    expect(await cache.get('a', async () => 'unexpected')).toBe('new')
    now += 50_001
    expect(await cache.get('a', async () => 'refreshed')).toBe('refreshed')
  })

  it('does not restore an older computation after the newer result is evicted', async () => {
    const cache = createTtlCache<string>({ ttlMs: 60_000, maxEntries: 1 })
    const older = deferred<string>()
    const slow = cache.get('a', () => older.promise)
    await cache.get('a', async () => 'new')
    await cache.get('b', async () => 'other')
    older.resolve('old')
    await slow
    expect(await cache.get('b', async () => 'unexpected')).toBe('other')
    expect(await cache.get('a', async () => 'refreshed')).toBe('refreshed')
  })

  it('serves the cached value until the TTL passes, then recomputes', async () => {
    const cache = createTtlCache<number>({
      ttlMs: 60_000,
      maxEntries: 10,
    })
    let calls = 0
    const compute = vi.fn(async () => ++calls)

    expect(await cache.get('a', compute)).toBe(1)
    now += 60_000
    expect(await cache.get('a', compute)).toBe(1)
    now += 1
    expect(await cache.get('a', compute)).toBe(2)
    expect(compute).toHaveBeenCalledTimes(2)
  })

  it('does not cache a failure, and lets the next caller retry', async () => {
    const cache = createTtlCache<string>({
      ttlMs: 60_000,
      maxEntries: 10,
    })
    const failing = deferred<string>()
    const first = cache.get('a', () => failing.promise)
    failing.reject(new Error('db timeout'))

    await expect(first).rejects.toThrow('db timeout')
    expect(await cache.get('a', async () => 'ok')).toBe('ok')
  })

  it('evicts the oldest entries beyond maxEntries', async () => {
    const cache = createTtlCache<string>({
      ttlMs: 60_000,
      maxEntries: 2,
    })
    await cache.get('a', async () => 'a1')
    await cache.get('b', async () => 'b1')
    await cache.get('c', async () => 'c1')

    expect(await cache.get('b', async () => 'b2')).toBe('b1')
    expect(await cache.get('c', async () => 'c2')).toBe('c1')
    expect(await cache.get('a', async () => 'a2')).toBe('a2')
  })
})
