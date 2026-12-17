import { describe, expect, it } from 'vitest'

import {
  readTxnFilters,
  startOfDay,
  TXN_PAGE_SIZE,
  txnFiltersQuery,
  txnRequest,
} from './txn-filters'

describe('readTxnFilters', () => {
  it('reads the filters from the query, and leaves out malformed ones', () => {
    expect(
      readTxnFilters({
        member: 'u1',
        kind: 'MANA_PAYMENT',
        from: '2026-12-01',
        to: 'yesterday',
        page: '2',
      })
    ).toEqual({ member: 'u1', kind: 'MANA_PAYMENT', from: '2026-12-01', to: undefined, page: 2 })
    expect(readTxnFilters({ member: ['u1', 'u2'], page: '-1' })).toMatchObject({
      member: 'u1',
      page: 0,
    })
    expect(readTxnFilters({ member: ' ', page: '1.5' })).toEqual({
      member: undefined,
      kind: undefined,
      from: undefined,
      to: undefined,
      page: 0,
    })
  })

  it('writes back only the filters that are set', () => {
    expect(txnFiltersQuery({ member: 'u1', page: 0 })).toEqual({ member: 'u1' })
    expect(txnFiltersQuery({ kind: 'LOAN', from: '2026-12-01', page: 3 })).toEqual({
      kind: 'LOAN',
      from: '2026-12-01',
      page: '3',
    })
  })
})

describe('startOfDay', () => {
  it('finds midnight in the timezone', () => {
    expect(startOfDay('2026-12-16', 'UTC')).toBe(Date.UTC(2026, 11, 16))
    // Pacific standard time is 8 hours behind UTC.
    expect(startOfDay('2026-12-16', 'America/Los_Angeles')).toBe(Date.UTC(2026, 11, 16, 8))
    expect(startOfDay('2026-07-01', 'America/Los_Angeles')).toBe(Date.UTC(2026, 6, 1, 7))
    expect(startOfDay('2026-12-16', 'Asia/Kolkata')).toBe(Date.UTC(2026, 11, 15, 18, 30))
  })

  it('takes the clock change into account', () => {
    // Clocks in Los Angeles go forward at 2 AM on March 8, 2026.
    expect(startOfDay('2026-03-08', 'America/Los_Angeles')).toBe(Date.UTC(2026, 2, 8, 8))
    expect(startOfDay('2026-03-09', 'America/Los_Angeles')).toBe(Date.UTC(2026, 2, 9, 7))
  })

  it('refuses what is not a date', () => {
    expect(startOfDay('Dec 16', 'UTC')).toBeUndefined()
  })
})

describe('txnRequest', () => {
  it('asks for one page of whole days', () => {
    expect(
      txnRequest(
        { member: 'u1', kind: 'TIP', from: '2026-12-01', to: '2026-12-02', page: 1 },
        'UTC'
      )
    ).toEqual({
      limit: TXN_PAGE_SIZE,
      offset: TXN_PAGE_SIZE,
      userId: 'u1',
      category: 'TIP',
      after: Date.UTC(2026, 11, 1) - 1,
      before: Date.UTC(2026, 11, 3),
    })
  })

  it('leaves out the filters that are not set', () => {
    expect(txnRequest({ page: 0 }, 'UTC')).toEqual({ limit: TXN_PAGE_SIZE, offset: 0 })
  })

  it('ends a day that is 23 hours long at its real end', () => {
    expect(txnRequest({ to: '2026-03-08', page: 0 }, 'America/Los_Angeles').before).toBe(
      Date.UTC(2026, 2, 9, 7)
    )
  })
})
