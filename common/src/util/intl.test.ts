import { describe, it, expect } from 'vitest'

import { dateTimeFormat, numberFormat } from './intl'

describe('numberFormat', () => {
  it('returns one formatter for the same locale and options', () => {
    const a = numberFormat('en-US', { maximumFractionDigits: 2 })
    expect(numberFormat('en-US', { maximumFractionDigits: 2 })).toBe(a)
    expect(numberFormat('en-US', { maximumFractionDigits: 3 })).not.toBe(a)
    expect(numberFormat('de-DE', { maximumFractionDigits: 2 })).not.toBe(a)
    expect(numberFormat(undefined)).toBe(numberFormat(undefined, {}))
  })

  it('formats as toLocaleString does', () => {
    const options = { minimumFractionDigits: 1, maximumFractionDigits: 3 }
    for (const n of [0, 1.23456, -1_234_567.8]) {
      expect(numberFormat('en-US', options).format(n)).toBe(
        n.toLocaleString('en-US', options)
      )
    }
  })
})

describe('dateTimeFormat', () => {
  it('returns one formatter for the same locale and options', () => {
    const options = { timeZone: 'Europe/London', month: 'short' } as const
    const a = dateTimeFormat('en-US', options)
    expect(dateTimeFormat('en-US', { ...options })).toBe(a)
    expect(
      dateTimeFormat('en-US', { ...options, timeZone: 'Asia/Tokyo' })
    ).not.toBe(a)
  })

  it('gets a fresh formatter for the current runtime timezone', () => {
    const options = { timeZoneName: 'short' } as const
    expect(dateTimeFormat('en-US', options)).not.toBe(
      dateTimeFormat('en-US', options)
    )
    expect(dateTimeFormat('en-US', options).resolvedOptions().timeZone).toBe(
      new Intl.DateTimeFormat().resolvedOptions().timeZone
    )
  })

  it('formats as toLocaleDateString does', () => {
    const at = new Date('2026-04-01T06:30:00Z')
    for (const timeZone of ['America/Los_Angeles', 'Pacific/Auckland']) {
      const options = { timeZone, month: 'numeric', day: 'numeric' } as const
      expect(dateTimeFormat('en-US', options).format(at)).toBe(
        at.toLocaleDateString('en-US', options)
      )
    }
  })
})
