import { describe, it, expect } from 'vitest'

import { decodeRow } from './decode'

describe('decodeRow', () => {
  it('parses JSON columns and turns 0/1 booleans into true/false', () => {
    expect(
      decodeRow({
        data: '{"a":[1,2],"b":null}',
        is_filled: 1,
        is_cancelled: 0,
        amount: 1,
      })
    ).toEqual({
      data: { a: [1, 2], b: null },
      is_filled: true,
      is_cancelled: false,
      amount: 1,
    })
  })

  it('leaves text in a column whose name is a boolean elsewhere', () => {
    // leagues_season_end_times.status is text; system_trading_status.status is a boolean.
    expect(decodeRow({ status: 'active' })).toEqual({ status: 'active' })
    expect(decodeRow({ status: 1 })).toEqual({ status: true })
  })

  it('leaves nulls and already-parsed values alone', () => {
    expect(decodeRow({ data: null, is_bot: null })).toEqual({
      data: null,
      is_bot: null,
    })
    expect(decodeRow({ data: { x: 1 } })).toEqual({ data: { x: 1 } })
  })

  it('turns a camelCase alias of a boolean column into a boolean', () => {
    expect(decodeRow({ isBot: 1, isRedemption: 0 })).toEqual({
      isBot: true,
      isRedemption: false,
    })
  })

  it('leaves text that is not JSON under a JSON column name', () => {
    expect(decodeRow({ about: 'plain words' })).toEqual({
      about: 'plain words',
    })
  })
})
