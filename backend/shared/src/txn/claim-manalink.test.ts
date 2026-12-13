import { describe, it, expect, beforeEach, vi } from 'vitest'

import { claimmanalink } from 'api/claim-manalink'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import {
  sqliteAvailable,
  testDatabase,
  type TestDatabase,
} from 'shared/test/d1'

vi.mock('shared/supabase/init', async (importOriginal) => ({
  ...(await importOriginal<typeof import('shared/supabase/init')>()),
  createSupabaseDirectClient: vi.fn(),
}))

const describeSqlite = sqliteAvailable ? describe : describe.skip

// Claiming a manalink on the D1 schema: the transfer and the claim are
// written in one batch, and each claim counts those committed before it.
describeSqlite('claiming a manalink', () => {
  let t: TestDatabase

  const user = (id: string, balance: number) =>
    t.insert('users', {
      id,
      username: id,
      balance,
      total_deposits: balance,
      data: { id, name: id, username: id },
    })
  const link = (
    id: string,
    opts: { amount?: number; maxUses?: number; expiresTime?: number } = {}
  ) =>
    t.insert('manalinks', {
      id,
      creator_id: 'creator',
      amount: opts.amount ?? 50,
      max_uses: opts.maxUses ?? null,
      expires_time: opts.expiresTime ?? null,
    })
  const claim = (slug: string, uid: string) =>
    t.run(() =>
      claimmanalink(
        { slug },
        { uid, role: null, creds: { kind: 'session' } },
        {} as Request
      )
    )
  const balanceOf = (id: string) =>
    t.query<{ balance: number }>(
      `select balance from users where id = '${id}'`
    )[0].balance
  const claimsOf = (slug: string) =>
    t.query<{ to_id: string; amount: number }>(
      `select txns.to_id, txns.amount from manalink_claims
       join txns on txns.id = manalink_claims.txn_id
       where manalink_id = '${slug}'`
    )

  beforeEach(() => {
    t = testDatabase()
    vi.mocked(createSupabaseDirectClient).mockReturnValue(t.db)
    user('creator', 1000)
    user('ann', 0)
    user('ben', 0)
  })

  it('moves the amount from the creator and records the claim', async () => {
    link('gift')
    await expect(claim('gift', 'ann')).resolves.toEqual({
      message: 'Manalink claimed',
    })
    expect(balanceOf('creator')).toBe(950)
    expect(balanceOf('ann')).toBe(50)
    expect(claimsOf('gift')).toEqual([{ to_id: 'ann', amount: 50 }])
    const [txn] = t.query<{ category: string; data: string }>(
      `select category, data from txns`
    )
    expect(txn.category).toBe('MANALINK')
    // The slug is a bearer secret.
    expect(txn.data).not.toContain('gift')
  })

  it('pays each User once', async () => {
    link('gift', { maxUses: 5 })
    await claim('gift', 'ann')
    await expect(claim('gift', 'ann')).rejects.toMatchObject({
      code: 403,
      message: expect.stringContaining('already redeemed'),
    })
    expect(balanceOf('ann')).toBe(50)
    expect(claimsOf('gift')).toHaveLength(1)
  })

  it('stops at its max uses', async () => {
    link('once', { maxUses: 1 })
    await claim('once', 'ann')
    await expect(claim('once', 'ben')).rejects.toMatchObject({
      code: 403,
      message: expect.stringContaining('max uses'),
    })
    expect(balanceOf('ben')).toBe(0)
    expect(claimsOf('once')).toHaveLength(1)
  })

  it('refuses an expired link, the creator, and an unknown slug', async () => {
    link('old', { expiresTime: Date.now() - 1000 })
    link('mine')
    await expect(claim('old', 'ann')).rejects.toMatchObject({ code: 403 })
    await expect(claim('mine', 'creator')).rejects.toMatchObject({
      code: 403,
    })
    await expect(claim('nope', 'ann')).rejects.toMatchObject({ code: 404 })
    expect(balanceOf('creator')).toBe(1000)
    expect(t.query(`select 1 from manalink_claims`)).toEqual([])
  })

  it('writes nothing when the creator cannot pay', async () => {
    link('big', { amount: 5000 })
    await expect(claim('big', 'ann')).rejects.toMatchObject({
      code: 403,
      message: expect.stringContaining('Insufficient balance'),
    })
    expect(balanceOf('creator')).toBe(1000)
    expect(balanceOf('ann')).toBe(0)
    expect(claimsOf('big')).toEqual([])
    expect(t.query(`select 1 from txns`)).toEqual([])
  })

  it('refuses a creator banned from trading', async () => {
    link('gift')
    t.insert('user_bans', {
      user_id: 'creator',
      ban_type: 'trading',
      created_by: 'mod',
      reason: 'test',
    })
    await expect(claim('gift', 'ann')).rejects.toMatchObject({ code: 403 })
    expect(balanceOf('ann')).toBe(0)
  })
})
