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
const requestSignal = (signal?: AbortSignal) =>
  new Request('https://maniflare.test', { signal }).signal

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
  const loadDailyChanges = createDailyChangesLoader(compute)
  const load = (userId: string) => loadDailyChanges({ userId }, requestSignal())
  const first = load('a')
  await expect(load('a')).rejects.toMatchObject(busy)
  const second = load('b')
  await expect(load('c')).rejects.toMatchObject(busy)

  a.resolve('a1')
  await expect(first).resolves.toBe('a1')
  const c = load('c')
  await expect(load('a')).resolves.toBe('a1')
  await expect(c).resolves.toBe('c')

  b.reject(new Error('query failed'))
  await expect(second).rejects.toThrow('query failed')
  compute.mockImplementationOnce(async () => 'b2')
  await expect(load('b')).resolves.toBe('b2')
})

it("keeps a slow request's slot until disconnect and discards its late result", async () => {
  let now = 1_000_000
  vi.spyOn(Date, 'now').mockImplementation(() => now)
  const a = deferred<string>()
  const b = deferred<string>()
  const compute = vi.fn(async ({ userId }: { userId: string }) => userId)
  compute.mockReturnValueOnce(a.promise).mockReturnValueOnce(b.promise)
  const loadDailyChanges = createDailyChangesLoader(compute)
  const load = (userId: string, signal?: AbortSignal) =>
    loadDailyChanges({ userId }, requestSignal(signal))
  const disconnect = new AbortController()
  const first = load('a', disconnect.signal)
  const second = load('b')
  now += 60_001
  await expect(load('a')).rejects.toMatchObject(busy)
  await expect(load('c')).rejects.toMatchObject(busy)

  disconnect.abort()
  await expect(load('a')).resolves.toBe('a')
  a.resolve('from the disconnected request')
  await expect(first).rejects.toMatchObject({ name: 'AbortError' })
  await expect(load('a')).resolves.toBe('a')
  expect(compute).toHaveBeenCalledTimes(3)

  b.resolve('b')
  await expect(second).resolves.toBe('b')
})

it('selects the biggest loss before deduplicating by market', () => {
  const metric = (contractId: string, profit: number, answerId?: string) =>
    ({
      contractId,
      answerId,
      from: { day: { profit } },
    } as unknown as ContractMetric)
  const bigGain = metric('gain', 200)
  const winningAnswer = metric('mixed', 90, 'winning')
  const smallerLoss = metric('small-loss', -80)
  const losingAnswer = metric('mixed', -100, 'losing')
  const result = {
    topManaMetrics: [bigGain, winningAnswer, smallerLoss, losingAnswer],
    bottomManaMetrics: [losingAnswer, smallerLoss, winningAnswer, bigGain],
    contracts: ['gain', 'mixed', 'small-loss'].map(
      (id) => ({ id } as MarketContract)
    ),
    balance: 100,
  }

  for (const limit of [2, 3]) {
    expect(trimDailyChanges(result, limit)).toEqual({
      manaMetrics: [bigGain, losingAnswer],
      contracts: result.contracts.slice(0, 2),
      balance: 100,
    })
  }

  expect(trimDailyChanges(result, 24)).toEqual({
    manaMetrics: [bigGain, winningAnswer, smallerLoss],
    contracts: result.contracts,
    balance: 100,
  })
})
