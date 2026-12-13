// Exercise the real helper's transaction/side-effect boundaries with an offline
// database adapter. Payout inputs are empty; no live database or network is used.
import { it, expect, beforeEach, vi } from 'vitest'

vi.mock('./supabase/init', () => ({
  createSupabaseDirectClient: vi.fn(),
}))
vi.mock('./utils', () => ({
  getContractAndMetricsAndLiquidities: vi.fn(),
  log: Object.assign(vi.fn(), { warn: vi.fn(), error: vi.fn() }),
}))
vi.mock('./helpers/user-contract-loans', () => ({
  getLoanTrackingForContract: vi.fn().mockResolvedValue([]),
}))
vi.mock('./analytics', () => ({ trackPublicEvent: vi.fn() }))
vi.mock('./record-contract-edit', () => ({ recordContractEdit: vi.fn() }))
vi.mock('./create-notification', () => ({
  createContractResolvedNotifications: vi.fn(),
}))
vi.mock('./helpers/user-contract-metrics', () => ({
  bulkUpdateContractMetricsQuery: () => 'select 1',
}))
vi.mock('./supabase/answers', () => ({
  partialAnswerToRow: (answer: unknown) => answer,
}))
vi.mock('./supabase/users', () => ({
  broadcastUserUpdates: vi.fn(),
  bulkIncrementBalancesQuery: () => 'select 1',
  projectBalances: vi.fn().mockResolvedValue([]),
}))
vi.mock('./supabase/utils', () => ({
  bulkInsertQuery: () => 'select 1',
  bulkUpdateQuery: () => 'select 1',
  updateDataQuery: () => 'update contracts',
}))
vi.mock('./txn/run-txn', () => ({
  insertTxnQuery: vi.fn(),
  newTxn: vi.fn(),
  txnToRow: vi.fn(),
}))
vi.mock('./websockets/helpers', () => ({
  broadcastUpdatedAnswers: vi.fn(),
  broadcastUpdatedContract: vi.fn(),
  broadcastUpdatedMetrics: vi.fn(),
}))

import { APIError } from 'common/api/utils'
import { MarketContract } from 'common/contract'
import { User } from 'common/user'
import { createSupabaseDirectClient, SupabaseTransaction } from './supabase/init'
import { getContractAndMetricsAndLiquidities } from './utils'
import { recordContractEdit } from './record-contract-edit'
import { broadcastUpdatedContract } from './websockets/helpers'
import { createContractResolvedNotifications } from './create-notification'
import { resolveMarketHelper } from './resolve-market-helpers'

const contract = {
  id: 'game',
  slug: 'game',
  creatorUsername: 'sports',
  visibility: 'public',
  mechanism: 'cpmm-1',
  outcomeType: 'BINARY',
  token: 'MANA',
  prob: 0.5,
  pool: { YES: 100, NO: 100 },
  p: 0.5,
  subsidyPool: 0,
  uniqueBettorCount: 0,
  isResolved: false,
} as unknown as MarketContract
const user = { id: 'sports' } as User
const multi = vi.fn().mockResolvedValue([[], [], [], []])
const commit = vi.fn().mockResolvedValue(undefined)
// The write coordinator's transaction: reads run as they come, and the
// writes are committed together once the work returns.
const tx = vi.fn(async (work: (task: SupabaseTransaction) => Promise<unknown>) => {
  const result = await work({ multi } as unknown as SupabaseTransaction)
  await commit()
  return result
})

beforeEach(() => {
  vi.clearAllMocks()
  commit.mockReset().mockResolvedValue(undefined)
  vi.mocked(createSupabaseDirectClient).mockReturnValue({
    tx,
  } as unknown as ReturnType<typeof createSupabaseDirectClient>)
  vi.mocked(getContractAndMetricsAndLiquidities).mockResolvedValue({
    contract,
    liquidities: [],
    contractMetrics: [],
  })
})

it('reports commit only after the transaction promise succeeds, before post-commit effects', async () => {
  let release!: () => void
  let entered!: () => void
  const pending = new Promise<void>((resolve) => {
    release = resolve
  })
  const waiting = new Promise<void>((resolve) => {
    entered = resolve
  })
  commit.mockImplementationOnce(() => {
    entered()
    return pending
  })
  const observe = vi.fn()
  const result = resolveMarketHelper(contract, user, user, { outcome: 'YES' }, observe)
  await waiting
  expect(multi).toHaveBeenCalledTimes(1)
  expect(observe.mock.calls).toEqual([['started']])
  expect(broadcastUpdatedContract).not.toHaveBeenCalled()
  release()
  await result
  expect(observe.mock.calls).toEqual([['started'], ['committed']])
  expect(observe.mock.invocationCallOrder[1]).toBeLessThan(
    vi.mocked(broadcastUpdatedContract).mock.invocationCallOrder[0]
  )
})

it('checks the market token from the transaction before doing payout work', async () => {
  vi.mocked(getContractAndMetricsAndLiquidities).mockResolvedValueOnce({
    contract: { ...contract, token: 'CASH' } as unknown as MarketContract,
    liquidities: [],
    contractMetrics: [],
  })

  await expect(resolveMarketHelper(contract, user, user, { outcome: 'YES' })).rejects.toMatchObject(
    {
      code: 403,
      message: 'Only mana markets are supported',
    }
  )

  expect(multi).not.toHaveBeenCalled()
  expect(recordContractEdit).not.toHaveBeenCalled()
  expect(commit).not.toHaveBeenCalled()
  expect(broadcastUpdatedContract).not.toHaveBeenCalled()
})

