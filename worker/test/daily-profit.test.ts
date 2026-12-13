import { afterEach, expect, it, vi } from 'vitest'

import type { MarketContract } from 'common/contract'
import type { ContractMetric } from 'common/contract-metric'
import {
  createDailyChangesLoader,
  rankManaMetrics,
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

it('frees a slot that was never released after ten minutes', async () => {
  let now = 1_000_000
  vi.spyOn(Date, 'now').mockImplementation(() => now)
  const compute = vi.fn(async ({ userId }: { userId: string }) => userId)
  // Neither settles, and neither request's signal aborts.
  compute
    .mockReturnValueOnce(new Promise<string>(() => {}))
    .mockReturnValueOnce(new Promise<string>(() => {}))
  const loadDailyChanges = createDailyChangesLoader(compute)
  const load = (userId: string) => loadDailyChanges({ userId }, requestSignal())
  void load('a')
  void load('b')

  now += 600_000 - 1
  await expect(load('a')).rejects.toMatchObject(busy)
  await expect(load('c')).rejects.toMatchObject(busy)

  now += 1
  await expect(load('a')).resolves.toBe('a')
  await expect(load('c')).resolves.toBe('c')
})

const period = (profit: number) => ({
  profit,
  profitPercent: 10,
  invested: 10 * Math.abs(profit),
  prevValue: 100,
  value: 100 + profit,
})
const metric = (contractId: string, profit: number, answerId?: string) =>
  ({
    contractId,
    answerId: answerId ?? null,
    from: { day: period(profit), week: period(2 * profit) },
  } as unknown as ContractMetric)
const withContracts = (ranked: ReturnType<typeof rankManaMetrics>) => ({
  ...ranked,
  contracts: [] as MarketContract[],
})
const rows = (metrics: ContractMetric[], limit: number) =>
  trimDailyChanges(withContracts(rankManaMetrics(metrics)), limit).manaMetrics
const dayProfits = (metrics: ContractMetric[]) =>
  metrics.map((m) => [m.contractId, m.from?.day.profit])

it('ranks a multi-answer market once, by the sum of its answers', () => {
  // The stored summary still has the figures of the last day with a trade.
  const staleSummary = metric('multi', 500)
  const metrics = [
    staleSummary,
    metric('multi', 30, 'a'),
    metric('multi', 20, 'b'),
    metric('multi', 10, 'c'),
    metric('five', 5),
    metric('four', 4),
  ]
  const result = rows(metrics, 4)

  expect(dayProfits(result)).toEqual([
    ['multi', 60],
    ['five', 5],
    ['four', 4],
  ])
  expect(result[0]).toMatchObject({
    answerId: null,
    from: {
      day: {
        profit: 60,
        profitPercent: 10,
        invested: 600,
        prevValue: 300,
        value: 360,
      },
      week: { profit: 120 },
    },
  })
  expect(staleSummary.from?.day.profit).toBe(500)
  expect(dayProfits(rows(metrics, 2))).toEqual([
    ['multi', 60],
    ['four', 4],
  ])
})

it("shows a market's net change whatever the limit", () => {
  const metrics = [
    metric('gain', 200),
    metric('mixed', 90, 'winning'),
    metric('mixed', -100, 'losing'),
    metric('small-loss', -80),
  ]
  const ranked = withContracts(rankManaMetrics(metrics))
  ranked.contracts = ['gain', 'mixed', 'small-loss'].map(
    (id) => ({ id } as MarketContract)
  )

  // No summary metric: the row is still the whole market's.
  const narrow = trimDailyChanges({ ...ranked, balance: 100 }, 2)
  expect(dayProfits(narrow.manaMetrics)).toEqual([
    ['gain', 200],
    ['small-loss', -80],
  ])
  expect(narrow.contracts.map((c) => c.id)).toEqual(['gain', 'small-loss'])
  expect(narrow.balance).toBe(100)

  const wide = trimDailyChanges(ranked, 24)
  expect(dayProfits(wide.manaMetrics)).toEqual([
    ['gain', 200],
    ['mixed', -10],
    ['small-loss', -80],
  ])
  expect(wide.manaMetrics[1].answerId).toBeNull()
  expect(wide.contracts).toEqual(ranked.contracts)
})

it("lists twelve gaining markets when some have several answers' metrics", () => {
  const multiMarkets = [0, 1, 2, 3].flatMap((i) => [
    metric(`multi-${i}`, 600),
    metric(`multi-${i}`, 300, 'a'),
    metric(`multi-${i}`, 200, 'b'),
    metric(`multi-${i}`, 100, 'c'),
  ])
  const binaries = Array.from({ length: 12 }, (_, i) =>
    metric(`binary-${i}`, 50 - i)
  )
  const losses = Array.from({ length: 12 }, (_, i) =>
    metric(`loss-${i}`, -50 + i)
  )
  const result = rows([...multiMarkets, ...binaries, ...losses], 24)

  expect(result.map((m) => m.contractId)).toEqual([
    ...[0, 1, 2, 3].map((i) => `multi-${i}`),
    ...[0, 1, 2, 3, 4, 5, 6, 7].map((i) => `binary-${i}`),
    ...Array.from({ length: 12 }, (_, i) => `loss-${i}`),
  ])
})
