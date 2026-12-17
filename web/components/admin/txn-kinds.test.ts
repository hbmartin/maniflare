import { describe, expect, it } from 'vitest'

import { TXN_KIND_FILTERS, txnKindLabel } from './txn-kinds'

describe('txnKindLabel', () => {
  it('names each kind in the glossary’s words', () => {
    expect(txnKindLabel('MANA_PAYMENT')).toBe('Transfer')
    expect(txnKindLabel('CREATE_CONTRACT_ANTE')).toBe('Liquidity for a new market')
    expect(txnKindLabel('ADMIN_REWARD')).toBe('Mana grant')
  })

  it('writes an unknown kind in sentence case', () => {
    expect(txnKindLabel('SOMETHING_NEW')).toBe('Something new')
  })

  it('keeps words the glossary avoids out of every label', () => {
    const avoided = /\b(ante|subsidy|pool|payment|managram|user|contract|trade)s?\b/i
    for (const kind of TXN_KIND_FILTERS) expect(txnKindLabel(kind)).not.toMatch(avoided)
  })
})

describe('TXN_KIND_FILTERS', () => {
  it('offers the kinds this club makes, by name, and not Manifold’s old ones', () => {
    const labels = TXN_KIND_FILTERS.map(txnKindLabel)
    expect(labels).toEqual([...labels].sort((a, b) => a.localeCompare(b, 'en-US')))
    expect(TXN_KIND_FILTERS).toContain('MANA_PAYMENT')
    expect(TXN_KIND_FILTERS).not.toContain('LOOTBOX_PURCHASE')
  })
})