it('does not report commit when the commit acknowledgement is lost', async () => {
  const error = new Error('Query read timeout')
  commit.mockRejectedValueOnce(error)
  const observe = vi.fn()
  await expect(resolveMarketHelper(contract, user, user, { outcome: 'YES' }, observe)).rejects.toBe(
    error
  )
  expect(observe.mock.calls).toEqual([['started']])
  expect(broadcastUpdatedContract).not.toHaveBeenCalled()
})

it('reports no transaction work when the transaction fails to start', async () => {
  const error = new Error('coordinator unavailable')
  tx.mockRejectedValueOnce(error)
  const observe = vi.fn()
  await expect(resolveMarketHelper(contract, user, user, { outcome: 'YES' }, observe)).rejects.toBe(
    error
  )
  expect(observe).not.toHaveBeenCalled()
  expect(multi).not.toHaveBeenCalled()
})

it('keeps the canonical APIError identity for an already-resolved contract', async () => {
  vi.mocked(getContractAndMetricsAndLiquidities).mockResolvedValueOnce({
    contract: { ...contract, isResolved: true },
    liquidities: [],
    contractMetrics: [],
  })
  const observe = vi.fn()
  await expect(
    resolveMarketHelper(contract, user, user, { outcome: 'YES' }, observe)
  ).rejects.toBeInstanceOf(APIError)
  expect(observe.mock.calls).toEqual([['started']])
  expect(multi).not.toHaveBeenCalled()
})

it("runs the caller's check on the transaction's read and writes nothing when it refuses", async () => {
  const fresh = { ...contract, question: 'read inside the transaction' }
  vi.mocked(getContractAndMetricsAndLiquidities).mockResolvedValueOnce({
    contract: fresh,
    liquidities: [],
    contractMetrics: [],
  })
  const refusal = new Error('another answer was resolved meanwhile')
  const check = vi.fn(() => {
    throw refusal
  })
  await expect(
    resolveMarketHelper(contract, user, user, { outcome: 'YES' }, undefined, check)
  ).rejects.toBe(refusal)
  // The check gets the resolution's own transaction (the sports correction
  // reads through it); the mock carries whatever methods the merge needs.
  expect(check).toHaveBeenCalledWith(fresh, expect.objectContaining({ multi }))
  expect(multi).not.toHaveBeenCalled()
  expect(commit).not.toHaveBeenCalled()
  expect(broadcastUpdatedContract).not.toHaveBeenCalled()
})

it('awaits an asynchronous refusal on the native transaction before any payout write', async () => {
  let refuse!: (reason: Error) => void
  let entered!: () => void
  const ready = new Promise<void>((resolve) => {
    entered = resolve
  })
  const decision = new Promise<void>((_, reject) => {
    refuse = reject
  })
  const result = resolveMarketHelper(
    contract,
    user,
    user,
    { outcome: 'YES' },
    undefined,
    async (current, transaction) => {
      expect(current).toBe(contract)
      expect(transaction.multi).toBe(multi)
      entered()
      await decision
    }
  )
  await ready
  expect(multi).not.toHaveBeenCalled()
  const error = new Error('phase disabled')
  const rejected = expect(result).rejects.toBe(error)
  refuse(error)
  await rejected
  expect(multi).not.toHaveBeenCalled()
  expect(commit).not.toHaveBeenCalled()
  expect(broadcastUpdatedContract).not.toHaveBeenCalled()
})

it("records the resolution's edit under its key, in its transaction, before the one batch of writes", async () => {
  await resolveMarketHelper(contract, user, user, { outcome: 'YES' })
  expect(multi).toHaveBeenCalledTimes(1)
  const [[recorded, editorId, , key, transaction]] = vi.mocked(recordContractEdit).mock.calls
  expect(recorded).toBe(contract)
  expect(editorId).toBe('sports')
  expect(key).toMatch(/^resolution:market:\d+$/)
  expect(transaction).toEqual(expect.objectContaining({ multi }))
  expect(vi.mocked(recordContractEdit).mock.invocationCallOrder[0]).toBeLessThan(
    multi.mock.invocationCallOrder[0]
  )
})

it('tells a provider of their liquidity payout only where it is Ṁ0.001 or more, on a binary market too', async () => {
  // The house and a provider of a millionth: on YES, the pool's 100 pays
  // the house 99.9999 and the other Ṁ0.0001, which is paid but not told of.
  vi.mocked(getContractAndMetricsAndLiquidities).mockResolvedValueOnce({
    contract,
    liquidities: [
      {
        id: 'h',
        userId: 'house',
        amount: 999999,
        contractId: 'game',
        createdTime: 1,
      },
      {
        id: 't',
        userId: 'tiny',
        amount: 1,
        contractId: 'game',
        createdTime: 2,
      },
    ],
    contractMetrics: [],
  })
  await resolveMarketHelper(contract, user, user, { outcome: 'YES' })
  const [[, , , , , , , data]] = vi.mocked(createContractResolvedNotifications).mock.calls
  expect(Object.keys(data.userPayouts)).toEqual(['house'])
  expect(data.userPayouts.house).toBeCloseTo(99.9999, 9)
})
