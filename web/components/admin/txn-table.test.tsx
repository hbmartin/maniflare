// @vitest-environment happy-dom
import assert from 'node:assert/strict'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it } from 'vitest'

import type { Txn } from 'common/txn'
import { TxnTable, txnSides } from './txn-table'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const txn = (fields: Partial<Txn>): Txn =>
  ({
    id: 't1',
    createdTime: Date.now() - 60_000,
    fromId: 'BANK',
    fromType: 'BANK',
    toId: 'alice',
    toType: 'USER',
    amount: 25,
    token: 'M$',
    category: 'ADMIN_REWARD',
    ...fields,
  }) as Txn

describe('txnSides', () => {
  it('leads with the Member who received it, or else the one who paid', () => {
    expect(txnSides(txn({}))).toMatchObject({ lead: { id: 'alice' }, sign: 1 })
    const liquidity = txn({ fromId: 'bob', fromType: 'USER', toId: 'm1', toType: 'CONTRACT' })
    expect(txnSides(liquidity)).toMatchObject({
      lead: { id: 'bob' },
      other: { id: 'm1' },
      sign: -1,
    })
  })

  it('leads with the filtered Member, whichever side they were on', () => {
    const transfer = txn({ fromId: 'bob', fromType: 'USER', category: 'MANA_PAYMENT' })
    expect(txnSides(transfer, 'bob')).toMatchObject({ lead: { id: 'bob' }, sign: -1 })
    expect(txnSides(transfer, 'alice')).toMatchObject({ lead: { id: 'alice' }, sign: 1 })
  })
})

describe('TxnTable', () => {
  it('shows the Member first and the ID last, with a readable kind', () => {
    const container = document.createElement('div')
    const root = createRoot(container)
    act(() =>
      root.render(
        <TxnTable
          txns={[
            txn({
              id: 'grant1',
              description: 'Thanks for the bug report',
            }),
            txn({
              id: 'payout1',
              fromId: 'm1',
              fromType: 'CONTRACT',
              category: 'CONTRACT_RESOLUTION_PAYOUT',
              amount: 40,
            }),
          ]}
          users={{ alice: { id: 'alice', name: 'alice', username: 'alice', avatarUrl: '' } }}
          markets={{
            m1: { id: 'm1', question: 'Will it snow?', slug: 'snow', creatorUsername: 'bob' },
          }}
        />
      )
    )
    const headers = [...container.querySelectorAll('th')].map((th) => th.textContent)
    assert.deepEqual(headers, ['Member', 'Kind', 'Amount', 'With', 'When', 'ID'])
    const rows = [...container.querySelectorAll('tbody tr')]
    const cells = (row: Element) => [...row.querySelectorAll('td')].map((td) => td.textContent)
    const [grant, payout] = rows.map(cells)
    // The avatar's initial, then the username.
    assert.equal(grant[0], 'Aalice')
    assert.equal(grant[1], 'Mana grantThanks for the bug report')
    assert.equal(grant[2], '+Ṁ25')
    assert.equal(grant[3], 'fromBank')
    assert.equal(grant[5], 'grant1')
    assert.equal(payout[1], 'Payout')
    assert.equal(payout[3], 'fromWill it snow?')
    const market = container.querySelector('a[href="/bob/snow"]')
    assert.ok(market)
    expect(container.querySelector('a[href="/admin/members/alice"]')).not.toBeNull()
    act(() => root.unmount())
  })
})
