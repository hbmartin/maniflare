import { describe, it, expect, beforeEach, vi } from 'vitest'

vi.mock('shared/supabase/users', async (importOriginal) => ({
  ...(await importOriginal<typeof import('shared/supabase/users')>()),
  broadcastUserUpdates: vi.fn(),
}))

import { broadcastUserUpdates } from 'shared/supabase/users'
import { sqliteAvailable, testDatabase, type TestDatabase } from '../test/d1'
import { balanceOf, seedUser } from '../test/market-fixtures'
import { runTxns, type TxnData } from './run-txn'

const describeSqlite = sqliteAvailable ? describe : describe.skip

const managram = (fromId: string, toId: string, amount: number): TxnData => ({
  category: 'MANA_PAYMENT',
  fromType: 'USER',
  fromId,
  toType: 'USER',
  toId,
  amount,
  token: 'M$',
})

describeSqlite('runTxns', () => {
  let t: TestDatabase
  beforeEach(() => {
    vi.clearAllMocks()
    t = testDatabase()
    seedUser(t, 'ann', 100)
    seedUser(t, 'bob', 0)
  })

  it('announces the balances once its transaction commits', async () => {
    await t.db.tx(async (tx) => {
      await runTxns(tx, [managram('ann', 'bob', 30)])
      expect(broadcastUserUpdates).not.toHaveBeenCalled()
    })
    expect(broadcastUserUpdates).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({ id: 'ann', balance: 70 }),
        expect.objectContaining({ id: 'bob', balance: 30 }),
      ])
    )
    expect(balanceOf(t, 'bob')).toBe(30)
  })

  it('announces nothing for a transaction that fails', async () => {
    await expect(
      t.db.tx(async (tx) => {
        await runTxns(tx, [managram('ann', 'bob', 30)])
        throw new Error('later step failed')
      })
    ).rejects.toThrow('later step failed')
    expect(broadcastUserUpdates).not.toHaveBeenCalled()
    expect(balanceOf(t, 'ann')).toBe(100)
  })

  it('announces at once outside a transaction', async () => {
    await runTxns(t.db, [managram('ann', 'bob', 30)])
    expect(broadcastUserUpdates).toHaveBeenCalledTimes(1)
  })
})
