import { describe, expect, it } from 'vitest'

import { formatDateInRange } from './helpers'

// A point half an hour after midnight UTC is still the evening before in Los
// Angeles: the hover label must agree with the axis, which uses the Member's
// timezone, not the device's.
describe('formatDateInRange', () => {
  const start = Date.UTC(2025, 11, 1)
  const end = Date.UTC(2025, 11, 31)
  const point = Date.UTC(2025, 11, 16, 0, 30)

  it('names the day in the given timezone', () => {
    expect(formatDateInRange(point, start, end, 'UTC')).toBe('Dec 16')
    expect(formatDateInRange(point, start, end, 'America/Los_Angeles')).toBe('Dec 15')
  })

  it('shows the time, and the day only when the range spans two there', () => {
    // 4am to 10pm in Los Angeles, but noon to 6am the next day in UTC.
    const dayStart = Date.UTC(2025, 11, 15, 12)
    const dayEnd = Date.UTC(2025, 11, 16, 6)
    expect(formatDateInRange(point, dayStart, dayEnd, 'America/Los_Angeles')).toBe('4:30pm')
    expect(formatDateInRange(point, dayStart, dayEnd, 'UTC')).toBe('Dec 16, 12:30am')
  })
})
