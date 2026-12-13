import { describe, it, expect } from 'vitest'

import { safeJsonParse } from './json'

describe('safeJsonParse', () => {
  it('reads nothing stored as null', () => {
    expect(safeJsonParse(null)).toBeNull()
    expect(safeJsonParse(undefined)).toBeNull()
    expect(safeJsonParse('')).toBeNull()
  })

  it('reads invalid JSON as null', () => {
    expect(safeJsonParse('{')).toBeNull()
    expect(safeJsonParse('undefined')).toBeNull()
  })

  it('parses JSON, falsy values included', () => {
    expect(safeJsonParse('{"a":[1,2]}')).toEqual({ a: [1, 2] })
    expect(safeJsonParse('0')).toBe(0)
    expect(safeJsonParse('false')).toBe(false)
    expect(safeJsonParse('""')).toBe('')
    expect(safeJsonParse('null')).toBeNull()
  })
})
