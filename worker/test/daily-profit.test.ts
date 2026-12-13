import { afterEach, expect, it, vi } from 'vitest'

import type { MarketContract } from 'common/contract'
import type { ContractMetric } from 'common/contract-metric'
import {
  createDailyChangesLoader,
  trimDailyChanges,
} from 'api/get-daily-changed-metrics-and-contracts'

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: Error) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const busy = { code: 503, details: { busy: true } }

afterEach(() => {
  vi.restoreAllMocks()
})

it('limits Daily Profit misses per user and isolate, releasing slots on either outcome', async () => {
  const a = deferred<string>()
  const b = deferred<string>()
  const compute = vi.fn(async ({ userId }: { userId: string }) => {
    if (userId === 'a') return a.promise
    if (userId === 'b') return b.promise
    return userId
  })
  const load = createDailyChangesLoader(compute)
  const first = load({ userId: 'a' })
  await expect(load({ userId: 'a' })).rejects.toMatchObject(busy)
  const second = load({ userId: 'b' })
  await expect(load({ userId: 'c' })).rejects.toMatchObject(busy)

  a.resolve('a1')
  await expect(first).resolves.toBe('a1')
  const c = load({ userId: 'c' })
  await expect(load({ userId: 'a' })).resolves.toBe('a1')
  await expect(c).resolves.toBe('c')

  b.reject(new Error('query failed'))
  await expect(second).rejects.toThrow('query failed')
  compute.mockImplementationOnce(async () => 'b2')
  await expect(load({ userId: 'b' })).resolves.toBe('b2')
})

// A request whose client disconnects is cancelled mid-compute, and the
// finally that frees its slot never runs.
it('frees a slot whose computation never finished after a minute', async () => {
  let now = 1_000_000
  vi.spyOn(Date, 'now').mockImplementation(() => now)
  const load = createDailyChangesLoader(({ userId }: { userId: string }) =>
    userId === 'c' ? Promise.resolve('c') : new Promise<string>(() => {})
  )
  void load({ userId: 'a' })
  void load({ userId: 'b' })
  await expect(load({ userId: 'c' })).rejects.toMatchObject(busy)
  now += 59_999
  await expect(load({ userId: 'c' })).rejects.toMatchObject(busy)
  now += 1
  await expect(load({ userId: 'c' })).resolves.toBe('c')
})

it("trims a result computed with the most rows to the caller's limit", () => {
  const metric = (contractId: string, profit: number) =>
    ({
      contractId,
      from: { day: { profit } },
    } as unknown as ContractMetric)
  const result = {
    manaMetrics: [
      metric('up3', 30),
      metric('up2', 20),
      metric('up1', 10),
      metric('down1', -10),
      metric('down2', -20),
      metric('down3', -30),
    ],
    contracts: ['up3', 'up2', 'up1', 'down1', 'down2', 'down3'].map(
      (id) => ({ id } as MarketContract)
    ),
    balance: 100,
  }

  const trimmed = trimDailyChanges(result, 4)
  expect(trimmed.manaMetrics.map((m) => m.contractId)).toEqual([
    'up3',
    'up2',
    'down3',
    'down2',
  ])
  expect(trimmed.contracts.map((c) => c.id).sort()).toEqual(
    ['down2', 'down3', 'up2', 'up3'].sort()
  )
  expect(trimmed.balance).toBe(100)
  expect(trimDailyChanges(result, 24)).toBe(result)
})
