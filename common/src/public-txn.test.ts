import { describe, it, expect } from 'vitest'

import { type Txn } from './txn'
import { PUBLIC_MANALINK_DESCRIPTION, toPublicTxn } from './public-txn'

// Txn's per-category data types are strict unions; fixtures only need the
// fields the redaction looks at.
const makeTxn = (overrides: Record<string, unknown>): Txn =>
  ({
    id: 't1',
    createdTime: 0,
    fromId: 'u1',
    fromType: 'USER',
    toId: 'u2',
    toType: 'USER',
    amount: 100,
    token: 'M$',
    category: 'TIP',
    ...overrides,
  }) as Txn

describe('toPublicTxn', () => {
  it('replaces manalink descriptions that carry the slug', () => {
    const txn = makeTxn({
      category: 'MANALINK',
      description: 'Manalink kC6JZrJg claimed: 1000 from alice to u2',
    })
    const result = toPublicTxn(txn)
    expect(result.description).toBe(PUBLIC_MANALINK_DESCRIPTION)
    expect(JSON.stringify(result)).not.toContain('kC6JZrJg')
    expect(result.amount).toBe(100)
    expect(result.toId).toBe('u2')
  })

  it('leaves other categories unchanged', () => {
    const txn = makeTxn({
      category: 'MANA_PAYMENT',
      description: 'Mana payment',
      data: { visibility: 'public', message: 'hi', groupId: 'g' },
    })
    expect(toPublicTxn(txn)).toBe(txn)
  })
})
