import { expect, it } from 'vitest'

import { createDailyChangesLoader } from 'api/get-daily-changed-metrics-and-contracts'

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: Error) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

it('limits Daily Profit misses per user and isolate, releasing slots on either outcome', async () => {
  const a = deferred<number>()
  const b = deferred<number>()
  const load = createDailyChangesLoader(async ({ userId, limit }) => {
    if (userId === 'a' && limit === 24) return a.promise
    if (userId === 'b' && limit === 24) return b.promise
    return limit
  })
  const first = load({ userId: 'a', limit: 24 })
  await expect(load({ userId: 'a', limit: 48 })).rejects.toMatchObject({
    code: 503,
  })
  const second = load({ userId: 'b', limit: 24 })
  await expect(load({ userId: 'c', limit: 24 })).rejects.toMatchObject({
    code: 503,
  })

  a.resolve(11)
  await expect(first).resolves.toBe(11)
  await expect(load({ userId: 'a', limit: 48 })).resolves.toBe(48)
  const c = load({ userId: 'c', limit: 48 })
  await expect(load({ userId: 'a', limit: 24 })).resolves.toBe(11)
  await expect(c).resolves.toBe(48)

  b.reject(new Error('query failed'))
  await expect(second).rejects.toThrow('query failed')
  await expect(load({ userId: 'b', limit: 48 })).resolves.toBe(48)
})
